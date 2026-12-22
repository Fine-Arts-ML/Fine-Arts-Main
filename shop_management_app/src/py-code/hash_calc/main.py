"""FastAPI application for Hash Calculation microservice.

Provides perceptual hash calculation for reverse image search.
Receives base64-encoded images and returns whash, ahash, and phash values.

Modeled after the existing rag_search service pattern.
"""

import os
import sys
import time
import logging
from contextlib import asynccontextmanager
from typing import Optional
from dotenv import load_dotenv

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# Load environment variables from .env file
load_dotenv()

# Add parent directory to path for imports
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from .config import HashCalcConfig

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)
logger = logging.getLogger(__name__)

# ─── Pydantic Models ────────────────────────────────────────────────────────

class HashRequest(BaseModel):
    """Request body for hash calculation."""
    image: str = Field(..., description="Base64-encoded image data")
    hashMethod: str = Field(default="whash", description="Primary hash method (whash, ahash, phash)")


class HashResponse(BaseModel):
    """Response with calculated hash values."""
    whash: str
    ahash: str
    phash: str
    timestamp: str
    # Which decoder produced these. "pyvips" is the fast/low-memory path;
    # "pillow" means libvips refused the file and the expensive fallback ran.
    # Useful for spotting files that need attention.
    decoder: Optional[str] = None
class HealthResponse(BaseModel):
    """Health check response."""
    status: str
    uptime_seconds: float
    dependencies: dict


class ErrorResponse(BaseModel):
    """Error response."""
    error: str
    detail: Optional[str] = None


# ─── Global State ────────────────────────────────────────────────────────────

config = HashCalcConfig()
start_time = time.time()

# ─── Hash Calculation Logic ─────────────────────────────────────────────────
#
# DELEGATED to hashing.py (added 2026-12-22). That module implements a
# pyvips-first, Pillow-fallback decoder chain. The previous inline version did:
#
#     Image.open(BytesIO(image_bytes)).convert('RGB').resize((1080, 1080))
#
# which buffers the whole image in memory and then decodes the FULL raster before
# resizing — fatal for the high-DPI artwork in this corpus (a 237 MP file decodes
# to gigabytes). See plans/hash-backfill-and-sync.md §6A/§6C for the measurements.
#
# calculate_hashes() is kept as a thin wrapper so any existing caller keeps
# working; new code should use hashing.hash_from_bytes() directly, which also
# reports WHICH decoder succeeded and WHY a failure happened.

def calculate_hashes(image_bytes: bytes) -> dict:
    """
    Calculate perceptual hashes for an image.
    Images are resized to 1080x1080 to match the database hashes.

    Parameters:
        image_bytes: Raw image bytes

    Returns:
        dict with whash, ahash, phash, decoder and error.

    Raises:
        ValueError: if no decoder could read the image. The message carries both
            decoders' errors, which is what an operator needs to see.
    """
    from .hashing import hash_from_bytes

    result = hash_from_bytes(image_bytes)

    if not result.ok:
        raise ValueError(result.error or "hashing failed for an unknown reason")

    return {
        "whash": result.whash,
        "ahash": result.ahash,
        "phash": result.phash,
        "decoder": result.decoder,
        "error": result.error,
    }


# ─── Application Lifecycle ──────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application startup and shutdown."""
    logger.info(f"Hash Calculation service starting on {config.host}:{config.port}")
    logger.info(f"Pillow version: {__import__('PIL').__version__}")
    logger.info(f"imagehash version: {__import__('imagehash').__version__}")
    yield
    logger.info("Hash Calculation service shutting down")


# ─── FastAPI Application ────────────────────────────────────────────────────

app = FastAPI(
    title="Hash Calculation Service",
    description="Microservice for calculating perceptual image hashes (whash, ahash, phash)",
    version="1.0.0",
    lifespan=lifespan
)

# CORS middleware for browser access from Nuxt dev server
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthResponse, tags="Health")
async def health_check():
    """Health check endpoint."""
    uptime = time.time() - start_time
    # Report every decoder, not just Pillow. pyvips is the PRIMARY path, so a
    # missing libvips is a real problem worth surfacing here rather than
    # discovering on the first sync run.
    deps: dict = {}
    try:
        import PIL
        import imagehash
        deps["Pillow"] = PIL.__version__
        deps["imagehash"] = imagehash.__version__
    except ImportError as e:
        deps["error"] = str(e)

    try:
        import pyvips
        deps["pyvips"] = pyvips.__version__
        deps["libvips"] = ".".join(str(pyvips.version(f)) for f in (0, 1, 2))
    except ImportError:
        deps["pyvips"] = "MISSING — large files will fall back to Pillow"

    return HealthResponse(
        status="healthy",
        uptime_seconds=round(uptime, 2),
        dependencies=deps
    )


@app.post(
    "/api/v1/hash/calculate",
    response_model=HashResponse,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    tags="Hash"
)
async def calculate_hash_endpoint(request: HashRequest):
    """
    Calculate perceptual hashes for an uploaded image.

    - **image**: Base64-encoded image data (PNG, JPG, GIF, WEBP, etc.)
    - **hashMethod**: Primary hash method to use for ranking (whash, ahash, phash)

    Returns whash, ahash, and phash values that can be used for reverse image search
    against the database.
    """
    import base64

    try:
        # Decode base64 image data
        image_bytes = base64.b64decode(request.image)

        if not image_bytes:
            raise HTTPException(status_code=400, detail="Image data is empty")

        # Calculate hashes. calculate_hashes() now delegates to hashing.py, which
        # tries pyvips first and falls back to Pillow. It raises ValueError with a
        # combined message when NEITHER decoder can read the image.
        logger.info(f"Calculating hashes for image: {len(image_bytes)} bytes")
        result = calculate_hashes(image_bytes)
        logger.info(
            f"Hash calculation complete via {result.get('decoder')}: "
            f"whash={result['whash']}, ahash={result['ahash']}, phash={result['phash']}"
        )

        from datetime import datetime, timezone
        timestamp = datetime.now(timezone.utc).isoformat()

        return HashResponse(
            whash=result["whash"],
            ahash=result["ahash"],
            phash=result["phash"],
            timestamp=timestamp,
            decoder=result.get("decoder"),
        )

    except ImportError as e:
        logger.error(f"Missing dependency: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Missing required dependency: {str(e)}"
        )
    except ValueError as e:
        logger.error(f"Invalid image data: {e}")
        raise HTTPException(
            status_code=400,
            detail=f"Invalid image data: {str(e)}"
        )
    except Exception as e:
        logger.error(f"Hash calculation failed: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Hash calculation failed: {str(e)}"
        )


# ─── Entry Point ─────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "hash_calc.main:app",
        host=config.host,
        port=config.port,
        log_level="info"
    )

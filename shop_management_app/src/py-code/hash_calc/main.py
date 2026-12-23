"""FastAPI application for the Hash Calculation + Preview Rendering microservice.

Two responsibilities, both about large image files:

  1. Perceptual hash calculation for reverse image search
     POST /api/v1/hash/calculate

  2. Downscaled JPEG rendering for files Nextcloud cannot preview itself
     POST /api/v1/image/render

The second was added 2026-12-22. Nextcloud's /core/preview returns 404 for some
genuine images (measured on the live instance for several .tiff files), which left
blank tiles throughout the app and broke the AI generator pipeline on the same files.
The original is always reachable over WebDAV, so the app fetches it and asks this
service to render a thumbnail.

Both share one decoder chain (pyvips first, Pillow fallback) because both face the
same problem: a 237 MP original cannot be decoded into memory naively.

Modeled after the existing rag_search service pattern.
"""

import os
import sys
import time
import logging
from contextlib import asynccontextmanager
import asyncio
from typing import Optional

# Caps how many decodes run at once, across BOTH the hash and render endpoints.
#
# Moving the work off the event loop is necessary but not sufficient: a grid of
# TIFFs would hand every thumbnail to the thread pool simultaneously, and the
# Pillow fallback peaks near 1.9 GB for a single large file. Two or three
# concurrent decodes is the practical ceiling — the rest queue here instead of
# exhausting memory.
#
# Defined near the top because both endpoints reference it; Python resolves a
# global at CALL time, but a module-level name used before it is bound is still
# far easier to read declared first.
#
# Override with RENDER_CONCURRENCY.
RENDER_SEMAPHORE = asyncio.Semaphore(int(os.getenv("RENDER_CONCURRENCY", "2")))
from dotenv import load_dotenv

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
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
        #
        # ⚠️ Off the event loop, for the same reason as the render endpoint: this is
        # a plain `def` doing CPU-bound decode work, and the service runs a single
        # worker. Called directly it blocks every other request until it finishes.
        # The hash-sync container batches 25 files per call, so this is the hot path
        # during a backfill — exactly when a stall is most disruptive.
        logger.info(f"Calculating hashes for image: {len(image_bytes)} bytes")
        from starlette.concurrency import run_in_threadpool
        async with RENDER_SEMAPHORE:
            result = await run_in_threadpool(calculate_hashes, image_bytes)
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


# ─── Preview Rendering ───────────────────────────────────────────────────────

class RenderRequest(BaseModel):
    """
    Request body for preview rendering.

    TWO MUTUALLY EXCLUSIVE SOURCE MODES:

      - `url`   — this service streams the file itself. PREFERRED for large files.
      - `image` — base64-encoded bytes, for callers that already hold the data.

    `url` exists because base64 has a hard ceiling. V8 caps strings at ~512 MB and
    base64 inflates by 4/3, so the app CANNOT encode a file above roughly 384 MB at
    all. Measured on this deployment: the 1,431,758,117-byte file (fileid 626) failed
    with "Cannot create a string longer than 0x1fffffe8 characters" before ever
    reaching this service.

    Passing the URL keeps the bytes out of any JavaScript string entirely. The
    Nextcloud credentials ride along in `authHeader`, exactly as the app already
    sends them — this service is not granted broader Nextcloud access than the app.
    """
    image: Optional[str] = Field(default=None, description="Base64-encoded source image data")
    url: Optional[str] = Field(default=None, description="URL to stream the source from (preferred)")
    authHeader: Optional[str] = Field(default=None, description="Authorization header for `url`")
    size: int = Field(default=540, description="Target longest edge in pixels (clamped server-side)")
    fileId: Optional[str] = Field(default=None, description="Enables the disk cache when provided")
    mtime: Optional[str] = Field(default=None, description="Source mtime; part of the cache key")


@app.post("/api/v1/image/render", tags="Render")
async def render_image_endpoint(request: RenderRequest):
    """
    Render a downscaled JPEG preview for a source image.

    ⚠️ THIS FUNCTION MUST NOT CALL BLOCKING CODE ON THE EVENT LOOP.

    rendering.render_from_url() is a plain `def`: it downloads and decodes the
    ORIGINAL, which is CPU- and IO-bound work that can take tens of seconds (a
    1.33 GB / 237 MP TIFF measured 19.1s through the Pillow fallback). uvicorn
    runs this app with a SINGLE worker, so calling it directly here blocks the
    event loop — every other request to this service, and every thumbnail queued
    behind it, waits for that one decode to finish. That is the app-wide stall.

    The fix is `run_in_threadpool`, which moves the blocking call to a worker
    thread and lets the loop keep serving. Starlette does this automatically for
    a `def` endpoint, but NOT for work inside an `async def` one — the distinction
    is invisible until something slow arrives.

    Concurrency is additionally capped by RENDER_SEMAPHORE. Without it, a grid of
    TIFFs would hand dozens of 1.9 GB decodes to the thread pool at once and
    exhaust memory (the Pillow fallback peaks near 1.9 GB for that file). The cap
    trades a little latency for a bounded, predictable footprint.
    Used by the app's preview proxy when Nextcloud's /core/preview returns 404 —
    which happens for some genuine .tiff files.

    Returns the JPEG directly (image/jpeg), or a 422 with a short error code the
    client can display:

      - `DECODE-FAILED` — no decoder (pyvips or Pillow) could read the image
      - `UNREACHABLE`   — the URL could not be fetched

    Rendering is cached on disk keyed by fileId+size+mtime, so a grid of thumbnails
    does not re-decode the same originals on every scroll.
    """
    from .rendering import build_cache_key, render_from_bytes, render_from_url
    from starlette.concurrency import run_in_threadpool

    cache_key = None
    if request.fileId:
        cache_key = build_cache_key(request.fileId, request.size, request.mtime)

    # --- Mode 1: stream from a URL (no size ceiling) ---
    if request.url:
        logger.info(
            "Rendering preview from URL, size=%d, cache_key=%s",
            request.size, cache_key or "(none)",
        )
        # Blocking call — see the docblock. Off the event loop, and bounded so a
        # grid of TIFFs cannot each claim a ~1.9 GB decode at once.
        async with RENDER_SEMAPHORE:
            result = await run_in_threadpool(
                render_from_url,
                request.url,
                request.size,
                cache_key,
                request.authHeader,
            )
    # --- Mode 2: inline base64 (subject to the caller's string limit) ---
    elif request.image:
        import base64

        try:
            image_bytes = base64.b64decode(request.image)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"Invalid base64 image data: {exc}")

        if not image_bytes:
            raise HTTPException(status_code=400, detail="Image data is empty")

        logger.info(
            "Rendering preview: %d bytes, size=%d, cache_key=%s",
            len(image_bytes), request.size, cache_key or "(none)",
        )
        result = render_from_bytes(image_bytes, size=request.size, cache_key=cache_key)
    else:
        raise HTTPException(
            status_code=400,
            detail="Either `url` or `image` must be provided",
        )

    if not result.ok:
        logger.warning("Render failed: code=%s detail=%s", result.error_code, result.error)
        # 422, not 500: the request was well-formed, the IMAGE could not be read.
        raise HTTPException(
            status_code=422,
            detail={
                "errorCode": result.error_code or "DECODE-FAILED",
                "message": result.error or "The image could not be decoded",
            },
        )

    logger.info(
        "Rendered preview via %s: %d bytes%s",
        result.decoder, len(result.jpeg or b""), " (from cache)" if result.from_cache else "",
    )

    return Response(
        content=result.jpeg,
        media_type="image/jpeg",
        headers={
            # Tells the app whether this came from the disk cache, which is useful
            # when tuning cache behaviour.
            "X-Render-Decoder": result.decoder or "unknown",
            "X-Render-Cache": "hit" if result.from_cache else "miss",
        },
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

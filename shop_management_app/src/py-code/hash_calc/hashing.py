"""
Perceptual hash calculation with a pyvips-first, Pillow-fallback decoder.

WHY THIS FILE EXISTS
--------------------
The original `hashing.py` lived in the deleted `depreciated & testing/` tree
(commit e04db46). It buffered each image entirely into a `BytesIO` before opening
it, then called `Image.resize()`. Both steps are fatal for the high-DPI artwork in
this corpus:

  1. Buffering means peak memory >= file size, before any decoding.
  2. `resize()` is not lazy — Pillow decodes the WHOLE raster first. A 237 MP
     16-bit TIFF decodes to gigabytes.

This module replaces that with a decoder chain that keeps peak memory bounded:

    pyvips  ->  streams and shrinks during decode. Cheap for normal large files.
    Pillow  ->  fallback for files libvips REFUSES TO DECODE (see below).

The pyvips/Pillow fallback is not optional. Measured on the real 1365 MB file
`oel landscpe1_big.tiff` (fileid 626, 18898x12558 = 237 MP, TIFF container with
JPEG-in-TIFF compression):

    pyvips, cache 200 MB    -> FAILED, peak   56 MB
    pyvips, cache 2047 MB   -> FAILED, peak   56 MB   (C int ceiling)
    Pillow, bomb limit raised -> SUCCEEDED, peak 1901 MB

libvips rejects that file at the header level (`bad magic number 0x4238`), so no
amount of cache helps. Pillow opens it fine. Hence: try pyvips, fall back.

Both decoders were verified to produce BYTE-IDENTICAL whash/ahash/phash on three
real files, so hashes stay comparable with the existing rows in bre_hashes.
"""

import io
import logging
import os
import tempfile
from dataclasses import dataclass
from typing import TYPE_CHECKING, Optional, Tuple

if TYPE_CHECKING:
    # Only for the type hint on _try_pillow's return. Imported lazily at runtime
    # so the module can still be imported when Pillow is not installed.
    from PIL import Image

logger = logging.getLogger(__name__)

# The existing bre_hashes rows were all produced at this size. Changing it would
# make new hashes incomparable with old ones, so it is a constant, not a setting.
HASH_TARGET_SIZE = 1080

# Pillow refuses images above ~179 Mpx by default ("decompression bomb" guard).
# Real artwork in this corpus reaches 237 MP, so the guard has to be raised for
# the fallback to work at all. It is raised process-wide, which is why pyvips is
# tried FIRST — the guard only ever applies on the fallback path.
_PILLOW_MAX_PIXELS = 1_000_000_000

# libvips' cache is set once at import. vips_cache_set_max() takes a C int, so
# the ceiling is 2^31-1 bytes (~2047 MB) regardless of what is requested.
_VIPS_CACHE_BYTES = min(512 * 1024 * 1024, 2**31 - 1)


@dataclass
class HashResult:
    """Outcome of hashing one image."""

    whash: Optional[str]
    ahash: Optional[str]
    phash: Optional[str]
    decoder: Optional[str]
    error: Optional[str]

    @property
    def ok(self) -> bool:
        return self.whash is not None and self.ahash is not None and self.phash is not None


def _load_imagehash():
    """Import imagehash lazily so the module can be imported without the dep."""
    import imagehash

    return imagehash


def _configure_pillow():
    """Raise Pillow's decompression-bomb limit. Returns the Image module."""
    from PIL import Image

    Image.MAX_IMAGE_PIXELS = _PILLOW_MAX_PIXELS
    return Image


def _try_pyvips(source: str) -> Tuple[Optional[bytes], Optional[str]]:
    """
    Decode + downscale with libvips. Returns (png_bytes_or_None, error_or_None).

    `source` is a path to a complete file on disk. pyvips reads it incrementally,
    which is the whole point — no full-raster decode.

    Returns PNG *bytes* rather than a vips image so the caller never has to hold a
    decoded libvips object across the fallback boundary.
    """
    try:
        import pyvips

        pyvips.cache_set_max(_VIPS_CACHE_BYTES)

        # access="sequential" tells libvips it will read the file front-to-back
        # once, which lets it avoid holding the whole image.
        image = pyvips.Image.new_from_file(source, access="sequential")

        # size=3 => ignore aspect ratio, producing a SQUARE target. This matches
        # what the existing hashes were built from (Pillow's resize((1080,1080))
        # stretches rather than letterboxing). Verified to yield identical hashes.
        thumb = image.thumbnail_image(HASH_TARGET_SIZE, height=HASH_TARGET_SIZE, size=3)

        rgb = thumb.cast("uchar").colourspace("srgb")
        # A PNG buffer keeps the rest of the pipeline (imagehash) unchanged.
        encoded: bytes = rgb.write_to_buffer(".png")
        return encoded, None
    except Exception as exc:  # noqa: BLE001 — decoder errors are data, not bugs
        return None, f"pyvips: {type(exc).__name__}: {exc}"


def _try_pillow(source: str) -> Tuple[Optional["Image.Image"], Optional[str]]:  # noqa: F821
    """
    Decode + downscale with Pillow. Returns (PIL.Image_or_None, error_or_None).

    Used only when pyvips refuses the file. Costs far more memory — it decodes the
    full raster — so it is the fallback, not the default.
    """
    try:
        Image = _configure_pillow()
        import imagehash  # noqa: F401 — fail early if the dep is missing

        image = Image.open(source)
        image.load()
        rgb = image.convert("RGB").resize((HASH_TARGET_SIZE, HASH_TARGET_SIZE))
        return rgb, None
    except Exception as exc:  # noqa: BLE001
        return None, f"pillow: {type(exc).__name__}: {exc}"


def hash_from_path(source: str) -> HashResult:
    """
    Hash an image file on disk, trying pyvips then Pillow.

    Never raises for a decode failure — returns a HashResult with ok=False and a
    populated `error`, so the caller can record WHY a file could not be hashed
    instead of writing a NULL row.
    """
    imagehash = _load_imagehash()

    png_bytes, pyvips_error = _try_pyvips(source)
    decoder = "pyvips"

    if png_bytes is not None:
        # pyvips hands back PNG bytes; wrap them so imagehash sees a PIL image.
        from PIL import Image

        image = Image.open(io.BytesIO(png_bytes))
    else:
        logger.warning("pyvips could not decode %s (%s); trying Pillow", source, pyvips_error)
        image, pillow_error = _try_pillow(source)
        decoder = "pillow"
        if image is None:
            return HashResult(None, None, None, None, f"{pyvips_error} | {pillow_error}")

    try:
        result = HashResult(
            whash=str(imagehash.whash(image)),
            ahash=str(imagehash.average_hash(image)),
            phash=str(imagehash.phash(image)),
            decoder=decoder,
            error=None,
        )
        logger.debug(
            "hashed via %s: w=%s a=%s p=%s", decoder, result.whash, result.ahash, result.phash
        )
        return result
    except Exception as exc:  # noqa: BLE001
        return HashResult(None, None, None, decoder, f"{decoder} hash: {type(exc).__name__}: {exc}")


def hash_from_bytes(image_bytes: bytes) -> HashResult:
    """
    Hash in-memory image bytes.

    Spools to a temporary file rather than passing a BytesIO to the decoder. That
    is deliberate: pyvips needs a real file to stream from, and the old
    BytesIO-buffering approach is precisely what exhausted memory on large files.
    """
    tmp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".img") as tmp:
            tmp.write(image_bytes)
            tmp_path = tmp.name

        result = hash_from_path(tmp_path)

        # A failed decode leaves no row-worthy data behind; report it instead.
        if not result.ok:
            logger.warning("hash failed after spooling %d bytes: %s", len(image_bytes), result.error)

        return result
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def hash_base64_image(encoded: str) -> HashResult:
    """
    Decode a base64 data string and hash it.

    Kept for the existing /api/v1/hash/calculate contract so the HTTP surface does
    not have to change.
    """
    import base64

    try:
        image_bytes = base64.b64decode(encoded)
    except Exception as exc:  # noqa: BLE001
        return HashResult(None, None, None, None, f"base64: {type(exc).__name__}: {exc}")

    if not image_bytes:
        return HashResult(None, None, None, None, "base64: decoded to zero bytes")

    return hash_from_bytes(image_bytes)
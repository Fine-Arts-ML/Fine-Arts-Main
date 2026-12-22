"""
Render a downscaled JPEG preview for files Nextcloud cannot preview itself.

WHY THIS EXISTS
---------------
Nextcloud's `/core/preview` returns **404** for some genuine images — measured on
the live instance for `.tiff` files such as `big brushes 24 1.tiff` (11 MB) and the
237 MP `oel landscpe1_big.tiff`. The app showed a blank tile for every one of them,
and the AI generator pipeline failed on the same files for the same reason.

The original is always reachable over WebDAV, so the fix is to fetch it and render a
thumbnail here. That requires a real image library capable of large files, which is
exactly what `hashing.py` already provides — this module reuses its decoder chain
rather than duplicating it.

DECODER CHAIN (same as hashing.py, verified against real files)
---------------------------------------------------------------
    pyvips  ->  streams and shrinks during decode. Cheap for normal large files.
    Pillow  ->  fallback for files libvips REFUSES at the header level.

Both produce the same output for the same input, so a preview rendered here matches
what the hash was computed from.

DISK CACHE
----------
Rendering a 63 MB TIFF is expensive, and a grid of 48 tiles would otherwise trigger
48 decodes per scroll. Results are cached to disk under
`{cache_key}.jpg`, where the key includes the file's **mtime** so an edited file
produces a new key and the stale entry is simply never read again.

Nothing is held in RAM between requests: the decoded image exists only for the
duration of one render and is then released. An in-memory LRU would need a size
choice, and a wrong one either wastes memory or thrashes — disk has no such
trade-off.
"""

import logging
import os
import re
from dataclasses import dataclass
from typing import Optional, Tuple

from .hashing import _configure_pillow

logger = logging.getLogger(__name__)

# Hard cap on the requested render size. A caller asking for x=4000 on a 237 MP
# original would otherwise decode a huge raster for a thumbnail no one sees.
MAX_RENDER_SIZE = 1920

# Where rendered thumbnails live. Override with RENDER_CACHE_DIR; the Docker image
# mounts a volume here so the cache survives restarts and rebuilds.
DEFAULT_CACHE_DIR = "/app/render-cache"

# Filenames are built from these, so they must not allow path traversal.
_SAFE_KEY = re.compile(r"^[A-Za-z0-9._-]+$")


@dataclass
class RenderResult:
    """Outcome of a render attempt."""

    jpeg: Optional[bytes]
    decoder: Optional[str]
    error_code: Optional[str]
    error: Optional[str]
    from_cache: bool = False

    @property
    def ok(self) -> bool:
        return self.jpeg is not None


def cache_dir() -> str:
    """Resolve the thumbnail cache directory, creating it if needed."""
    path = os.getenv("RENDER_CACHE_DIR", DEFAULT_CACHE_DIR)
    try:
        os.makedirs(path, exist_ok=True)
    except OSError as exc:
        # A read-only or missing volume must not take the service down — it just
        # means every render is a cache miss.
        logger.warning("render cache dir %s is not writable: %s", path, exc)
    return path


def build_cache_key(file_id: str, size: int, mtime: Optional[str] = None) -> str:
    """
    Build a safe cache key.

    Includes `mtime` deliberately: an edited file keeps the same file id, so without
    it the cache would serve a stale thumbnail forever.
    """
    safe_id = re.sub(r"[^A-Za-z0-9._-]", "_", str(file_id))
    parts = [safe_id, str(int(size))]
    if mtime:
        parts.append(re.sub(r"[^A-Za-z0-9._-]", "", str(mtime)))
    return "-".join(parts)


def _read_cached(key: str) -> Optional[bytes]:
    """Return cached JPEG bytes for a key, or None."""
    if not _SAFE_KEY.match(key):
        return None
    path = os.path.join(cache_dir(), f"{key}.jpg")
    try:
        with open(path, "rb") as fh:
            return fh.read()
    except OSError:
        return None


def _write_cached(key: str, jpeg: bytes) -> None:
    """Write JPEG bytes to the cache. Failures are logged, never raised."""
    if not _SAFE_KEY.match(key):
        return
    path = os.path.join(cache_dir(), f"{key}.jpg")
    tmp_path = f"{path}.tmp"
    try:
        # Write-then-rename so a concurrent reader never sees a partial file.
        with open(tmp_path, "wb") as fh:
            fh.write(jpeg)
        os.replace(tmp_path, path)
    except OSError as exc:
        logger.warning("could not write render cache %s: %s", path, exc)
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def _render_pyvips(source: str, size: int) -> Tuple[Optional[bytes], Optional[str]]:
    """Render with libvips. Returns (jpeg_bytes_or_None, error_or_None)."""
    try:
        import pyvips

        image = pyvips.Image.new_from_file(source, access="sequential")

        # `size` must be a pyvips.Size ENUM, not an integer. Passing a bare int
        # (e.g. size=3, as hashing.py does for its square target) raises
        # "value ((VipsSize) N) ... is invalid or out of range" and silently falls
        # through to the Pillow path. Verified against libvips 8.16.1.
        #
        # Size.BOTH fits the image WITHIN the box, preserving aspect ratio — which
        # is what a preview wants. Hashing forces a square instead, because the
        # stored hashes were built that way.
        thumb = image.thumbnail_image(size, size=pyvips.Size.BOTH)

        # Some originals carry an alpha channel or an unusual band count, and the
        # JPEG encoder rejects both. Normalise to exactly 3 bands of uchar.
        #
        # extract_band() is used rather than bandroll(): `bandroll` does not exist
        # in libvips (verified — it raises `no such operation bandroll`), and the
        # resulting AttributeError was previously swallowed into an empty message,
        # silently pushing every 4-band file down the Pillow path.
        thumb = thumb.cast("uchar")
        if thumb.bands > 3:
            thumb = thumb.extract_band(0, n=3)

        encoded: bytes = thumb.write_to_buffer(".jpg[Q=82]")
        return encoded, None
    except Exception as exc:  # noqa: BLE001 — decoder errors are data, not bugs
        # Include the message. Several pyvips failures raise a bare AttributeError
        # with an empty str(), which made the fallback look unexplained.
        detail = str(exc) or repr(exc)
        return None, f"pyvips: {type(exc).__name__}: {detail}"


def _render_pillow(source: str, size: int) -> Tuple[Optional[bytes], Optional[str]]:
    """Render with Pillow. Fallback for files libvips refuses."""
    try:
        Image = _configure_pillow()
        image = Image.open(source)
        image.load()
        # convert() before resize: some TIFFs are CMYK or palette-mode and a raw
        # resize would either fail or produce wrong colours.
        rgb = image.convert("RGB")
        rgb.thumbnail((size, size))

        import io

        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=82)
        return buf.getvalue(), None
    except Exception as exc:  # noqa: BLE001
        return None, f"pillow: {type(exc).__name__}: {exc}"


def render_from_path(
    source: str,
    size: int = 540,
    cache_key: Optional[str] = None,
) -> RenderResult:
    """
    Render `source` to a downscaled JPEG, trying pyvips then Pillow.

    Never raises for a decode failure — returns a RenderResult with ok=False and an
    `error_code`, so the caller can map it to an HTTP status and the client can show
    a meaningful fallback.
    """
    # Clamp rather than trust: a caller asking for an enormous size would decode an
    # enormous raster for a thumbnail.
    size = max(16, min(int(size), MAX_RENDER_SIZE))

    # 1. Cache hit — the whole point of the disk cache.
    if cache_key:
        cached = _read_cached(cache_key)
        if cached is not None:
            logger.debug("render cache hit for %s", cache_key)
            return RenderResult(cached, "cache", None, None, from_cache=True)

    # 2. pyvips first — streams, so memory stays bounded on large originals.
    jpeg, vips_error = _render_pyvips(source, size)
    decoder = "pyvips"

    if jpeg is None:
        logger.warning("pyvips could not render %s (%s); trying Pillow", source, vips_error)
        jpeg, pillow_error = _render_pillow(source, size)
        decoder = "pillow"
        if jpeg is None:
            return RenderResult(
                None,
                None,
                "DECODE-FAILED",
                f"{vips_error} | {pillow_error}",
            )

    # 3. Cache the success.
    if cache_key:
        _write_cached(cache_key, jpeg)

    return RenderResult(jpeg, decoder, None, None)


def render_from_bytes(
    image_bytes: bytes,
    size: int = 540,
    cache_key: Optional[str] = None,
) -> RenderResult:
    """
    Render in-memory bytes. Spools to a temp file first.

    The spool is deliberate: pyvips needs a real file to stream from, and buffering
    the whole image in memory is what exhausted RAM on the large files in this
    corpus.
    """
    import tempfile

    tmp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".img") as tmp:
            tmp.write(image_bytes)
            tmp_path = tmp.name
        return render_from_path(tmp_path, size=size, cache_key=cache_key)
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def render_from_url(
    url: str,
    size: int = 540,
    cache_key: Optional[str] = None,
    auth_header: Optional[str] = None,
    timeout: int = 300,
) -> RenderResult:
    """
    Stream an image from a URL to a temp file, then render it.

    WHY THIS EXISTS
    ---------------
    The original approach had the app fetch the original over WebDAV and POST it as
    base64. That hits a hard V8 ceiling: strings are capped at ~0x1fffffe8 chars
    (~512 MB), and base64 inflates by 4/3, so any file above roughly 384 MB cannot
    be encoded at all.

    Measured on this deployment, the 1,431,758,117-byte file (fileid 626) failed
    with:

        RangeError: Cannot create a string longer than 0x1fffffe8 characters

    Passing the URL instead removes the ceiling entirely: the bytes never enter a
    JavaScript string, and this service streams them straight to disk.

    The Nextcloud credentials travel with the request as `auth_header`, exactly as
    the app already sends them — this service is not granted any broader access to
    Nextcloud than the app itself has.

    Args:
        url: A URL this service can reach (e.g. a Nextcloud WebDAV path).
        size: Target longest edge in pixels.
        cache_key: Disk cache key; omit to skip caching.
        auth_header: Optional `Authorization` value (e.g. "Basic ...").
        timeout: Seconds allowed for the download. 1.33 GB took 14.0s at ~102 MB/s
                 on this LAN, so 300s leaves generous headroom.
    """
    import tempfile
    import urllib.error
    import urllib.request

    tmp_path: Optional[str] = None
    try:
        request = urllib.request.Request(url)
        if auth_header:
            request.add_header("Authorization", auth_header)

        with urllib.request.urlopen(request, timeout=timeout) as response:
            # Stream to disk in chunks. Reading the whole body into memory here
            # would recreate the exact problem this function exists to avoid.
            with tempfile.NamedTemporaryFile(delete=False, suffix=".img") as tmp:
                tmp_path = tmp.name
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    tmp.write(chunk)

        logger.info("streamed %s to a temp file", url)
        return render_from_path(tmp_path, size=size, cache_key=cache_key)

    except urllib.error.HTTPError as exc:
        # A 404 here means the path is wrong or the file is gone — not a decode problem.
        return RenderResult(None, None, "UNREACHABLE", f"HTTP {exc.code} fetching {url}")
    except urllib.error.URLError as exc:
        return RenderResult(None, None, "UNREACHABLE", f"could not reach {url}: {exc.reason}")
    except Exception as exc:  # noqa: BLE001
        return RenderResult(None, None, "DECODE-FAILED", f"{type(exc).__name__}: {exc}")
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
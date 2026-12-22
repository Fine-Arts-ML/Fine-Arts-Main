FROM python:3.11-slim

# Install system dependencies.
#
# libvips-tools is REQUIRED, not optional. The pyvips Python binding needs the
# libvips C library, and — critically — the format LOADERS live in libvips-tools.
#
#   Verified 2026-12-22: with only `libvips42` installed, `vips thumbnail` on a
#   genuine TIFF failed with "unable to call VipsForeignLoadMagick7File" because
#   libvips fell through to its ImageMagick fallback. With libvips-tools present
#   the same file loaded and hashed correctly.
#
# Pillow is kept as the FALLBACK decoder for files libvips refuses at the header
# level (e.g. the 237 MP JPEG-in-TIFF in this corpus). See hashing.py.
RUN apt-get update && apt-get install -y \
    build-essential \
    curl \
    libvips-tools \
    && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Rendered-preview cache. Mounted as a named volume by docker-compose so thumbnails
# survive restarts and rebuilds. Created here too, so the service still works when
# the volume is not mounted (e.g. a bare `docker run`).
RUN mkdir -p /app/render-cache

# Copy requirements first for better layer caching
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy hash_calc service code
COPY . /app/hash_calc

# Expose port
EXPOSE 8078

# Set environment variables
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONPATH=/app

# Run the service (using package module path for relative imports)
CMD ["uvicorn", "hash_calc.main:app", "--host", "0.0.0.0", "--port", "8078"]

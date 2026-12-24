# Build stage
# NOTE: node:24 — nuxt 3.13+ tooling (rollup-plugin-visualizer etc.) requires
# node >=22; node:20-alpine caused EBADENGINE + npm lockfile sync failures.
FROM node:24-alpine AS build

WORKDIR /app

# Copy package files for dependency installation
COPY package.json package-lock.json ./

# Install dependencies (with postinstall script for nuxt prepare)
RUN npm ci 2>&1

# Copy source code
COPY . .

# Build application
RUN npm run build 2>&1

# Production stage
FROM node:24-alpine AS production

WORKDIR /app

# Note: NODE_ENV is intentionally NOT set to 'production' at build time —
# the SESSION_SECRET guard in nuxt.config.ts runs at build and the image must
# not embed environment-specific config. The runtime container sets it below.

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nuxtjs

# Copy built application from build stage
COPY --from=build --chown=nuxtjs:nodejs /app/.output ./.output

# Writable directory for runtime state on the `app-data` volume:
#   - /app/data/sessions  — server sessions (nuxt-auth-utils). Was `./data/sessions`,
#                           i.e. INSIDE the container, so every session died with it
#                           and a restart logged every user out.
#   - /app/data/generator-jobs — generator job records.
#
# Owned by the runtime user, because a volume mounted over this path takes the
# image's ownership on first use — and the container runs as `nuxtjs` (uid 1001).
RUN mkdir -p /app/data/sessions /app/data/generator-jobs && \
    chown -R nuxtjs:nodejs /app/data

# Install curl for healthchecks
RUN apk add --no-cache curl

USER nuxtjs

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", ".output/server/index.mjs"]

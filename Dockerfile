# syntax=docker/dockerfile:1.7

# ==============================================================================
# Stage 1: Build Web Studio (dist/web) and Node CLI/Server bundles (dist/)
# ==============================================================================
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.node.json tsconfig.web.json vite.config.ts tsup.config.ts biome.json ./
COPY assets ./assets
COPY scripts ./scripts
COPY src ./src

RUN npm run build && npm run check:secrets

# ==============================================================================
# Stage 2: Production-only Node dependencies (no React/Vite/Tailwind/test deps)
# ==============================================================================
FROM node:22-slim AS prod-deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ==============================================================================
# Stage 3: Pre-install verified single-file Noto Sans SC (.otf) for Satori
# ==============================================================================
# Note: Debian's `fonts-noto-cjk` package ships `.ttc` font collections, which
# Satori cannot parse reliably. Instead, we fetch and SHA-256-verify the exact
# single `.otf` file pinned in `src/core/providers/image/fonts.ts` into the
# first auto-discovered system path (`/usr/share/fonts/opentype/noto/`).
# Pass `--build-arg INSTALL_CJK_FONT=false` for air-gapped builds and mount a
# local `.ttf`/`.otf` font via `OPEN_GEO_CJK_FONT_PATH`.
FROM node:22-slim AS cjk-font

ARG INSTALL_CJK_FONT=true
ARG NOTO_SANS_SC_URL="https://raw.githubusercontent.com/notofonts/noto-cjk/Sans2.004/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf"
ARG NOTO_SANS_SC_SHA256="2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b"

RUN mkdir -p /usr/share/fonts/opentype/noto && \
    if [ "${INSTALL_CJK_FONT}" = "true" ]; then \
      NOTO_SANS_SC_URL="${NOTO_SANS_SC_URL}" \
      NOTO_SANS_SC_SHA256="${NOTO_SANS_SC_SHA256}" \
      node --input-type=module -e ' \
        import { createHash } from "node:crypto"; \
        import { writeFileSync } from "node:fs"; \
        const url = process.env.NOTO_SANS_SC_URL; \
        const expected = process.env.NOTO_SANS_SC_SHA256.toLowerCase(); \
        const dest = "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf"; \
        const res = await fetch(url, { signal: AbortSignal.timeout(120_000) }); \
        if (!res.ok) { \
          throw new Error(`Failed to fetch Noto Sans SC font: HTTP ${res.status}`); \
        } \
        const buf = Buffer.from(await res.arrayBuffer()); \
        const actual = createHash("sha256").update(buf).digest("hex"); \
        if (actual !== expected) { \
          throw new Error(`Noto Sans SC SHA-256 mismatch: expected ${expected}, got ${actual}`); \
        } \
        writeFileSync(dest, buf, { mode: 0o644 }); \
      '; \
    fi

# ==============================================================================
# Stage 4: Minimal non-root Node 22 runtime image
# ==============================================================================
FROM node:22-slim AS runtime

WORKDIR /app

# Core runtime configuration
ENV NODE_ENV=production \
    OPEN_GEO_HOST=0.0.0.0 \
    OPEN_GEO_PORT=3000 \
    OPEN_GEO_HOME_DIR=/app/data \
    OPEN_GEO_DATA_DIR=/app/data

# Security guidance for non-localhost / reverse-proxy deployments:
# - Set OPEN_GEO_ALLOWED_HOSTS=geo.example.com,127.0.0.1 to enforce Host allowlisting
#   (keep 127.0.0.1 in the list so the container HEALTHCHECK continues to pass).
# - Set OPEN_GEO_CORS_ORIGINS=https://geo.example.com for custom browser origins.
# - Set OPEN_GEO_MODE=hosted and OPEN_GEO_ACCESS_TOKEN=<secret> for shared deployments
#   (disables writing config.json and requires Bearer auth on /api/* except /api/health).
# - Set OPEN_GEO_CJK_FONT_PATH=/path/to/font.otf to override the bundled Noto Sans SC font.

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/assets ./assets
COPY --chown=node:node skills ./skills
COPY --chown=node:node LICENSE ./LICENSE
COPY --from=cjk-font /usr/share/fonts/opentype/noto /usr/share/fonts/opentype/noto

RUN mkdir -p /app/data && chown -R node:node /app/data

VOLUME ["/app/data"]

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.OPEN_GEO_PORT || '3000') + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/server/node.js"]

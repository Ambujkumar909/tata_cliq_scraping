# ── PriceLens API ─────────────────────────────────────────────
# Debian slim, not Alpine: the garment-identity models run on onnxruntime,
# which ships glibc builds only — on musl the ditto check cannot load.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# The models run on the processor; skip the graphics-card libraries.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

# The two garment-identity models (~52 MB: SegFormer clothes parser + DINOv2
# small, both 8-bit) are fetched HERE, at build time, so the running server
# never downloads anything. --build-arg WITH_MODELS=false skips them; the ditto
# check then reports 'unchecked' and matching falls back to text + image.
ARG WITH_MODELS=true
ENV MODEL_DIR=/app/models
COPY src ./src
COPY scripts ./scripts
RUN mkdir -p /app/models && if [ "$WITH_MODELS" = "true" ]; then node scripts/fetch-models.mjs; fi

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
# The PDF export needs a font carrying the rupee sign. PDF's built-in Helvetica
# has no glyph for U+20B9 and prints a blank box, which on a pricing document
# is worse than no export at all. Noto Sans carries it; the exporter falls back
# to "Rs." if this package is ever absent.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core \
 && rm -rf /var/lib/apt/lists/*

# ── Optional: browser for Ajio's PDP tier ─────────────────────
# Ajio's product-detail API only answers requests originating inside a real
# page context (see src/sources/ajio-session.mjs), and headless Chrome is
# refused outright — so the browser must run HEADED against a virtual display.
# Off by default: these packages add ~400MB, and the stack is fully functional
# without them (Ajio specs simply render "not available").
#
#   docker compose build --build-arg WITH_BROWSER=true api
ARG WITH_BROWSER=false
RUN if [ "$WITH_BROWSER" = "true" ]; then \
      apt-get update && apt-get install -y --no-install-recommends chromium xvfb xauth dbus fonts-freefont-ttf \
      && rm -rf /var/lib/apt/lists/*; \
    fi
ENV CHROME_PATH=/usr/bin/chromium

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/models ./models
ENV MODEL_DIR=/app/models
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY docker-entrypoint.sh ./
# Ship any pre-ingested data if present (catalog + comparisons)
COPY data ./data
RUN chmod +x docker-entrypoint.sh && mkdir -p /app/cache && chown -R node:node /app/cache /app/data
# Never root. The server writes only to /app/cache (volume) and /app/data.
USER node
EXPOSE 4010
# Healthcheck hits /api/health
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
  CMD node -e "require('http').get('http://localhost:'+(process.env.PORT||4010)+'/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "src/server.mjs"]

# ── Stage 1: Build native modules ──────────────────────────────────────────────
FROM node:24-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ git \
    && rm -rf /var/lib/apt/lists/*

# El bot usa el Chromium del sistema (bot_config.json → chrome_path), no el que
# baja puppeteer. Saltar la descarga ahorra tiempo y deja sin ejecutar el código
# de @puppeteer/browsers que la hace (extract-zip, con avisos sin arreglo en la 2.x).
ENV PUPPETEER_SKIP_DOWNLOAD=true

# Se instala exactamente lo que dice el lock: así lo que revisa Dependabot en
# git es lo mismo que corre. Antes se instalaba sin él y el lock se quedaba viejo.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ── Stage 2: Runtime ───────────────────────────────────────────────────────────
FROM node:24-bookworm-slim

RUN chmod 755 /root

# ffmpeg: las respuestas con voz salen como nota de voz de WhatsApp (Ogg Opus),
# ver src/bot/respuesta_voz.js.

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium fonts-ipafont-gothic fonts-wqy-zenhei fonts-thai-tlwg \
    fonts-kacst fonts-freefont-ttf libxss1 dbus procps curl \
    ffmpeg \
    python3 python3-pip \
    && pip3 install --break-system-packages mcp \
    && rm -rf /var/lib/apt/lists/*

ENV TZ=America/Hermosillo
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

RUN useradd -u 1001 -m appuser && \
    mkdir -p /data/session/changelogs /app/logs /app/temp && \
    chown -R appuser:appuser /data /app

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY . .

RUN chown -R appuser:appuser /app

USER appuser

EXPOSE 3003

HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
    CMD curl -f http://localhost:3003/health || exit 1

CMD ["node", "src/bot/index.js"]

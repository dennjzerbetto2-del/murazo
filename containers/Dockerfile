# syntax=docker/dockerfile:1

# --- Dipendenze ---
FROM node:24-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
RUN corepack enable
COPY package.json yarn.lock ./
RUN corepack yarn install --frozen-lockfile

# --- Build ---
FROM node:24-alpine AS builder
WORKDIR /app
RUN apk add --no-cache libc6-compat
RUN corepack enable
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Rimuove l'eventuale cartella `data` finita nel trace (database e upload locali
# non devono entrare nell'immagine): il volume viene creato a runtime.
RUN corepack yarn build && rm -rf .next/standalone/data

# --- Runtime ---
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    MURAZO_DB=/app/data/murazo.db \
    MURAZO_UPLOADS_DIR=/app/data/uploads

# Output standalone di Next.js: contiene solo server, dipendenze tracciate e moduli necessari.
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

# Volume per database SQLite e upload legacy (le immagini nuove stanno nel database).
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
VOLUME ["/app/data"]

USER node
EXPOSE 3000

CMD ["node", "server.js"]

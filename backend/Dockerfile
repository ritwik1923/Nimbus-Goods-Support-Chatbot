# Spur chat backend — Express + Prisma (SQLite on a Fly volume).
FROM node:20-slim

WORKDIR /app

# OpenSSL is required by Prisma's query engine at runtime.
RUN apt-get update -y && apt-get install -y openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install all deps (incl. dev) — needed to compile TS, run the Prisma CLI, and
# generate the client. Copied first for better layer caching.
COPY package*.json ./
RUN npm ci --include=dev

COPY . .
RUN npx prisma generate \
    && npm run build \
    && chmod +x docker-entrypoint.sh

ENV NODE_ENV=production
EXPOSE 3001

# Entry point applies migrations + seeds against the mounted volume, then starts.
ENTRYPOINT ["./docker-entrypoint.sh"]

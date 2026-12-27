#!/usr/bin/env sh
set -eu

mkdir -p /app/data/uploads /app/sandboxes /app/deployments

echo "[entrypoint] Syncing SQLite schema via Prisma..."
prisma db push --skip-generate --schema=/app/apps/server/prisma/schema.prisma

echo "[entrypoint] Starting atoms-demo server..."
exec node /app/apps/server/dist/index.js

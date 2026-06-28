#!/bin/sh
# Runs on every container start. The SQLite DB lives on the mounted Fly volume
# (/data), so migrations must run here (release-command machines have no volume).
# Both steps are idempotent: migrate deploy applies only pending migrations and
# the seed upserts.
set -e

echo "› Applying database migrations…"
npx prisma migrate deploy

echo "› Seeding knowledge base…"
node dist/prisma/seed.js

echo "› Starting server…"
exec node dist/src/index.js

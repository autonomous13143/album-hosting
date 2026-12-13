#!/usr/bin/env bash
set -euo pipefail

# Ubuntu 24.04 VPS Bootstrap for Album Hosting (PostgreSQL + Redis + PM2 + Caddy + R2)
sudo apt-get update
sudo apt-get install -y ffmpeg docker.io docker-compose-v2 caddy curl git

# Install Node.js 22 LTS + PM2
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo npm install -g pm2 tsx

# Start PostgreSQL & Redis containers
docker compose -f deploy/docker-compose.prod.yml up -d

# Install dependencies, push Postgres Drizzle schema, and build Next.js
npm ci
npx drizzle-kit push --force
npm run build

# Start web cluster (4 instances) + BullMQ media worker
pm2 start npm --name "album-web" -i max -- start
pm2 start "npx tsx src/workers/media-worker.ts" --name "album-worker"
pm2 save
pm2 startup

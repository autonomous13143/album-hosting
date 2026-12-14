# Album Hosting

High-concurrency adult media publishing & discovery platform built with **Next.js 16 (App Router + Turbopack)**, **PostgreSQL 16**, **Redis 7**, **Cloudflare R2**, and **BullMQ** — ready for production deployment on an Ubuntu VPS + Cloudflare CDN.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend / SSR** | Next.js 16.5, React 19, Tailwind CSS v4, Lucide Icons | Production frosted-glass UI, SSR SEO pages, virtualized `/reels` feed, fullscreen Lightbox (pinch/wheel/double-tap zoom & pan) |
| **Database** | PostgreSQL 16 + Drizzle ORM (`pg` Pool) | Multi-writer relational store (`src/db/schema.pg.ts`) with automatic DDL bootstrap & SQLite (`local.db`) fallback for zero-setup dev/tests |
| **Cache, Locks & Rate Limits** | Redis 7 (`ioredis`) | Atomic Lua rate limiting, O(1) Sorted-Set presence (`/api/presence`), atomic view buffering (`RENAME`), distributed scheduler lock |
| **Object Storage & CDN** | Cloudflare R2 (`@aws-sdk/client-s3`) | Direct-to-R2 presigned `PUT` uploads (`200 MB` video / `5 MB` image) + `$0`-egress Cloudflare CDN streaming |
| **Workers & Media Processing** | BullMQ + FFmpeg + Sharp | Resumable chunked uploads, metadata stripping (JPG/PNG/WebP/AVIF/GIF + MP4/MOV/MKV/WebM `+faststart`), video keyframe `dHash` |
| **Security & Anti-Abuse** | `jose` JWT, `bcryptjs`, `ipaddr.js`, `undici`, `archiver` | SSRF connect-time IP pinning, RBAC (`anonymous`/`user`/`moderator`/`admin`), progressive PIN lockout, streaming ZIP downloads |
| **Reverse Proxy** | Caddy / Nginx + PM2 | TLS termination, compression, multi-core Node cluster |

---

## Key Features

- **Network-Resilient Chunked Uploads (`/upload`)**:
  - Sequential 2 MB chunked protocol (`/api/upload/init`, `/api/upload/chunk`, `/api/upload/finalize`) with IP-independent HMAC tokens, automatic `online`/`offline` pause/resume + `sessionStorage` recovery across Wi-Fi/cellular switches, and per-item manual retry.
  - Preset tags (`exclusive`, `verified`, `amateur`, `hd`, none auto-selected) plus custom tags, numeric Hours/Minutes auto-delete timer (`5m–24h`) that moves expired albums to the Recycle Bin on schedule (`src/lib/scheduler.ts`), and 2-minute staging buffer.
- **Private Album Security**:
  - 4–12 digit numeric PINs (`bcryptjs` hashed) with progressive per-user/IP lockout (`5` failures -> `10m` lock, `+3` -> `30m`, `+3` -> `30m` repeatedly).
- **2-Layer Takedown Fingerprinting (90-Day Auto-Expiry)**:
  - **Layer 1**: Instant SHA-256 preflight (`/api/upload/preflight`) + canonical external URL hash check.
  - **Layer 2**: Perceptual `dHash` (`sharp` for images, `ffmpeg` 3-keyframe for videos) to catch cropped/resized/re-encoded re-uploads.
  - Manifests are stored strictly outside `uploads/` in `dmca-hashes/` and expire after 90 days; admins can inspect or unblock hashes in `/admin`.
- **Moderation, Reports & DMCA Portal**:
  - Classified Recycle Bin (Albums & Reports), severity-sorted moderation queue, two-way DMCA ticket chat, automated ref-count-safe file purge + cache invalidation, and § 2257 CSV export.
- **SEO & Scraper Protection**:
  - Dynamic `sitemap.xml` (with Image/Video extensions and `--shortId` canonical URLs), `robots.txt`, and referer/bot-UA guards on full-resolution media.

---

## Run Locally (Zero-Setup Dev & Tests)

When `DATABASE_URL` / `REDIS_URL` are not set to Postgres/Redis, the app uses SQLite (`file:./local.db`) and an in-memory fallback automatically:

```bash
npm install
cp env.example .env    # Set a strong JWT_SECRET
npm run dev            # http://localhost:3000
npm test               # Vitest suite (14 files, 105 tests)
npm run lint           # ESLint
npm run build          # Production build
```

---

## Production Deployment (Ubuntu 24.04 VPS + PostgreSQL + Redis + Cloudflare R2)

1. **Configure `.env`** from `env.example`:
   ```env
   NEXT_PUBLIC_SITE_URL=https://yourdomain.com
   JWT_SECRET=<48-byte-random-hex>
   DATABASE_URL=postgresql://app:<strong-password>@127.0.0.1:5432/album_hosting
   REDIS_URL=redis://127.0.0.1:6379
   TRUSTED_PROXY_HOPS=1   # Set 2 if behind Cloudflare + Caddy/Nginx
   ```
   Optional R2 variables (`R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_CDN_URL`) enable direct-to-R2 uploads and CDN delivery.

2. **Bootstrap on Ubuntu**:
   ```bash
   bash deploy/setup-ubuntu.sh
   ```
   Installs `ffmpeg`, Docker, Caddy, Node.js 22, and PM2, starts PostgreSQL 16 + Redis 7 via `deploy/docker-compose.prod.yml`, pushes the Drizzle Postgres schema (`src/db/schema.pg.ts`), builds Next.js, and starts the PM2 web cluster + BullMQ media worker.

3. **Reverse Proxy**:
   - **Caddy**: Use `deploy/Caddyfile` with `SITE_DOMAIN=https://yourdomain.com`.
   - **Nginx**: Set `client_max_body_size 210m; proxy_request_buffering off;` and optionally `NGINX_ACCEL_PREFIX` for `X-Accel-Redirect` kernel `sendfile()`.

4. **Maintenance Scripts**:
   - `node scripts/purge-orphans.mjs` (`--delete` to remove stale unattached files/rows).
   - `node scripts/sync-pg-sqlite.mjs` (syncs SQLite and PostgreSQL safely while honoring deleted tombstones).

# Album Hosting

High-concurrency media publishing & discovery platform built with **Next.js 16 (App Router + Turbopack)**, **PostgreSQL**, **Redis**, **Cloudflare R2**, and **BullMQ** — designed to scale on an Ubuntu VPS + Cloudflare CDN.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend / SSR** | Next.js 16.5, React 19, Tailwind CSS v4, Lucide Icons | SSR SEO pages, Beta Glassmorphism UI (`UI BETA` toggle), virtualized `/reels` feed, full-viewport Lightbox zoom/pan |
| **Database** | PostgreSQL 16 + Drizzle ORM (`pg` Pool) | Production multi-writer relational store (`src/db/schema.pg.ts`) with SQLite (`@libsql/client`) zero-setup fallback for local dev/tests |
| **Cache & Real-Time** | Redis 7 (`ioredis`) | O(1) Sorted-Set presence (`/api/presence`), buffered view counters (`HINCRBY`), site-settings cache |
| **Object Storage & CDN** | Cloudflare R2 (`@aws-sdk/client-s3`) | Direct-to-R2 presigned `PUT` uploads (`200 MB` video / `5 MB` image) + `$0`-egress Cloudflare CDN streaming |
| **Background Worker** | BullMQ + FFmpeg + Sharp | Async staging scans, video keyframe extraction, perceptual hashing (`dHash`), and R2 purge jobs (`src/workers/media-worker.ts`) |
| **Security & Anti-Abuse** | `jose` JWT, `bcryptjs`, `ipaddr.js`, `undici`, `archiver` | SSRF connect-time IP pinning, RBAC (`anonymous`/`user`/`moderator`/`admin`), streaming ZIP downloads, 90-day takedown fingerprinting |
| **Reverse Proxy** | Caddy / Nginx + PM2 | TLS termination, zstd/gzip compression, multi-core Node cluster |

---

## Key Features

- **Discovery, Albums & Reels**: Public/unlisted/PIN-locked albums, 24h self-destruct timer, 2-minute staging buffer, virtualized vertical video `/reels`, and Googlebot SEO (`sitemap.xml` with Image/Video extensions + `--shortId` canonical slugs).
- **2-Layer Takedown Content Fingerprinting (90-Day Auto-Expiry)**:
  - **Layer 1 (Instant)**: Browser `crypto.subtle` SHA-256 preflight (`/api/upload/preflight`) + canonical external URL hash check blocks exact re-uploads before bytes leave the client.
  - **Layer 2 (Perceptual)**: `sharp` 64-bit `dHash` for images and `ffmpeg` 3-keyframe `dHash` for videos catches cropped, resized, or re-encoded re-uploads.
  - **90-Day Retention & Admin Control**: All takedown hashes (DMCA & Policy) strictly expire after **90 days** (no permanent blocks), store lightweight manifests in `dmca-hashes/`, and can be reviewed/unblocked in 1 click from `/admin` → **90d Hashes**.
- **Moderation, Reports & DMCA Portal**: Severity-sorted reports, two-way DMCA ticket messaging, automated file purge + cache invalidation, and `Action Taken` status states.
- **Beta Glassmorphism UI**: Frosted glass surfaces (`beta-glass`), ambient aurora mesh, spring-animated sliding taskbar controls on desktop & mobile/tablet, and glassy hover/jump micro-interactions.

---

## Run Locally (Zero-Setup Dev & Tests)

Local development uses SQLite (`file:./local.db`) and an in-memory Redis fallback automatically when `DATABASE_URL` / `REDIS_URL` are not set to Postgres/Redis:

```bash
npm install
cp env.example .env    # Set JWT_SECRET
npm run dev            # http://localhost:3000
npm test               # Vitest (75 tests)
npm run lint           # ESLint
npm run build          # Production TypeScript + Next.js build
```

---

## Production Deployment (Ubuntu 24.04 VPS + PostgreSQL + Redis + Cloudflare R2)

1. **Provision `.env`** from `env.example`:
   - `NEXT_PUBLIC_SITE_URL=https://yourdomain.com`
   - `JWT_SECRET=<48-byte random hex>`
   - `DATABASE_URL=postgresql://app:<password>@127.0.0.1:5432/album_hosting`
   - `REDIS_URL=redis://127.0.0.1:6379`
   - `TRUSTED_PROXY_HOPS=1` (behind Caddy/Nginx; `2` if behind Cloudflare + Caddy)
   - `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_CDN_URL`
2. **Run the automated Ubuntu bootstrap script**:
   ```bash
   bash deploy/setup-ubuntu.sh
   ```
   This installs `ffmpeg`, Docker, Caddy, Node.js 22, and PM2, starts PostgreSQL 16 + Redis 7 via `deploy/docker-compose.prod.yml`, pushes the Drizzle Postgres schema (`src/db/schema.pg.ts`), builds Next.js, and launches both the PM2 web cluster (`album-web`) and the BullMQ worker (`album-worker`).
3. **Configure Caddy** using `deploy/Caddyfile` (`SITE_DOMAIN=https://yourdomain.com`) or Nginx (`client_max_body_size 210m; proxy_request_buffering off;`).
4. **Scheduled Maintenance**: Run `node scripts/purge-orphans.mjs --delete` daily via cron to remove unattached uploads older than 24h.

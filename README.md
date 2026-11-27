# site-personal

Next.js 16 + SQLite (libSQL/Drizzle) media-sharing site.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # vitest
```

## Deploying (VPS / any host with a persistent disk)

This app stores uploads on local disk and uses SQLite/libSQL. Local SQLite deployments
need a persistent disk and do not work on serverless/ephemeral hosts (Vercel, Netlify,
most PaaS free tiers) because uploaded media needs persistent storage. Hosted Turso/libSQL
can be configured with `DATABASE_URL=libsql://...` and `TURSO_AUTH_TOKEN`; uploads still
need a persistent shared disk or a future object-storage backend.

1. Copy `env.example` to `.env.production` and fill it in. `JWT_SECRET` is mandatory
   (needed at `next build` time too).
2. Put `UPLOAD_DIR` and, for local SQLite, the DB file on a persistent volume and back them up.
3. Run behind a TLS reverse proxy (nginx/Caddy) and set `TRUSTED_PROXY_HOPS=1`.
4. `npm run build && npm start` (use a process manager: systemd / pm2).
5. Create your admin account (there are no seeded demo accounts). Remove any
   `admin`/`moderator`/`creator` demo users left over from development.
6. Install FFmpeg on the host (or set `FFMPEG_PATH`) to generate compact album covers and video posters.
7. Schedule `node scripts/purge-orphans.mjs --delete` daily after reviewing a dry run. It deletes unattached uploads older than 24 hours and files no longer referenced by the database.

### nginx notes

```nginx
client_max_body_size 210m;   # uploads up to 200 MB
proxy_request_buffering off; # don't buffer large uploads to disk twice
proxy_set_header X-Forwarded-For $remote_addr;  # overwrite, don't append client-supplied values
```

### Known limitations

- Rate limiting and PIN lockout are in-memory: they reset on restart and are per-process
  (run a single instance, or move them to Redis).
- Videos are served as uploaded without transcoding. FFmpeg generates a compact cover frame when available; playback compatibility still depends on the uploaded format.
- Live broadcasting is not implemented. The media endpoint supports byte-range playback for uploaded files.
- Media access is checked per request against the database (status, private PIN cookie).
- JPEG and PNG metadata have selected fields stripped. Other image formats and videos may retain metadata.
- Database initialization applies legacy schema updates once per server process; back up the database before deployments that change its schema.

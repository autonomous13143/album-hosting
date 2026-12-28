import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';

const DATABASE_URL = process.env.DATABASE_URL || '';
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));
const EMBED_SERVICE_URL = (process.env.EMBED_SERVICE_URL || 'http://127.0.0.1:8081').replace(/\/+$/, '');
const BATCH_SIZE = Math.max(1, Number(process.env.BACKFILL_BATCH) || 100);
const SKIP_FILE = path.resolve(process.env.BACKFILL_SKIP_FILE || path.join(process.cwd(), '.backfill-skipped.json'));
const EMBED_DIM = 768;

function loadSkippedIds() {
  try {
    const raw = fs.readFileSync(SKIP_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveSkippedIds(skipSet) {
  try {
    fs.writeFileSync(SKIP_FILE, JSON.stringify([...skipSet], null, 2), 'utf8');
  } catch {
    // ignore read-only FS errors
  }
}

if (!DATABASE_URL.startsWith('postgres://') && !DATABASE_URL.startsWith('postgresql://')) {
  console.error('ERROR: DATABASE_URL must point to PostgreSQL with pgvector enabled.');
  process.exit(1);
}

async function readAssetBytes(filePath, posterPath, mediaType) {
  const candidate = posterPath || (mediaType === 'image' ? filePath : null);
  if (!candidate) return null;

  if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
    const res = await fetch(candidate, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return { buffer: buf, mimeType: res.headers.get('content-type') || 'image/jpeg' };
  }

  const diskPath = path.join(UPLOAD_DIR, path.basename(candidate));
  if (!fs.existsSync(diskPath)) return null;
  const buf = await fs.promises.readFile(diskPath);
  return { buffer: buf, mimeType: 'image/jpeg' };
}

async function embedBytes(buffer, mimeType) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), 'thumb.jpg');
  const res = await fetch(`${EMBED_SERVICE_URL}/embed`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`embed-service returned ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.embedding) || data.embedding.length !== EMBED_DIM) {
    throw new Error('Unexpected embedding dimension');
  }
  return data;
}

async function main() {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();

  try {
    await client.query(`CREATE EXTENSION IF NOT EXISTS vector`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS media_embeddings (
        media_asset_id TEXT PRIMARY KEY REFERENCES media_assets(id) ON DELETE CASCADE,
        album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
        model TEXT NOT NULL,
        embedding halfvec(${EMBED_DIM}) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_media_embeddings_hnsw
      ON media_embeddings USING hnsw (embedding halfvec_cosine_ops)
    `);

    const skipSet = loadSkippedIds();
    const skipList = [...skipSet];
    const missing = await client.query(
      `
        SELECT m.id, m.album_id, m.media_type, m.file_path, m.poster_path
        FROM media_assets m
        LEFT JOIN media_embeddings e ON e.media_asset_id = m.id
        WHERE e.media_asset_id IS NULL
          AND m.album_id IS NOT NULL
          AND (m.poster_path IS NOT NULL OR m.media_type = 'image')
          ${skipList.length > 0 ? 'AND NOT (m.id = ANY($2::text[]))' : ''}
        ORDER BY m.created_at DESC
        LIMIT $1
      `,
      skipList.length > 0 ? [BATCH_SIZE, skipList] : [BATCH_SIZE]
    );

    console.log(`Found ${missing.rows.length} unindexed media item(s) in this batch (skipping ${skipSet.size} known-failed IDs).`);
    let ok = 0;
    let skipped = 0;

    for (const row of missing.rows) {
      try {
        const asset = await readAssetBytes(row.file_path, row.poster_path, row.media_type);
        if (!asset) {
          skipped++;
          skipSet.add(row.id);
          continue;
        }
        const { embedding, model } = await embedBytes(asset.buffer, asset.mimeType);
        const literal = `[${embedding.map((n) => Number(n).toFixed(6)).join(',')}]`;
        await client.query(
          `
            INSERT INTO media_embeddings (media_asset_id, album_id, model, embedding, created_at)
            VALUES ($1, $2, $3, $4::halfvec, NOW())
            ON CONFLICT (media_asset_id) DO NOTHING
          `,
          [row.id, row.album_id, model, literal]
        );
        ok++;
      } catch (err) {
        skipped++;
        skipSet.add(row.id);
        console.warn(`Skipped ${row.id}:`, err.message);
      }
    }

    if (skipped > 0) saveSkippedIds(skipSet);
    console.log(`Backfill complete: ${ok} indexed, ${skipped} skipped.`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});

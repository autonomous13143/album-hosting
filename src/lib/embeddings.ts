import { isPostgresDb, pgPool, ensureDbInitialized } from '@/db';

export const EMBED_MODEL_NAME = process.env.EMBED_MODEL_NAME || 'siglip-base-patch16-224';
export const EMBED_DIM = 768;
const EMBED_SERVICE_URL = (process.env.EMBED_SERVICE_URL || 'http://127.0.0.1:8081').replace(/\/+$/, '');
const EMBED_TIMEOUT_MS = 3_500;
const CB_FAILURE_THRESHOLD = 3;
const CB_OPEN_MS = 20_000;

// Simple in-process circuit breaker so an overloaded/offline embed-service never stalls Next.js
let consecutiveFailures = 0;
let circuitOpenUntil = 0;
let embeddingsSchemaPromise: Promise<boolean> | null = null;

export function isEmbedCircuitOpen(): boolean {
  return Date.now() < circuitOpenUntil;
}

function recordEmbedSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function recordEmbedFailure() {
  consecutiveFailures += 1;
  if (consecutiveFailures >= CB_FAILURE_THRESHOLD) {
    circuitOpenUntil = Date.now() + CB_OPEN_MS;
  }
}

export function formatVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n.toFixed(6) : '0')).join(',')}]`;
}

export async function ensureEmbeddingsSchema(): Promise<boolean> {
  if (!isPostgresDb || !pgPool) return false;
  if (embeddingsSchemaPromise) return embeddingsSchemaPromise;

  embeddingsSchemaPromise = (async () => {
    try {
      await ensureDbInitialized();
      const client = await pgPool.connect();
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
          CREATE INDEX IF NOT EXISTS idx_media_embeddings_album ON media_embeddings(album_id)
        `);
        await client.query(`
          CREATE INDEX IF NOT EXISTS idx_media_embeddings_hnsw
          ON media_embeddings USING hnsw (embedding halfvec_cosine_ops)
        `);
        return true;
      } finally {
        client.release();
      }
    } catch {
      embeddingsSchemaPromise = null;
      return false;
    }
  })();

  return embeddingsSchemaPromise;
}

export async function fetchImageEmbedding(
  buffer: Buffer,
  mimeType: string,
  fileName = 'query.jpg'
): Promise<{ embedding: number[]; model: string }> {
  if (isEmbedCircuitOpen()) {
    throw new Error('EMBED_CIRCUIT_OPEN');
  }

  try {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType || 'image/jpeg' }), fileName);

    const res = await fetch(`${EMBED_SERVICE_URL}/embed`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
    });

    if (!res.ok) {
      recordEmbedFailure();
      throw new Error(`EMBED_HTTP_${res.status}`);
    }

    const data = (await res.json()) as { embedding?: unknown; model?: string; dim?: number };
    if (!Array.isArray(data.embedding) || data.embedding.length !== EMBED_DIM) {
      recordEmbedFailure();
      throw new Error('EMBED_INVALID_RESPONSE');
    }

    recordEmbedSuccess();
    return {
      embedding: data.embedding.map((v) => Number(v)),
      model: typeof data.model === 'string' ? data.model : EMBED_MODEL_NAME,
    };
  } catch (err) {
    if (!(err instanceof Error && err.message.startsWith('EMBED_HTTP_'))) {
      recordEmbedFailure();
    }
    throw err;
  }
}

export interface VisualSearchResult {
  mediaAssetId: string;
  albumId: string;
  albumSlug: string;
  albumTitle: string;
  mediaType: 'image' | 'video';
  sourceType: 'upload' | 'embed' | 'external_image';
  previewUrl: string | null;
  similarity: number;
  status: string;
  visibility: string;
  isProtected: boolean;
  isDeleted: boolean;
}

export async function searchSimilarByVector(
  vector: number[],
  options: {
    isAdminViewer: boolean;
    limit?: number;
    minSimilarity?: number;
    mediaType?: 'all' | 'image' | 'video';
    excludeMediaAssetId?: string | null;
  }
): Promise<VisualSearchResult[]> {
  if (!isPostgresDb || !pgPool) return [];
  const ready = await ensureEmbeddingsSchema();
  if (!ready) return [];

  const limit = Math.min(Math.max(1, options.limit ?? 36), 60);
  const minSimilarity = Math.max(0, Math.min(99, options.minSimilarity ?? 0));
  const vecLiteral = formatVectorLiteral(vector);
  const params: Array<string | number> = [vecLiteral, limit];

  let excludeClause = '';
  if (options.excludeMediaAssetId) {
    params.push(options.excludeMediaAssetId);
    excludeClause = `AND m.id <> $${params.length}`;
  }

  let mediaTypeClause = '';
  if (options.mediaType === 'image' || options.mediaType === 'video') {
    params.push(options.mediaType);
    mediaTypeClause = `AND m.media_type = $${params.length}`;
  }

  let similarityClause = '';
  if (minSimilarity > 0) {
    const maxDistance = Math.max(0, 1 - minSimilarity / 100);
    params.push(maxDistance);
    similarityClause = `AND (e.embedding <=> $1::halfvec) <= $${params.length}`;
  }

  // Strict RBAC enforced inside the vector query:
  // - Admins search the entire DB (active, restricted, deleted/Recycle Bin, unlisted, PIN)
  // - Everyone else (guests, users, moderators) sees ONLY public, approved, non-PIN, non-deleted items
  const rbacClause = options.isAdminViewer
    ? ''
    : `
      AND a.deleted_at IS NULL
      AND a.status = 'approved'
      AND a.visibility = 'public'
      AND a.pin_hash IS NULL
      AND (a.auto_delete_at IS NULL OR a.auto_delete_at > NOW())
      AND (p.status IS NULL OR p.status NOT IN ('restricted', 'rejected'))
    `;

  const res = await pgPool.query<{
    media_asset_id: string;
    album_id: string;
    album_slug: string;
    album_title: string;
    media_type: 'image' | 'video';
    source_type: 'upload' | 'embed' | 'external_image';
    file_path: string;
    poster_path: string | null;
    status: string;
    visibility: string;
    is_protected: boolean;
    is_deleted: boolean;
    distance: number;
  }>(
    `
      SELECT
        m.id AS media_asset_id,
        a.id AS album_id,
        a.slug AS album_slug,
        a.title AS album_title,
        m.media_type,
        m.source_type,
        m.file_path,
        m.poster_path,
        a.status,
        a.visibility,
        (a.pin_hash IS NOT NULL) AS is_protected,
        (a.deleted_at IS NOT NULL) AS is_deleted,
        (e.embedding <=> $1::halfvec) AS distance
      FROM media_embeddings e
      INNER JOIN media_assets m ON m.id = e.media_asset_id
      INNER JOIN albums a ON a.id = e.album_id
      LEFT JOIN posts p ON p.id = m.post_id
      WHERE 1 = 1
        ${rbacClause}
        ${mediaTypeClause}
        ${similarityClause}
        ${excludeClause}
      ORDER BY e.embedding <=> $1::halfvec ASC
      LIMIT $2
    `,
    params
  );

  return res.rows.map((row) => ({
    mediaAssetId: row.media_asset_id,
    albumId: row.album_id,
    albumSlug: row.album_slug,
    albumTitle: row.album_title,
    mediaType: row.media_type,
    sourceType: row.source_type,
    previewUrl: row.poster_path || (row.media_type === 'image' ? row.file_path : null),
    similarity: Math.max(0, Math.min(100, Math.round((1 - Number(row.distance)) * 100))),
    status: row.status,
    visibility: row.visibility,
    isProtected: Boolean(row.is_protected),
    isDeleted: Boolean(row.is_deleted),
  }));
}

export async function getStoredVectorByMediaId(
  mediaAssetId: string,
  options?: { isAdminViewer?: boolean }
): Promise<number[] | null> {
  if (!isPostgresDb || !pgPool) return null;
  const ready = await ensureEmbeddingsSchema();
  if (!ready) return null;

  const rbacClause = options?.isAdminViewer
    ? ''
    : `
      AND a.deleted_at IS NULL
      AND a.status = 'approved'
      AND a.visibility = 'public'
      AND a.pin_hash IS NULL
      AND (a.auto_delete_at IS NULL OR a.auto_delete_at > NOW())
      AND (p.status IS NULL OR p.status NOT IN ('restricted', 'rejected'))
    `;

  const res = await pgPool.query<{ vec: string }>(
    `
      SELECT e.embedding::text AS vec
      FROM media_embeddings e
      INNER JOIN media_assets m ON m.id = e.media_asset_id
      INNER JOIN albums a ON a.id = e.album_id
      LEFT JOIN posts p ON p.id = m.post_id
      WHERE e.media_asset_id = $1
        ${rbacClause}
      LIMIT 1
    `,
    [mediaAssetId]
  );
  const raw = res.rows[0]?.vec;
  if (!raw) return null;
  const parsed = raw
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((v) => Number(v.trim()));
  return parsed.length === EMBED_DIM && parsed.every(Number.isFinite) ? parsed : null;
}

export async function upsertMediaEmbedding(
  mediaAssetId: string,
  albumId: string,
  vector: number[],
  model = EMBED_MODEL_NAME
): Promise<boolean> {
  if (!isPostgresDb || !pgPool) return false;
  const ready = await ensureEmbeddingsSchema();
  if (!ready) return false;

  await pgPool.query(
    `
      INSERT INTO media_embeddings (media_asset_id, album_id, model, embedding, created_at)
      VALUES ($1, $2, $3, $4::halfvec, NOW())
      ON CONFLICT (media_asset_id) DO UPDATE
        SET model = EXCLUDED.model,
            embedding = EXCLUDED.embedding,
            created_at = NOW()
    `,
    [mediaAssetId, albumId, model, formatVectorLiteral(vector)]
  );
  return true;
}

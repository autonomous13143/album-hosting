import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { isPostgresDb } from '@/db';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getRedis } from '@/lib/redis';
import { MAX_IMAGE_SIZE, sniffMime } from '@/lib/storage';
import {
  EMBED_MODEL_NAME,
  ensureEmbeddingsSchema,
  fetchImageEmbedding,
  getStoredVectorByMediaId,
  isEmbedCircuitOpen,
  searchSimilarByVector,
  type VisualSearchResult,
} from '@/lib/embeddings';

export const dynamic = 'force-dynamic';

const ALLOWED_QUERY_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

export async function GET() {
  if (!isPostgresDb) {
    return NextResponse.json({
      available: false,
      reason: 'postgres_required',
      message: 'Visual image search requires PostgreSQL with pgvector and the embed-service Docker container.',
    });
  }
  const schemaReady = await ensureEmbeddingsSchema();
  return NextResponse.json({
    available: schemaReady && !isEmbedCircuitOpen(),
    pgvectorReady: schemaReady,
    circuitOpen: isEmbedCircuitOpen(),
    model: EMBED_MODEL_NAME,
  });
}

export async function POST(request: Request) {
  try {
    const rate = await checkRateLimitAsync(request, 'api');
    if (!rate.success) return createRateLimitResponse(rate);

    if (!isPostgresDb) {
      return NextResponse.json(
        {
          error: 'Visual image search requires PostgreSQL + pgvector + embed-service. Start Docker Compose to enable it.',
          code: 'POSTGRES_REQUIRED',
        },
        { status: 503 }
      );
    }

    const user = await getCurrentUser();
    const isAdminViewer = isAdmin(user);
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    const redis = getRedis();

    let results: VisualSearchResult[] = [];

    if (contentType.includes('application/json')) {
      const body = await request.json().catch(() => ({}));
      const mediaAssetId = typeof body.mediaAssetId === 'string' ? body.mediaAssetId.trim() : '';
      if (!mediaAssetId) {
        return NextResponse.json({ error: 'mediaAssetId is required.' }, { status: 400 });
      }

      const storedVec = await getStoredVectorByMediaId(mediaAssetId, { isAdminViewer });
      if (!storedVec) {
        return NextResponse.json(
          { error: 'This item has not been indexed for visual search yet.' },
          { status: 404 }
        );
      }
      const mediaTypeParam = body.mediaType === 'image' || body.mediaType === 'video' ? body.mediaType : 'all';
      const minSimParam = typeof body.minSimilarity === 'number' && Number.isFinite(body.minSimilarity)
        ? Math.max(0, Math.min(99, body.minSimilarity))
        : 60;
      results = await searchSimilarByVector(storedVec, {
        isAdminViewer,
        limit: 48,
        minSimilarity: minSimParam,
        mediaType: mediaTypeParam,
        excludeMediaAssetId: mediaAssetId,
      });
    } else {
      const formData = await request.formData();
      const file = formData.get('file');
      const rawType = String(formData.get('mediaType') || 'all');
      const mediaTypeParam: 'all' | 'image' | 'video' =
        rawType === 'image' || rawType === 'video' ? rawType : 'all';
      const rawMinSim = Number(formData.get('minSimilarity'));
      const minSimParam = Number.isFinite(rawMinSim) && formData.get('minSimilarity') !== null
        ? Math.max(0, Math.min(99, rawMinSim))
        : 60;
      if (!(file instanceof File)) {
        return NextResponse.json({ error: 'Please upload an image file.' }, { status: 400 });
      }
      if (file.size === 0 || file.size > MAX_IMAGE_SIZE) {
        return NextResponse.json({ error: 'Image must be between 1 byte and 5 MB.' }, { status: 413 });
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      const realMime = sniffMime(buffer.subarray(0, 64));
      if (!realMime || !ALLOWED_QUERY_MIMES.has(realMime)) {
        return NextResponse.json(
          { error: 'Unsupported image format. Use JPG, PNG, WebP, GIF, or AVIF.' },
          { status: 400 }
        );
      }

      const queryHash = crypto.createHash('sha256').update(buffer).digest('hex');
      const scope = isAdminViewer ? 'admin' : 'public';
      const cacheKey = `cache:imgsearch:${scope}:${mediaTypeParam}:${minSimParam}:${queryHash}`;

      if (redis) {
        try {
          const cached = await redis.get(cacheKey);
          if (cached) {
            return NextResponse.json(
              {
                results: JSON.parse(cached) as VisualSearchResult[],
                scope,
                cached: true,
              },
              { headers: { 'Cache-Control': 'private, no-store' } }
            );
          }
        } catch {
          // ignore Redis transient error
        }
      }

      let embedding: number[];
      try {
        const embedded = await fetchImageEmbedding(buffer, realMime, 'query');
        embedding = embedded.embedding;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'EMBED_CIRCUIT_OPEN') {
          return NextResponse.json(
            { error: 'Visual search service is temporarily paused after errors. Please retry shortly.' },
            { status: 503 }
          );
        }
        return NextResponse.json(
          { error: 'Embedding service is unavailable. Make sure Docker embed-service is running on port 8081.' },
          { status: 503 }
        );
      }

      results = await searchSimilarByVector(embedding, {
        isAdminViewer,
        limit: 48,
        minSimilarity: minSimParam,
        mediaType: mediaTypeParam,
      });

      if (redis) {
        void redis.set(cacheKey, JSON.stringify(results), 'EX', 300).catch(() => {});
      }
    }

    return NextResponse.json(
      {
        results,
        scope: isAdminViewer ? 'admin' : 'public',
        model: EMBED_MODEL_NAME,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Image search error:', error);
    return NextResponse.json({ error: 'Visual search failed.' }, { status: 500 });
  }
}

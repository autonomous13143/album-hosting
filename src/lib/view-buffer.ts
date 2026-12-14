import crypto from 'crypto';
import { db, ensureDbInitialized } from '@/db';
import { albums } from '@/db/schema';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getClientIp } from './auth';
import { getRedis } from './redis';

const VIEW_DEDUPE_TTL_MS = 30 * 60 * 1000;
const VIEW_DEDUPE_TTL_SEC = 30 * 60;
const FLUSH_INTERVAL_MS = 10_000;
const MAX_DEDUPE_ENTRIES = 100_000;

const recentViewHashes = new Map<string, number>();
const pendingViewCounts = new Map<string, number>();
let flushInFlight = false;

function pruneDedupeMap(now: number): void {
  for (const [key, expiresAt] of recentViewHashes.entries()) {
    if (expiresAt <= now) {
      recentViewHashes.delete(key);
    }
  }
  while (recentViewHashes.size >= MAX_DEDUPE_ENTRIES) {
    const oldest = recentViewHashes.keys().next().value;
    if (!oldest) break;
    recentViewHashes.delete(oldest);
  }
}

export function recordAlbumViewBuffered(
  albumId: string,
  request: Request,
  userId?: string | null
): boolean {
  const now = Date.now();
  const clientIp = getClientIp(request);
  const userAgent = request.headers.get('user-agent') || 'unknown';
  const viewerIdentifier = userId ? `user_${userId}` : `ip_${clientIp}_${userAgent}`;
  const sessionHash = crypto
    .createHash('sha256')
    .update(`album_view_${viewerIdentifier}_${albumId}`)
    .digest('hex');

  const redis = getRedis();
  if (redis) {
    // Non-blocking Redis dedupe + counter increment for 10k-user multi-worker deployments
    void redis
      .set(`view:dedupe:${sessionHash}`, '1', 'EX', VIEW_DEDUPE_TTL_SEC, 'NX')
      .then((res) => {
        if (res === 'OK') {
          return redis.hincrby('views:pending', albumId, 1);
        }
      })
      .catch(() => {});
    return true;
  }

  const existingExpiry = recentViewHashes.get(sessionHash);
  if (existingExpiry && existingExpiry > now) {
    return false;
  }

  if (recentViewHashes.size >= MAX_DEDUPE_ENTRIES) {
    pruneDedupeMap(now);
  }
  recentViewHashes.set(sessionHash, now + VIEW_DEDUPE_TTL_MS);
  pendingViewCounts.set(albumId, (pendingViewCounts.get(albumId) || 0) + 1);
  return true;
}

export function getPendingViewCount(albumId: string): number {
  return pendingViewCounts.get(albumId) || 0;
}

export async function flushPendingViews(): Promise<number> {
  if (flushInFlight) return 0;

  const redis = getRedis();
  if (redis) {
    flushInFlight = true;
    const flushingKey = `views:flushing:${crypto.randomUUID()}`;
    try {
      const exists = await redis.exists('views:pending');
      if (!exists) return 0;

      try {
        await redis.rename('views:pending', flushingKey);
      } catch {
        // Another worker renamed views:pending first or key vanished concurrently
        return 0;
      }

      const pending = await redis.hgetall(flushingKey);
      await redis.del(flushingKey).catch(() => {});

      const aggregated = new Map<string, number>();
      for (const [albumId, rawDelta] of Object.entries(pending)) {
        const delta = Math.trunc(Number(rawDelta));
        if (!albumId || !Number.isFinite(delta) || delta <= 0) continue;
        aggregated.set(albumId, (aggregated.get(albumId) || 0) + delta);
      }
      if (aggregated.size === 0) return 0;

      await ensureDbInitialized();
      const candidateIds = Array.from(aggregated.keys());
      let validIds: Set<string>;
      try {
        const existing = await db
          .select({ id: albums.id })
          .from(albums)
          .where(and(inArray(albums.id, candidateIds), isNull(albums.deletedAt)));
        validIds = new Set(existing.map((r) => r.id));
      } catch {
        // Transient DB failure querying existence: re-queue all candidates
        for (const [albumId, delta] of aggregated.entries()) {
          await redis.hincrby('views:pending', albumId, delta).catch(() => {});
        }
        return 0;
      }

      let flushed = 0;
      for (const [albumId, delta] of aggregated.entries()) {
        // Do NOT re-queue deleted or non-existent album IDs
        if (!validIds.has(albumId)) continue;
        try {
          await db
            .update(albums)
            .set({ viewCount: sql`${albums.viewCount} + ${delta}` })
            .where(and(eq(albums.id, albumId), isNull(albums.deletedAt)));
          flushed++;
        } catch {
          await redis.hincrby('views:pending', albumId, delta).catch(() => {});
        }
      }
      return flushed;
    } finally {
      await redis.del(flushingKey).catch(() => {});
      flushInFlight = false;
    }
  }

  if (pendingViewCounts.size === 0) return 0;
  flushInFlight = true;
  const snapshot = Array.from(pendingViewCounts.entries());
  pendingViewCounts.clear();

  let flushedAlbums = 0;
  try {
    await ensureDbInitialized();
    const candidateIds = snapshot.filter(([, delta]) => delta > 0).map(([albumId]) => albumId);
    if (candidateIds.length === 0) return 0;

    let validIds: Set<string>;
    try {
      const existing = await db
        .select({ id: albums.id })
        .from(albums)
        .where(and(inArray(albums.id, candidateIds), isNull(albums.deletedAt)));
      validIds = new Set(existing.map((r) => r.id));
    } catch {
      for (const [albumId, delta] of snapshot) {
        if (delta > 0) {
          pendingViewCounts.set(albumId, (pendingViewCounts.get(albumId) || 0) + delta);
        }
      }
      return 0;
    }

    for (const [albumId, delta] of snapshot) {
      if (delta <= 0) continue;
      // Do NOT re-queue deleted or non-existent album IDs
      if (!validIds.has(albumId)) continue;
      try {
        await db
          .update(albums)
          .set({ viewCount: sql`${albums.viewCount} + ${delta}` })
          .where(and(eq(albums.id, albumId), isNull(albums.deletedAt)));
        flushedAlbums++;
      } catch {
        pendingViewCounts.set(albumId, (pendingViewCounts.get(albumId) || 0) + delta);
      }
    }
  } finally {
    flushInFlight = false;
  }
  return flushedAlbums;
}

export function resetViewBufferForTest(): void {
  recentViewHashes.clear();
  pendingViewCounts.clear();
}

const gViewBuffer = globalThis as unknown as { __viewBufferShutdownHooked?: boolean };
if (typeof process !== 'undefined' && process.env.NODE_ENV !== 'test' && !gViewBuffer.__viewBufferShutdownHooked) {
  gViewBuffer.__viewBufferShutdownHooked = true;
  const handleShutdown = () => {
    void flushPendingViews();
  };
  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);
}

if (typeof setInterval !== 'undefined') {
  const timer = setInterval(() => {
    void flushPendingViews();
    pruneDedupeMap(Date.now());
  }, FLUSH_INTERVAL_MS);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

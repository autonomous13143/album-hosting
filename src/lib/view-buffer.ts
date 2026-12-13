import crypto from 'crypto';
import { db } from '@/db';
import { albums } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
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
    try {
      const pending = await redis.hgetall('views:pending');
      const entries = Object.entries(pending).filter(([, v]) => Number(v) > 0);
      if (entries.length === 0) return 0;
      await redis.del('views:pending');
      let flushed = 0;
      for (const [albumId, rawDelta] of entries) {
        const delta = Number(rawDelta);
        if (!Number.isFinite(delta) || delta <= 0) continue;
        await db
          .update(albums)
          .set({ viewCount: sql`${albums.viewCount} + ${delta}` })
          .where(eq(albums.id, albumId))
          .then(() => { flushed++; })
          .catch(() => redis.hincrby('views:pending', albumId, delta));
      }
      return flushed;
    } finally {
      flushInFlight = false;
    }
  }

  if (pendingViewCounts.size === 0) return 0;
  flushInFlight = true;
  const snapshot = Array.from(pendingViewCounts.entries());
  pendingViewCounts.clear();

  let flushedAlbums = 0;
  try {
    for (const [albumId, delta] of snapshot) {
      if (delta <= 0) continue;
      try {
        await db
          .update(albums)
          .set({ viewCount: sql`${albums.viewCount} + ${delta}` })
          .where(eq(albums.id, albumId));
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

if (typeof setInterval !== 'undefined') {
  const timer = setInterval(() => {
    void flushPendingViews();
    pruneDedupeMap(Date.now());
  }, FLUSH_INTERVAL_MS);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

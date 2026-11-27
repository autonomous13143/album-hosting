import crypto from 'crypto';
import { db } from '@/db';
import { albums } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import { getClientIp } from './auth';

const VIEW_DEDUPE_TTL_MS = 30 * 60 * 1000;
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

/**
 * Records a debounced (30m) album view in memory and queues an atomic
 * batched increment instead of executing 3 synchronous DB queries per GET.
 */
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
  if (flushInFlight || pendingViewCounts.size === 0) return 0;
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
        // Re-queue failed increments so views aren't lost on transient DB busy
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

import { getRedis } from './redis';

interface PresenceEntry {
  albumId: string | null;
  lastSeen: number;
}

const PRESENCE_TTL_MS = 120_000;
const MAX_PRESENCE_SESSIONS = 30_000;
const PRUNE_INTERVAL_MS = 15_000;
const sessions = new Map<string, PresenceEntry>();
let lastPruneAt = 0;

function pruneStale(now: number, force = false) {
  if (!force && now - lastPruneAt < PRUNE_INTERVAL_MS && sessions.size < MAX_PRESENCE_SESSIONS) {
    return;
  }
  lastPruneAt = now;
  for (const [id, entry] of sessions.entries()) {
    if (now - entry.lastSeen > PRESENCE_TTL_MS) {
      sessions.delete(id);
    }
  }
  while (sessions.size >= MAX_PRESENCE_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
}

export function recordPresence(sessionId: string, albumId: string | null) {
  const now = Date.now();
  pruneStale(now);
  if (sessionId) {
    sessions.delete(sessionId);
    sessions.set(sessionId, { albumId: albumId || null, lastSeen: now });
  }
  return getPresenceCounts(albumId);
}

export function getPresenceCounts(albumId: string | null) {
  const now = Date.now();
  pruneStale(now);
  let albumActive = 0;
  if (albumId) {
    for (const entry of sessions.values()) {
      if (entry.albumId === albumId) albumActive++;
    }
  }
  return {
    siteActive: sessions.size,
    albumActive,
  };
}

/**
 * O(1) Redis-backed presence tracker for multi-worker / 10k-user deployments.
 * Falls back to throttled in-memory Map when REDIS_URL is not configured.
 */
export async function recordPresenceAsync(sessionId: string, albumId: string | null): Promise<{ siteActive: number; albumActive: number }> {
  const redis = getRedis();
  if (!redis) {
    return recordPresence(sessionId, albumId);
  }
  const now = Date.now();
  const cutoff = now - PRESENCE_TTL_MS;
  const pipe = redis.pipeline();
  if (sessionId) {
    pipe.zadd('presence:site', now, sessionId);
    if (albumId) {
      pipe.zadd(`presence:album:${albumId}`, now, sessionId);
      pipe.expire(`presence:album:${albumId}`, 120);
    }
  }
  // Prune probabilistically (10% of requests) or via TTL to avoid redundant ZREMRANGEBYSCORE overhead
  if (Math.random() < 0.1) {
    pipe.zremrangebyscore('presence:site', 0, cutoff);
  }
  pipe.zcard('presence:site');
  if (albumId) {
    pipe.zremrangebyscore(`presence:album:${albumId}`, 0, cutoff);
    pipe.zcard(`presence:album:${albumId}`);
  }
  const results = await pipe.exec();
  if (!results) return { siteActive: 1, albumActive: 0 };

  const siteCardIdx = sessionId ? (albumId ? 3 : 1) : 0;
  // Walk from end for deterministic indices
  const siteActive = Number(results[albumId ? results.length - 3 : results.length - 1]?.[1] ?? 1);
  const albumActive = albumId ? Number(results[results.length - 1]?.[1] ?? 0) : 0;
  void siteCardIdx;
  return {
    siteActive: Math.max(1, siteActive),
    albumActive: Math.max(0, albumActive),
  };
}

export async function getPresenceCountsAsync(albumId: string | null): Promise<{ siteActive: number; albumActive: number }> {
  const redis = getRedis();
  if (!redis) {
    return getPresenceCounts(albumId);
  }
  const cutoff = Date.now() - PRESENCE_TTL_MS;
  const pipe = redis.pipeline();
  pipe.zcount('presence:site', cutoff, '+inf');
  if (albumId) {
    pipe.zcount(`presence:album:${albumId}`, cutoff, '+inf');
  }
  const results = await pipe.exec();
  return {
    siteActive: Math.max(0, Number(results?.[0]?.[1] ?? 0)),
    albumActive: albumId ? Math.max(0, Number(results?.[1]?.[1] ?? 0)) : 0,
  };
}

import { getRedis } from './redis';

/**
 * Bounded in-memory L1 TTL/LRU cache for high-frequency read endpoints
 * (public album feeds, reels pool, announcements, tags), with optional
 * non-blocking Redis SCAN-based prefix invalidation.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 500;
const store = new Map<string, CacheEntry<unknown>>();

export function getCached<T>(key: string): T | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  // Refresh LRU order
  store.delete(key);
  store.set(key, entry);
  return entry.value as T;
}

export function setCached<T>(key: string, value: T, ttlMs: number): void {
  const now = Date.now();
  if (store.has(key)) {
    store.delete(key);
  } else if (store.size >= MAX_CACHE_ENTRIES) {
    // Evict expired entries first before falling back to LRU eviction
    for (const [k, v] of Array.from(store.entries())) {
      if (now > v.expiresAt) {
        store.delete(k);
      }
    }
    while (store.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }
  }
  store.set(key, {
    value,
    expiresAt: now + ttlMs,
  });
}

export async function invalidateRedisPrefixAsync(prefix: string): Promise<void> {
  const redis = getRedis();
  if (!redis || !prefix) return;

  const pattern = `cache:${prefix}*`;
  try {
    let cursor = '0';
    do {
      const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await redis.unlink(...keys).catch(() => redis.del(...keys));
      }
    } while (cursor !== '0');
  } catch {
    // Never fail request paths if Redis cache scan errors
  }
}

export function invalidateCachePrefix(prefix: string): void {
  for (const key of Array.from(store.keys())) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
  if (getRedis()) {
    void invalidateRedisPrefixAsync(prefix);
  }
}

export function clearAllCache(): void {
  store.clear();
}

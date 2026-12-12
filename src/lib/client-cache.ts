interface ClientCacheEntry {
  data: unknown;
  expiresAt: number;
}

const responseCache = new Map<string, ClientCacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export async function fetchJsonCached<T = Record<string, unknown>>(
  url: string,
  ttlMs = 10_000
): Promise<T> {
  const now = Date.now();
  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > now) {
    return cached.data as T;
  }

  const existing = inFlightRequests.get(url);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = fetch(url)
    .then(async (res) => {
      const data = await res.json();
      if (res.ok && ttlMs > 0) {
        responseCache.set(url, { data, expiresAt: Date.now() + ttlMs });
      }
      return data;
    })
    .finally(() => {
      inFlightRequests.delete(url);
    });

  inFlightRequests.set(url, promise);
  return promise as Promise<T>;
}

export function invalidateClientCache(urlPrefix: string): void {
  for (const key of responseCache.keys()) {
    if (key.startsWith(urlPrefix)) {
      responseCache.delete(key);
    }
  }
}

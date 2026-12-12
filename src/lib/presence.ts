interface PresenceEntry {
  albumId: string | null;
  lastSeen: number;
}

const PRESENCE_TTL_MS = 60_000;
const MAX_PRESENCE_SESSIONS = 20_000;
const sessions = new Map<string, PresenceEntry>();

function pruneStale(now: number) {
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
  if (sessions.size >= MAX_PRESENCE_SESSIONS) {
    pruneStale(now);
  }
  if (sessionId) {
    // Refresh insertion order for bounded LRU eviction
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

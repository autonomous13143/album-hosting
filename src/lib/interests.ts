'use client';

const STORAGE_KEY = 'ah_interest_tags';

function readInterestMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordInterestTags(tags?: string[] | null, weight = 1) {
  if (typeof window === 'undefined' || !tags || tags.length === 0) return;
  try {
    const map = readInterestMap();
    for (const rawTag of tags) {
      const tag = String(rawTag).trim().toLowerCase();
      if (!tag) continue;
      map[tag] = Math.min(100, (map[tag] || 0) + weight);
    }
    // Keep top 30 tags so storage stays tiny
    const sorted = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(sorted)));
  } catch {
    // ignore storage quota errors
  }
}

export function getTopInterestTags(limit = 8): string[] {
  const map = readInterestMap();
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([tag]) => tag);
}

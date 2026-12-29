'use client';

export interface RecentlyViewedAlbum {
  id: string;
  slug?: string | null;
  title: string;
  coverUrl?: string | null;
  type: 'pics_only' | 'vids_only' | 'combined';
  mediaCount: number;
  authorUsername: string;
  viewedAt: number;
}

const RECENT_KEY = 'ah_recently_viewed_v1';
const FAV_CREATORS_KEY = 'ah_favorite_creators_v1';
const MAX_RECENT_ITEMS = 20;

export function getRecentlyViewed(): RecentlyViewedAlbum[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string')
      .slice(0, MAX_RECENT_ITEMS);
  } catch {
    return [];
  }
}

export function recordRecentlyViewed(item: Omit<RecentlyViewedAlbum, 'viewedAt'>): void {
  if (typeof window === 'undefined' || !item.id) return;
  try {
    const current = getRecentlyViewed().filter((x) => x.id !== item.id);
    const next: RecentlyViewedAlbum[] = [{ ...item, viewedAt: Date.now() }, ...current].slice(
      0,
      MAX_RECENT_ITEMS
    );
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function clearRecentlyViewed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(RECENT_KEY);
  } catch {
    // ignore
  }
}

export function getFavoriteCreators(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAV_CREATORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  } catch {
    return [];
  }
}

export function isFavoriteCreator(creatorId?: string | null): boolean {
  if (!creatorId) return false;
  return getFavoriteCreators().includes(creatorId);
}

export function toggleFavoriteCreator(creatorId: string): boolean {
  if (typeof window === 'undefined' || !creatorId) return false;
  try {
    const current = getFavoriteCreators();
    const exists = current.includes(creatorId);
    const next = exists
      ? current.filter((id) => id !== creatorId)
      : Array.from(new Set([creatorId, ...current])).slice(0, 50);
    window.localStorage.setItem(FAV_CREATORS_KEY, JSON.stringify(next));
    return !exists;
  } catch {
    return false;
  }
}

import { describe, it, expect, beforeEach } from 'vitest';
import { getCached, setCached, invalidateCachePrefix, clearAllCache } from './cache';
import { recordAlbumViewBuffered, getPendingViewCount, resetViewBufferForTest } from './view-buffer';

describe('L1 Cache', () => {
  beforeEach(() => {
    clearAllCache();
  });

  it('stores and retrieves values before TTL expiry', () => {
    setCached('albums:test', { count: 42 }, 5_000);
    expect(getCached<{ count: number }>('albums:test')).toEqual({ count: 42 });
  });

  it('invalidates keys matching prefix', () => {
    setCached('albums:1', [1], 5_000);
    setCached('albums:2', [2], 5_000);
    setCached('reels:1', [3], 5_000);

    invalidateCachePrefix('albums:');
    expect(getCached('albums:1')).toBeNull();
    expect(getCached('albums:2')).toBeNull();
    expect(getCached('reels:1')).toEqual([3]);
  });
});

describe('Buffered View Tracker', () => {
  beforeEach(() => {
    resetViewBufferForTest();
  });

  it('deduplicates repeated views from the same visitor within 30 minutes', () => {
    const req = new Request('http://localhost:3000/api/albums/a1', {
      headers: { 'user-agent': 'TestBrowser/1.0', 'x-forwarded-for': '1.2.3.4' },
    });

    expect(recordAlbumViewBuffered('album-1', req, null)).toBe(true);
    expect(recordAlbumViewBuffered('album-1', req, null)).toBe(false);
    expect(getPendingViewCount('album-1')).toBe(1);
  });

  it('counts distinct users separately', () => {
    const req1 = new Request('http://localhost:3000/api/albums/a1', {
      headers: { 'user-agent': 'BrowserA' },
    });
    const req2 = new Request('http://localhost:3000/api/albums/a1', {
      headers: { 'user-agent': 'BrowserB' },
    });

    expect(recordAlbumViewBuffered('album-2', req1, 'user-1')).toBe(true);
    expect(recordAlbumViewBuffered('album-2', req2, 'user-2')).toBe(true);
    expect(getPendingViewCount('album-2')).toBe(2);
  });
});

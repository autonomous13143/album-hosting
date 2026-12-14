import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getCached, setCached, invalidateCachePrefix, clearAllCache } from './cache';
import {
  recordAlbumViewBuffered,
  getPendingViewCount,
  flushPendingViews,
  resetViewBufferForTest,
} from './view-buffer';
import { recordPresence, getPresenceCounts } from './presence';
import { checkRateLimit, checkRateLimitAsync } from './ratelimit';
import { runMaintenanceSweep } from './scheduler';
import { db, ensureDbInitialized } from '@/db';
import { albums } from '@/db/schema';
import { ANONYMOUS_USER_ID, ensureAnonymousUserExists } from './auth';
import { eq } from 'drizzle-orm';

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

describe('Presence & Concurrent API Rate Limit', () => {
  it('tracks per-album and site-wide active sessions accurately', () => {
    recordPresence('sess_p1', 'album-x');
    recordPresence('sess_p2', 'album-x');
    recordPresence('sess_p3', 'album-y');
    const counts = getPresenceCounts('album-x');
    expect(counts.albumActive).toBeGreaterThanOrEqual(2);
    expect(counts.siteActive).toBeGreaterThanOrEqual(3);
  });

  it('permits high-concurrency browsing bursts under api limit', () => {
    const req = new Request('http://localhost:3000/api/albums', {
      headers: { 'x-forwarded-for': '203.0.113.99' },
    });
    for (let i = 0; i < 200; i++) {
      expect(checkRateLimit(req, 'api').success).toBe(true);
    }
  });

  it('enforces async rate limit fallback cleanly', async () => {
    const req = new Request('http://localhost:3000/api/auth/login', {
      headers: { 'x-forwarded-for': '203.0.113.199' },
    });
    for (let i = 0; i < 15; i++) {
      const res = await checkRateLimitAsync(req, 'auth');
      expect(res.success).toBe(true);
    }
    const over = await checkRateLimitAsync(req, 'auth');
    expect(over.success).toBe(false);
  });
});

describe('Atomic View Buffer Flush & Maintenance Scheduler', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
    await ensureAnonymousUserExists();
  });

  beforeEach(() => {
    resetViewBufferForTest();
  });

  it('isolates UPLOAD_DIR and DMCA_HASH_DIR into os.tmpdir() during Vitest runs', () => {
    const tmpRoot = path.resolve(os.tmpdir());
    expect(path.resolve(process.env.UPLOAD_DIR || '').startsWith(tmpRoot + path.sep)).toBe(true);
    expect(path.resolve(process.env.DMCA_HASH_DIR || '').startsWith(tmpRoot + path.sep)).toBe(true);
  });

  it('flushes buffered views only to existing non-deleted albums and drops dead IDs', async () => {
    const now = new Date();
    const liveId = crypto.randomUUID();
    const deletedId = crypto.randomUUID();
    const missingId = crypto.randomUUID();

    await db.insert(albums).values([
      {
        id: liveId,
        userId: ANONYMOUS_USER_ID,
        title: 'Live View Flush Album',
        slug: `live-flush-${liveId.slice(0, 8)}`,
        viewCount: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: deletedId,
        userId: ANONYMOUS_USER_ID,
        title: 'Deleted View Flush Album',
        slug: `deleted-flush-${deletedId.slice(0, 8)}`,
        viewCount: 5,
        deletedAt: now,
        deletedBy: 'admin',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const req = new Request('http://localhost:3000/api/albums/test', {
      headers: { 'user-agent': 'FlushTest/1.0', 'x-forwarded-for': '198.51.100.77' },
    });
    expect(recordAlbumViewBuffered(liveId, req, null)).toBe(true);
    expect(recordAlbumViewBuffered(deletedId, req, null)).toBe(true);
    expect(recordAlbumViewBuffered(missingId, req, null)).toBe(true);

    const flushed = await flushPendingViews();
    expect(flushed).toBe(1);

    const [liveRow] = await db.select().from(albums).where(eq(albums.id, liveId));
    const [deletedRow] = await db.select().from(albums).where(eq(albums.id, deletedId));
    expect(liveRow.viewCount).toBe(11);
    expect(deletedRow.viewCount).toBe(5);
    expect(getPendingViewCount(liveId)).toBe(0);
    expect(getPendingViewCount(deletedId)).toBe(0);
    expect(getPendingViewCount(missingId)).toBe(0);
  });

  it('moves expired auto-delete albums to Recycle Bin, promotes staging albums, and purges stale chunks', async () => {
    const now = Date.now();
    const expiredId = crypto.randomUUID();
    const activeAutoDeleteId = crypto.randomUUID();
    const stagingId = crypto.randomUUID();

    await db.insert(albums).values([
      {
        id: expiredId,
        userId: ANONYMOUS_USER_ID,
        title: 'Expired Auto Delete Album',
        slug: `expired-auto-${expiredId.slice(0, 8)}`,
        status: 'approved',
        autoDeleteAt: new Date(now - 60_000),
        createdAt: new Date(now - 120_000),
        updatedAt: new Date(now - 120_000),
      },
      {
        id: activeAutoDeleteId,
        userId: ANONYMOUS_USER_ID,
        title: 'Future Auto Delete Album',
        slug: `future-auto-${activeAutoDeleteId.slice(0, 8)}`,
        status: 'approved',
        autoDeleteAt: new Date(now + 3600_000),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: stagingId,
        userId: ANONYMOUS_USER_ID,
        title: 'Ready Staging Album',
        slug: `ready-staging-${stagingId.slice(0, 8)}`,
        status: 'staging',
        stagingReleaseAt: new Date(now - 10_000),
        createdAt: new Date(now - 180_000),
        updatedAt: new Date(now - 180_000),
      },
    ]);

    const uploadDir = process.env.UPLOAD_DIR!;
    const staleChunkDir = path.join(uploadDir, '.chunks', `stale-${crypto.randomUUID()}`);
    const freshChunkDir = path.join(uploadDir, '.chunks', `fresh-${crypto.randomUUID()}`);
    fs.mkdirSync(staleChunkDir, { recursive: true });
    fs.mkdirSync(freshChunkDir, { recursive: true });
    const staleMeta = path.join(staleChunkDir, 'meta.json');
    const freshMeta = path.join(freshChunkDir, 'meta.json');
    fs.writeFileSync(staleMeta, '{}');
    fs.writeFileSync(freshMeta, '{}');
    const oldTime = new Date(now - 25 * 60 * 60 * 1000);
    fs.utimesSync(staleMeta, oldTime, oldTime);

    const sweep = await runMaintenanceSweep();
    expect(sweep.expiredToRecycleBin).toBeGreaterThanOrEqual(1);
    expect(sweep.promotedStaging).toBeGreaterThanOrEqual(1);
    expect(sweep.purgedChunks).toBeGreaterThanOrEqual(1);

    const [expiredRow] = await db.select().from(albums).where(eq(albums.id, expiredId));
    expect(expiredRow.deletedAt).not.toBeNull();
    expect(expiredRow.deletedBy).toBe('auto-delete');

    const [futureRow] = await db.select().from(albums).where(eq(albums.id, activeAutoDeleteId));
    expect(futureRow.deletedAt).toBeNull();

    const [stagingRow] = await db.select().from(albums).where(eq(albums.id, stagingId));
    expect(stagingRow.status).toBe('approved');

    expect(fs.existsSync(staleChunkDir)).toBe(false);
    expect(fs.existsSync(freshChunkDir)).toBe(true);
  });
});

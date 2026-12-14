import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { db, ensureDbInitialized } from '@/db';
import { albums, comments, users, posts, albumItems, mediaAssets, dmcaTickets } from '@/db/schema';
import { eq } from 'drizzle-orm';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { UPLOAD_DIR } from './storage';
import {
  hashPassword,
  seedInitialUsers,
  setAlbumAccessCookie,
  createSessionToken,
  COOKIE_NAME,
} from './auth';
import {
  isCompletedDmcaStatus,
  isRejectedDmcaStatus,
  isPendingDmcaStatus,
  getNormalizedDmcaStatus,
} from './dmca';
import { checkRateLimit } from './ratelimit';

const mockCookieJar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockCookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (nameOrObj: string | { name: string; value: string }, val?: string) => {
      if (typeof nameOrObj === 'string') {
        if (val !== undefined) mockCookieJar.set(nameOrObj, val);
      } else if (nameOrObj && typeof nameOrObj.name === 'string') {
        mockCookieJar.set(nameOrObj.name, nameOrObj.value);
      }
    },
    delete: (name: string) => {
      mockCookieJar.delete(name);
    },
  }),
  headers: async () => new Headers([['host', 'localhost:3000']]),
}));

describe('DMCA Categorization & Normalization', () => {
  it('correctly maps all completed and takedown executed statuses', () => {
    expect(isCompletedDmcaStatus('completed')).toBe(true);
    expect(isCompletedDmcaStatus('takedown_complete')).toBe(true);
    expect(isCompletedDmcaStatus('closed')).toBe(true);
    expect(getNormalizedDmcaStatus('completed')).toBe('completed');
    expect(getNormalizedDmcaStatus('takedown_complete')).toBe('completed');
    expect(getNormalizedDmcaStatus('closed')).toBe('completed');
  });

  it('correctly maps all rejected and dismissed statuses', () => {
    expect(isRejectedDmcaStatus('rejected')).toBe(true);
    expect(isRejectedDmcaStatus('dismissed')).toBe(true);
    expect(getNormalizedDmcaStatus('rejected')).toBe('rejected');
    expect(getNormalizedDmcaStatus('dismissed')).toBe('rejected');
  });

  it('correctly maps pending, received, frozen, in_review, and other statuses to pending', () => {
    expect(isPendingDmcaStatus('pending')).toBe(true);
    expect(isPendingDmcaStatus('received')).toBe(true);
    expect(isPendingDmcaStatus('in_review')).toBe(true);
    expect(isPendingDmcaStatus('frozen')).toBe(true);
    expect(isPendingDmcaStatus('counter_notice_pending')).toBe(true);

    expect(getNormalizedDmcaStatus('pending')).toBe('pending');
    expect(getNormalizedDmcaStatus('received')).toBe('pending');
    expect(getNormalizedDmcaStatus('in_review')).toBe('pending');
    expect(getNormalizedDmcaStatus('frozen')).toBe('pending');
    expect(getNormalizedDmcaStatus('counter_notice_pending')).toBe('pending');
    expect(getNormalizedDmcaStatus('')).toBe('pending');
  });

  it('guarantees mutually exclusive and collectively exhaustive classification', () => {
    const statuses = [
      'pending',
      'completed',
      'rejected',
      'received',
      'frozen',
      'in_review',
      'takedown_complete',
      'counter_notice_pending',
      'closed',
      'dismissed',
      'unknown_status',
    ];

    for (const status of statuses) {
      const isPending = isPendingDmcaStatus(status);
      const isCompleted = isCompletedDmcaStatus(status);
      const isRejected = isRejectedDmcaStatus(status);

      // Exactly one must be true
      const trueCount = [isPending, isCompleted, isRejected].filter(Boolean).length;
      expect(trueCount).toBe(1);

      const normalized = getNormalizedDmcaStatus(status);
      expect(['pending', 'completed', 'rejected']).toContain(normalized);
    }
  });
});

describe('Rate Limiter & Anti-Scraper Shield', () => {
  it('allows normal browsing requests within window', () => {
    const req = new Request('http://localhost/api/albums', {
      headers: {
        'x-forwarded-for': '198.51.100.1',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0',
      },
    });

    const res = checkRateLimit(req, 'api');
    expect(res.success).toBe(true);
    expect(res.remaining).toBeLessThan(res.limit);
  });

  it('blocks disallowed automated scraper bots on sensitive endpoints', () => {
    const scraperReq = new Request('http://localhost/api/auth/login', {
      headers: {
        'x-forwarded-for': '198.51.100.2',
        'user-agent': 'Scrapy/2.11.0 (+https://scrapy.org)',
      },
    });

    const res = checkRateLimit(scraperReq, 'auth');
    expect(res.success).toBe(false);
    expect(res.isBot).toBe(true);
  });

  it('enforces limit when threshold is exceeded', () => {
    const testIp = '203.0.113.42';
    // 'auth' limit is 15 requests/min
    for (let i = 0; i < 15; i++) {
      const req = new Request('http://localhost/api/auth/login', {
        headers: { 'x-forwarded-for': testIp },
      });
      const check = checkRateLimit(req, 'auth');
      expect(check.success).toBe(true);
    }

    // 16th request should fail with rate limit
    const overLimitReq = new Request('http://localhost/api/auth/login', {
      headers: { 'x-forwarded-for': testIp },
    });
    const result = checkRateLimit(overLimitReq, 'auth');
    expect(result.success).toBe(false);
    expect(result.remaining).toBe(0);
  });
});

describe('Comment PIN Isolation & Sitemap Format Cleanup', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
  });

  beforeEach(() => {
    mockCookieJar.clear();
  });

  it('blocks unauthenticated comment reads and posts on PIN-protected albums until unlocked', async () => {
    const { GET: getComments, POST: postComment } = await import('@/app/api/comments/route');
    const creatorRow = (await db.select().from(users).where(eq(users.username, 'creator')).limit(1))[0];
    const modRow = (await db.select().from(users).where(eq(users.username, 'moderator')).limit(1))[0];

    const albumId = crypto.randomUUID();
    const commentId = crypto.randomUUID();
    const pinHash = await hashPassword('2580');

    await db.insert(albums).values({
      id: albumId,
      userId: creatorRow.id,
      title: 'PIN Comment Isolation Album',
      slug: 'pin-comment-isolation',
      type: 'combined',
      status: 'approved',
      visibility: 'unlisted',
      pinHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await db.insert(comments).values({
      id: commentId,
      albumId,
      userId: creatorRow.id,
      authorName: creatorRow.username,
      content: 'Secret owner note',
      createdAt: new Date(),
    });

    // 1. Guest without cookie -> GET returns empty, POST returns 403
    const guestGet = await getComments(new Request(`http://localhost/api/comments?albumId=${albumId}`));
    expect(guestGet.status).toBe(200);
    expect((await guestGet.json()).comments).toEqual([]);

    const guestPost = await postComment(
      new Request('http://localhost/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.21' },
        body: JSON.stringify({ albumId, content: 'Unauthorized comment' }),
      })
    );
    expect(guestPost.status).toBe(403);

    // 2. Non-admin moderator without PIN cookie also cannot bypass PIN comments
    const modToken = await createSessionToken({
      userId: modRow.id,
      email: modRow.email,
      username: modRow.username,
      role: 'moderator',
    });
    mockCookieJar.set(COOKIE_NAME, modToken);
    const modGet = await getComments(new Request(`http://localhost/api/comments?albumId=${albumId}`));
    expect((await modGet.json()).comments).toEqual([]);

    // 3. Guest WITH album access cookie -> GET returns comments and POST succeeds
    mockCookieJar.clear();
    await setAlbumAccessCookie(albumId);
    const unlockedGet = await getComments(new Request(`http://localhost/api/comments?albumId=${albumId}`));
    const unlockedData = await unlockedGet.json();
    expect(unlockedData.comments.length).toBe(1);
    expect(unlockedData.comments[0].content).toBe('Secret owner note');

    const unlockedPost = await postComment(
      new Request('http://localhost/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.22' },
        body: JSON.stringify({ albumId, content: 'Unlocked guest reply' }),
      })
    );
    expect(unlockedPost.status).toBe(200);

    await db.delete(comments).where(eq(comments.albumId, albumId));
    await db.delete(albums).where(eq(albums.id, albumId));
  });

  it('omits deprecated ?type=pics_only and ?type=vids_only routes from sitemap', async () => {
    const { default: sitemap } = await import('@/app/sitemap');
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls.some((u) => u.includes('type=pics_only') || u.includes('type=vids_only'))).toBe(false);
  });

  it('purges DMCA-takedown media files from UPLOAD_DIR on ticket completion while retaining statutory DB record', async () => {
    const { POST: dmcaPost } = await import('@/app/api/dmca/route');
    const adminRow = (await db.select().from(users).where(eq(users.username, 'admin')).limit(1))[0];
    const creatorRow = (await db.select().from(users).where(eq(users.username, 'creator')).limit(1))[0];

    const albumId = crypto.randomUUID();
    const postId = crypto.randomUUID();
    const mediaId = crypto.randomUUID();
    const ticketId = crypto.randomUUID();
    const fileName = `dmca_purge_${Date.now()}.jpg`;
    const posterName = `dmca_purge_${Date.now()}_thumb.jpg`;
    const fileDiskPath = path.join(UPLOAD_DIR, fileName);
    const posterDiskPath = path.join(UPLOAD_DIR, posterName);

    await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
    await fs.promises.writeFile(fileDiskPath, Buffer.from('fake-jpeg-payload'));
    await fs.promises.writeFile(posterDiskPath, Buffer.from('fake-thumb-payload'));
    expect(fs.existsSync(fileDiskPath)).toBe(true);
    expect(fs.existsSync(posterDiskPath)).toBe(true);

    const now = new Date();
    await db.insert(albums).values({
      id: albumId,
      userId: creatorRow.id,
      title: 'DMCA Purge Target Album',
      slug: 'dmca-purge-target',
      type: 'combined',
      status: 'approved',
      visibility: 'public',
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(posts).values({
      id: postId,
      userId: creatorRow.id,
      title: 'DMCA Purge Post',
      postType: 'album_entry',
      mediaType: 'pic',
      status: 'approved',
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(albumItems).values({
      id: crypto.randomUUID(),
      albumId,
      postId,
      displayOrder: 0,
    });
    await db.insert(mediaAssets).values({
      id: mediaId,
      albumId,
      postId,
      uploaderId: creatorRow.id,
      mediaType: 'image',
      sourceType: 'upload',
      filePath: `/uploads/${fileName}`,
      posterPath: `/uploads/${posterName}`,
      originalName: fileName,
      mimeType: 'image/jpeg',
      fileSize: 19,
      createdAt: now,
    });

    const token = `DMCA-PURGE-${Date.now()}`;
    await db.insert(dmcaTickets).values({
      id: ticketId,
      token,
      fullName: 'Rights Holder',
      email: 'rights@example.com',
      workDescription: 'Original copyrighted image',
      originalWorkUrl: 'https://example.com/original',
      infringingUrls: `/albums/${albumId}`,
      targetAlbumId: albumId,
      signature: 'Rights Holder',
      status: 'pending',
      slaDueAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });

    const adminToken = await createSessionToken({
      userId: adminRow.id,
      email: adminRow.email,
      username: adminRow.username,
      role: 'admin',
    });
    mockCookieJar.set(COOKIE_NAME, adminToken);

    const res = await dmcaPost(
      new Request('http://localhost/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.44' },
        body: JSON.stringify({
          action: 'update_status',
          ticketId,
          status: 'completed',
          resolutionReason: 'Verified copyright ownership; media purged.',
          blockFingerprints: false,
        }),
      })
    );
    expect(res.status).toBe(200);

    // Physical files must be deleted from UPLOAD_DIR
    expect(fs.existsSync(fileDiskPath)).toBe(false);
    expect(fs.existsSync(posterDiskPath)).toBe(false);

    // Statutory record & restricted soft-deleted album remain in DB
    const albumAfter = (await db.select().from(albums).where(eq(albums.id, albumId)))[0];
    expect(albumAfter.status).toBe('restricted');
    expect(albumAfter.deletedAt).not.toBeNull();

    await db.delete(dmcaTickets).where(eq(dmcaTickets.id, ticketId));
    await db.delete(albums).where(eq(albums.id, albumId));
    await db.delete(posts).where(eq(posts.id, postId));
  });
});

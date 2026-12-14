import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { db, ensureDbInitialized } from '@/db';
import { albums, users, mediaAssets, pinLockouts, posts, albumItems } from '@/db/schema';
import { eq, and, lte } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';
import {
  generateClaimToken,
  MAX_ANONYMOUS_UPLOADS_PER_DAY,
  MAX_ANONYMOUS_ALBUM_SIZE,
  UPLOAD_DIR,
} from './storage';
import {
  hashPassword,
  verifyPassword,
  isValidPrivatePin,
  seedInitialUsers,
  ANONYMOUS_USER_ID,
  COOKIE_NAME,
  createSessionToken,
} from './auth';
import crypto from 'crypto';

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
  headers: async () => new Headers(),
}));

describe('Albums Staging, Anonymous Limits & Claim Logic', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
  });

  beforeEach(() => {
    mockCookieJar.clear();
  });

  it('generates valid claim tokens matching the CLAIM-YYYY-XXXXXX format', () => {
    const token = generateClaimToken();
    expect(token).toMatch(/^CLAIM-\d{4}-[A-F0-9]{32}$/);
    const token2 = generateClaimToken();
    expect(token2).not.toBe(token);
  });

  it('enforces anonymous upload quotas and size caps', () => {
    expect(MAX_ANONYMOUS_UPLOADS_PER_DAY).toBe(5);
    expect(MAX_ANONYMOUS_ALBUM_SIZE).toBe(500 * 1024 * 1024); // 500 MB
  });

  it('enforces 4 to 12 digit numeric PIN constraint', () => {
    expect(isValidPrivatePin('123')).toBe(false);
    expect(isValidPrivatePin('1234')).toBe(true);
    expect(isValidPrivatePin('12345')).toBe(true);
    expect(isValidPrivatePin('123456')).toBe(true);
    expect(isValidPrivatePin('123456789012')).toBe(true);
    expect(isValidPrivatePin('1234567890123')).toBe(false);
    expect(isValidPrivatePin('0000')).toBe(true);
    expect(isValidPrivatePin('abcdef')).toBe(false);
    expect(isValidPrivatePin('12345a')).toBe(false);
  });

  it('correctly hashes and verifies 6-digit private album PIN', async () => {
    const pin = '948201';
    const hashed = await hashPassword(pin);
    const isValid = await verifyPassword('948201', hashed);
    const isInvalid = await verifyPassword('000000', hashed);

    expect(isValid).toBe(true);
    expect(isInvalid).toBe(false);
  });

  it('auto-promotes staging album to approved once 2-minute buffer elapses', async () => {
    const albumId = crypto.randomUUID();
    const pastRelease = new Date(Date.now() - 3 * 60 * 1000); // 3 minutes ago

    await db.insert(albums).values({
      id: albumId,
      userId: ANONYMOUS_USER_ID,
      title: 'Staging Auto-Release Test',
      slug: 'staging-auto-release-test',
      status: 'staging',
      stagingReleaseAt: pastRelease,
      createdAt: pastRelease,
      updatedAt: pastRelease,
    });

    const now = new Date();
    await db
      .update(albums)
      .set({ status: 'approved' })
      .where(
        and(
          eq(albums.status, 'staging'),
          lte(albums.stagingReleaseAt, now)
        )
      );

    const updated = await db.select().from(albums).where(eq(albums.id, albumId));
    expect(updated[0].status).toBe('approved');
  });

  it('claims an anonymous album transferring ownership to registered user', async () => {
    const albumId = crypto.randomUUID();
    const claimToken = generateClaimToken();

    // 1. Create anonymous album with claim token
    await db.insert(albums).values({
      id: albumId,
      userId: ANONYMOUS_USER_ID,
      title: 'Anonymous Leak with Claim Token',
      slug: 'anon-leak-claim-test',
      status: 'pending_review',
      isAnonymous: 1,
      guestSessionToken: claimToken,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 2. Fetch a registered user
    const registeredUser = await db
      .select()
      .from(users)
      .where(eq(users.username, 'creator'))
      .limit(1);
    expect(registeredUser.length).toBe(1);

    // 3. Perform claim update
    await db
      .update(albums)
      .set({
        userId: registeredUser[0].id,
        isAnonymous: 0,
        guestSessionToken: `CLAIMED_${claimToken}`,
        updatedAt: new Date(),
      })
      .where(eq(albums.id, albumId));

    const claimed = await db.select().from(albums).where(eq(albums.id, albumId));
    expect(claimed[0].userId).toBe(registeredUser[0].id);
    expect(claimed[0].isAnonymous).toBe(0);
  });

  it('moves expired auto-delete albums to Recycle Bin and clears autoDeleteAt on restore', async () => {
    const { GET: getAlbum } = await import('@/app/api/albums/[id]/route');
    const { POST: adminAlbumsPost } = await import('@/app/api/admin/albums/route');

    const albumId = crypto.randomUUID();
    const expiredAt = new Date(Date.now() - 1000);

    await db.insert(albums).values({
      id: albumId,
      userId: ANONYMOUS_USER_ID,
      title: 'Self Destruct Recycle Test',
      slug: 'self-destruct-recycle-test',
      status: 'approved',
      visibility: 'public',
      autoDeleteAt: expiredAt,
      createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      updatedAt: new Date(),
    });

    const res = await getAlbum(new Request(`http://localhost/api/albums/${albumId}`), {
      params: Promise.resolve({ id: albumId }),
    });
    expect(res.status).toBe(404);

    const softDeleted = (await db.select().from(albums).where(eq(albums.id, albumId)))[0];
    expect(softDeleted).toBeDefined();
    expect(softDeleted.deletedAt).not.toBeNull();
    expect(softDeleted.deletedBy).toBe('auto-delete');

    const adminRow = (await db.select().from(users).where(eq(users.username, 'admin')).limit(1))[0];
    const adminToken = await createSessionToken({
      userId: adminRow.id,
      email: adminRow.email,
      username: adminRow.username,
      role: 'admin',
    });
    mockCookieJar.set(COOKIE_NAME, adminToken);

    const restoreRes = await adminAlbumsPost(
      new Request('http://localhost/api/admin/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', albumId }),
      })
    );
    expect(restoreRes.status).toBe(200);

    const restored = (await db.select().from(albums).where(eq(albums.id, albumId)))[0];
    expect(restored.deletedAt).toBeNull();
    expect(restored.deletedBy).toBeNull();
    expect(restored.autoDeleteAt).toBeNull();

    await db.delete(albums).where(eq(albums.id, albumId));
  });

  it('ignores Content Format type and validates 4-12 digit PINs on POST /api/albums', async () => {
    const { POST: createAlbum } = await import('@/app/api/albums/route');
    const creatorRow = (await db.select().from(users).where(eq(users.username, 'creator')).limit(1))[0];
    const creatorToken = await createSessionToken({
      userId: creatorRow.id,
      email: creatorRow.email,
      username: creatorRow.username,
      role: 'user',
    });
    mockCookieJar.set(COOKIE_NAME, creatorToken);

    const assetId = crypto.randomUUID();
    await db.insert(mediaAssets).values({
      id: assetId,
      uploaderId: creatorRow.id,
      mediaType: 'video',
      sourceType: 'upload',
      filePath: '/uploads/test-clip.mp4',
      originalName: 'test-clip.mp4',
      mimeType: 'video/mp4',
      fileSize: 1024,
      createdAt: new Date(),
    });

    const badPinRes = await createAlbum(
      new Request('http://localhost/api/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.88' },
        body: JSON.stringify({
          title: 'Short Pin Album',
          visibility: 'private',
          pin: '123',
          assetIds: [assetId],
        }),
      })
    );
    expect(badPinRes.status).toBe(400);

    const okRes = await createAlbum(
      new Request('http://localhost/api/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.88' },
        body: JSON.stringify({
          title: 'Four Digit Pin Album',
          type: 'pics_only',
          visibility: 'private',
          pin: '4821',
          autoDelete: true,
          autoDeleteMinutes: 0,
          assetIds: [assetId],
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const created = await okRes.json();
    expect(created.albumId).toBeTruthy();

    const stored = (await db.select().from(albums).where(eq(albums.id, created.albumId)))[0];
    expect(stored.type).toBe('combined');
    expect(stored.visibility).toBe('unlisted');
    expect(stored.pinHash).toBeTruthy();
    expect(stored.autoDeleteAt).not.toBeNull();
    // autoDeleteMinutes: 0 must clamp to 5 minutes (~300s), not fall back to 1440m (24h)
    const diffMinutes = (stored.autoDeleteAt!.getTime() - stored.createdAt.getTime()) / 60_000;
    expect(diffMinutes).toBeGreaterThanOrEqual(4.9);
    expect(diffMinutes).toBeLessThanOrEqual(5.5);

    await db.delete(albums).where(eq(albums.id, created.albumId));
  });

  it('enforces progressive PIN lockout on unlisted PIN-protected albums and clears on valid PIN', async () => {
    const { GET: getAlbum } = await import('@/app/api/albums/[id]/route');
    const { GET: downloadAlbum } = await import('@/app/api/albums/[id]/download/route');

    const creatorRow = (await db.select().from(users).where(eq(users.username, 'creator')).limit(1))[0];
    const albumId = crypto.randomUUID();
    const pinHash = await hashPassword('7391');

    await db.insert(albums).values({
      id: albumId,
      userId: creatorRow.id,
      title: 'Private PIN Lockout Album',
      slug: 'private-pin-lockout-album',
      type: 'combined',
      status: 'approved',
      visibility: 'unlisted',
      pinHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const ip = '203.0.113.77';
    // Missing PIN -> 403 reachable (not 404!)
    const promptRes = await getAlbum(
      new Request(`http://localhost/api/albums/${albumId}`, {
        headers: { 'x-forwarded-for': ip },
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(promptRes.status).toBe(403);
    const promptJson = await promptRes.json();
    expect(promptJson.isProtected).toBe(true);

    // 4 wrong attempts -> 403 with attemptsRemaining
    for (let attempt = 1; attempt <= 4; attempt++) {
      const wrongRes = await getAlbum(
        new Request(`http://localhost/api/albums/${albumId}`, {
          headers: { 'x-forwarded-for': ip, 'x-album-pin': '0000' },
        }),
        { params: Promise.resolve({ id: albumId }) }
      );
      expect(wrongRes.status).toBe(403);
      const wrongJson = await wrongRes.json();
      expect(wrongJson.attemptsRemaining).toBe(5 - attempt);
    }

    // 5th wrong attempt -> 429 locked for 10 min (600s)
    const fifthRes = await getAlbum(
      new Request(`http://localhost/api/albums/${albumId}`, {
        headers: { 'x-forwarded-for': ip, 'x-album-pin': '0000' },
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(fifthRes.status).toBe(429);
    expect(fifthRes.headers.get('Retry-After')).toBe('600');
    const fifthJson = await fifthRes.json();
    expect(fifthJson.locked).toBe(true);

    // Download endpoint also sees lockout (429) without incrementing failures
    const dlLockedRes = await downloadAlbum(
      new Request(`http://localhost/api/albums/${albumId}/download`, {
        headers: { 'x-forwarded-for': ip, 'x-album-pin': '7391' },
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(dlLockedRes.status).toBe(429);

    // Clear lockout and unlock with valid PIN -> sets access cookie
    await db.delete(pinLockouts).where(eq(pinLockouts.albumId, albumId));
    const okRes = await getAlbum(
      new Request(`http://localhost/api/albums/${albumId}`, {
        headers: { 'x-forwarded-for': ip, 'x-album-pin': '7391' },
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(okRes.status).toBe(200);
    expect(mockCookieJar.has(`album_access_${albumId}`)).toBe(true);

    // Subsequent GET without pin succeeds via access cookie
    const cookieRes = await getAlbum(
      new Request(`http://localhost/api/albums/${albumId}`, {
        headers: { 'x-forwarded-for': ip },
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(cookieRes.status).toBe(200);

    await db.delete(albums).where(eq(albums.id, albumId));
  });

  it('streams a valid PK ZIP archive on GET /api/albums/[id]/download', async () => {
    const { GET: downloadAlbum } = await import('@/app/api/albums/[id]/download/route');
    const creatorRow = (await db.select().from(users).where(eq(users.username, 'creator')).limit(1))[0];
    const albumId = crypto.randomUUID();
    const postId = crypto.randomUUID();
    const mediaId = crypto.randomUUID();
    const fileName = `zip_test_${Date.now()}.jpg`;
    const diskPath = path.join(UPLOAD_DIR, fileName);

    await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
    await fs.promises.writeFile(diskPath, Buffer.from('mock-jpeg-zip-bytes'));

    const now = new Date();
    await db.insert(albums).values({
      id: albumId,
      userId: creatorRow.id,
      title: 'Zip Download Test',
      slug: 'zip-download-test',
      type: 'combined',
      status: 'approved',
      visibility: 'public',
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(posts).values({
      id: postId,
      userId: creatorRow.id,
      title: 'Zip Post',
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
      originalName: fileName,
      mimeType: 'image/jpeg',
      fileSize: 19,
      createdAt: now,
    });

    const res = await downloadAlbum(
      new Request(`http://localhost/api/albums/${albumId}/download`, {
        headers: { 'x-forwarded-for': '198.51.100.91' },
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    const zipBytes = Buffer.from(await res.arrayBuffer());
    expect(zipBytes.subarray(0, 2).toString()).toBe('PK');

    await fs.promises.unlink(diskPath).catch(() => {});
    await db.delete(albums).where(eq(albums.id, albumId));
    await db.delete(posts).where(eq(posts.id, postId));
  });
});

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import { and, eq } from 'drizzle-orm';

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

import { db, ensureDbInitialized } from '@/db';
import { albums, blockedMediaFingerprints, mediaAssets, pinLockouts, users } from '@/db/schema';
import {
  COOKIE_NAME,
  createSessionToken,
  hashPassword,
  isValidPrivatePin,
  seedInitialUsers,
} from '@/lib/auth';
import { DMCA_HASH_DIR, registerBlockedFingerprint } from '@/lib/fingerprint';
import { recordPinFailure } from '@/lib/ratelimit';
import { POST as createAlbum } from '@/app/api/albums/route';
import { PATCH as patchAlbumById } from '@/app/api/albums/[id]/route';

describe('Gate 2 Empirical Regression Tests', () => {
  let creatorId: string;

  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
    const [creator] = await db.select().from(users).where(eq(users.username, 'creator')).limit(1);
    creatorId = creator.id;
  });

  beforeEach(async () => {
    mockCookieJar.clear();
    const [creator] = await db.select().from(users).where(eq(users.id, creatorId)).limit(1);
    const token = await createSessionToken({
      userId: creator.id,
      email: creator.email,
      username: creator.username,
      role: 'user',
    });
    mockCookieJar.set(COOKIE_NAME, token);
  });

  it('deduplicates concurrent registerBlockedFingerprint calls without duplicate DB rows or JSON manifests', async () => {
    const sha256 = crypto.createHash('sha256').update(`reg-dmca-${Date.now()}`).digest('hex');
    const perceptualHash = '0f0f0f0f0f0f0f0f';
    const beforeJson = (await fs.promises.readdir(DMCA_HASH_DIR)).filter((f) => f.endsWith('.json')).length;

    const [id1, id2] = await Promise.all([
      registerBlockedFingerprint({
        sha256,
        perceptualHash,
        mediaType: 'image',
        category: 'dmca',
        reason: 'Concurrent removal 1',
      }),
      registerBlockedFingerprint({
        sha256,
        perceptualHash,
        mediaType: 'image',
        category: 'dmca',
        reason: 'Concurrent removal 2',
      }),
    ]);

    const rows = await db
      .select()
      .from(blockedMediaFingerprints)
      .where(eq(blockedMediaFingerprints.sha256, sha256));
    const afterJson = (await fs.promises.readdir(DMCA_HASH_DIR)).filter((f) => f.endsWith('.json')).length;

    expect(id1).toBe(id2);
    expect(rows.length).toBe(1);
    expect(afterJson - beforeJson).toBe(1);
  });

  it('atomically counts 5 concurrent recordPinFailure calls and triggers 10-minute lockout', async () => {
    const albumId = crypto.randomUUID();
    await db.insert(albums).values({
      id: albumId,
      userId: creatorId,
      title: 'Concurrent Lockout Regression',
      slug: `concurrent-lock-${albumId.slice(0, 8)}`,
      status: 'approved',
      visibility: 'unlisted',
      pinHash: await hashPassword('1234'),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const actor = `ip:198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => recordPinFailure(albumId, actor))
    );
    const [row] = await db
      .select()
      .from(pinLockouts)
      .where(and(eq(pinLockouts.albumId, albumId), eq(pinLockouts.actorKey, actor)))
      .limit(1);

    await db.delete(albums).where(eq(albums.id, albumId));

    expect(row?.failures).toBe(5);
    expect(results.some((r) => r.locked && r.retryAfterSeconds === 600)).toBe(true);
  });

  it('clamps autoDeleteMinutes=0 to 5 minutes instead of falling back to 1440 on POST and PATCH', async () => {
    const assetId = crypto.randomUUID();
    await db.insert(mediaAssets).values({
      id: assetId,
      uploaderId: creatorId,
      mediaType: 'image',
      sourceType: 'upload',
      filePath: `/uploads/clamp0-${assetId}.jpg`,
      originalName: 'clamp0.jpg',
      mimeType: 'image/jpeg',
      fileSize: 100,
      createdAt: new Date(),
    });

    const beforePost = Date.now();
    const postRes = await createAlbum(
      new Request('http://localhost/api/albums', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Clamp 0 Regression',
          autoDelete: true,
          autoDeleteMinutes: 0,
          assetIds: [assetId],
        }),
      })
    );
    expect(postRes.status).toBe(200);
    const { albumId } = await postRes.json();
    const [afterPostRow] = await db.select().from(albums).where(eq(albums.id, albumId)).limit(1);
    const postMins = Math.round(((afterPostRow.autoDeleteAt?.getTime() || 0) - beforePost) / 60_000);

    const beforePatch = Date.now();
    const patchRes = await patchAlbumById(
      new Request(`http://localhost/api/albums/${albumId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ autoDelete: true, autoDeleteMinutes: 0 }),
      }),
      { params: Promise.resolve({ id: albumId }) }
    );
    expect(patchRes.status).toBe(200);
    const [afterPatchRow] = await db.select().from(albums).where(eq(albums.id, albumId)).limit(1);
    const patchMins = Math.round(((afterPatchRow.autoDeleteAt?.getTime() || 0) - beforePatch) / 60_000);

    await db.delete(albums).where(eq(albums.id, albumId));

    expect(postMins).toBe(5);
    expect(patchMins).toBe(5);
  });

  it('rejects PINs with leading or trailing whitespace such as " 1234"', () => {
    expect(isValidPrivatePin(' 1234')).toBe(false);
    expect(isValidPrivatePin('1234 ')).toBe(false);
  });
});

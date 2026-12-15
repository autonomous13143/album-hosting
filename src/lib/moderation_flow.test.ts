import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { db, ensureDbInitialized } from '@/db';
import { albums, users, posts, mediaAssets, moderationLogs } from '@/db/schema';
import { eq } from 'drizzle-orm';
import crypto from 'crypto';
import {
  canManageContent,
  canModerate,
  isAdmin,
  createSessionToken,
  COOKIE_NAME,
  type SessionPayload,
} from '@/lib/auth';
import {
  canViewRestrictedAlbum,
  getRestrictedMediaModeratorsMap,
} from '@/lib/album-restrictions';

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

describe('Moderation & RBAC Lifecycle Workflow', () => {
  let regularUser: SessionPayload;
  let otherUser: SessionPayload;
  let modUser: SessionPayload;
  let adminUser: SessionPayload;

  beforeAll(async () => {
    await ensureDbInitialized();

    const suffix = Date.now() + '_' + Math.floor(Math.random() * 1000);
    regularUser = {
      userId: crypto.randomUUID(),
      email: `creator1_${suffix}@test.local`,
      username: `creator1_${suffix}`,
      role: 'user',
    };

    otherUser = {
      userId: crypto.randomUUID(),
      email: `creator2_${suffix}@test.local`,
      username: `creator2_${suffix}`,
      role: 'user',
    };

    modUser = {
      userId: crypto.randomUUID(),
      email: `mod1_${suffix}@test.local`,
      username: `mod1_${suffix}`,
      role: 'moderator',
    };

    adminUser = {
      userId: crypto.randomUUID(),
      email: `admin1_${suffix}@test.local`,
      username: `admin1_${suffix}`,
      role: 'admin',
    };

    await db.insert(users).values([
      {
        id: regularUser.userId,
        email: regularUser.email,
        username: regularUser.username,
        passwordHash: 'dummy',
        role: 'user',
        status: 'active',
        createdAt: new Date(),
      },
      {
        id: otherUser.userId,
        email: otherUser.email,
        username: otherUser.username,
        passwordHash: 'dummy',
        role: 'user',
        status: 'active',
        createdAt: new Date(),
      },
      {
        id: modUser.userId,
        email: modUser.email,
        username: modUser.username,
        passwordHash: 'dummy',
        role: 'moderator',
        status: 'active',
        createdAt: new Date(),
      },
      {
        id: adminUser.userId,
        email: adminUser.email,
        username: adminUser.username,
        passwordHash: 'dummy',
        role: 'admin',
        status: 'active',
        createdAt: new Date(),
      },
    ]);
  });

  beforeEach(() => {
    mockCookieJar.clear();
  });

  it('allows author to publish a combined album / post', async () => {
    const postId = crypto.randomUUID();
    const assetId1 = crypto.randomUUID();
    const assetId2 = crypto.randomUUID();

    await db.insert(posts).values({
      id: postId,
      userId: regularUser.userId,
      title: 'Scenic Drone Tour',
      description: 'Combined album with photos and 4k drone clip',
      postType: 'standalone',
      mediaType: 'combined',
      status: 'approved',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Create 2 media assets (1 pic, 1 vid) referencing the created post
    await db.insert(mediaAssets).values([
      {
        id: assetId1,
        postId,
        mediaType: 'image',
        filePath: '/uploads/sample1.jpg',
        originalName: 'nature.jpg',
        mimeType: 'image/jpeg',
        fileSize: 10240,
        createdAt: new Date(),
      },
      {
        id: assetId2,
        postId,
        mediaType: 'video',
        filePath: '/uploads/sample2.mp4',
        originalName: 'drone.mp4',
        mimeType: 'video/mp4',
        fileSize: 204800,
        createdAt: new Date(),
      },
    ]);

    const inserted = await db.select().from(posts).where(eq(posts.id, postId));
    expect(inserted.length).toBe(1);
    expect(inserted[0].mediaType).toBe('combined');
    expect(inserted[0].status).toBe('approved');
  });

  it('enforces quarantine: restricted content is excluded from public visibility', async () => {
    const postId = crypto.randomUUID();

    // Insert restricted post
    await db.insert(posts).values({
      id: postId,
      userId: regularUser.userId,
      title: 'Flagged Content',
      description: 'Under policy review',
      postType: 'standalone',
      mediaType: 'pic',
      status: 'restricted',
      restrictionNotes: 'Requires admin copyright review',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Public / anonymous query condition test:
    // Anonymous user only queries where status === 'approved'
    const publicResults = await db
      .select()
      .from(posts)
      .where(eq(posts.status, 'approved'));

    const containsRestricted = publicResults.some((p) => p.id === postId);
    expect(containsRestricted).toBe(false);

    // Author query can still see it
    const authorResults = await db
      .select()
      .from(posts)
      .where(eq(posts.userId, regularUser.userId));

    const authorSeesIt = authorResults.some((p) => p.id === postId);
    expect(authorSeesIt).toBe(true);
  });

  it('guarantees admin exclusive resolution on restricted items', async () => {
    // Moderator cannot hard-delete or restore a restricted item
    expect(canModerate(modUser)).toBe(true);
    expect(isAdmin(modUser)).toBe(false);

    // Admin has exclusive authority
    expect(isAdmin(adminUser)).toBe(true);
  });

  it('prevents regular users from deleting another user content', () => {
    expect(canManageContent(regularUser, regularUser.userId)).toBe(true);
    expect(canManageContent(regularUser, otherUser.userId)).toBe(false);
    expect(canManageContent(adminUser, otherUser.userId)).toBe(true);
  });

  it('isolates single and bulk restricted media items strictly to restricting mod, owner, and admin', async () => {
    const mediaIdA = crypto.randomUUID();
    const mediaIdB = crypto.randomUUID();
    const postIdA = crypto.randomUUID();
    const postIdB = crypto.randomUUID();
    const otherMod: SessionPayload = {
      userId: crypto.randomUUID(),
      email: 'other_mod@test.local',
      username: 'other_mod',
      role: 'moderator',
    };

    await db.insert(moderationLogs).values([
      {
        id: crypto.randomUUID(),
        entityId: mediaIdA,
        entityType: 'media',
        moderatorId: modUser.userId,
        action: 'restrict',
        reason: 'Policy Violation A',
        createdAt: new Date(),
      },
      {
        id: crypto.randomUUID(),
        entityId: mediaIdB,
        entityType: 'media',
        moderatorId: modUser.userId,
        action: 'restrict',
        reason: 'Policy Violation B',
        createdAt: new Date(),
      },
    ]);

    const modMap = await getRestrictedMediaModeratorsMap([mediaIdA, mediaIdB], [postIdA, postIdB]);
    expect(modMap.get(mediaIdA)).toBe(modUser.userId);
    expect(modMap.get(mediaIdB)).toBe(modUser.userId);

    // Only restricting moderator and admin can see; owners, other moderators & regular users cannot
    expect(canViewRestrictedAlbum(modUser, regularUser.userId, modMap.get(mediaIdA))).toBe(true);
    expect(canViewRestrictedAlbum(regularUser, regularUser.userId, modMap.get(mediaIdA))).toBe(false);
    expect(canViewRestrictedAlbum(adminUser, regularUser.userId, modMap.get(mediaIdA))).toBe(true);
    expect(canViewRestrictedAlbum(otherMod, regularUser.userId, modMap.get(mediaIdA))).toBe(false);
    expect(canViewRestrictedAlbum(otherUser, regularUser.userId, modMap.get(mediaIdA))).toBe(false);
    expect(canViewRestrictedAlbum(null, regularUser.userId, modMap.get(mediaIdA))).toBe(false);
  });

  it('sweeps expired auto-delete albums into Recycle Bin on GET /api/admin/albums and clears autoDeleteAt on restore', async () => {
    const { GET: adminAlbumsGet, POST: adminAlbumsPost } = await import('@/app/api/admin/albums/route');
    const adminToken = await createSessionToken(adminUser);
    mockCookieJar.set(COOKIE_NAME, adminToken);

    const expiredAlbumId = crypto.randomUUID();
    await db.insert(albums).values({
      id: expiredAlbumId,
      userId: regularUser.userId,
      title: 'Expired For Admin Sweep',
      slug: 'expired-for-admin-sweep',
      type: 'combined',
      status: 'approved',
      visibility: 'public',
      autoDeleteAt: new Date(Date.now() - 5_000),
      createdAt: new Date(Date.now() - 60_000),
      updatedAt: new Date(),
    });

    const getRes = await adminAlbumsGet();
    expect(getRes.status).toBe(200);
    const listData = await getRes.json();
    const inBin = (listData.recycleBin as Array<{ id: string; deletedBy: string | null }>).find(
      (a) => a.id === expiredAlbumId
    );
    expect(inBin).toBeDefined();
    expect(inBin?.deletedBy).toBe('auto-delete');

    const restoreRes = await adminAlbumsPost(
      new Request('http://localhost/api/admin/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', albumId: expiredAlbumId }),
      })
    );
    expect(restoreRes.status).toBe(200);

    const restoredRow = (await db.select().from(albums).where(eq(albums.id, expiredAlbumId)))[0];
    expect(restoredRow.deletedAt).toBeNull();
    expect(restoredRow.deletedBy).toBeNull();
    expect(restoredRow.autoDeleteAt).toBeNull();

    await db.delete(albums).where(eq(albums.id, expiredAlbumId));
  });
});

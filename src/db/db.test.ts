import { describe, it, expect, beforeAll } from 'vitest';
import { db, ensureDbInitialized } from './index';
import { users, albums, mediaAssets, dmcaTickets, dmcaMessages, views, likes, pinLockouts } from './schema';
import { eq, sql } from 'drizzle-orm';
import crypto from 'crypto';

describe('Database Initialization & Schema Expansion (Milestone 1.1)', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
  });

  it('initializes tables and allows inserting/querying a user with mod highlights', async () => {
    const testId = crypto.randomUUID();
    const testEmail = `mod_${Date.now()}@example.com`;
    const testUsername = `mod_${Date.now()}`;

    await db.insert(users).values({
      id: testId,
      email: testEmail,
      username: testUsername,
      passwordHash: 'dummyhash',
      role: 'moderator',
      isModHighlighted: 1, // Blue Tick & [✓ MOD]
      badges: JSON.stringify(['Queue Crusher', 'Eagle Eye']),
      status: 'active',
      createdAt: new Date(),
    });

    const found = await db.select().from(users).where(eq(users.id, testId));
    expect(found.length).toBe(1);
    expect(found[0].email).toBe(testEmail);
    expect(found[0].role).toBe('moderator');
    expect(found[0].isModHighlighted).toBe(1);
    expect(JSON.parse(found[0].badges || '[]')).toContain('Queue Crusher');
  });

  it('supports albums with 2-3 min staging timer, private PIN, and 24h auto-delete', async () => {
    const userId = crypto.randomUUID();
    await db.insert(users).values({
      id: userId,
      email: `creator_${Date.now()}@example.com`,
      username: `creator_${Date.now()}`,
      passwordHash: 'dummy',
      role: 'user',
      status: 'active',
      createdAt: new Date(),
    });

    const albumId = crypto.randomUUID();
    const now = new Date();
    const stagingRelease = new Date(now.getTime() + 3 * 60 * 1000); // 3 minutes later
    const autoDelete = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24 hours later

    await db.insert(albums).values({
      id: albumId,
      userId,
      title: 'Neon Cyberpunk Shibuya',
      slug: 'neon-cyberpunk-shibuya',
      type: 'combined',
      rating: 'nsfw',
      status: 'staging',
      stagingReleaseAt: stagingRelease,
      visibility: 'unlisted',
      pinHash: 'hashed_pin_1234',
      autoDeleteAt: autoDelete,
      viewCount: 0,
      likeCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    const found = await db.select().from(albums).where(eq(albums.id, albumId));
    expect(found.length).toBe(1);
    expect(found[0].slug).toBe('neon-cyberpunk-shibuya');
    expect(found[0].status).toBe('staging');
    expect(found[0].visibility).toBe('unlisted');
    expect(found[0].pinHash).toBe('hashed_pin_1234');
    expect(found[0].stagingReleaseAt?.getTime()).toBeGreaterThan(now.getTime());
    expect(found[0].autoDeleteAt?.getTime()).toBeGreaterThan(now.getTime());
  });

  it('persists media assets with sequential naming and video poster frame', async () => {
    const assetId = crypto.randomUUID();
    await db.insert(mediaAssets).values({
      id: assetId,
      mediaType: 'video',
      filePath: '/uploads/neon-cyberpunk-shibuya_01_a8f9c1.mp4',
      originalName: 'raw_recording.mp4',
      formattedName: 'neon-cyberpunk-shibuya_01.mp4',
      posterPath: '/uploads/posters/neon-cyberpunk-shibuya_01_thumb.jpg',
      mimeType: 'video/mp4',
      fileSize: 45_000_000,
      duration: 185,
      exifStripped: 1,
      createdAt: new Date(),
    });

    const found = await db.select().from(mediaAssets).where(eq(mediaAssets.id, assetId));
    expect(found.length).toBe(1);
    expect(found[0].formattedName).toBe('neon-cyberpunk-shibuya_01.mp4');
    expect(found[0].posterPath).toContain('thumb.jpg');
    expect(found[0].exifStripped).toBe(1);
  });

  it('manages DMCA tickets with tracking tokens, 24h SLA, and two-way messages', async () => {
    const ticketId = crypto.randomUUID();
    const token = `DMCA-${Date.now()}-TEST`;
    const now = new Date();
    const slaDue = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    await db.insert(dmcaTickets).values({
      id: ticketId,
      token,
      fullName: 'Jane Copyright Owner',
      email: 'jane@copyright.org',
      workDescription: 'Original photography series from Tokyo 2026',
      originalWorkUrl: 'https://jane.photo/tokyo-2026',
      infringingUrls: JSON.stringify(['https://mysite.com/albums/neon-cyberpunk-shibuya']),
      swornPerjuryAffirmed: 1,
      signature: 'Jane Copyright Owner',
      status: 'received',
      slaDueAt: slaDue,
      createdAt: now,
      updatedAt: now,
    });

    // Add a message from staff to complainant
    const messageId = crypto.randomUUID();
    await db.insert(dmcaMessages).values({
      id: messageId,
      ticketId,
      senderType: 'staff',
      senderName: 'Admin Moderator [✓ MOD]',
      message: 'We have received your claim and placed a temporary freeze on the album pending review.',
      createdAt: new Date(),
    });

    const foundTicket = await db.select().from(dmcaTickets).where(eq(dmcaTickets.token, token));
    expect(foundTicket.length).toBe(1);
    expect(foundTicket[0].fullName).toBe('Jane Copyright Owner');
    expect(foundTicket[0].status).toBe('received');

    const foundMessages = await db.select().from(dmcaMessages).where(eq(dmcaMessages.ticketId, ticketId));
    expect(foundMessages.length).toBe(1);
    expect(foundMessages[0].senderType).toBe('staff');
    expect(foundMessages[0].message).toContain('temporary freeze');
  });

  it('tracks views and likes with session hash debouncing', async () => {
    const albumId = crypto.randomUUID();
    const sessionHash = crypto.createHash('sha256').update('192.168.1.1:salt').digest('hex');

    // Create stub album
    const userId = crypto.randomUUID();
    await db.insert(users).values({
      id: userId,
      email: `viewer_${Date.now()}@example.com`,
      username: `viewer_${Date.now()}`,
      passwordHash: 'dummy',
      role: 'user',
      status: 'active',
      createdAt: new Date(),
    });

    await db.insert(albums).values({
      id: albumId,
      userId,
      title: 'Engagement Test Album',
      slug: 'engagement-test-album',
      type: 'pics_only',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Insert view and like
    await db.insert(views).values({
      id: crypto.randomUUID(),
      albumId,
      sessionHash,
      createdAt: new Date(),
    });

    await db.insert(likes).values({
      id: crypto.randomUUID(),
      albumId,
      sessionHash,
      createdAt: new Date(),
    });

    const albumViews = await db.select().from(views).where(eq(views.albumId, albumId));
    const albumLikes = await db.select().from(likes).where(eq(likes.albumId, albumId));
    expect(albumViews.length).toBe(1);
    expect(albumLikes.length).toBe(1);
  });

  it('supports pin_lockouts persistence and numeric count() coercion', async () => {
    const userId = crypto.randomUUID();
    await db.insert(users).values({
      id: userId,
      email: `pin_db_${Date.now()}@example.com`,
      username: `pin_db_${Date.now()}`,
      passwordHash: 'dummy',
      role: 'user',
      status: 'active',
      createdAt: new Date(),
    });

    const albumId = crypto.randomUUID();
    const now = new Date();
    await db.insert(albums).values({
      id: albumId,
      userId,
      title: 'Pin Lockout Schema Test',
      slug: `pin-schema-${albumId.slice(0, 8)}`,
      createdAt: now,
      updatedAt: now,
    });

    const actorKey = 'ip:192.0.2.55';
    const lockUntil = new Date(now.getTime() + 600_000);
    await db.insert(pinLockouts).values({
      id: `${albumId}:${actorKey}`,
      albumId,
      actorKey,
      failures: 5,
      lockedUntil: lockUntil,
      updatedAt: now,
    });

    const [row] = await db.select().from(pinLockouts).where(eq(pinLockouts.id, `${albumId}:${actorKey}`));
    expect(row.failures).toBe(5);
    expect(row.lockedUntil).not.toBeNull();

    const countRows = await db
      .select({ count: sql<number>`count(*)` })
      .from(pinLockouts)
      .where(eq(pinLockouts.albumId, albumId));
    const coercedCount = Number(countRows[0]?.count ?? 0);
    expect(typeof coercedCount).toBe('number');
    expect(coercedCount).toBe(1);
  });
});


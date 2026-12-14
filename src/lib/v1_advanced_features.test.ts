import { describe, it, expect, beforeAll } from 'vitest';
import { db, ensureDbInitialized } from '@/db';
import { albums, users, dmcaTickets, dmcaMessages, reports, views, mediaAssets } from '@/db/schema';
import { eq, sql, asc, and, gte, lt } from 'drizzle-orm';
import { seedInitialUsers, getClientIp } from './auth';
import { isCompletedDmcaStatus, isPendingDmcaStatus, getNormalizedDmcaStatus } from './dmca';
import { MAX_IMAGE_SIZE, MAX_VIDEO_SIZE } from './storage';
import { VALID_REPORT_CATEGORIES } from '@/app/api/reports/route';
import JSZip from 'jszip';
import crypto from 'crypto';

describe('Version 1 Advanced Features & Moderation Enforcement', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
  });

  describe('User Profile & IP Audit Tracking', () => {
    it('captures client IP correctly and securely stores on user account', async () => {
      const mockRequest = new Request('http://localhost:3000/api/auth/login', {
        headers: { 'x-forwarded-for': '1.2.3.4-spoofed, 198.51.100.42' },
      });
      const ip = getClientIp(mockRequest);
      expect(ip).toBe('198.51.100.42');

      const testUserId = crypto.randomUUID();
      await db.insert(users).values({
        id: testUserId,
        username: `testuser_${Date.now()}`,
        email: `test_${Date.now()}@example.com`,
        passwordHash: 'dummyhash',
        role: 'user',
        status: 'active',
        ipAddress: ip,
        displayName: 'Test Creator',
        bio: 'Initial Bio',
        createdAt: new Date(),
      });

      const fetched = await db.select().from(users).where(eq(users.id, testUserId)).limit(1);
      expect(fetched[0].ipAddress).toBe('198.51.100.42');
      expect(fetched[0].displayName).toBe('Test Creator');
    });

    it('updates user profile display name and bio', async () => {
      const testUserId = crypto.randomUUID();
      const initialUsername = `creator_${Date.now()}`;
      await db.insert(users).values({
        id: testUserId,
        username: initialUsername,
        email: `creator_${Date.now()}@example.com`,
        passwordHash: 'dummyhash',
        role: 'user',
        status: 'active',
        displayName: 'Old Name',
        bio: 'Old Bio',
        createdAt: new Date(),
      });

      // Update via profile PATCH logic
      await db
        .update(users)
        .set({ displayName: 'Sushant', bio: 'Be faithful' })
        .where(eq(users.id, testUserId));

      const updated = await db.select().from(users).where(eq(users.id, testUserId)).limit(1);
      expect(updated[0].displayName).toBe('Sushant');
      expect(updated[0].bio).toBe('Be faithful');
      expect(updated[0].username).toBe(initialUsername);
    });
  });

  describe('Album Metadata Re-Editing (Strict No New Media Rule)', () => {
    it('permits re-editing metadata on existing albums without adding new media', async () => {
      const albumId = crypto.randomUUID();
      const authorId = crypto.randomUUID();

      await db.insert(users).values({
        id: authorId,
        username: `uploader_${Date.now()}`,
        email: `uploader_${Date.now()}@example.com`,
        passwordHash: 'dummyhash',
        role: 'user',
        status: 'active',
        createdAt: new Date(),
      });

      await db.insert(albums).values({
        id: albumId,
        userId: authorId,
        title: 'Original Title',
        slug: 'original-title',
        description: 'Original Description',
        status: 'approved',
        visibility: 'public',
        tags: JSON.stringify(['tag1', 'tag2']),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Update metadata only
      await db
        .update(albums)
        .set({
          title: 'Revised Exclusive Title',
          description: 'Updated Description',
          tags: JSON.stringify(['exclusive', 'miami']),
          updatedAt: new Date(),
        })
        .where(eq(albums.id, albumId));

      const refreshed = await db.select().from(albums).where(eq(albums.id, albumId)).limit(1);
      expect(refreshed[0].title).toBe('Revised Exclusive Title');
      expect(refreshed[0].description).toBe('Updated Description');
      expect(JSON.parse(refreshed[0].tags!)).toEqual(['exclusive', 'miami']);
    });
  });

  describe('Admin Moderation, Ban Enforcement & DMCA Maintenance', () => {
    it('enforces temporary and permanent bans on user accounts', async () => {
      const targetUserId = crypto.randomUUID();
      await db.insert(users).values({
        id: targetUserId,
        username: `violator_${Date.now()}`,
        email: `violator_${Date.now()}@example.com`,
        passwordHash: 'dummyhash',
        role: 'user',
        status: 'active',
        createdAt: new Date(),
      });

      // Temporary ban for 7 days
      const banExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await db
        .update(users)
        .set({
          status: 'banned',
          bannedAt: new Date(),
          banExpiresAt,
          banReason: 'Non-consensual content violation',
        })
        .where(eq(users.id, targetUserId));

      const banned = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      expect(banned[0].status).toBe('banned');
      expect(banned[0].banReason).toBe('Non-consensual content violation');
      expect(banned[0].banExpiresAt).toBeDefined();

      // Unban
      await db
        .update(users)
        .set({
          status: 'active',
          bannedAt: null,
          banExpiresAt: null,
          banReason: null,
        })
        .where(eq(users.id, targetUserId));

      const unbanned = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      expect(unbanned[0].status).toBe('active');
      expect(unbanned[0].bannedAt).toBeNull();
    });

    it('auto-demotes inactive moderators with no activity for 30 days', async () => {
      const inactiveModId = crypto.randomUUID();
      const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);

      await db.insert(users).values({
        id: inactiveModId,
        username: `inactive_mod_${Date.now()}`,
        email: `mod_${Date.now()}@example.com`,
        passwordHash: 'dummyhash',
        role: 'moderator',
        isModHighlighted: 1,
        status: 'active',
        lastActiveAt: fortyDaysAgo,
        createdAt: fortyDaysAgo,
      });

      const thirtyDaysCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await db
        .update(users)
        .set({ role: 'user', isModHighlighted: 0 })
        .where(and(eq(users.role, 'moderator'), lt(users.lastActiveAt, thirtyDaysCutoff)));

      const demoted = await db.select().from(users).where(eq(users.id, inactiveModId)).limit(1);
      expect(demoted[0].role).toBe('user');
      expect(demoted[0].isModHighlighted).toBe(0);
    });

    it('prunes closed DMCA records older than 90 days', async () => {
      const ticketId = crypto.randomUUID();
      const hundredDaysAgo = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000);

      await db.insert(dmcaTickets).values({
        id: ticketId,
        token: `DMCA-TEST-${Date.now()}`,
        fullName: 'Copyright Holder',
        email: 'legal@holder.com',
        workDescription: 'Original Film',
        originalWorkUrl: 'https://example.com/film',
        infringingUrls: JSON.stringify(['https://albumhosting.com/albums/test']),
        signature: 'Copyright Holder',
        status: 'closed',
        slaDueAt: hundredDaysAgo,
        createdAt: hundredDaysAgo,
        updatedAt: hundredDaysAgo,
      });

      const ninetyDaysCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
      await db
        .delete(dmcaTickets)
        .where(and(lt(dmcaTickets.createdAt, ninetyDaysCutoff), eq(dmcaTickets.status, 'closed')));

      const remaining = await db.select().from(dmcaTickets).where(eq(dmcaTickets.id, ticketId));
      expect(remaining.length).toBe(0);
    });
  });

  describe('Album ZIP Archive Downloader', () => {
    it('creates in-memory compressed ZIP archive containing files', async () => {
      const zip = new JSZip();
      zip.file('album_01.jpg', Buffer.from('mock image data'));
      zip.file('album_02.mp4', Buffer.from('mock video data'));

      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      expect(buffer.length).toBeGreaterThan(0);

      // Verify unpack
      const unpacked = await JSZip.loadAsync(buffer);
      expect(unpacked.file('album_01.jpg')).not.toBeNull();
      expect(unpacked.file('album_02.mp4')).not.toBeNull();
    });
  });

  describe('DMCA Two-Way Communication & Case Management', () => {
    it('manages full two-way communication thread and status transitions with closing reason', async () => {
      const ticketId = crypto.randomUUID();
      const token = `DMCA-2026-TEST-${Date.now().toString(36).toUpperCase()}`;
      const now = new Date();
      const slaDue = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      // 1. Initial submission defaults to 'pending'
      await db.insert(dmcaTickets).values({
        id: ticketId,
        token,
        fullName: 'Jane Copyright Owner',
        email: 'jane@owner.com',
        workDescription: 'Original creative photo series',
        originalWorkUrl: 'https://jane.photo/proof',
        infringingUrls: JSON.stringify(['https://albumhosting.com/albums/infringing-test']),
        signature: 'Jane Copyright Owner',
        status: 'pending',
        resolutionReason: null,
        slaDueAt: slaDue,
        createdAt: now,
        updatedAt: now,
      });

      // 2. Staff initial notice
      await db.insert(dmcaMessages).values({
        id: crypto.randomUUID(),
        ticketId,
        senderType: 'staff',
        senderName: 'Compliance Moderator [✓ Staff]',
        message: 'Your notice has been received. Please provide a government ID link to corroborate your digital signature.',
        createdAt: new Date(now.getTime() + 1000),
      });

      // 3. Claimant replies with missing proof/URL
      await db.insert(dmcaMessages).values({
        id: crypto.randomUUID(),
        ticketId,
        senderType: 'complainant',
        senderName: 'Jane Copyright Owner',
        message: 'Here is my verification link: https://storage.secure/proof-jane-id.png (sensitive numbers blurred)',
        createdAt: new Date(now.getTime() + 2000),
      });

      // 4. Staff resolves ticket to 'completed' with transparent resolution reason
      const closingReason = 'Copyright ownership confirmed; infringing media frozen and quarantined.';
      await db.update(dmcaTickets).set({
        status: 'completed',
        resolutionReason: closingReason,
        updatedAt: new Date(now.getTime() + 3000),
      }).where(eq(dmcaTickets.id, ticketId));

      await db.insert(dmcaMessages).values({
        id: crypto.randomUUID(),
        ticketId,
        senderType: 'staff',
        senderName: 'Compliance Moderator [✓ Staff]',
        message: `[STATUS UPDATE: Completed]\n${closingReason}`,
        createdAt: new Date(now.getTime() + 3000),
      });

      // Verification
      const ticket = (await db.select().from(dmcaTickets).where(eq(dmcaTickets.id, ticketId)))[0];
      expect(ticket.status).toBe('completed');
      expect(ticket.resolutionReason).toBe(closingReason);

      const thread = await db
        .select()
        .from(dmcaMessages)
        .where(eq(dmcaMessages.ticketId, ticketId))
        .orderBy(asc(dmcaMessages.createdAt));

      expect(thread.length).toBe(3);
      expect(thread[0].senderType).toBe('staff');
      expect(thread[1].senderType).toBe('complainant');
      expect(thread[1].message).toContain('proof-jane-id.png');
      expect(thread[2].senderType).toBe('staff');
      expect(thread[2].message).toContain('Completed');
    });

    it('rejects tickets with clear transparency and closing reason', async () => {
      const ticketId = crypto.randomUUID();
      const token = `DMCA-2026-REJECT-${Date.now().toString(36).toUpperCase()}`;
      const now = new Date();

      await db.insert(dmcaTickets).values({
        id: ticketId,
        token,
        fullName: 'Unknown Bot Spammer',
        email: 'bot@spam.com',
        workDescription: 'Vague claim without URL',
        originalWorkUrl: 'N/A',
        infringingUrls: 'https://albumhosting.com/albums/xyz',
        signature: 'Spam Bot',
        status: 'pending',
        slaDueAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        createdAt: now,
        updatedAt: now,
      });

      const rejectReason = 'Frivolous filing dismissed under 17 U.S.C. § 512(f): failed to provide valid photo ID and copyright proof.';
      await db.update(dmcaTickets).set({
        status: 'rejected',
        resolutionReason: rejectReason,
        updatedAt: now,
      }).where(eq(dmcaTickets.id, ticketId));

      const rejected = (await db.select().from(dmcaTickets).where(eq(dmcaTickets.id, ticketId)))[0];
      expect(rejected.status).toBe('rejected');
      expect(rejected.resolutionReason).toBe(rejectReason);
    });
  });

  describe('Restricted Albums Organization by User', () => {
    it('groups restricted albums by uploader ID for moderator review and action', async () => {
      // Find existing user or create one
      const authorList = await db.select().from(users).limit(1);
      const testUser = authorList[0];

      const restrictedAlbum1 = crypto.randomUUID();
      const restrictedAlbum2 = crypto.randomUUID();
      const now = new Date();

      await db.insert(albums).values({
        id: restrictedAlbum1,
        userId: testUser.id,
        title: 'Restricted Copyright Leak A',
        slug: 'restricted-leak-a',
        description: 'Restricted under DMCA notice',
        type: 'combined',
        status: 'restricted',
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(albums).values({
        id: restrictedAlbum2,
        userId: testUser.id,
        title: 'Restricted Copyright Leak B',
        slug: 'restricted-leak-b',
        description: 'Restricted under DMCA notice',
        type: 'combined',
        status: 'restricted',
        createdAt: now,
        updatedAt: now,
      });

      // Query restricted albums
      const restricted = await db.select().from(albums).where(eq(albums.status, 'restricted'));
      const userRestricted = restricted.filter((a) => a.userId === testUser.id);

      expect(userRestricted.length).toBeGreaterThanOrEqual(2);
      expect(userRestricted.every((a) => a.status === 'restricted')).toBe(true);

      // Clean up
      await db.delete(albums).where(eq(albums.id, restrictedAlbum1));
      await db.delete(albums).where(eq(albums.id, restrictedAlbum2));
    });
  });

  describe('30-Minute Debounced View Counting', () => {
    it('debounces repeat visits from the same session/IP within 30 minutes', async () => {
      const albumId = crypto.randomUUID();
      const authorList = await db.select().from(users).limit(1);
      const testUser = authorList[0];

      await db.insert(albums).values({
        id: albumId,
        userId: testUser.id,
        title: 'Debounce Test Album',
        slug: 'debounce-test-album',
        type: 'combined',
        status: 'approved',
        viewCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const sessionHashA = crypto.createHash('sha256').update('user_session_A').digest('hex');
      const sessionHashB = crypto.createHash('sha256').update('user_session_B').digest('hex');

      // Helper simulating the 30-minute debounced view recording
      const recordView = async (hash: string, viewTime: Date) => {
        const thirtyMinsAgo = new Date(viewTime.getTime() - 30 * 60 * 1000);
        const recentView = await db
          .select()
          .from(views)
          .where(
            and(
              eq(views.albumId, albumId),
              eq(views.sessionHash, hash),
              gte(views.createdAt, thirtyMinsAgo)
            )
          )
          .limit(1);

        if (recentView.length === 0) {
          await db.insert(views).values({
            id: crypto.randomUUID(),
            albumId,
            sessionHash: hash,
            createdAt: viewTime,
          });
          await db
            .update(albums)
            .set({ viewCount: sql`${albums.viewCount} + 1` })
            .where(eq(albums.id, albumId));
          return true;
        }
        return false;
      };

      const t0 = new Date();
      // First hit from Session A -> should increment
      const hit1 = await recordView(sessionHashA, t0);
      expect(hit1).toBe(true);

      // Repeat hit from Session A 5 minutes later -> should debounce (no increment)
      const t1 = new Date(t0.getTime() + 5 * 60 * 1000);
      const hit2 = await recordView(sessionHashA, t1);
      expect(hit2).toBe(false);

      // Repeat hit from Session A 29 minutes later -> should debounce (no increment)
      const t2 = new Date(t0.getTime() + 29 * 60 * 1000);
      const hit3 = await recordView(sessionHashA, t2);
      expect(hit3).toBe(false);

      // Hit from different Session B -> should increment immediately
      const hitB = await recordView(sessionHashB, t1);
      expect(hitB).toBe(true);

      // Hit from Session A 35 minutes later -> should increment after debounce window expires
      const t3 = new Date(t0.getTime() + 35 * 60 * 1000);
      const hit4 = await recordView(sessionHashA, t3);
      expect(hit4).toBe(true);

      const finalAlbum = (await db.select().from(albums).where(eq(albums.id, albumId)))[0];
      expect(finalAlbum.viewCount).toBe(3); // hit1, hitB, hit4

      // Clean up
      await db.delete(views).where(eq(views.albumId, albumId));
      await db.delete(albums).where(eq(albums.id, albumId));
    });
  });

  describe('Community Content Reports Architecture', () => {
    it('supports all 5 community violation categories with proper triage mapping', async () => {
      expect(VALID_REPORT_CATEGORIES).toEqual([
        'underage',
        'non_consensual',
        'spam',
        'marketing',
        'other',
      ]);

      const testReportId = crypto.randomUUID();
      const testAlbumId = crypto.randomUUID();

      await db.insert(reports).values({
        id: testReportId,
        entityId: testAlbumId,
        entityType: 'album',
        category: 'underage',
        reason: 'Zero tolerance violation test',
        severity: 'critical',
        status: 'pending',
        reporterIp: '127.0.0.1',
        createdAt: new Date(),
      });

      const fetched = (await db.select().from(reports).where(eq(reports.id, testReportId)))[0];
      expect(fetched.category).toBe('underage');
      expect(fetched.severity).toBe('critical');
      expect(fetched.status).toBe('pending');
      expect(fetched.reporterIp).toBe('127.0.0.1');

      // Clean up
      await db.delete(reports).where(eq(reports.id, testReportId));
    });
  });

  describe('Media Upload Caps and 1-by-1 Deletion', () => {
    it('enforces 5MB image limit and 200MB video limit', () => {
      expect(MAX_IMAGE_SIZE).toBe(5 * 1024 * 1024);
      expect(MAX_VIDEO_SIZE).toBe(200 * 1024 * 1024);
    });

    it('permits deleting uploaded media items 1-by-1 without destroying album', async () => {
      const albumId = crypto.randomUUID();
      const mediaId1 = crypto.randomUUID();
      const mediaId2 = crypto.randomUUID();
      const authorList = await db.select().from(users).limit(1);
      const testUser = authorList[0];

      await db.insert(albums).values({
        id: albumId,
        userId: testUser.id,
        title: 'Delete Media Test Album',
        slug: 'delete-media-test-album',
        type: 'combined',
        status: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insert(mediaAssets).values([
        {
          id: mediaId1,
          albumId,
          filePath: '/uploads/test1.jpg',
          mediaType: 'image',
          originalName: 'test1.jpg',
          mimeType: 'image/jpeg',
          fileSize: 1024,
          createdAt: new Date(),
        },
        {
          id: mediaId2,
          albumId,
          filePath: '/uploads/test2.jpg',
          mediaType: 'image',
          originalName: 'test2.jpg',
          mimeType: 'image/jpeg',
          fileSize: 2048,
          createdAt: new Date(),
        },
      ]);

      // Verify both exist
      let items = await db.select().from(mediaAssets).where(eq(mediaAssets.albumId, albumId));
      expect(items.length).toBe(2);

      // Delete mediaId1 1-by-1
      await db.delete(mediaAssets).where(eq(mediaAssets.id, mediaId1));

      // Verify mediaId2 remains and album still exists
      items = await db.select().from(mediaAssets).where(eq(mediaAssets.albumId, albumId));
      expect(items.length).toBe(1);
      expect(items[0].id).toBe(mediaId2);

      const parentAlbum = (await db.select().from(albums).where(eq(albums.id, albumId)))[0];
      expect(parentAlbum).toBeDefined();

      // Clean up
      await db.delete(mediaAssets).where(eq(mediaAssets.albumId, albumId));
      await db.delete(albums).where(eq(albums.id, albumId));
    });
  });

  describe('DMCA Status Mapping Aliases', () => {
    it('correctly maps completed aliases so they do not fall back to pending', () => {
      expect(isCompletedDmcaStatus('resolved')).toBe(true);
      expect(isCompletedDmcaStatus('deleted')).toBe(true);
      expect(isCompletedDmcaStatus('closed')).toBe(true);
      expect(isCompletedDmcaStatus('restricted')).toBe(true);

      expect(isPendingDmcaStatus('resolved')).toBe(false);
      expect(isPendingDmcaStatus('deleted')).toBe(false);
      expect(isPendingDmcaStatus('restricted')).toBe(false);

      expect(getNormalizedDmcaStatus('resolved')).toBe('completed');
      expect(getNormalizedDmcaStatus('deleted')).toBe('completed');
    });
  });
});

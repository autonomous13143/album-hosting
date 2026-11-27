import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { posts, albums, mediaAssets, albumItems, users, moderationLogs, dmcaTickets } from '@/db/schema';
import { eq, or, desc, inArray, and, isNull, lte } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin } from '@/lib/auth';
import { invalidateCachePrefix } from '@/lib/cache';
import { canViewRestrictedAlbum, getAlbumRestriction } from '@/lib/album-restrictions';
import crypto from 'crypto';

let lastDmcaPruneAt = 0;

export async function GET(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !canModerate(user)) {
      return NextResponse.json({ error: 'Access restricted to moderators and administrators.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const filterStatus = searchParams.get('status'); // 'pending_review' | 'restricted' | 'rejected'

    // 1. Pending & Restricted Albums
    let albumCondition = or(
      eq(albums.status, 'restricted'),
      eq(albums.status, 'pending_review'),
      eq(albums.status, 'rejected')
    );

    if (filterStatus) {
      albumCondition = eq(albums.status, filterStatus as 'draft' | 'staging' | 'pending_review' | 'approved' | 'restricted' | 'rejected');
    }

    const queriedAlbums = await db
      .select({
        id: albums.id,
        title: albums.title,
        slug: albums.slug,
        description: albums.description,
        type: albums.type,
        status: albums.status,
        visibility: albums.visibility,
        isAnonymous: albums.isAnonymous,
        guestSessionToken: albums.guestSessionToken,
        createdAt: albums.createdAt,
        tags: albums.tags,
        author: {
          id: users.id,
          username: users.username,
          email: users.email,
        },
      })
      .from(albums)
      .innerJoin(users, eq(albums.userId, users.id))
      .where(
        and(
          isNull(albums.deletedAt),
          !isAdmin(user) ? eq(albums.visibility, 'public') : undefined,
          !isAdmin(user) ? isNull(albums.pinHash) : undefined,
          albumCondition
        )
      )
      .orderBy(desc(albums.createdAt))
      .limit(50);

    const albumList = isAdmin(user) ? queriedAlbums : (await Promise.all(queriedAlbums.map(async (album) => {
      if (album.status !== 'restricted') return album;
      const restriction = await getAlbumRestriction(album.id);
      return canViewRestrictedAlbum(user, album.author.id, restriction?.moderatorId) ? album : null;
    }))).filter((album) => album !== null);

    // Fetch media assets for these albums
    const albumIds = albumList.map((a) => a.id);
    let allAlbumMedia: Array<Pick<typeof mediaAssets.$inferSelect, 'id' | 'albumId' | 'mediaType' | 'filePath' | 'posterPath' | 'originalName' | 'formattedName' | 'mimeType' | 'fileSize' | 'width' | 'height' | 'duration' | 'exifStripped' | 'createdAt'>> = [];
    if (albumIds.length > 0) {
      allAlbumMedia = await db
        .select({
          id: mediaAssets.id, albumId: mediaAssets.albumId, mediaType: mediaAssets.mediaType,
          filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath,
          originalName: mediaAssets.originalName, formattedName: mediaAssets.formattedName,
          mimeType: mediaAssets.mimeType, fileSize: mediaAssets.fileSize, width: mediaAssets.width,
          height: mediaAssets.height, duration: mediaAssets.duration, exifStripped: mediaAssets.exifStripped,
          createdAt: mediaAssets.createdAt,
        })
        .from(mediaAssets)
        .where(inArray(mediaAssets.albumId, albumIds));
    }

    const pendingAlbums = albumList.map((a) => {
      const media = allAlbumMedia.filter((m) => m.albumId === a.id);
      const totalSize = media.reduce((sum, m) => sum + (m.fileSize || 0), 0);
      const picCount = media.filter((m) => m.mediaType === 'image').length;
      const vidCount = media.filter((m) => m.mediaType === 'video').length;
      let parsedTags: string[] = [];
      if (a.tags) {
        try {
          parsedTags = JSON.parse(a.tags);
        } catch {
          parsedTags = a.tags.split(',').map((t) => t.trim());
        }
      }

      return {
        ...a,
        tags: parsedTags,
        media,
        mediaCount: media.length,
        picCount,
        vidCount,
        totalSizeMB: (totalSize / (1024 * 1024)).toFixed(1),
      };
    });

    // Auto-delete completed/rejected DMCA tickets older than 30 days (throttled hourly)
    if (Date.now() - lastDmcaPruneAt > 60 * 60 * 1000) {
      lastDmcaPruneAt = Date.now();
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await db
        .delete(dmcaTickets)
        .where(
          and(
            inArray(dmcaTickets.status, ['completed', 'rejected', 'takedown_complete', 'closed']),
            lte(dmcaTickets.updatedAt, cutoff)
          )
        )
        .catch(() => {});
    }

    // 2. DMCA Takedown Tickets (Admins see all; Moderators see pending + tickets they handled)
    const rawDmcaList = await db
      .select()
      .from(dmcaTickets)
      .where(
        isAdmin(user)
          ? undefined
          : or(
              inArray(dmcaTickets.status, ['pending', 'received', 'frozen', 'in_review']),
              eq(dmcaTickets.handledBy, user.userId)
            )
      )
      .orderBy(desc(dmcaTickets.createdAt))
      .limit(50);

    const dmcaList = await Promise.all(
      rawDmcaList.map(async (t) => {
        if (!t.targetAlbumId) return { ...t, targetAlbum: null };
        const matched = await db
          .select({
            id: albums.id,
            title: albums.title,
            slug: albums.slug,
            type: albums.type,
            status: albums.status,
            visibility: albums.visibility,
            pinHash: albums.pinHash,
            viewCount: albums.viewCount,
            authorUsername: users.username,
          })
          .from(albums)
          .leftJoin(users, eq(albums.userId, users.id))
          .where(eq(albums.id, t.targetAlbumId))
          .limit(1);
        if (matched.length === 0) return { ...t, targetAlbum: null };
        const found = matched[0];
        if (!isAdmin(user) && (found.visibility !== 'public' || Boolean(found.pinHash))) {
          return { ...t, targetAlbum: null };
        }
        const albumMedia = await db
          .select({
            id: mediaAssets.id,
            mediaType: mediaAssets.mediaType,
            filePath: mediaAssets.filePath,
            posterPath: mediaAssets.posterPath,
          })
          .from(mediaAssets)
          .where(eq(mediaAssets.albumId, t.targetAlbumId))
          .limit(20);
        return {
          ...t,
          targetAlbum: {
            id: found.id,
            title: found.title,
            slug: found.slug,
            type: found.type,
            status: found.status,
            viewCount: found.viewCount,
            authorUsername: found.authorUsername || 'anonymous',
            mediaCount: albumMedia.length,
            media: albumMedia,
          },
        };
      })
    );

    // 3. Recent moderation action logs
    const logs = await db
      .select({
        id: moderationLogs.id,
        entityId: moderationLogs.entityId,
        entityType: moderationLogs.entityType,
        action: moderationLogs.action,
        reason: moderationLogs.reason,
        createdAt: moderationLogs.createdAt,
        moderator: {
          id: users.id,
          username: users.username,
        },
      })
      .from(moderationLogs)
      .innerJoin(users, eq(moderationLogs.moderatorId, users.id))
      .orderBy(desc(moderationLogs.createdAt))
      .limit(200);

    // 4. Dashboard Metrics Calculation
    const allLogs = await db.select().from(moderationLogs);
    const totalActions = allLogs.length;

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthLogs = allLogs.filter((l) => new Date(l.createdAt) >= startOfMonth);
    const thisMonthActions = monthLogs.length;
    const monthlyApprove = monthLogs.filter((l) => l.action === 'approve' || l.action === 'restore').length;
    const monthlyRestrict = monthLogs.filter((l) => l.action === 'restrict').length;
    const monthlyDmca = dmcaList.filter((t) => new Date(t.updatedAt) >= startOfMonth && t.status !== 'pending').length;

    // 5-month rolling action counts (handles year boundary e.g. Nov, Dec, Jan, Feb, Mar)
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlySeries: Array<{ key: string; label: string; year: number; count: number }> = [];
    for (let offset = 4; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const countForMonth = allLogs.filter((l) => {
        const ld = new Date(l.createdAt);
        return ld.getFullYear() === y && ld.getMonth() === m;
      }).length;
      monthlySeries.push({
        key: `${y}-${String(m + 1).padStart(2, '0')}`,
        label: MONTH_NAMES[m],
        year: y,
        count: countForMonth,
      });
    }
    const years = Array.from(new Set(monthlySeries.map((b) => b.year)));
    const yearRangeLabel = years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : String(years[0] ?? now.getFullYear());

    const allAlbums = await db.select({ status: albums.status, deletedAt: albums.deletedAt }).from(albums);
    const activeAlbums = allAlbums.filter((a) => !a.deletedAt);
    const albumsRestricted = activeAlbums.filter((a) => a.status === 'restricted').length;
    const albumsUnrestricted = activeAlbums.filter((a) => a.status === 'approved').length;

    const stats = {
      totalActions,
      albumsRestricted,
      albumsUnrestricted,
      thisMonthActions,
      monthlyApprove,
      monthlyRestrict,
      monthlyDmca,
      monthlySeries,
      yearRangeLabel,
    };

    return NextResponse.json({
      albums: pendingAlbums,
      dmca: dmcaList,
      logs,
      stats,
    });
  } catch (error) {
    console.error('Moderation queue error:', error);
    return NextResponse.json({ error: 'Failed to retrieve moderation queue.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !canModerate(user)) {
      return NextResponse.json({ error: 'Access restricted to moderators and administrators.' }, { status: 403 });
    }

    const body = await request.json();
    const {
      entityId,
      entityType = 'album',
      action, // 'approve' | 'reject' | 'restrict' | 'restore' | 'delete'
      reason,
      description,
    } = body;

    if (!entityId || !action) {
      return NextResponse.json({ error: 'entityId and action are required.' }, { status: 400 });
    }

    const now = new Date();
    const combinedReason = [reason, description].filter(Boolean).join(' - ') || undefined;

    if (entityType === 'album') {
      const existing = await db.select().from(albums).where(eq(albums.id, entityId)).limit(1);
      if (existing.length === 0) {
        return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
      }

      if (!isAdmin(user) && (existing[0].visibility !== 'public' || Boolean(existing[0].pinHash))) {
        return NextResponse.json({ error: 'Private or PIN-protected albums can only be managed by Administrators.' }, { status: 403 });
      }

      if (action === 'delete') {
        if (!isAdmin(user)) {
          return NextResponse.json({ error: 'Only Administrators can delete leaks.' }, { status: 403 });
        }
        await db
          .update(albums)
          .set({ deletedAt: now, deletedBy: user.userId, updatedAt: now })
          .where(eq(albums.id, entityId));
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');

        // Automatically cascade resolve any linked DMCA notices to 'completed'
        await db
          .update(dmcaTickets)
          .set({
            status: 'completed',
            resolutionReason: 'Target album moved to Recycle Bin by Administrator.',
            updatedAt: now,
          })
          .where(eq(dmcaTickets.targetAlbumId, entityId));
      } else if (action === 'approve' || action === 'restore') {
        await db.update(albums).set({ status: 'approved', updatedAt: now }).where(eq(albums.id, entityId));
        const linkedItems = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, entityId));
        const postIds = linkedItems.map((i) => i.postId);
        if (postIds.length > 0) {
          await db.update(posts).set({ status: 'approved', updatedAt: now }).where(inArray(posts.id, postIds));
        }
      } else if (action === 'reject') {
        await db.update(albums).set({ status: 'rejected', updatedAt: now }).where(eq(albums.id, entityId));
        const linkedItems = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, entityId));
        const postIds = linkedItems.map((i) => i.postId);
        if (postIds.length > 0) {
          await db.update(posts).set({ status: 'rejected', rejectionReason: combinedReason, updatedAt: now }).where(inArray(posts.id, postIds));
        }
      } else if (action === 'restrict') {
        // Quarantine freeze: keeps album in DB as restricted (hidden from public, preserved for admin/moderator review)
        await db.update(albums).set({ status: 'restricted', updatedAt: now }).where(eq(albums.id, entityId));
        const linkedItems = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, entityId));
        const postIds = linkedItems.map((i) => i.postId);
        if (postIds.length > 0) {
          await db.update(posts).set({ status: 'restricted', restrictionNotes: combinedReason, updatedAt: now }).where(inArray(posts.id, postIds));
        }

        // Mark any linked DMCA notices as frozen pending final review
        await db
          .update(dmcaTickets)
          .set({
            status: 'frozen',
            resolutionReason: combinedReason || 'Target album quarantined and restricted from public feeds by Moderation pending final review.',
            updatedAt: now,
          })
          .where(eq(dmcaTickets.targetAlbumId, entityId));
      }
    } else if (entityType === 'post') {
      if (action === 'approve') {
        await db.update(posts).set({ status: 'approved', updatedAt: now }).where(eq(posts.id, entityId));
      } else if (action === 'reject') {
        await db.update(posts).set({ status: 'rejected', rejectionReason: combinedReason, updatedAt: now }).where(eq(posts.id, entityId));
      } else if (action === 'restrict') {
        await db.update(posts).set({ status: 'restricted', restrictionNotes: combinedReason, updatedAt: now }).where(eq(posts.id, entityId));
      }
    }

    // Write audit log
    await db.insert(moderationLogs).values({
      id: crypto.randomUUID(),
      entityId,
      entityType: entityType as 'album' | 'post' | 'media',
      moderatorId: user.userId,
      action: action as 'approve' | 'reject' | 'restrict' | 'restore' | 'delete',
      reason: combinedReason,
      createdAt: now,
    });

    return NextResponse.json({
      success: true,
      message: `Action "${action}" executed successfully.`,
    });
  } catch (error) {
    console.error('Moderation action error:', error);
    return NextResponse.json({ error: 'Failed to execute moderation action.' }, { status: 500 });
  }
}

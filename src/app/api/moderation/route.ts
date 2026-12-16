import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { posts, albums, mediaAssets, albumItems, users, moderationLogs, dmcaTickets } from '@/db/schema';
import { eq, or, desc, inArray, and, isNull, lte, ne, gte, sql, count } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin } from '@/lib/auth';
import { invalidateCachePrefix } from '@/lib/cache';
import { canViewRestrictedAlbum, getAlbumRestriction, getRestrictedMediaModeratorsMap } from '@/lib/album-restrictions';
import { removeFiles } from '@/lib/purge';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';

let lastDmcaPruneAt = 0;

function toModeratorTicket(ticket: typeof dmcaTickets.$inferSelect) {
  const containsLegacyProof = /\[Claimant Photo ID \/ Proof URL:/i.test(ticket.workDescription);
  return {
    id: ticket.id,
    token: ticket.token,
    fullName: ticket.fullName,
    email: ticket.email,
    workDescription: ticket.workDescription.replace(/\s*\[Claimant Photo ID \/ Proof URL:[^\]]*\]/gi, '').trim(),
    originalWorkUrl: containsLegacyProof ? null : ticket.originalWorkUrl,
    infringingUrls: ticket.infringingUrls,
    targetAlbumId: ticket.targetAlbumId,
    status: ticket.status,
    resolutionReason: ticket.resolutionReason,
    handledBy: ticket.handledBy,
    slaDueAt: ticket.slaDueAt,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
  };
}

export async function GET(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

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

    const restrictedAlbumIds = albumList.filter((a) => a.status === 'restricted').map((a) => a.id);
    const restrictionInfoMap = new Map<
      string,
      { reason: string | null; restrictedBy: string | null; restrictedAt: Date | null }
    >();
    if (restrictedAlbumIds.length > 0) {
      const restrictionRows = await db
        .select({
          entityId: moderationLogs.entityId,
          reason: moderationLogs.reason,
          createdAt: moderationLogs.createdAt,
          moderatorUsername: users.username,
        })
        .from(moderationLogs)
        .leftJoin(users, eq(moderationLogs.moderatorId, users.id))
        .where(
          and(
            eq(moderationLogs.entityType, 'album'),
            eq(moderationLogs.action, 'restrict'),
            inArray(moderationLogs.entityId, restrictedAlbumIds)
          )
        )
        .orderBy(desc(moderationLogs.createdAt));

      for (const row of restrictionRows) {
        if (!restrictionInfoMap.has(row.entityId)) {
          restrictionInfoMap.set(row.entityId, {
            reason: row.reason ?? null,
            restrictedBy: row.moderatorUsername ?? null,
            restrictedAt: row.createdAt ?? null,
          });
        }
      }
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
      const restrictionMeta = a.status === 'restricted' ? restrictionInfoMap.get(a.id) : undefined;

      return {
        ...a,
        tags: parsedTags,
        media,
        mediaCount: media.length,
        picCount,
        vidCount,
        totalSizeMB: (totalSize / (1024 * 1024)).toFixed(1),
        restrictionReason: restrictionMeta?.reason ?? null,
        restrictedBy: restrictionMeta?.restrictedBy ?? null,
        restrictedAt: restrictionMeta?.restrictedAt ?? null,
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

    const dmcaAlbumIds = Array.from(
      new Set(rawDmcaList.map((t) => t.targetAlbumId).filter((v): v is string => Boolean(v)))
    );
    const dmcaAlbumMap = new Map<
      string,
      {
        id: string;
        title: string;
        slug: string;
        type: string;
        status: string;
        visibility: string;
        pinHash: string | null;
        viewCount: number;
        authorUsername: string | null;
      }
    >();
    const visibleDmcaAlbumIds: string[] = [];

    if (dmcaAlbumIds.length > 0) {
      const matchedAlbums = await db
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
        .where(inArray(albums.id, dmcaAlbumIds));

      for (const found of matchedAlbums) {
        dmcaAlbumMap.set(found.id, found);
        if (isAdmin(user) || (found.visibility === 'public' && !found.pinHash)) {
          visibleDmcaAlbumIds.push(found.id);
        }
      }
    }

    const dmcaMediaCountMap = new Map<string, number>();
    const dmcaMediaListMap = new Map<
      string,
      Array<{ id: string; mediaType: string; filePath: string; posterPath: string | null }>
    >();

    if (visibleDmcaAlbumIds.length > 0) {
      const [dmcaMediaCounts, dmcaMediaRows] = await Promise.all([
        db
          .select({
            albumId: mediaAssets.albumId,
            count: count(mediaAssets.id),
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.albumId, visibleDmcaAlbumIds))
          .groupBy(mediaAssets.albumId),
        db
          .select({
            id: mediaAssets.id,
            albumId: mediaAssets.albumId,
            mediaType: mediaAssets.mediaType,
            filePath: mediaAssets.filePath,
            posterPath: mediaAssets.posterPath,
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.albumId, visibleDmcaAlbumIds)),
      ]);

      for (const row of dmcaMediaCounts) {
        if (row.albumId) dmcaMediaCountMap.set(row.albumId, Number(row.count) || 0);
      }

      for (const m of dmcaMediaRows) {
        if (!m.albumId) continue;
        const list = dmcaMediaListMap.get(m.albumId) || [];
        if (list.length < 20) {
          list.push({
            id: m.id,
            mediaType: m.mediaType,
            filePath: m.filePath,
            posterPath: m.posterPath,
          });
          dmcaMediaListMap.set(m.albumId, list);
        }
      }
    }

    const dmcaList = rawDmcaList.map((t) => {
      const safeTicket = toModeratorTicket(t);
      if (!t.targetAlbumId) return { ...safeTicket, targetAlbum: null };
      const found = dmcaAlbumMap.get(t.targetAlbumId);
      if (!found) return { ...safeTicket, targetAlbum: null };
      if (!isAdmin(user) && (found.visibility !== 'public' || Boolean(found.pinHash))) {
        return { ...safeTicket, targetAlbum: null };
      }
      const albumMedia = dmcaMediaListMap.get(t.targetAlbumId) || [];
      return {
        ...safeTicket,
        targetAlbum: {
          id: found.id,
          title: found.title,
          slug: found.slug,
          type: found.type,
          status: found.status,
          viewCount: found.viewCount,
          authorUsername: found.authorUsername || 'anonymous',
          mediaCount: dmcaMediaCountMap.get(t.targetAlbumId) ?? albumMedia.length,
          media: albumMedia,
        },
      };
    });

    // 3. Individually restricted media items (where album itself is still active/approved)
    const restrictedMediaRows = await db
      .select({
        id: mediaAssets.id,
        albumId: albums.id,
        albumTitle: albums.title,
        albumUserId: albums.userId,
        albumVisibility: albums.visibility,
        albumPinHash: albums.pinHash,
        postId: posts.id,
        mediaType: mediaAssets.mediaType,
        filePath: mediaAssets.filePath,
        posterPath: mediaAssets.posterPath,
        originalName: mediaAssets.originalName,
        formattedName: mediaAssets.formattedName,
        restrictionNotes: posts.restrictionNotes,
        authorUsername: users.username,
        createdAt: posts.updatedAt,
      })
      .from(mediaAssets)
      .innerJoin(posts, eq(mediaAssets.postId, posts.id))
      .innerJoin(albums, eq(mediaAssets.albumId, albums.id))
      .innerJoin(users, eq(albums.userId, users.id))
      .where(
        and(
          eq(posts.status, 'restricted'),
          ne(albums.status, 'restricted'),
          isNull(albums.deletedAt),
          !isAdmin(user) ? eq(albums.visibility, 'public') : undefined,
          !isAdmin(user) ? isNull(albums.pinHash) : undefined
        )
      )
      .orderBy(desc(posts.updatedAt))
      .limit(80);

    const rMediaIds = restrictedMediaRows.map((m) => m.id);
    const rPostIds = restrictedMediaRows.map((m) => m.postId);
    const rModMap = await getRestrictedMediaModeratorsMap(rMediaIds, rPostIds);
    const restrictedMedia = restrictedMediaRows
      .filter((m) => {
        if (isAdmin(user)) return true;
        const modId = rModMap.get(m.id) || rModMap.get(m.postId);
        return canViewRestrictedAlbum(user, m.albumUserId, modId);
      })
      .map((m) => ({
        id: m.id,
        albumId: m.albumId,
        albumTitle: m.albumTitle,
        albumVisibility: m.albumVisibility,
        postId: m.postId,
        mediaType: m.mediaType,
        filePath: m.filePath,
        posterPath: m.posterPath,
        originalName: m.originalName,
        formattedName: m.formattedName,
        restrictionNotes: m.restrictionNotes,
        authorUsername: m.authorUsername,
        createdAt: m.createdAt,
      }));

    const adminViewer = isAdmin(user);

    // 4. Recent moderation action logs
    // Admins see all logs; Moderators see their own actions PLUS Admin follow-up
    // responses (unrestrict/restore, approve, delete) on items/albums they restricted.
    let involvedEntityIds = new Set<string>();
    if (!adminViewer) {
      const myRestrictedRows = await db
        .select({
          entityId: moderationLogs.entityId,
          entityType: moderationLogs.entityType,
        })
        .from(moderationLogs)
        .where(
          and(
            eq(moderationLogs.moderatorId, user.userId),
            eq(moderationLogs.action, 'restrict')
          )
        );

      involvedEntityIds = new Set<string>(myRestrictedRows.map((r) => r.entityId));
      const restrictedMediaIds = myRestrictedRows
        .filter((r) => r.entityType === 'media')
        .map((r) => r.entityId);

      if (restrictedMediaIds.length > 0) {
        const mediaParents = await db
          .select({
            id: mediaAssets.id,
            albumId: mediaAssets.albumId,
            postId: mediaAssets.postId,
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.id, restrictedMediaIds));
        for (const mp of mediaParents) {
          if (mp.albumId) involvedEntityIds.add(mp.albumId);
          if (mp.postId) involvedEntityIds.add(mp.postId);
        }
      }
    }

    const logWhere = adminViewer
      ? undefined
      : involvedEntityIds.size > 0
        ? or(
            eq(moderationLogs.moderatorId, user.userId),
            and(
              eq(users.role, 'admin'),
              inArray(moderationLogs.entityId, Array.from(involvedEntityIds)),
              inArray(moderationLogs.action, ['restore', 'approve', 'delete'])
            )
          )
        : eq(moderationLogs.moderatorId, user.userId);

    const rawLogs = await db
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
          role: users.role,
        },
      })
      .from(moderationLogs)
      .innerJoin(users, eq(moderationLogs.moderatorId, users.id))
      .where(logWhere)
      .orderBy(desc(moderationLogs.createdAt))
      .limit(200);

    const mediaLogIds = Array.from(
      new Set(rawLogs.filter((l) => l.entityType === 'media').map((l) => l.entityId))
    );
    const mediaAlbumMap = new Map<string, string>();
    if (mediaLogIds.length > 0) {
      const mediaRows = await db
        .select({ id: mediaAssets.id, albumId: mediaAssets.albumId })
        .from(mediaAssets)
        .where(inArray(mediaAssets.id, mediaLogIds));
      for (const mr of mediaRows) {
        if (mr.albumId) mediaAlbumMap.set(mr.id, mr.albumId);
      }
    }

    const logs = rawLogs.map((l) => ({
      ...l,
      albumId: l.entityType === 'album' ? l.entityId : mediaAlbumMap.get(l.entityId) ?? null,
      isAdminFollowUp: !adminViewer && l.moderator.id !== user.userId && l.moderator.role === 'admin',
    }));

    // 5. Dashboard Metrics Calculation (bounded to 5 months; scoped to self for moderators)
    const totalRes = await db
      .select({ count: sql<number>`count(*)` })
      .from(moderationLogs)
      .where(adminViewer ? undefined : eq(moderationLogs.moderatorId, user.userId));
    const totalActions = Number(totalRes[0]?.count || 0);

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const fiveMonthsWindowStart = new Date(now.getFullYear(), now.getMonth() - 4, 1);
    const recentWindowLogs = await db
      .select({
        action: moderationLogs.action,
        createdAt: moderationLogs.createdAt,
      })
      .from(moderationLogs)
      .where(
        adminViewer
          ? gte(moderationLogs.createdAt, fiveMonthsWindowStart)
          : and(
              gte(moderationLogs.createdAt, fiveMonthsWindowStart),
              eq(moderationLogs.moderatorId, user.userId)
            )
      );

    const monthLogs = recentWindowLogs.filter((l) => new Date(l.createdAt) >= startOfMonth);
    const thisMonthActions = monthLogs.length;
    const monthlyApprove = monthLogs.filter((l) => l.action === 'approve' || l.action === 'restore').length;
    const monthlyRestrict = monthLogs.filter((l) => l.action === 'restrict').length;
    const monthlyDmca = dmcaList.filter(
      (t) =>
        new Date(t.updatedAt) >= startOfMonth &&
        ['completed', 'rejected', 'takedown_complete', 'closed'].includes(t.status) &&
        (adminViewer || t.handledBy === user.userId)
    ).length;

    // 5-month rolling action counts (handles year boundary e.g. Nov, Dec, Jan, Feb, Mar)
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlySeries: Array<{ key: string; label: string; year: number; count: number }> = [];
    for (let offset = 4; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const countForMonth = recentWindowLogs.filter((l) => {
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

    const [restrictedCountRow, approvedCountRow] = await Promise.all([
      db.select({ count: sql<number>`count(*)` }).from(albums).where(and(isNull(albums.deletedAt), eq(albums.status, 'restricted'))),
      db.select({ count: sql<number>`count(*)` }).from(albums).where(and(isNull(albums.deletedAt), eq(albums.status, 'approved'))),
    ]);
    const albumsRestricted = Number(restrictedCountRow[0]?.count || 0);
    const albumsUnrestricted = Number(approvedCountRow[0]?.count || 0);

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
      restrictedMedia,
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
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !canModerate(user)) {
      return NextResponse.json({ error: 'Access restricted to moderators and administrators.' }, { status: 403 });
    }

    const body = await request.json();
    const {
      entityId,
      entityType = 'album',
      mediaIds,
      action, // 'approve' | 'reject' | 'restrict' | 'restore' | 'delete'
      reason,
      description,
    } = body;

    const allowedEntityTypes = ['album', 'post', 'media'] as const;
    const allowedActions = ['approve', 'reject', 'restrict', 'restore', 'delete'] as const;
    if (!allowedEntityTypes.includes(entityType) || !allowedActions.includes(action)) {
      return NextResponse.json({ error: 'Invalid moderation entity type or action.' }, { status: 400 });
    }

    const targetMediaIds: string[] = Array.isArray(mediaIds)
      ? Array.from(new Set(mediaIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))).slice(0, 100)
      : entityType === 'media' && typeof entityId === 'string' && entityId.trim()
      ? [entityId.trim()]
      : [];

    if ((!entityId && targetMediaIds.length === 0) || !action) {
      return NextResponse.json({ error: 'entityId (or mediaIds) and action are required.' }, { status: 400 });
    }

    const now = new Date();
    const combinedReason = [reason, description].filter(Boolean).join(' - ') || undefined;

    if (entityType === 'media') {
      if (targetMediaIds.length === 0) {
        return NextResponse.json({ error: 'At least one valid mediaId is required.' }, { status: 400 });
      }
      const targetMedia = await db
        .select({
          id: mediaAssets.id,
          postId: mediaAssets.postId,
          albumId: mediaAssets.albumId,
          filePath: mediaAssets.filePath,
          posterPath: mediaAssets.posterPath,
        })
        .from(mediaAssets)
        .where(inArray(mediaAssets.id, targetMediaIds));

      if (targetMedia.length === 0) {
        return NextResponse.json({ error: 'No matching media assets found.' }, { status: 404 });
      }

      const albumIdsToCheck = Array.from(new Set(targetMedia.map((m) => m.albumId).filter((v): v is string => Boolean(v))));
      const parentAlbums = albumIdsToCheck.length > 0
        ? await db.select().from(albums).where(inArray(albums.id, albumIdsToCheck))
        : [];

      if (!isAdmin(user) && parentAlbums.some((a) => a.visibility !== 'public' || Boolean(a.pinHash))) {
        return NextResponse.json({ error: 'Private or PIN-protected album media can only be managed by Administrators.' }, { status: 403 });
      }

      const postIdsToUpdate = Array.from(new Set(targetMedia.map((m) => m.postId).filter((v): v is string => Boolean(v))));
      const restrictModMap = await getRestrictedMediaModeratorsMap(
        targetMedia.map((m) => m.id),
        postIdsToUpdate
      );

      if ((action === 'restore' || action === 'approve') && !isAdmin(user)) {
        const unauthorized = targetMedia.some((m) => {
          const parentAlbum = parentAlbums.find((a) => a.id === m.albumId);
          const modId = restrictModMap.get(m.id) || (m.postId ? restrictModMap.get(m.postId) : undefined);
          return modId && !canViewRestrictedAlbum(user, parentAlbum?.userId || '', modId);
        });
        if (unauthorized) {
          return NextResponse.json({ error: 'Only the item owner, restricting moderator, or an Administrator can restore these items.' }, { status: 403 });
        }
      }

      let filesToRemoveAfterDb: string[] = [];
      if (action === 'delete') {
        if (!isAdmin(user)) {
          return NextResponse.json({ error: 'Only Administrators can permanently delete media items.' }, { status: 403 });
        }
        const pathSet = new Set<string>();
        for (const m of targetMedia) {
          if (m.filePath) pathSet.add(m.filePath);
          if (m.posterPath) pathSet.add(m.posterPath);
        }
        filesToRemoveAfterDb = Array.from(pathSet);

        await db.delete(mediaAssets).where(inArray(mediaAssets.id, targetMedia.map((m) => m.id)));
        if (postIdsToUpdate.length > 0) {
          for (const pid of postIdsToUpdate) {
            const rem = await db.select({ id: mediaAssets.id }).from(mediaAssets).where(eq(mediaAssets.postId, pid)).limit(1);
            if (rem.length === 0) {
              await db.delete(albumItems).where(eq(albumItems.postId, pid));
              await db.delete(posts).where(eq(posts.id, pid));
            }
          }
        }
      } else if (postIdsToUpdate.length > 0) {
        if (action === 'restrict') {
          await db.update(posts).set({
            status: 'restricted',
            restrictionNotes: combinedReason || 'Restricted by moderation.',
            updatedAt: now,
          }).where(inArray(posts.id, postIdsToUpdate));
        } else if (action === 'restore' || action === 'approve') {
          await db.update(posts).set({
            status: 'approved',
            restrictionNotes: null,
            updatedAt: now,
          }).where(inArray(posts.id, postIdsToUpdate));
        } else if (action === 'reject') {
          await db.update(posts).set({
            status: 'rejected',
            rejectionReason: combinedReason || 'Rejected by moderation.',
            updatedAt: now,
          }).where(inArray(posts.id, postIdsToUpdate));
        }
      }

      const targetedSet = new Set(targetMedia.map((m) => m.id));
      for (const parent of parentAlbums) {
        const shouldClearCover = (action === 'restrict' || action === 'delete' || action === 'reject')
          && parent.coverMediaId && targetedSet.has(parent.coverMediaId);
        await db.update(albums).set({
          ...(shouldClearCover ? { coverMediaId: null } : {}),
          updatedAt: now,
        }).where(eq(albums.id, parent.id));
      }

      await db.insert(moderationLogs).values(
        targetMedia.map((m) => ({
          id: crypto.randomUUID(),
          entityId: m.id,
          entityType: 'media' as const,
          moderatorId: user.userId,
          action: action as 'approve' | 'reject' | 'restrict' | 'restore' | 'delete',
          reason: combinedReason,
          createdAt: now,
        }))
      );

      if (filesToRemoveAfterDb.length > 0) {
        await removeFiles(filesToRemoveAfterDb);
      }

      invalidateCachePrefix('albums:');
      invalidateCachePrefix('reels:');
      invalidateCachePrefix('uploads-acl:');
      invalidateCachePrefix('recommended:');
      invalidateCachePrefix('connected:');

      return NextResponse.json({
        success: true,
        count: targetMedia.length,
        message: `${action === 'restrict' ? 'Restricted' : action === 'delete' ? 'Deleted' : 'Updated'} ${targetMedia.length} media item${targetMedia.length > 1 ? 's' : ''}.`,
      });
    }

    if (entityType === 'album') {
      const existing = await db.select().from(albums).where(eq(albums.id, entityId)).limit(1);
      if (existing.length === 0) {
        return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
      }

      if (!isAdmin(user) && (existing[0].visibility !== 'public' || Boolean(existing[0].pinHash))) {
        return NextResponse.json({ error: 'Private or PIN-protected albums can only be managed by Administrators.' }, { status: 403 });
      }

      if ((action === 'approve' || action === 'restore') && existing[0].status === 'restricted' && !isAdmin(user)) {
        const restriction = await getAlbumRestriction(entityId);
        if (!canViewRestrictedAlbum(user, existing[0].userId, restriction?.moderatorId)) {
          return NextResponse.json({ error: 'Only the album owner, restricting moderator, or an Administrator can restore this album.' }, { status: 403 });
        }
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
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        invalidateCachePrefix('connected:');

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
      const existing = await db.select({ id: posts.id, userId: posts.userId, status: posts.status }).from(posts).where(eq(posts.id, entityId)).limit(1);
      if (existing.length === 0) {
        return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
      }

      if ((action === 'approve' || action === 'restore') && existing[0].status === 'restricted' && !isAdmin(user)) {
        const restrictionMap = await getRestrictedMediaModeratorsMap([], [entityId]);
        if (!canViewRestrictedAlbum(user, existing[0].userId, restrictionMap.get(entityId))) {
          return NextResponse.json({ error: 'Only the post owner, restricting moderator, or an Administrator can restore this post.' }, { status: 403 });
        }
      }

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

    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('uploads-acl:');
    invalidateCachePrefix('recommended:');
    invalidateCachePrefix('connected:');

    return NextResponse.json({
      success: true,
      message: `Action "${action}" executed successfully.`,
    });
  } catch (error) {
    console.error('Moderation action error:', error);
    return NextResponse.json({ error: 'Failed to execute moderation action.' }, { status: 500 });
  }
}

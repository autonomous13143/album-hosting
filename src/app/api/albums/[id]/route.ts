import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, posts, mediaAssets, users, likes, savedAlbums, moderationLogs } from '@/db/schema';
import { eq, inArray, and, desc, sql, like, isNull, or, gt } from 'drizzle-orm';
import {
  getCurrentUser,
  canManageContent,
  canModerate,
  isAdmin,
  canBypassPrivatePin,
  verifyPassword,
  hashPassword,
  isValidPrivatePin,
  getPinActorKey,
  hasAlbumAccessCookie,
  setAlbumAccessCookie,
  getClientIp,
} from '@/lib/auth';
import crypto from 'crypto';
import {
  checkRateLimitAsync,
  createRateLimitResponse,
  getPinLockoutStatus,
  recordPinFailure,
  clearPinLockout,
} from '@/lib/ratelimit';
import { collectAlbumFiles, collectMediaFiles, removeFiles } from '@/lib/purge';
import { canViewRestrictedAlbum, getAlbumRestriction, getRestrictedMediaModeratorsMap } from '@/lib/album-restrictions';
import { recordAlbumViewBuffered, getPendingViewCount } from '@/lib/view-buffer';
import { getCached, setCached, invalidateCachePrefix } from '@/lib/cache';
import { parseAlbumIdentifier } from '@/lib/seo';
import {
  computePinAttemptsRemaining,
  createPinLockedJsonResponse,
  detectUnavailableAlbumReason,
} from '@/lib/album-server';

interface RouteParams {
  params: Promise<{ id: string }>;
}

type ConnectedAlbumSummary = {
  id: string;
  title: string;
  slug: string;
  type: string;
  coverUrl: string | null;
  mediaCount: number;
};

async function getCachedConnectedAlbums(albumId: string, connectedAlbumIdsRaw: string) {
  const cacheKey = `connected:${albumId}:${connectedAlbumIdsRaw}`;
  const cached = getCached<ConnectedAlbumSummary[]>(cacheKey);
  if (cached) return cached;

  let connectedAlbumsList: ConnectedAlbumSummary[] = [];
  try {
    const rawIds: string[] = JSON.parse(connectedAlbumIdsRaw);
    const cleanIds = Array.isArray(rawIds)
      ? Array.from(new Set(rawIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)))
      : [];
    if (cleanIds.length > 0) {
      const now = new Date();
      const matched = await db
        .select({
          id: albums.id,
          title: albums.title,
          slug: albums.slug,
          type: albums.type,
          coverMediaId: albums.coverMediaId,
        })
        .from(albums)
        .where(
          and(
            inArray(albums.id, cleanIds),
            isNull(albums.deletedAt),
            isNull(albums.pinHash),
            eq(albums.status, 'approved'),
            eq(albums.visibility, 'public'),
            or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now))
          )
        );

      if (matched.length > 0) {
        const matchedIds = matched.map((m) => m.id);
        const [countRows, assetRows] = await Promise.all([
          db
            .select({
              albumId: mediaAssets.albumId,
              count: sql<number>`count(*)`,
            })
            .from(mediaAssets)
            .innerJoin(posts, eq(mediaAssets.postId, posts.id))
            .where(and(inArray(mediaAssets.albumId, matchedIds), sql`${posts.status} NOT IN ('restricted', 'rejected')`))
            .groupBy(mediaAssets.albumId),
          db
            .select({
              id: mediaAssets.id,
              albumId: mediaAssets.albumId,
              posterPath: mediaAssets.posterPath,
              mediaType: mediaAssets.mediaType,
              filePath: mediaAssets.filePath,
            })
            .from(mediaAssets)
            .innerJoin(posts, eq(mediaAssets.postId, posts.id))
            .where(and(inArray(mediaAssets.albumId, matchedIds), sql`${posts.status} NOT IN ('restricted', 'rejected')`))
            .orderBy(desc(mediaAssets.createdAt)),
        ]);

        const countMap = new Map<string, number>();
        for (const row of countRows) {
          if (row.albumId) countMap.set(row.albumId, Number(row.count || 0));
        }

        const assetsByAlbum = new Map<string, typeof assetRows>();
        for (const asset of assetRows) {
          if (!asset.albumId) continue;
          const list = assetsByAlbum.get(asset.albumId) || [];
          list.push(asset);
          assetsByAlbum.set(asset.albumId, list);
        }

        connectedAlbumsList = matched.map((c) => {
          const list = assetsByAlbum.get(c.id) || [];
          const preferred = c.coverMediaId ? list.find((m) => m.id === c.coverMediaId) : undefined;
          const visual = list.find((m) => Boolean(m.posterPath) || m.mediaType === 'image');
          const cover = preferred || visual || list[0];
          const coverUrl = cover
            ? cover.posterPath || (cover.mediaType === 'image' ? cover.filePath : null)
            : null;
          return {
            id: c.id,
            title: c.title,
            slug: c.slug,
            type: c.type,
            mediaCount: countMap.get(c.id) || 0,
            coverUrl,
          };
        });
      }
    }
    setCached(cacheKey, connectedAlbumsList, 30_000);
  } catch {
    // safe fallback
  }
  return connectedAlbumsList;
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const { id: rawParam } = await params;
    const parsedIdentifier = parseAlbumIdentifier(rawParam);
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const pin = searchParams.get('pin') || request.headers.get('x-album-pin');

    const albumSelect = {
      id: albums.id,
      userId: albums.userId,
      title: albums.title,
      slug: albums.slug,
      description: albums.description,
      type: albums.type,
      status: albums.status,
      visibility: albums.visibility,
      pinHash: albums.pinHash,
      deletedAt: albums.deletedAt,
      coverMediaId: albums.coverMediaId,
      autoDeleteAt: albums.autoDeleteAt,
      stagingReleaseAt: albums.stagingReleaseAt,
      viewCount: albums.viewCount,
      likeCount: albums.likeCount,
      createdAt: albums.createdAt,
      updatedAt: albums.updatedAt,
      tags: albums.tags,
      connectedAlbumIds: albums.connectedAlbumIds,
      author: {
        id: users.id,
        username: users.username,
        role: users.role,
        isModHighlighted: users.isModHighlighted,
      },
    };

    let albumResults = await db
      .select(albumSelect)
      .from(albums)
      .innerJoin(users, eq(albums.userId, users.id))
      .where(eq(albums.id, parsedIdentifier.raw))
      .limit(1);

    if (albumResults.length === 0 && parsedIdentifier.idPrefix) {
      albumResults = await db
        .select(albumSelect)
        .from(albums)
        .innerJoin(users, eq(albums.userId, users.id))
        .where(like(albums.id, `${parsedIdentifier.idPrefix}%`))
        .limit(1);
    }

    if (albumResults.length === 0) {
      albumResults = await db
        .select(albumSelect)
        .from(albums)
        .innerJoin(users, eq(albums.userId, users.id))
        .where(eq(albums.slug, parsedIdentifier.raw))
        .orderBy(desc(albums.createdAt))
        .limit(1);
    }

    if (albumResults.length === 0) {
      const reason = await detectUnavailableAlbumReason(parsedIdentifier.raw, null);
      const message =
        reason === 'copyright_removed'
          ? 'This album was removed due to a copyright / DMCA takedown request.'
          : reason === 'deleted'
            ? 'This album has been deleted or is no longer available.'
            : 'Album not found.';
      return NextResponse.json({ error: message, reason }, { status: 404 });
    }

    const album = albumResults[0];
    const id = album.id;
    if (album.deletedAt && !isAdmin(user)) {
      const reason = await detectUnavailableAlbumReason(parsedIdentifier.raw, album);
      const message =
        reason === 'copyright_removed'
          ? 'This album was removed due to a copyright / DMCA takedown request.'
          : 'This album has been deleted or is no longer available.';
      return NextResponse.json({ error: message, reason }, { status: 404 });
    }
    const now = new Date();
    const isOwner = !!user && user.userId === album.userId;

    // Unlisted non-PIN albums are only visible to their owner and admins.
    // Unlisted PIN-protected albums remain reachable for PIN verification / access cookie checks.
    if (album.visibility !== 'public' && !album.pinHash && !isOwner && !isAdmin(user)) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    const restriction = album.status === 'restricted' ? await getAlbumRestriction(id) : null;
    const canViewRestrictedContent = album.status !== 'restricted' || canViewRestrictedAlbum(
      user, album.userId, restriction?.moderatorId,
    );
    if (album.status === 'restricted' && !canViewRestrictedContent) {
      return NextResponse.json({
        album: {
          id: album.id,
          title: album.title,
          type: album.type,
          status: album.status,
          visibility: album.visibility,
          createdAt: album.createdAt,
          updatedAt: album.updatedAt,
          author: album.author,
          restrictedReason: restriction?.reason?.split(' - ')[0] || 'This album is under moderator review.',
          canViewRestrictedContent: false,
          items: [],
        },
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // 1. Check timed Auto-Delete expiration -> move to Recycle Bin
    if (album.autoDeleteAt && album.autoDeleteAt <= now) {
      if (!album.deletedAt) {
        try {
          await db
            .update(albums)
            .set({ deletedAt: now, deletedBy: 'auto-delete', updatedAt: now })
            .where(eq(albums.id, id));
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');
          invalidateCachePrefix('uploads-acl:');
          invalidateCachePrefix('recommended:');
          invalidateCachePrefix('connected:');
        } catch {
          // safe fallback
        }
      }
      if (!isAdmin(user)) {
        return NextResponse.json(
          { error: 'This album was configured for timed auto-delete and has expired.' },
          { status: 404 }
        );
      }
    }

    // 2. Check 2-minute staging buffer
    if (album.status === 'staging') {
      if (album.stagingReleaseAt && album.stagingReleaseAt <= now) {
        // Staging buffer finished, promote to approved
        await db
          .update(albums)
          .set({ status: 'approved', updatedAt: now })
          .where(eq(albums.id, id));
        const stagedItems = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, id));
        const stagedPostIds = stagedItems.map((item) => item.postId);
        if (stagedPostIds.length > 0) {
          await db.update(posts).set({ status: 'approved', updatedAt: now }).where(inArray(posts.id, stagedPostIds));
        }
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        album.status = 'approved';
      } else {
        const isAuthor = user && user.userId === album.userId;
        const isStaff = canModerate(user);
        if (!isAuthor && !isStaff) {
          return NextResponse.json(
            { error: 'Album is currently in staging and will be publicly released shortly.' },
            { status: 404 }
          );
        }
      }
    }

    // 3. Quarantine check for pending review or restricted albums
    if (album.status === 'draft' || album.status === 'pending_review' || album.status === 'rejected') {
      const isAuthor = user && user.userId === album.userId;
      const isStaff = canModerate(user);
      if (!isAuthor && !isStaff) {
        return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
      }
    }

    // 4. PIN Protection verification
    // Authority Matrix: ONLY Admins can inspect private albums without PIN. Moderators CANNOT bypass PIN.
    const isProtected = Boolean(album.pinHash);
    let adminBypassed = false;

    if (isProtected) {
      const adminCanBypass = canBypassPrivatePin(user);
      if (adminCanBypass) {
        adminBypassed = true;
      } else {
        const actorKey = getPinActorKey(request, user);
        const albumPreview = {
          id: album.id,
          title: album.title,
          createdAt: album.createdAt,
          author: album.author,
        };

        if (!pin) {
          const hasCookie = await hasAlbumAccessCookie(id);
          if (!hasCookie) {
            const lockout = await getPinLockoutStatus(id, actorKey);
            if (lockout.locked) {
              return createPinLockedJsonResponse(lockout, albumPreview);
            }
            return NextResponse.json(
              {
                isProtected: true,
                album: albumPreview,
                error: 'A 4–12 digit PIN is required to view this private album.',
              },
              { status: 403 }
            );
          }
        } else {
          const lockout = await getPinLockoutStatus(id, actorKey);
          if (lockout.locked) {
            return createPinLockedJsonResponse(lockout, albumPreview);
          }
          const pinMatch = await verifyPassword(pin.trim(), album.pinHash!);
          if (!pinMatch) {
            const status = await recordPinFailure(id, actorKey);
            if (status.locked) {
              return createPinLockedJsonResponse(status, albumPreview);
            }
            const attemptsRemaining =
              status.attemptsRemaining ?? computePinAttemptsRemaining(status.failures);
            return NextResponse.json(
              {
                isProtected: true,
                attemptsRemaining,
                album: albumPreview,
                error: `Incorrect PIN. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining before temporary lock.`,
              },
              { status: 403 }
            );
          }
          await clearPinLockout(id, actorKey);
          await setAlbumAccessCookie(id);
        }
      }
    }

    // 30-Minute Debounced View Count Tracking (Batched in memory, flushed every 10s)
    recordAlbumViewBuffered(id, request, user?.userId);
    const effectiveViewCount = album.viewCount + getPendingViewCount(id);

    const dbItems = await db
      .select({
        displayOrder: albumItems.displayOrder,
        post: {
          id: posts.id,
          title: posts.title,
          description: posts.description,
          mediaType: posts.mediaType,
          status: posts.status,
          restrictionNotes: posts.restrictionNotes,
        },
      })
      .from(albumItems)
      .innerJoin(posts, eq(albumItems.postId, posts.id))
      .where(eq(albumItems.albumId, id))
      .orderBy(albumItems.displayOrder);

    const postIds = dbItems.map((item) => item.post.id);
    let mediaList: Array<Pick<typeof mediaAssets.$inferSelect, 'id' | 'postId' | 'mediaType' | 'sourceType' | 'filePath' | 'posterPath' | 'originalName' | 'formattedName' | 'mimeType' | 'fileSize' | 'width' | 'height' | 'duration' | 'exifStripped' | 'createdAt'>> = [];
    if (postIds.length > 0) {
      mediaList = await db.select({
        id: mediaAssets.id, postId: mediaAssets.postId, mediaType: mediaAssets.mediaType,
        sourceType: mediaAssets.sourceType,
        filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath,
        originalName: mediaAssets.originalName, formattedName: mediaAssets.formattedName,
        mimeType: mediaAssets.mimeType, fileSize: mediaAssets.fileSize, width: mediaAssets.width,
        height: mediaAssets.height, duration: mediaAssets.duration, exifStripped: mediaAssets.exifStripped,
        createdAt: mediaAssets.createdAt,
      }).from(mediaAssets).where(inArray(mediaAssets.postId, postIds));
    }

    const restrictedPostIds = dbItems
      .filter((item) => item.post.status === 'restricted')
      .map((item) => item.post.id);
    const restrictedMediaIds = mediaList
      .filter((m) => m.postId && restrictedPostIds.includes(m.postId))
      .map((m) => m.id);
    const restrictModMap = await getRestrictedMediaModeratorsMap(restrictedMediaIds, restrictedPostIds);
    const isStaffViewer = canModerate(user);

    const items = dbItems
      .filter((item) => {
        if (item.post.status === 'rejected') return isOwner || isStaffViewer;
        if (item.post.status !== 'restricted' || album.status === 'restricted') return true;
        const itemMedia = mediaList.filter((m) => m.postId === item.post.id);
        const modId =
          restrictModMap.get(item.post.id) ||
          itemMedia.map((m) => restrictModMap.get(m.id)).find(Boolean);
        return canViewRestrictedAlbum(user, album.userId, modId);
      })
      .map((item) => ({
        ...item,
        isRestricted: item.post.status === 'restricted',
        media: mediaList
          .filter((m) => m.postId === item.post.id)
          .map((m) => ({
            ...m,
            isRestricted: item.post.status === 'restricted',
            restrictionNotes: item.post.restrictionNotes || null,
          })),
      }));

    // Exclude pinHash from client response for security
    const safeAlbum = { ...album };
    delete (safeAlbum as { pinHash?: string | null }).pinHash;

    let parsedTags: string[] = [];
    if (album.tags) {
      try {
        parsedTags = JSON.parse(album.tags);
      } catch {
        parsedTags = album.tags.split(',').map((t: string) => t.trim());
      }
    }

    let connectedAlbumsList: ConnectedAlbumSummary[] = [];
    if (album.connectedAlbumIds) {
      connectedAlbumsList = await getCachedConnectedAlbums(id, album.connectedAlbumIds);
    }

    const viewerHash = crypto.createHash('sha256')
      .update(`album_like_${getClientIp(request)}_${request.headers.get('user-agent') || 'unknown'}`)
      .digest('hex');

    const [likeMatch, saveMatch] = await Promise.all([
      db
        .select({ id: likes.id })
        .from(likes)
        .where(and(eq(likes.albumId, id), user ? eq(likes.userId, user.userId) : eq(likes.sessionHash, viewerHash)))
        .limit(1),
      user
        ? db
            .select({ id: savedAlbums.id })
            .from(savedAlbums)
            .where(and(eq(savedAlbums.albumId, id), eq(savedAlbums.userId, user.userId)))
            .limit(1)
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      album: {
        ...safeAlbum,
        viewCount: effectiveViewCount,
        tags: parsedTags,
        connectedAlbums: connectedAlbumsList,
        isProtected: isProtected || album.visibility !== 'public',
        adminBypassed,
        canViewRestrictedContent,
        restrictedReason: restriction?.reason || null,
        likedByMe: likeMatch.length > 0,
        savedByMe: saveMatch.length > 0,
        items,
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } });


  } catch (error) {
    console.error('Fetch album error:', error);
    return NextResponse.json({ error: 'Failed to retrieve album.' }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const existingList = await db.select().from(albums).where(eq(albums.id, id)).limit(1);
    if (existingList.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    const album = existingList[0];
    if (album.status === 'restricted' && !isAdmin(user)) {
      return NextResponse.json(
        { error: 'Restricted album can only be permanently deleted by an Administrator.' },
        { status: 403 }
      );
    }

    if (!canManageContent(user, album.userId)) {
      return NextResponse.json({ error: 'Not authorized to delete this album.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const permanent = searchParams.get('permanent') === 'true';

    if (permanent) {
      if (!isAdmin(user)) {
        return NextResponse.json({ error: 'Only an Administrator can permanently delete albums.' }, { status: 403 });
      }
      const filesToRemove = await collectAlbumFiles(id);
      await db.delete(albums).where(eq(albums.id, id));
      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: id,
        entityType: 'album',
        moderatorId: user.userId,
        action: 'delete',
        reason: 'Permanently deleted by Administrator.',
        createdAt: new Date(),
      });
      await removeFiles(filesToRemove);
      invalidateCachePrefix('albums:');
      invalidateCachePrefix('reels:');
      invalidateCachePrefix('uploads-acl:');
      invalidateCachePrefix('recommended:');
      invalidateCachePrefix('connected:');
      return NextResponse.json({ success: true, message: 'Album permanently deleted.' });
    }

    await db
      .update(albums)
      .set({ deletedAt: new Date(), deletedBy: user.userId, updatedAt: new Date() })
      .where(eq(albums.id, id));
    if (isAdmin(user)) {
      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: id,
        entityType: 'album',
        moderatorId: user.userId,
        action: 'delete',
        reason: 'Moved to Recycle Bin by Administrator.',
        createdAt: new Date(),
      });
    }
    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('uploads-acl:');
    invalidateCachePrefix('recommended:');
    invalidateCachePrefix('connected:');
    return NextResponse.json({ success: true, message: 'Album moved to Recycle Bin.' });
  } catch (error) {
    console.error('Delete album error:', error);
    return NextResponse.json({ error: 'Failed to delete album.' }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const existingList = await db.select().from(albums).where(eq(albums.id, id)).limit(1);
    if (existingList.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    const album = existingList[0];
    if (!canManageContent(user, album.userId)) {
      return NextResponse.json({ error: 'Not authorized to edit this album.' }, { status: 403 });
    }

    const body = await request.json();

    // Strict Rule: No adding new media to existing albums ("by redeting only not adding new to existing")
    if (body.newMedia || body.addMedia || body.files || body.appendMedia) {
      return NextResponse.json(
        { error: 'Adding new media to an existing album is strictly prohibited. You may only edit metadata or remove existing items.' },
        { status: 400 }
      );
    }

    const updates: Partial<typeof albums.$inferInsert> = {
      updatedAt: new Date(),
    };

    const adminUser = isAdmin(user);

    // Admins can rename, change visibility, status, rating, type, or restore from Recycle Bin.
    // Non-admins cannot change title or visibility after publication.
    if (typeof body.title === 'string' && body.title.trim() && body.title.trim() !== album.title) {
      if (!adminUser) {
        return NextResponse.json(
          { error: 'Album name cannot be changed after publication.' },
          { status: 400 }
        );
      }
      const nextTitle = body.title.trim().slice(0, 120);
      updates.title = nextTitle;
      updates.slug = nextTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || album.slug;
    }

    if (body.visibility !== undefined && body.visibility !== album.visibility) {
      if (!adminUser) {
        return NextResponse.json(
          { error: 'Album visibility cannot be modified after publication.' },
          { status: 400 }
        );
      }
      if (body.visibility === 'public' || body.visibility === 'unlisted') {
        updates.visibility = body.visibility;
        updates.isPublic = body.visibility === 'public' ? 1 : 0;
      }
    }

    if (adminUser) {
      if (body.status && ['draft', 'staging', 'pending_review', 'approved', 'restricted', 'rejected'].includes(body.status)) {
        updates.status = body.status;
      }
      if (body.rating && ['sfw', 'nsfw'].includes(body.rating)) {
        updates.rating = body.rating;
      }
      if (body.restore === true) {
        updates.deletedAt = null;
        updates.deletedBy = null;
        updates.autoDeleteAt = null;
      }
    }

    if (body.description !== undefined) {
      updates.description = typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : null;
    }

    if (body.tags !== undefined) {
      if (Array.isArray(body.tags)) {
        updates.tags = JSON.stringify(body.tags.map((t: string) => String(t).trim().toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean));
      } else if (typeof body.tags === 'string') {
        updates.tags = body.tags;
      }
    }

    if (body.pin !== undefined) {
      if (!body.pin || body.pin === '') {
        updates.pinHash = null;
      } else {
        const pinStr = String(body.pin).trim();
        if (!isValidPrivatePin(pinStr)) {
          return NextResponse.json({ error: 'PIN must be 4 to 12 numeric digits.' }, { status: 400 });
        }
        updates.pinHash = await hashPassword(pinStr);
      }
    }

    if (body.autoDelete !== undefined) {
      if (body.autoDelete === true || body.autoDelete === 24) {
        const hasMinutes =
          body.autoDeleteMinutes !== undefined &&
          body.autoDeleteMinutes !== null &&
          String(body.autoDeleteMinutes).trim() !== '' &&
          Number.isFinite(Number(body.autoDeleteMinutes));
        const clampedMins = hasMinutes
          ? Math.min(1440, Math.max(5, Math.round(Number(body.autoDeleteMinutes))))
          : 1440;
        updates.autoDeleteAt = new Date(Date.now() + clampedMins * 60 * 1000);
      } else {
        updates.autoDeleteAt = null;
      }
    }

    if (body.connectedAlbumIds !== undefined) {
      if (Array.isArray(body.connectedAlbumIds)) {
        const cleanIds = body.connectedAlbumIds.filter((cid: unknown): cid is string => typeof cid === 'string' && cid.trim().length > 0);
        updates.connectedAlbumIds = cleanIds.length > 0 ? JSON.stringify(cleanIds) : null;
      } else if (body.connectedAlbumIds === null) {
        updates.connectedAlbumIds = null;
      }
    }

    // Optional removal of specific unwanted media files
    if (Array.isArray(body.deleteMediaIds) && body.deleteMediaIds.length > 0) {
      const deleteIds: string[] = Array.from(new Set<string>((body.deleteMediaIds as unknown[]).filter(
        (mediaId): mediaId is string => typeof mediaId === 'string'
      ))).slice(0, 200);
      const ownedItems = await db.select({ id: mediaAssets.id, postId: mediaAssets.postId }).from(mediaAssets).where(and(
        eq(mediaAssets.albumId, id), inArray(mediaAssets.id, deleteIds),
      ));
      const ownedIds = ownedItems.map((item) => item.id);
      const mediaFiles = await collectMediaFiles(ownedIds);
      if (ownedIds.length > 0) {
        if (album.coverMediaId && ownedIds.includes(album.coverMediaId)) {
          updates.coverMediaId = null;
        }
        await db.delete(mediaAssets).where(and(eq(mediaAssets.albumId, id), inArray(mediaAssets.id, ownedIds)));
        await removeFiles(mediaFiles);
        for (const postId of new Set(ownedItems.map((item) => item.postId).filter((value): value is string => Boolean(value)))) {
          const remaining = await db.select({ count: sql<number>`count(*)` }).from(mediaAssets).where(eq(mediaAssets.postId, postId));
          if (Number(remaining[0]?.count || 0) === 0) {
            await db.delete(albumItems).where(eq(albumItems.postId, postId));
            await db.delete(posts).where(eq(posts.id, postId));
          }
        }
      }
    }

    await db.update(albums).set(updates).where(eq(albums.id, id));

    if (adminUser && updates.status && updates.status !== album.status) {
      const now = new Date();
      if (album.status === 'restricted' && updates.status === 'approved') {
        const linkedItems = await db
          .select({ postId: albumItems.postId })
          .from(albumItems)
          .where(eq(albumItems.albumId, id));
        const postIds = linkedItems.map((i) => i.postId);
        if (postIds.length > 0) {
          await db
            .update(posts)
            .set({ status: 'approved', restrictionNotes: null, updatedAt: now })
            .where(inArray(posts.id, postIds));
        }
        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: id,
          entityType: 'album',
          moderatorId: user.userId,
          action: 'restore',
          reason: 'Admin unrestricted album.',
          createdAt: now,
        });
      } else if (updates.status === 'restricted') {
        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: id,
          entityType: 'album',
          moderatorId: user.userId,
          action: 'restrict',
          reason: 'Restricted by Administrator.',
          createdAt: now,
        });
      }
    }

    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('uploads-acl:');
    invalidateCachePrefix('recommended:');
    invalidateCachePrefix('connected:');

    return NextResponse.json({ success: true, message: 'Album updated successfully.' });
  } catch (error) {
    console.error('Update album error:', error);
    return NextResponse.json({ error: 'Failed to update album.' }, { status: 500 });
  }
}


import { NextResponse } from 'next/server';
import { db, isPostgresDb, ensureDbInitialized } from '@/db';
import { albums, albumItems, posts, mediaAssets, users, tags as tagsTable, likes, savedAlbums } from '@/db/schema';
import { eq, desc, and, or, inArray, count, lte, gte, isNull, gt, isNotNull, like, ilike, ne, sql } from 'drizzle-orm';
import {
  getCurrentUser,
  canModerate,
  isAdmin,
  hashPassword,
  isValidPrivatePin,
  ANONYMOUS_USER_ID,
  ensureAnonymousUserExists,
  getClientIp,
} from '@/lib/auth';
import {
  generateClaimToken,
  MAX_ANONYMOUS_UPLOADS_PER_DAY,
  MAX_ANONYMOUS_ALBUM_SIZE,
} from '@/lib/storage';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getCached, setCached, invalidateCachePrefix } from '@/lib/cache';
import { getSiteSettings } from '@/lib/site-settings';
import crypto from 'crypto';
import { cookies } from 'next/headers';

const UPLOAD_SESSION_COOKIE = 'media_upload_session';
let lastMaintenanceRunAt = 0;
const MAINTENANCE_INTERVAL_MS = 30_000;

export async function GET(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const section = searchParams.get('section');
    const q = searchParams.get('q');
    const isMine = searchParams.get('mine') === 'true';
    const isSaved = searchParams.get('saved') === 'true';
    const rawLimit = searchParams.get('limit');
    const parsedLimit = rawLimit ? parseInt(rawLimit, 10) : (section ? 8 : 30);
    const limit = Math.min(Math.max(1, isNaN(parsedLimit) ? 30 : parsedLimit), 100);

    const cacheKey = !canModerate(user) && !isMine && !isSaved
      ? `albums:${user ? user.userId : 'anon'}:${searchParams.toString()}`
      : null;
    if (cacheKey) {
      const cachedPayload = getCached<Record<string, unknown>>(cacheKey);
      if (cachedPayload) {
        return NextResponse.json(cachedPayload, {
          headers: {
            'Cache-Control': !user ? 'public, s-maxage=15, stale-while-revalidate=60' : 'private, no-store',
          },
        });
      }
    }

    const now = new Date();

    // Run expired auto-delete (move to Recycle Bin) & staging promotion at most once every 30s to avoid DB write overhead on every read
    if (Date.now() - lastMaintenanceRunAt > MAINTENANCE_INTERVAL_MS) {
      lastMaintenanceRunAt = Date.now();
      // 1. Move expired auto-delete albums to Recycle Bin
      try {
        const expired = await db
          .select({ id: albums.id })
          .from(albums)
          .where(and(isNull(albums.deletedAt), isNotNull(albums.autoDeleteAt), lte(albums.autoDeleteAt, now)));
        if (expired.length > 0) {
          const expiredIds = expired.map((a) => a.id);
          await db
            .update(albums)
            .set({ deletedAt: now, deletedBy: 'auto-delete', updatedAt: now })
            .where(inArray(albums.id, expiredIds));
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');
          invalidateCachePrefix('uploads-acl:');
          invalidateCachePrefix('recommended:');
          invalidateCachePrefix('connected:');
        }
      } catch {
        // safe fallback
      }

      // 2. Auto-promote staged albums whose 2-minute staging buffer has completed
      try {
        const readyStaged = await db
          .select({ id: albums.id })
          .from(albums)
          .where(
            and(
              eq(albums.status, 'staging'),
              isNull(albums.deletedAt),
              isNotNull(albums.stagingReleaseAt),
              lte(albums.stagingReleaseAt, now)
            )
          );
        if (readyStaged.length > 0) {
          const readyIds = readyStaged.map((a) => a.id);
          await db.update(albums).set({ status: 'approved', updatedAt: now }).where(inArray(albums.id, readyIds));
          const readyItems = await db.select({ postId: albumItems.postId }).from(albumItems).where(inArray(albumItems.albumId, readyIds));
          const readyPostIds = readyItems.map((i) => i.postId);
          if (readyPostIds.length > 0) {
            await db.update(posts).set({ status: 'approved', updatedAt: now }).where(inArray(posts.id, readyPostIds));
          }
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');
          invalidateCachePrefix('uploads-acl:');
          invalidateCachePrefix('recommended:');
        }
      } catch {
        // safe fallback
      }
    }

    const conditions = [];

    if (isSaved && user) {
      const savedRows = await db
        .select({ albumId: savedAlbums.albumId })
        .from(savedAlbums)
        .where(eq(savedAlbums.userId, user.userId));
      const savedIds = savedRows.map((r) => r.albumId);
      if (savedIds.length === 0) {
        return NextResponse.json({
          albums: [],
          pagination: { page: 1, limit, totalCount: 0, totalPages: 1 },
        });
      }
      conditions.push(inArray(albums.id, savedIds));
      if (!isAdmin(user)) {
        conditions.push(or(eq(albums.visibility, 'public'), eq(albums.userId, user.userId)));
        conditions.push(or(eq(albums.userId, user.userId), ne(albums.status, 'restricted')));
      }
    } else if (isMine && user) {
      // Fetch only the logged in user's albums across all statuses (draft, staging, approved, etc.)
      conditions.push(eq(albums.userId, user.userId));
      if (!isAdmin(user)) conditions.push(ne(albums.status, 'restricted'));
    } else {
      // Private (unlisted) albums are visible only to their owner (via mine=true) and admins — NEVER moderators.
      if (!isAdmin(user)) conditions.push(eq(albums.visibility, 'public'));

      // Moderators may review public albums in any moderation state, but private
      // albums remain strictly hidden from non-admins.
      if (!canModerate(user)) {
        const visibleStatuses = [
          eq(albums.status, 'approved'),
          and(eq(albums.status, 'staging'), isNotNull(albums.stagingReleaseAt), lte(albums.stagingReleaseAt, now)),
        ];
        if (user) visibleStatuses.push(eq(albums.userId, user.userId));
        conditions.push(or(...visibleStatuses));
      }
      if (!isAdmin(user)) conditions.push(ne(albums.status, 'restricted'));
    }


    // Exclude expired auto-delete and soft-deleted (Recycle Bin) albums
    conditions.push(isNull(albums.deletedAt));
    conditions.push(or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now)));

    if (q && q.trim()) {
      const cleanQ = q.trim().replace(/^@/, '');
      const searchPattern = `%${cleanQ}%`;
      const ciLike = isPostgresDb ? ilike : like;
      conditions.push(
        or(
          ciLike(albums.title, searchPattern),
          ciLike(albums.description, searchPattern),
          ciLike(albums.tags, searchPattern),
          ciLike(users.username, searchPattern),
          ciLike(users.displayName, searchPattern)
        )
      );
    }

    // Section filtering & ordering
    let orderByClause = desc(albums.createdAt);
    if (section === 'top_24h') {
      const past24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      conditions.push(gte(albums.createdAt, past24h));
      orderByClause = desc(albums.viewCount);
    } else if (section === 'top_week') {
      const pastWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      conditions.push(gte(albums.createdAt, pastWeek));
      orderByClause = desc(albums.viewCount);
    } else if (section === 'most_viewed') {
      orderByClause = desc(albums.viewCount);
    } else if (section === 'most_liked') {
      orderByClause = desc(albums.likeCount);
    } else if (section === 'best_month') {
      const past60d = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
      conditions.push(gte(albums.createdAt, past60d));
      orderByClause = desc(albums.likeCount);
    } else if (section === 'new') {
      orderByClause = desc(albums.createdAt);
    }

    const rawPage = searchParams.get('page');
    const page = rawPage ? Math.min(Math.max(1, parseInt(rawPage, 10) || 1), 1000) : 1;
    const rawFirstLimit = searchParams.get('firstPageLimit');
    const rawNextLimit = searchParams.get('nextPageLimit');
    const parsedFirstLimit = rawFirstLimit ? parseInt(rawFirstLimit, 10) : NaN;
    const parsedNextLimit = rawNextLimit ? parseInt(rawNextLimit, 10) : NaN;
    const firstPageLimit = Number.isFinite(parsedFirstLimit) && parsedFirstLimit > 0 ? Math.min(parsedFirstLimit, 100) : null;
    const nextPageLimit = Number.isFinite(parsedNextLimit) && parsedNextLimit > 0 ? Math.min(parsedNextLimit, 100) : null;

    const offset =
      page > 1 && firstPageLimit !== null
        ? firstPageLimit + (page - 2) * limit
        : (page - 1) * limit;

    const totalRes = await db
      .select({ count: count() })
      .from(albums)
      .innerJoin(users, eq(albums.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined);
    const totalCount = Number(totalRes[0]?.count || 0);
    const page1Size = firstPageLimit ?? limit;
    const laterPageSize = page === 1 && nextPageLimit !== null ? nextPageLimit : limit;
    const totalPages =
      totalCount <= page1Size
        ? 1
        : 1 + Math.ceil((totalCount - page1Size) / laterPageSize);

    const albumList = await db
      .select({
        id: albums.id,
        slug: albums.slug,
        title: albums.title,
        description: albums.description,
        type: albums.type,
        status: albums.status,
        visibility: albums.visibility,
        coverMediaId: albums.coverMediaId,
        isProtected: sql<boolean>`${albums.visibility} = 'unlisted' OR ${albums.pinHash} IS NOT NULL`,
        autoDeleteAt: albums.autoDeleteAt,
        viewCount: albums.viewCount,
        likeCount: albums.likeCount,
        createdAt: albums.createdAt,
        stagingReleaseAt: albums.stagingReleaseAt,
        tags: albums.tags,
        author: {
          id: users.id,
          username: users.username,
          role: users.role,
          isModHighlighted: users.isModHighlighted,
        },
      })
      .from(albums)
      .innerJoin(users, eq(albums.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)

      .orderBy(orderByClause)
      .limit(limit)
      .offset(offset);

    const albumIds = albumList.map((a) => a.id);
    const viewerHash = crypto.createHash('sha256')
      .update(`album_like_${getClientIp(request)}_${request.headers.get('user-agent') || 'unknown'}`)
      .digest('hex');
    const likedRows = albumIds.length === 0 ? [] : await db.select({ albumId: likes.albumId }).from(likes).where(and(
      inArray(likes.albumId, albumIds),
      user ? eq(likes.userId, user.userId) : eq(likes.sessionHash, viewerHash),
    ));
    const likedAlbumIds = new Set(likedRows.map((row) => row.albumId));
    const savedRows = user && albumIds.length > 0
      ? await db.select({ albumId: savedAlbums.albumId }).from(savedAlbums).where(and(
          eq(savedAlbums.userId, user.userId), inArray(savedAlbums.albumId, albumIds),
        ))
      : [];
    const savedAlbumIds = new Set(savedRows.map((row) => row.albumId));
    type PostSnippet = { id: string; title: string; mediaType: 'pic' | 'vid' | 'combined' | 'text' | 'link' };
    type MediaAssetRow = Pick<typeof mediaAssets.$inferSelect, 'id' | 'postId' | 'mediaType' | 'sourceType' | 'filePath' | 'posterPath' | 'originalName' | 'formattedName' | 'mimeType' | 'fileSize' | 'width' | 'height' | 'duration' | 'exifStripped' | 'createdAt'>;
    let items: { albumId: string; post: PostSnippet; media: MediaAssetRow[] }[] = [];

    if (albumIds.length > 0) {
      const dbItems = await db
        .select({
          albumId: albumItems.albumId,
          displayOrder: albumItems.displayOrder,
          post: {
            id: posts.id,
            title: posts.title,
            mediaType: posts.mediaType,
          },
        })
        .from(albumItems)
        .innerJoin(posts, eq(albumItems.postId, posts.id))
        .where(
          and(
            inArray(albumItems.albumId, albumIds),
            ne(posts.status, 'restricted'),
            ne(posts.status, 'rejected')
          )
        )
        .orderBy(albumItems.displayOrder);

      const postIds = dbItems.map((i) => i.post.id);
      let media: MediaAssetRow[] = [];
      if (postIds.length > 0) {
        media = await db.select({
          id: mediaAssets.id, postId: mediaAssets.postId, mediaType: mediaAssets.mediaType,
          sourceType: mediaAssets.sourceType,
          filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath,
          originalName: mediaAssets.originalName, formattedName: mediaAssets.formattedName,
          mimeType: mediaAssets.mimeType, fileSize: mediaAssets.fileSize, width: mediaAssets.width,
          height: mediaAssets.height, duration: mediaAssets.duration, exifStripped: mediaAssets.exifStripped,
          createdAt: mediaAssets.createdAt,
        }).from(mediaAssets).where(inArray(mediaAssets.postId, postIds));
      }

      items = dbItems.map((i) => ({
        albumId: i.albumId,
        post: i.post,
        media: media.filter((m) => m.postId === i.post.id),
      }));
    }

    const result = albumList.map((a) => {
      const albumMediaItems = items.filter((i) => i.albumId === a.id);
      const allAssets = albumMediaItems.flatMap((i) => i.media);
      const preferredCover = a.coverMediaId ? allAssets.find((asset) => asset.id === a.coverMediaId) : null;
      const visualFallback = allAssets.find((asset) => Boolean(asset.posterPath) || asset.mediaType === 'image');
      const coverMedia = preferredCover || visualFallback || allAssets[0] || null;
      const hasVideo = allAssets.some((m) => m.mediaType === 'video') || albumMediaItems.some((i) => i.post.mediaType === 'vid');
      const hasImage = allAssets.some((m) => m.mediaType === 'image') || albumMediaItems.some((i) => i.post.mediaType === 'pic');

      let parsedTags: string[] = [];
      if (a.tags) {
        try {
          parsedTags = JSON.parse(a.tags);
        } catch {
          parsedTags = a.tags.split(',').map((t: string) => t.trim());
        }
      }

      return {
        ...a,
        coverMediaId: undefined,
        tags: parsedTags,
        coverMedia,
        mediaCount: allAssets.length,
        isLiked: likedAlbumIds.has(a.id),
        isSaved: savedAlbumIds.has(a.id),
        hasVideo,
        hasImage,
      };
    });

    let matchingUsers: {
      id: string;
      username: string;
      displayName: string | null;
      role: string;
      isModHighlighted: number;
      bio: string | null;
      createdAt: Date;
    }[] = [];

    if (q && q.trim()) {
      const cleanQ = q.trim().replace(/^@/, '');
      const searchPattern = `%${cleanQ}%`;
      matchingUsers = await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          isModHighlighted: users.isModHighlighted,
          bio: users.bio,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(
          and(
            eq(users.status, 'active'),
            or((isPostgresDb ? ilike : like)(users.username, searchPattern), (isPostgresDb ? ilike : like)(users.displayName, searchPattern))
          )
        )
        .limit(8);
    }

    const isPublicFeedRequest = !user && !isMine && !isSaved;
    const responseBody = {
      albums: result,
      matchingUsers,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
      },
    };
    if (cacheKey) {
      setCached(cacheKey, responseBody, 15_000);
    }
    return NextResponse.json(
      responseBody,
      {
        headers: {
          'Cache-Control': isPublicFeedRequest
            ? 'public, s-maxage=15, stale-while-revalidate=60'
            : 'private, no-store',
        },
      }
    );
  } catch (error) {
    console.error('Fetch albums error:', error);
    return NextResponse.json({ error: 'Failed to retrieve albums.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json(
          { error: 'Public uploads are currently paused by the site administrator.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json();
    const {
      title,
      description,
      visibility = 'public',
      pin,
      autoDelete,
      autoDeleteMinutes,
      assetIds,
      tags = [],
      connectedAlbumIds,
    } = body;

    if (!Array.isArray(assetIds) || assetIds.length === 0 || assetIds.length > 200 ||
        assetIds.some((id: unknown) => typeof id !== 'string' || !id.trim()) ||
        new Set(assetIds).size !== assetIds.length) {
      return NextResponse.json({ error: 'Choose between 1 and 200 unique uploaded files.' }, { status: 400 });
    }

    if (typeof title !== 'string' || !title.trim() || title.length > 160) {
      return NextResponse.json({ error: 'Album title must contain 1 to 160 characters.' }, { status: 400 });
    }
    if (visibility !== 'public' && visibility !== 'private') {
      return NextResponse.json({ error: 'Album visibility is invalid.' }, { status: 400 });
    }
    const hasPinInput = typeof pin === 'string' && pin.trim().length > 0;
    if (!user && (visibility === 'private' || hasPinInput)) {
      return NextResponse.json(
        { error: 'Private PIN-protected albums require a registered account. Please sign in to upload private albums.' },
        { status: 403 }
      );
    }
    if (description !== undefined && (typeof description !== 'string' || description.length > 2000)) {
      return NextResponse.json({ error: 'Album description must be 2,000 characters or fewer.' }, { status: 400 });
    }
    if (Array.isArray(tags) && tags.length > 20) {
      return NextResponse.json({ error: 'An album can have at most 20 tags.' }, { status: 400 });
    }
    if (Array.isArray(connectedAlbumIds) && connectedAlbumIds.length > 20) {
      return NextResponse.json({ error: 'An album can connect to at most 20 other albums.' }, { status: 400 });
    }

    const cleanTags = Array.isArray(tags)
      ? tags
          .map((t: unknown) => String(t || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
          .filter(Boolean)
      : [];

    // Validate connected album IDs strictly from our platform
    let cleanConnectedAlbumIds: string[] = [];
    if (connectedAlbumIds && Array.isArray(connectedAlbumIds) && connectedAlbumIds.length > 0) {
      const candidateIds = connectedAlbumIds.filter((id) => typeof id === 'string' && id.trim().length > 0);
      if (candidateIds.length > 0) {
        const validRows = await db
          .select({ id: albums.id })
          .from(albums)
          .where(and(inArray(albums.id, candidateIds), isNull(albums.deletedAt)));
        cleanConnectedAlbumIds = validRows.map((r) => r.id);
      }
    }


    const now = new Date();
    let assignedUserId: string;
    let isAnonymous = 0;
    let guestSessionToken: string | null = null;
    let albumStatus: 'draft' | 'staging' | 'pending_review' | 'approved' | 'restricted' | 'rejected' = 'approved';
    let stagingReleaseAt: Date | null = null;

    if (!user) {
      // 1. Anonymous uploader flow
      await ensureAnonymousUserExists();
      assignedUserId = ANONYMOUS_USER_ID;
      isAnonymous = 1;
      guestSessionToken = generateClaimToken();
      albumStatus = 'pending_review'; // Compulsory pre-moderation quarantine

      // Rate limit check: 4 to 5 uploads per 24 hours
      const past24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const anonCount = await db
        .select({ count: count() })
        .from(albums)
        .where(and(eq(albums.isAnonymous, 1), eq(albums.ipAddress, getClientIp(request)), gte(albums.createdAt, past24h)));
      const anonymousDailyTotal = Number(anonCount[0]?.count || 0);

      if (anonymousDailyTotal >= MAX_ANONYMOUS_UPLOADS_PER_DAY) {
        return NextResponse.json(
          {
            error: `Anonymous upload quota reached (${MAX_ANONYMOUS_UPLOADS_PER_DAY} uploads per 24h). Please register for unlimited uploads!`,
          },
          { status: 429 }
        );
      }

    } else {
      // 2. Registered uploader flow
      assignedUserId = user.userId;
      isAnonymous = 0;

      if (user.role === 'admin' || user.role === 'moderator' || visibility === 'private' || hasPinInput) {
        albumStatus = 'approved';
        stagingReleaseAt = null;
      } else {
        // Registered users get 2-minute staging buffer before public release
        albumStatus = 'staging';
        stagingReleaseAt = new Date(now.getTime() + 2 * 60 * 1000);
      }
    }

    const uploadCookie = user ? null : (await cookies()).get(UPLOAD_SESSION_COOKIE)?.value || null;
    const uploadSessionHash = uploadCookie
      ? crypto.createHash('sha256').update(uploadCookie).digest('hex')
      : null;
    const uploadedAssets = await db
      .select({ id: mediaAssets.id, mediaType: mediaAssets.mediaType, fileSize: mediaAssets.fileSize,
        albumId: mediaAssets.albumId, postId: mediaAssets.postId, uploaderId: mediaAssets.uploaderId,
        uploadSessionHash: mediaAssets.uploadSessionHash })
      .from(mediaAssets)
      .where(inArray(mediaAssets.id, assetIds));
    const assetsBelongToUploader = uploadedAssets.length === assetIds.length && uploadedAssets.every((asset) =>
      asset.albumId === null && asset.postId === null &&
      (user ? asset.uploaderId === user.userId : !asset.uploaderId && !!uploadSessionHash && asset.uploadSessionHash === uploadSessionHash)
    );
    if (!assetsBelongToUploader) {
      return NextResponse.json({ error: 'One or more files are missing, already used, or belong to another upload session.' }, { status: 403 });
    }
    if (!user && uploadedAssets.reduce((sum, asset) => sum + asset.fileSize, 0) > MAX_ANONYMOUS_ALBUM_SIZE) {
      return NextResponse.json({ error: 'Anonymous album size exceeds the 500 MB limit.' }, { status: 413 });
    }

    // 3. Handle PIN for private albums (4 to 12 digits required)
    let pinHash: string | null = null;
    let finalVisibility = visibility;
    if (visibility === 'private' || (pin && String(pin).trim().length > 0)) {
      const pinStr = String(pin || '').trim();
      if (!isValidPrivatePin(pinStr)) {
        return NextResponse.json(
          { error: 'Private album PIN must be 4 to 12 numeric digits.' },
          { status: 400 }
        );
      }
      pinHash = await hashPassword(pinStr);
      finalVisibility = 'unlisted';
    }

    // 4. Handle custom Auto-Delete timer (5 min to 24 hours max)
    let autoDeleteAt: Date | null = null;
    if (autoDelete === true) {
      const hasMinutes =
        autoDeleteMinutes !== undefined &&
        autoDeleteMinutes !== null &&
        String(autoDeleteMinutes).trim() !== '' &&
        Number.isFinite(Number(autoDeleteMinutes));
      const clampedMins = hasMinutes
        ? Math.min(1440, Math.max(5, Math.round(Number(autoDeleteMinutes))))
        : 1440;
      autoDeleteAt = new Date(now.getTime() + clampedMins * 60 * 1000);
    }

    const cleanSlug =
      title
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') || 'album';
    const albumId = crypto.randomUUID();
    const clientIp = getClientIp(request);

    try {
      await db.transaction(async (tx) => {
        const latestAssets = await tx.select().from(mediaAssets).where(inArray(mediaAssets.id, assetIds));
        const stillOwned = latestAssets.length === assetIds.length && latestAssets.every((asset) =>
          asset.albumId === null && asset.postId === null &&
          (user ? asset.uploaderId === user.userId : !asset.uploaderId && !!uploadSessionHash && asset.uploadSessionHash === uploadSessionHash)
        );
        if (!stillOwned) throw new Error('UPLOAD_ASSETS_ALREADY_USED');

        await tx.insert(albums).values({
          id: albumId,
          userId: assignedUserId,
          title: title.trim(),
          slug: cleanSlug,
          description: description ? description.trim() : null,
          type: 'combined',
          status: albumStatus,
          stagingReleaseAt,
          visibility: finalVisibility as 'public' | 'unlisted',
          pinHash,
          autoDeleteAt,
          isAnonymous,
          guestSessionToken,
          ipAddress: clientIp,
          tags: cleanTags.length > 0 ? JSON.stringify(cleanTags) : null,
          connectedAlbumIds: cleanConnectedAlbumIds.length > 0 ? JSON.stringify(cleanConnectedAlbumIds) : null,
          createdAt: now,
          updatedAt: now,
        });

        for (const tagName of cleanTags) {
          await tx.insert(tagsTable).values({ id: crypto.randomUUID(), name: tagName, slug: tagName, createdAt: now }).onConflictDoNothing();
        }

        for (let i = 0; i < assetIds.length; i++) {
          const assetId = assetIds[i];
          const asset = latestAssets.find((candidate) => candidate.id === assetId)!;
          const postId = crypto.randomUUID();
          await tx.insert(posts).values({
            id: postId,
            userId: assignedUserId,
            title: `${title.trim()} - Part ${i + 1}`,
            postType: 'album_entry',
            mediaType: asset.mediaType === 'image' ? 'pic' : 'vid',
            status: albumStatus,
            isAnonymous,
            guestSessionToken,
            createdAt: now,
            updatedAt: now,
          });
          await tx.insert(albumItems).values({ id: crypto.randomUUID(), albumId, postId, displayOrder: i });
          await tx.update(mediaAssets).set({ albumId, postId }).where(eq(mediaAssets.id, assetId));
        }
      });
    } catch (error) {
      if ((error as Error).message === 'UPLOAD_ASSETS_ALREADY_USED') {
        return NextResponse.json({ error: 'One or more uploaded files were just attached to another album. Refresh and try again.' }, { status: 409 });
      }
      throw error;
    }

    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('recommended:');

    return NextResponse.json({
      success: true,
      albumId,
      slug: cleanSlug,
      visibility: finalVisibility,
      status: albumStatus,
      stagingReleaseAt,
      claimToken: guestSessionToken,
      message:
        isAnonymous === 1
          ? 'Album submitted to moderator review queue. Save your Claim Token to link it if you register!'
          : finalVisibility === 'unlisted'
          ? 'Private album published! Only you (the owner) and users with the direct link and PIN can view this album.'
          : albumStatus === 'staging'
          ? 'Album uploaded! It is visible in your profile immediately and will become public in 2 minutes.'
          : 'Album published successfully.',
    });
  } catch (error) {
    console.error('Create album error:', error);
    return NextResponse.json({ error: 'Failed to create album.' }, { status: 500 });
  }
}

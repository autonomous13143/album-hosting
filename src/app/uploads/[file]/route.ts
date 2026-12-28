import fs from 'fs';
import path from 'path';
import { UPLOAD_DIR } from '@/lib/storage';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, mediaAssets, posts, siteAnnouncements, users } from '@/db/schema';
import { eq, inArray, or } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin, canBypassPrivatePin, hasAlbumAccessCookie } from '@/lib/auth';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import { canViewRestrictedAlbum, getAlbumRestriction, getMediaRestrictionModerator } from '@/lib/album-restrictions';
import { getCached, setCached } from '@/lib/cache';
import { checkRateLimitAsync, createRateLimitResponse, isAllowedMediaReferer } from '@/lib/ratelimit';
import { getConfiguredSiteUrl } from '@/lib/seo';
import { getSiteSettings } from '@/lib/site-settings';

const STREAM_HIGH_WATER_MARK = 64 * 1024;

function nodeStreamToSafeWebStream(fileStream: fs.ReadStream): ReadableStream<Uint8Array> {
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      fileStream.on('data', (chunk: Buffer | string) => {
        if (closed) return;
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        try {
          controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        } catch {
          closed = true;
          fileStream.destroy();
        }
      });
      fileStream.once('end', () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // ignore already-closed controller
        }
      });
      fileStream.once('error', (err) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(err);
        } catch {
          // ignore client-aborted stream error
        }
        fileStream.destroy();
      });
    },
    cancel() {
      // Explicitly close OS file descriptor when browser aborts or scrubs video
      closed = true;
      fileStream.destroy();
    },
  });
}

export const dynamic = 'force-dynamic';

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/mp4',
  '.mkv': 'video/webm',
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ file: string }> }
) {
  const rateCheck = await checkRateLimitAsync(request, 'media');
  if (!rateCheck.success) {
    return createRateLimitResponse(rateCheck);
  }

  await ensureDbInitialized();
  const { file } = await params;
  // basename() blocks ../ traversal and .chunks staging; only allowlisted extensions are ever served (no html/svg/js).
  const name = path.basename(file);
  const type = MIME_BY_EXT[path.extname(name).toLowerCase()];
  if (name !== file || file.includes('.chunks') || name.startsWith('.') || !type) {
    return new Response('Not found', { status: 404 });
  }

  if (!isAllowedMediaReferer(request, name, getConfiguredSiteUrl())) {
    return new Response('Forbidden', { status: 403 });
  }

  // Block opening raw media files directly in a standalone browser tab when downloads are disabled
  const secFetchDest = (request.headers.get('sec-fetch-dest') || '').toLowerCase();
  if (secFetchDest === 'document') {
    const settings = await getSiteSettings().catch(() => null);
    if (settings?.disableDownloads) {
      return new Response('Direct media viewing and downloads are disabled by administrator.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' },
      });
    }
  }

  const aclCacheKey = `uploads-acl:${name}`;
  const cachedPublic = getCached<{ publicCacheable: true }>(aclCacheKey);

  let isPublicCacheable = Boolean(cachedPublic?.publicCacheable);
  if (!isPublicCacheable) {
    const publicPath = `/uploads/${name}`;
    const matchingAssets = await db
      .select()
      .from(mediaAssets)
      .where(or(eq(mediaAssets.filePath, publicPath), eq(mediaAssets.posterPath, publicPath)));

    const isUnattached = matchingAssets.length === 0 || matchingAssets.some((a) => !a.albumId && !a.postId);
    let avatarOwnerDirect: { id: string } | undefined;
    let inAnnouncementDirect = false;
    if (isUnattached) {
      const [avatarRows, activeAnnouncements] = await Promise.all([
        db.select({ id: users.id }).from(users).where(eq(users.avatarUrl, publicPath)).limit(1),
        db.select({ imageUrls: siteAnnouncements.imageUrls }).from(siteAnnouncements).where(eq(siteAnnouncements.isActive, 1)),
      ]);
      avatarOwnerDirect = avatarRows[0];
      for (const row of activeAnnouncements) {
        if (!row.imageUrls) continue;
        try {
          const parsed: unknown = JSON.parse(row.imageUrls);
          if (Array.isArray(parsed) && parsed.some((u) => typeof u === 'string' && u === publicPath)) {
            inAnnouncementDirect = true;
            break;
          }
        } catch {
          if (row.imageUrls === publicPath) {
            inAnnouncementDirect = true;
            break;
          }
        }
      }
    }

    let granted = false;
    let sawPinForbidden = false;

    if (matchingAssets.length === 0) {
      if (!avatarOwnerDirect && !inAnnouncementDirect) {
        return new Response('Not found', { status: 404 });
      }
      granted = true;
      isPublicCacheable = true;
    }

    const user = granted ? null : await getCurrentUser();
    const isStaff = canModerate(user);

    const postIds = matchingAssets.length > 0
      ? Array.from(
          new Set(matchingAssets.map((a) => a.postId).filter((v): v is string => Boolean(v)))
        )
      : [];
    const postRows = postIds.length > 0
      ? await db.select().from(posts).where(inArray(posts.id, postIds))
      : [];
    const postMap = new Map(postRows.map((p) => [p.id, p]));

    const missingAlbumPostIds = postIds.filter((pid) => {
      const a = matchingAssets.find((m) => m.postId === pid);
      return a && !a.albumId;
    });
    const itemRows = missingAlbumPostIds.length > 0
      ? await db.select().from(albumItems).where(inArray(albumItems.postId, missingAlbumPostIds))
      : [];
    const postToAlbumMap = new Map(itemRows.map((it) => [it.postId, it.albumId]));

    const albumIds = matchingAssets.length > 0
      ? Array.from(
          new Set(
            matchingAssets
              .map((a) => a.albumId ?? (a.postId ? postToAlbumMap.get(a.postId) ?? null : null))
              .filter((v): v is string => Boolean(v))
          )
        )
      : [];
    const albumRows = albumIds.length > 0
      ? await db.select().from(albums).where(inArray(albums.id, albumIds))
      : [];
    const albumMap = new Map(albumRows.map((al) => [al.id, al]));

    for (const asset of matchingAssets) {
      if (!asset.albumId && !asset.postId && !isStaff) {
        if (!avatarOwnerDirect && !inAnnouncementDirect) {
          const uploadCookie = (await cookies()).get('media_upload_session')?.value;
          const sessionHash = uploadCookie ? crypto.createHash('sha256').update(uploadCookie).digest('hex') : null;
          const isUploadOwner = user
            ? asset.uploaderId === user.userId
            : !!sessionHash && asset.uploadSessionHash === sessionHash;
          if (!isUploadOwner) continue;
        }
      }

      const post = asset.postId ? postMap.get(asset.postId) : undefined;
      const postStatus = post?.status ?? null;
      const postOwner = post?.userId ?? null;
      const albumId = asset.albumId ?? (asset.postId ? postToAlbumMap.get(asset.postId) ?? null : null);
      const album = albumId ? albumMap.get(albumId) : undefined;

      const isOwner = !!user && (user.userId === album?.userId || user.userId === postOwner);
      if (album?.deletedAt && !isAdmin(user)) continue;

      if (album?.status === 'restricted') {
        const restriction = await getAlbumRestriction(album.id);
        if (!canViewRestrictedAlbum(user, album.userId, restriction?.moderatorId)) {
          continue;
        }
      }
      if (postStatus === 'restricted' && (!album || album.status !== 'restricted')) {
        const mediaRestriction = await getMediaRestrictionModerator(asset.id, asset.postId);
        const ownerId = postOwner || album?.userId || '';
        if (!canViewRestrictedAlbum(user, ownerId, mediaRestriction?.moderatorId)) {
          continue;
        }
      }
      if (album && album.visibility !== 'public' && !album.pinHash && !isOwner && !isAdmin(user)) {
        continue;
      }
      if (!isStaff && !isOwner) {
        const now = new Date();
        const albumOk =
          !album ||
          album.status === 'approved' ||
          (album.status === 'staging' && !!album.stagingReleaseAt && album.stagingReleaseAt <= now);
        const postOk =
          postStatus === null ||
          postStatus === 'approved' ||
          (!!album && album.status === 'approved' && postStatus !== 'restricted' && postStatus !== 'rejected');
        if (!albumOk || !postOk) continue;
        if (album?.autoDeleteAt && album.autoDeleteAt <= now) continue;
      }
      if (postStatus === 'rejected' && !isStaff && !isOwner) {
        continue;
      }
      if (album?.pinHash && !canBypassPrivatePin(user) && !(await hasAlbumAccessCookie(album.id))) {
        sawPinForbidden = true;
        continue;
      }

      granted = true;
      if (
        !!album &&
        album.status === 'approved' &&
        album.visibility === 'public' &&
        !album.pinHash &&
        !album.autoDeleteAt &&
        !album.deletedAt &&
        (postStatus === null || postStatus === 'approved')
      ) {
        isPublicCacheable = true;
      }
      break;
    }

    if (!granted) {
      return new Response(sawPinForbidden ? 'Forbidden' : 'Not found', { status: sawPinForbidden ? 403 : 404 });
    }

    if (isPublicCacheable) {
      setCached(aclCacheKey, { publicCacheable: true }, 20_000);
    }
  }

  const full = path.join(UPLOAD_DIR, name);
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(full);
    if (!stat.isFile()) throw new Error('not a file');
  } catch {
    return new Response('Not found', { status: 404 });
  }

  const etag = `"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    Vary: 'Sec-Fetch-Dest',
    ETag: etag,
    'Cache-Control': isPublicCacheable
      ? 'public, max-age=86400, stale-while-revalidate=604800'
      : 'private, no-store',
  };

  if (isPublicCacheable && request.headers.get('if-none-match') === etag && !request.headers.get('range')) {
    return new Response(null, { status: 304, headers });
  }

  // Optional Nginx X-Accel-Redirect offload: serves byte-ranges directly via kernel sendfile()
  const accelPrefix = process.env.NGINX_ACCEL_PREFIX?.replace(/\/+$/, '');
  if (accelPrefix) {
    return new Response(null, {
      status: 200,
      headers: {
        ...headers,
        'X-Accel-Redirect': `${accelPrefix}/${name}`,
      },
    });
  }

  const range = request.headers.get('range');
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m && (m[1] || m[2])) {
    const MAX_STREAM_CHUNK = 2 * 1024 * 1024;
    let start = m[1] ? parseInt(m[1], 10) : Math.max(0, stat.size - parseInt(m[2], 10));
    let end = m[1] && m[2] ? parseInt(m[2], 10) : Math.min(start + MAX_STREAM_CHUNK - 1, stat.size - 1);
    end = Math.min(end, stat.size - 1);
    if (start > end || start >= stat.size) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
    }
    start = Math.max(0, start);
    const stream = nodeStreamToSafeWebStream(
      fs.createReadStream(full, { start, end, highWaterMark: STREAM_HIGH_WATER_MARK })
    );
    return new Response(stream, {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(end - start + 1) },
    });
  }

  const stream = nodeStreamToSafeWebStream(
    fs.createReadStream(full, { highWaterMark: STREAM_HIGH_WATER_MARK })
  );
  return new Response(stream, { headers: { ...headers, 'Content-Length': String(stat.size) } });
}

import fs from 'fs';
import path from 'path';
import { UPLOAD_DIR } from '@/lib/storage';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, mediaAssets, posts, siteAnnouncements, users } from '@/db/schema';
import { eq, or } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin, canBypassPrivatePin, hasAlbumAccessCookie } from '@/lib/auth';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import { canViewRestrictedAlbum, getAlbumRestriction, getMediaRestrictionModerator } from '@/lib/album-restrictions';
import { getCached, setCached } from '@/lib/cache';
import { checkRateLimit, createRateLimitResponse, isAllowedMediaReferer } from '@/lib/ratelimit';
import { getConfiguredSiteUrl } from '@/lib/seo';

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
  const rateCheck = checkRateLimit(request, 'media');
  if (!rateCheck.success) {
    return createRateLimitResponse(rateCheck);
  }

  await ensureDbInitialized();
  const { file } = await params;
  // basename() blocks ../ traversal; only allowlisted extensions are ever served (no html/svg/js).
  const name = path.basename(file);
  const type = MIME_BY_EXT[path.extname(name).toLowerCase()];
  if (name !== file || !type) return new Response('Not found', { status: 404 });

  if (!isAllowedMediaReferer(request, name, getConfiguredSiteUrl())) {
    return new Response('Forbidden', { status: 403 });
  }

  const aclCacheKey = `uploads-acl:${name}`;
  const cachedPublic = getCached<{ publicCacheable: true }>(aclCacheKey);

  let isPublicCacheable = Boolean(cachedPublic?.publicCacheable);
  if (!isPublicCacheable) {
    const publicPath = `/uploads/${name}`;
    const asset = (
      await db
        .select()
        .from(mediaAssets)
        .where(or(eq(mediaAssets.filePath, publicPath), eq(mediaAssets.posterPath, publicPath)))
        .limit(1)
    )[0];
    if (!asset) return new Response('Not found', { status: 404 });

    const user = await getCurrentUser();
    const isStaff = canModerate(user);
    if (!asset.albumId && !asset.postId && !isStaff) {
      const avatarOwner = (
        await db.select({ id: users.id }).from(users).where(eq(users.avatarUrl, publicPath)).limit(1)
      )[0];
      const activeAnnouncement = (
        await db.select({ imageUrls: siteAnnouncements.imageUrls }).from(siteAnnouncements).where(eq(siteAnnouncements.isActive, 1)).limit(1)
      )[0];
      const inAnnouncement = Boolean(
        activeAnnouncement?.imageUrls && activeAnnouncement.imageUrls.includes(publicPath)
      );
      if (!avatarOwner && !inAnnouncement) {
        const uploadCookie = (await cookies()).get('media_upload_session')?.value;
        const sessionHash = uploadCookie ? crypto.createHash('sha256').update(uploadCookie).digest('hex') : null;
        const isUploadOwner = user
          ? asset.uploaderId === user.userId
          : !!sessionHash && asset.uploadSessionHash === sessionHash;
        if (!isUploadOwner) return new Response('Not found', { status: 404 });
      }
    }

    let albumId = asset.albumId;
    let postStatus: string | null = null;
    let postOwner: string | null = null;
    if (asset.postId) {
      const post = (await db.select().from(posts).where(eq(posts.id, asset.postId)).limit(1))[0];
      postStatus = post?.status ?? null;
      postOwner = post?.userId ?? null;
      if (!albumId) {
        albumId = (await db.select().from(albumItems).where(eq(albumItems.postId, asset.postId)).limit(1))[0]?.albumId ?? null;
      }
    }
    const album = albumId ? (await db.select().from(albums).where(eq(albums.id, albumId)).limit(1))[0] : undefined;

    const isOwner = !!user && (user.userId === album?.userId || user.userId === postOwner);
    if (album?.deletedAt && !isAdmin(user)) {
      return new Response('Not found', { status: 404 });
    }
    if (album?.status === 'restricted') {
      const restriction = await getAlbumRestriction(album.id);
      if (!canViewRestrictedAlbum(user, album.userId, restriction?.moderatorId)) {
        return new Response('Not found', { status: 404 });
      }
    }
    if (postStatus === 'restricted' && (!album || album.status !== 'restricted')) {
      const mediaRestriction = await getMediaRestrictionModerator(asset.id, asset.postId);
      const ownerId = postOwner || album?.userId || '';
      if (!canViewRestrictedAlbum(user, ownerId, mediaRestriction?.moderatorId)) {
        return new Response('Not found', { status: 404 });
      }
    }
    if (album?.visibility !== 'public' && !isOwner && !isAdmin(user)) {
      return new Response('Not found', { status: 404 });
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
      if (!albumOk || !postOk) return new Response('Not found', { status: 404 });
      if (album?.autoDeleteAt && album.autoDeleteAt <= now) return new Response('Not found', { status: 404 });
    }
    // Single/multiple restricted items remain hidden from non-owning/non-restricting staff even on approved albums
    if (postStatus === 'rejected' && !isStaff && !isOwner) {
      return new Response('Not found', { status: 404 });
    }
    // PIN-protected albums: only admin, the owner, or someone who passed the PIN check (signed cookie).
    if (album?.pinHash && !canBypassPrivatePin(user) && !isOwner && !(await hasAlbumAccessCookie(album.id))) {
      return new Response('Forbidden', { status: 403 });
    }

    isPublicCacheable =
      !!album &&
      album.status === 'approved' &&
      album.visibility === 'public' &&
      !album.pinHash &&
      !album.autoDeleteAt &&
      !album.deletedAt &&
      (postStatus === null || postStatus === 'approved');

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

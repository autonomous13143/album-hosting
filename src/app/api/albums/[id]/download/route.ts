import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, mediaAssets, posts } from '@/db/schema';
import { eq, inArray } from 'drizzle-orm';
import {
  getCurrentUser,
  canModerate,
  canBypassPrivatePin,
  isAdmin,
  verifyPassword,
  getPinActorKey,
  hasAlbumAccessCookie,
  setAlbumAccessCookie,
} from '@/lib/auth';
import {
  getPinLockoutStatus,
  recordPinFailure,
  clearPinLockout,
  checkRateLimitAsync,
  createRateLimitResponse,
} from '@/lib/ratelimit';
import { computePinAttemptsRemaining, createPinLockedJsonResponse } from '@/lib/album-server';
import path from 'path';
import fs from 'fs';
import { PassThrough, Readable } from 'stream';
import type { Archiver } from 'archiver';
import { UPLOAD_DIR } from '@/lib/storage';
import { canViewRestrictedAlbum, getAlbumRestriction, getRestrictedMediaModeratorsMap } from '@/lib/album-restrictions';
import { getSiteSettings } from '@/lib/site-settings';
import { assertSafePublicUrl } from '@/lib/ssrf';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const MAX_CONCURRENT_ZIPS = 8;
let activeZipStreams = 0;

async function fetchSafeExternalImage(urlStr: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  let dispatcherToClose: { close: () => Promise<void> } | null = null;
  try {
    const { url: safeUrl, dispatcher } = await assertSafePublicUrl(urlStr);
    dispatcherToClose = dispatcher;

    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      // @ts-expect-error undici dispatcher supported in Node fetch
      dispatcher,
      headers: { Accept: 'image/*' },
    });
    if (!res.ok || !res.body) return null;
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return null;

    const MAX_EXT_BYTES = 15 * 1024 * 1024;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_EXT_BYTES) return null;

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_EXT_BYTES) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    }
    return { buffer: Buffer.concat(chunks), contentType };
  } catch {
    return null;
  } finally {
    if (dispatcherToClose) {
      await dispatcherToClose.close().catch(() => {});
    }
  }
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'media');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }
    await ensureDbInitialized();
    const settings = await getSiteSettings();
    if (settings.disableDownloads) {
      return NextResponse.json({ error: 'Downloads are currently disabled by administrator.' }, { status: 403 });
    }
    const { id } = await params;
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const pin = searchParams.get('pin') || request.headers.get('x-album-pin');
    const mediaId = searchParams.get('mediaId');

    const albumResults = await db
      .select()
      .from(albums)
      .where(eq(albums.id, id))
      .limit(1);

    if (albumResults.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    const album = albumResults[0];
    if (album.deletedAt && !isAdmin(user)) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }
    if (album.autoDeleteAt && album.autoDeleteAt <= new Date() && !isAdmin(user)) {
      return NextResponse.json({ error: 'Album has expired.' }, { status: 404 });
    }
    const isOwner = !!user && user.userId === album.userId;
    if (album.visibility !== 'public' && !album.pinHash && !isOwner && !isAdmin(user)) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    // Status / Quarantine check
    if (album.status === 'restricted') {
      const restriction = await getAlbumRestriction(id);
      if (!canViewRestrictedAlbum(user, album.userId, restriction?.moderatorId)) {
        return NextResponse.json({ error: 'This album is restricted.' }, { status: 404 });
      }
    } else if (album.status === 'draft' || album.status === 'staging' || album.status === 'pending_review' || album.status === 'rejected') {
      const isAuthor = user && user.userId === album.userId;
      const isStaff = canModerate(user);
      if (!isAuthor && !isStaff) {
        return NextResponse.json({ error: 'Album not accessible.' }, { status: 403 });
      }
    }

    // PIN check (owner, mod, user, guest all require PIN unless admin bypasses)
    if (album.pinHash) {
      const adminCanBypass = canBypassPrivatePin(user);
      if (!adminCanBypass) {
        const actorKey = getPinActorKey(request, user);
        if (!pin) {
          const hasCookie = await hasAlbumAccessCookie(id);
          if (!hasCookie) {
            const lockout = await getPinLockoutStatus(id, actorKey);
            if (lockout.locked) {
              return createPinLockedJsonResponse(lockout);
            }
            return NextResponse.json(
              { isProtected: true, error: 'PIN required to download this private album.' },
              { status: 403 }
            );
          }
        } else {
          const lockout = await getPinLockoutStatus(id, actorKey);
          if (lockout.locked) {
            return createPinLockedJsonResponse(lockout);
          }
          const pinMatch = await verifyPassword(pin.trim(), album.pinHash);
          if (!pinMatch) {
            const status = await recordPinFailure(id, actorKey);
            if (status.locked) {
              return createPinLockedJsonResponse(status);
            }
            const attemptsRemaining =
              status.attemptsRemaining ?? computePinAttemptsRemaining(status.failures);
            return NextResponse.json(
              {
                isProtected: true,
                attemptsRemaining,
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

    // Fetch media items & filter out individually restricted posts
    const dbItems = await db
      .select({
        postId: albumItems.postId,
        displayOrder: albumItems.displayOrder,
        postStatus: posts.status,
      })
      .from(albumItems)
      .innerJoin(posts, eq(albumItems.postId, posts.id))
      .where(eq(albumItems.albumId, id))
      .orderBy(albumItems.displayOrder);

    const postIds = dbItems.map((i) => i.postId);
    let rawMediaList: (typeof mediaAssets.$inferSelect)[] = [];
    if (postIds.length > 0) {
      rawMediaList = await db.select().from(mediaAssets).where(inArray(mediaAssets.postId, postIds));
    }

    const restrictedPostIds = dbItems.filter((i) => i.postStatus === 'restricted').map((i) => i.postId);
    const restrictedMediaIds = rawMediaList
      .filter((m) => m.postId && restrictedPostIds.includes(m.postId))
      .map((m) => m.id);
    const restrictModMap = await getRestrictedMediaModeratorsMap(restrictedMediaIds, restrictedPostIds);
    const postStatusMap = new Map(dbItems.map((i) => [i.postId, i.postStatus]));

    const mediaList = rawMediaList.filter((m) => {
      const pStatus = m.postId ? postStatusMap.get(m.postId) : 'approved';
      if (pStatus === 'rejected') return isOwner || isAdmin(user);
      if (pStatus !== 'restricted' || album.status === 'restricted') return true;
      const modId = (m.postId ? restrictModMap.get(m.postId) : undefined) || restrictModMap.get(m.id);
      return canViewRestrictedAlbum(user, album.userId, modId);
    });

    if (mediaList.length === 0) {
      return NextResponse.json({ error: 'No media items found in this album.' }, { status: 404 });
    }

    // Individual image/video download when mediaId is specified
    if (mediaId) {
      const target = mediaList.find((m) => m.id === mediaId);
      if (!target) {
        return NextResponse.json({ error: 'Media item not found in this album.' }, { status: 404 });
      }
      if (target.sourceType === 'embed') {
        return NextResponse.json(
          { error: 'Embedded third-party video players cannot be downloaded directly; use Open Source on the video.' },
          { status: 400 }
        );
      }
      if (target.sourceType === 'external_image') {
        if (target.posterPath && target.posterPath.startsWith('/uploads/')) {
          const cachedPath = path.join(UPLOAD_DIR, path.basename(target.posterPath));
          if (fs.existsSync(cachedPath)) {
            const stat = await fs.promises.stat(cachedPath);
            const downloadName = (target.formattedName || target.originalName || path.basename(cachedPath)).replace(/["\r\n]/g, '_');
            const fileStream = Readable.toWeb(fs.createReadStream(cachedPath)) as ReadableStream;
            return new Response(fileStream, {
              status: 200,
              headers: {
                'Content-Type': target.mimeType || 'image/jpeg',
                'Content-Disposition': `attachment; filename="${downloadName}"`,
                'Content-Length': String(stat.size),
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'no-store',
              },
            });
          }
        }
        const extImg = await fetchSafeExternalImage(target.filePath);
        if (!extImg) {
          return NextResponse.json({ error: 'External image could not be fetched for download.' }, { status: 502 });
        }
        const ext = extImg.contentType.includes('png') ? '.png' : extImg.contentType.includes('webp') ? '.webp' : '.jpg';
        const downloadName = `${(target.formattedName || target.originalName || 'image').replace(/["\r\n]/g, '_').replace(/\.[a-z0-9]+$/i, '')}${ext}`;
        return new Response(new Uint8Array(extImg.buffer), {
          status: 200,
          headers: {
            'Content-Type': extImg.contentType,
            'Content-Disposition': `attachment; filename="${downloadName}"`,
            'Content-Length': String(extImg.buffer.length),
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
          },
        });
      }
      const diskPath = path.join(UPLOAD_DIR, path.basename(target.filePath));
      if (!fs.existsSync(diskPath)) {
        return NextResponse.json({ error: 'File not found on disk.' }, { status: 404 });
      }
      const stat = await fs.promises.stat(diskPath);
      const downloadName = (target.formattedName || target.originalName || path.basename(diskPath)).replace(/["\r\n]/g, '_');
      const fileStream = Readable.toWeb(fs.createReadStream(diskPath)) as ReadableStream;
      return new Response(fileStream, {
        status: 200,
        headers: {
          'Content-Type': target.mimeType || 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${downloadName}"`,
          'Content-Length': String(stat.size),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (activeZipStreams >= MAX_CONCURRENT_ZIPS) {
      return NextResponse.json(
        { error: 'Too many simultaneous ZIP downloads in progress. Please retry in a few seconds.' },
        { status: 503, headers: { 'Retry-After': '5' } }
      );
    }

    activeZipStreams++;
    let released = false;
    const releaseZip = () => {
      if (!released) {
        released = true;
        activeZipStreams = Math.max(0, activeZipStreams - 1);
      }
    };

    try {
      const archiverMod = (await import('archiver')) as unknown as {
        ZipArchive?: new (options?: { store?: boolean }) => Archiver;
        default?:
          | ((format: 'zip', options?: { store?: boolean }) => Archiver)
          | { ZipArchive?: new (options?: { store?: boolean }) => Archiver };
      };
      const archive = archiverMod.ZipArchive
        ? new archiverMod.ZipArchive({ store: true })
        : typeof archiverMod.default === 'function'
        ? archiverMod.default('zip', { store: true })
        : new (archiverMod.default as { ZipArchive: new (options?: { store?: boolean }) => Archiver }).ZipArchive({
            store: true,
          });
      const output = new PassThrough();
      archive.pipe(output);

      const albumSlug = album.slug || 'album';
      const safeFilename = `${albumSlug.replace(/[^a-zA-Z0-9_-]/g, '_')}-media.zip`;

      const cleanup = () => {
        releaseZip();
        archive.abort();
        if (!output.destroyed) output.destroy();
      };
      request.signal.addEventListener('abort', cleanup, { once: true });
      output.once('end', releaseZip);
      output.once('close', releaseZip);
      output.once('error', releaseZip);
      archive.once('error', cleanup);

      // Stream entries sequentially in the background so only 1 file descriptor is open at a time
      void (async () => {
        let externalBudgetBytes = 64 * 1024 * 1024; // 64 MB cap for external image buffering
        try {
          for (let i = 0; i < mediaList.length; i++) {
            if (request.signal.aborted) break;
            const m = mediaList[i];
            if (m.sourceType === 'embed') continue;
            if (m.sourceType === 'external_image') {
              const cachedPath = m.posterPath?.startsWith('/uploads/')
                ? path.join(UPLOAD_DIR, path.basename(m.posterPath))
                : null;
              if (cachedPath && fs.existsSync(cachedPath)) {
                const filename = m.formattedName || `${albumSlug}_${String(i + 1).padStart(2, '0')}.jpg`;
                archive.file(cachedPath, { name: filename });
              } else if (externalBudgetBytes > 0) {
                const extImg = await fetchSafeExternalImage(m.filePath);
                if (extImg && extImg.buffer.length <= externalBudgetBytes) {
                  externalBudgetBytes -= extImg.buffer.length;
                  const ext = extImg.contentType.includes('png') ? '.png' : extImg.contentType.includes('webp') ? '.webp' : '.jpg';
                  const filename = m.formattedName || `${albumSlug}_${String(i + 1).padStart(2, '0')}${ext}`;
                  archive.append(extImg.buffer, { name: filename });
                }
              }
              continue;
            }
            const diskPath = path.join(UPLOAD_DIR, path.basename(m.filePath));
            if (fs.existsSync(diskPath)) {
              const ext = path.extname(diskPath) || (m.mediaType === 'video' ? '.mp4' : '.jpg');
              const filename = m.formattedName || `${albumSlug}_${String(i + 1).padStart(2, '0')}${ext}`;
              archive.file(diskPath, { name: filename });
            }
          }
          await archive.finalize();
        } catch {
          cleanup();
        }
      })();

      return new NextResponse(Readable.toWeb(output) as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${safeFilename}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    } catch (zipErr) {
      releaseZip();
      throw zipErr;
    }
  } catch (error) {
    console.error('Download album zip error:', error);
    return NextResponse.json({ error: 'Failed to generate album ZIP.' }, { status: 500 });
  }
}

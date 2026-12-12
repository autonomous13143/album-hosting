import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, mediaAssets, posts } from '@/db/schema';
import { eq, inArray } from 'drizzle-orm';
import { getCurrentUser, canModerate, canBypassPrivatePin, isAdmin, verifyPassword } from '@/lib/auth';
import { isPinLocked, recordPinFailure, pinLockedResponse } from '@/lib/ratelimit';
import path from 'path';
import fs from 'fs';
import JSZip from 'jszip';
import { Readable } from 'stream';
import { UPLOAD_DIR } from '@/lib/storage';
import { canViewRestrictedAlbum, getAlbumRestriction, getRestrictedMediaModeratorsMap } from '@/lib/album-restrictions';
import { getSiteSettings } from '@/lib/site-settings';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const MAX_CONCURRENT_ZIPS = 4;
let activeZipStreams = 0;

export async function GET(request: Request, { params }: RouteParams) {
  try {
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
    const isOwner = !!user && user.userId === album.userId;
    if (album.visibility !== 'public' && !isOwner && !isAdmin(user)) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    // Status / Quarantine check
    if (album.status === 'restricted') {
      const restriction = await getAlbumRestriction(id);
      if (!canViewRestrictedAlbum(user, album.userId, restriction?.moderatorId)) {
        return NextResponse.json({ error: 'This album is restricted.' }, { status: 404 });
      }
    } else if (album.status === 'pending_review' || album.status === 'rejected') {
      const isAuthor = user && user.userId === album.userId;
      const isStaff = canModerate(user);
      if (!isAuthor && !isStaff) {
        return NextResponse.json({ error: 'Album not accessible.' }, { status: 403 });
      }
    }

    // PIN check
    if (album.pinHash && !isOwner) {
      const adminCanBypass = canBypassPrivatePin(user);
      if (!adminCanBypass) {
        if (!pin) {
          return NextResponse.json({ error: 'PIN required to download this private album.' }, { status: 403 });
        }
        if (isPinLocked(request, id)) return pinLockedResponse();
        const pinMatch = await verifyPassword(pin.trim(), album.pinHash);
        if (!pinMatch) {
          recordPinFailure(request, id);
          return NextResponse.json({ error: 'Incorrect PIN.' }, { status: 403 });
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
      if (target.sourceType && target.sourceType !== 'upload') {
        return NextResponse.json({ error: 'External embedded media cannot be downloaded from local disk.' }, { status: 400 });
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
      const zip = new JSZip();
      const albumSlug = album.slug || 'album';

      for (let i = 0; i < mediaList.length; i++) {
        const m = mediaList[i];
        if (m.sourceType && m.sourceType !== 'upload') continue;
        const diskPath = path.join(UPLOAD_DIR, path.basename(m.filePath));

        if (fs.existsSync(diskPath)) {
          const ext = path.extname(diskPath) || (m.mediaType === 'video' ? '.mp4' : '.jpg');
          const filename = m.formattedName || `${albumSlug}_${String(i + 1).padStart(2, '0')}${ext}`;
          zip.file(filename, fs.createReadStream(diskPath), { compression: 'STORE' });
        }
      }

      const safeFilename = `${albumSlug.replace(/[^a-zA-Z0-9_-]/g, '_')}-media.zip`;
      const nodeStream = zip.generateNodeStream({ streamFiles: true, compression: 'STORE' });
      nodeStream.once('end', releaseZip);
      nodeStream.once('close', releaseZip);
      nodeStream.once('error', releaseZip);

      return new NextResponse(Readable.toWeb(nodeStream as unknown as Readable) as unknown as BodyInit, {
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

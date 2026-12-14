import { NextResponse } from 'next/server';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { albumItems, albums, mediaAssets } from '@/db/schema';
import { canModerate, getCurrentUser } from '@/lib/auth';
import { invalidateCachePrefix } from '@/lib/cache';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id: albumId } = await params;
    const body = await request.json();
    const mediaId = typeof body.mediaId === 'string' ? body.mediaId : '';
    if (!mediaId) return NextResponse.json({ error: 'Choose an album photo or video first.' }, { status: 400 });

    const album = (await db
      .select({ id: albums.id, userId: albums.userId })
      .from(albums)
      .where(and(eq(albums.id, albumId), isNull(albums.deletedAt)))
      .limit(1))[0];
    if (!album) return NextResponse.json({ error: 'Album not found.' }, { status: 404 });

    if (album.userId !== user.userId && !canModerate(user)) {
      return NextResponse.json({ error: 'Only the album owner or a moderator can change the cover.' }, { status: 403 });
    }

    const albumPosts = await db.select({ postId: albumItems.postId })
      .from(albumItems).where(eq(albumItems.albumId, albumId));
    const postIds = albumPosts.map((item) => item.postId);
    if (postIds.length === 0) return NextResponse.json({ error: 'This album has no media to use as a cover.' }, { status: 400 });

    const media = (await db.select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, mediaId), inArray(mediaAssets.postId, postIds)))
      .limit(1))[0];
    if (!media) return NextResponse.json({ error: 'The selected photo or video is not part of this album.' }, { status: 400 });

    await db.update(albums).set({ coverMediaId: mediaId, updatedAt: new Date() }).where(eq(albums.id, albumId));
    invalidateCachePrefix('albums:');
    invalidateCachePrefix('recommended:');
    invalidateCachePrefix('connected:');
    invalidateCachePrefix('uploads-acl:');
    return NextResponse.json({ success: true, coverMediaId: mediaId });
  } catch (error) {
    console.error('Set album cover error:', error);
    return NextResponse.json({ error: 'Could not update the album cover.' }, { status: 500 });
  }
}

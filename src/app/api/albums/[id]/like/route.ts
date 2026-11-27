import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, likes } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getCurrentUser, getClientIp } from '@/lib/auth';
import crypto from 'crypto';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    // Check if album exists
    const albumRows = await db.select().from(albums).where(eq(albums.id, id)).limit(1);
    if (albumRows.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    let isLiked = false;
    const viewerHash = crypto.createHash('sha256')
      .update(`album_like_${getClientIp(request)}_${request.headers.get('user-agent') || 'unknown'}`)
      .digest('hex');
    const existing = await db.select().from(likes).where(and(
      eq(likes.albumId, id),
      user ? eq(likes.userId, user.userId) : eq(likes.sessionHash, viewerHash),
    )).limit(1);
    isLiked = existing.length > 0;

    return NextResponse.json({
      liked: isLiked,
      likeCount: albumRows[0].likeCount,
    });
  } catch (error) {
    console.error('Check like error:', error);
    return NextResponse.json({ error: 'Failed to check like status.' }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    // Verify album exists
    const albumRows = await db.select().from(albums).where(eq(albums.id, id)).limit(1);
    if (albumRows.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    const currentAlbum = albumRows[0];
    const viewerHash = crypto.createHash('sha256')
      .update(`album_like_${getClientIp(request)}_${request.headers.get('user-agent') || 'unknown'}`)
      .digest('hex');

    // Check existing like
    const existing = await db
      .select()
      .from(likes)
      .where(
        user
          ? and(eq(likes.albumId, id), eq(likes.userId, user.userId))
          : and(eq(likes.albumId, id), eq(likes.sessionHash, viewerHash))
      )
      .limit(1);

    let newCount = currentAlbum.likeCount;
    let liked = false;

    if (existing.length > 0) {
      // Toggle off / Unlike
      await db.delete(likes).where(eq(likes.id, existing[0].id));
      newCount = Math.max(0, currentAlbum.likeCount - 1);
      await db.update(albums).set({ likeCount: newCount }).where(eq(albums.id, id));
      liked = false;
    } else {
      // Like entire album
      await db.insert(likes).values({
        id: crypto.randomUUID(),
        albumId: id,
        userId: user ? user.userId : null,
        sessionHash: user ? null : viewerHash,
        createdAt: new Date(),
      });
      newCount = currentAlbum.likeCount + 1;
      await db.update(albums).set({ likeCount: newCount }).where(eq(albums.id, id));
      liked = true;
    }

    return NextResponse.json({
      success: true,
      liked,
      likeCount: newCount,
      message: liked ? 'Liked entire album!' : 'Removed like from album.',
    });
  } catch (error) {
    console.error('Toggle album like error:', error);
    return NextResponse.json({ error: 'Failed to process like on album.' }, { status: 500 });
  }
}

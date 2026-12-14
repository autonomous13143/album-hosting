import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { savedAlbums, albums } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { getCurrentUser } from '@/lib/auth';
import crypto from 'crypto';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ saved: false });
    }

    const existing = await db
      .select()
      .from(savedAlbums)
      .where(and(eq(savedAlbums.albumId, id), eq(savedAlbums.userId, user.userId)))
      .limit(1);

    return NextResponse.json({ saved: existing.length > 0 });
  } catch (error) {
    console.error('Check saved album error:', error);
    return NextResponse.json({ error: 'Failed to check saved status.' }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Sign in to save and bookmark albums.' }, { status: 401 });
    }

    // Verify album exists
    const albumList = await db
      .select()
      .from(albums)
      .where(and(eq(albums.id, id), isNull(albums.deletedAt)))
      .limit(1);
    if (albumList.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    // Check if already saved
    const existing = await db
      .select()
      .from(savedAlbums)
      .where(and(eq(savedAlbums.albumId, id), eq(savedAlbums.userId, user.userId)))
      .limit(1);

    if (existing.length > 0) {
      // Toggle off / Unsave
      await db
        .delete(savedAlbums)
        .where(and(eq(savedAlbums.albumId, id), eq(savedAlbums.userId, user.userId)));
      return NextResponse.json({ success: true, saved: false, message: 'Removed from Saved Leaks.' });
    } else {
      // Save / Bookmark
      await db.insert(savedAlbums).values({
        id: crypto.randomUUID(),
        albumId: id,
        userId: user.userId,
        createdAt: new Date(),
      });
      return NextResponse.json({ success: true, saved: true, message: 'Saved to your Private Favorites!' });
    }
  } catch (error) {
    console.error('Toggle save album error:', error);
    return NextResponse.json({ error: 'Failed to bookmark album.' }, { status: 500 });
  }
}

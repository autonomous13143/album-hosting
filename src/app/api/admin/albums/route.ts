import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, users, mediaAssets } from '@/db/schema';
import { eq, desc, isNotNull } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { collectAlbumFiles, removeFiles } from '@/lib/purge';

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const allAlbums = await db
      .select({
        id: albums.id,
        title: albums.title,
        slug: albums.slug,
        description: albums.description,
        type: albums.type,
        rating: albums.rating,
        status: albums.status,
        visibility: albums.visibility,
        viewCount: albums.viewCount,
        likeCount: albums.likeCount,
        deletedAt: albums.deletedAt,
        deletedBy: albums.deletedBy,
        createdAt: albums.createdAt,
        userId: albums.userId,
        authorUsername: users.username,
      })
      .from(albums)
      .leftJoin(users, eq(albums.userId, users.id))
      .orderBy(desc(albums.createdAt));

    const mediaRows = await db
      .select({
        albumId: mediaAssets.albumId,
        filePath: mediaAssets.filePath,
        posterPath: mediaAssets.posterPath,
        mediaType: mediaAssets.mediaType,
      })
      .from(mediaAssets);

    const countMap = new Map<string, number>();
    const coverMap = new Map<string, string>();
    for (const row of mediaRows) {
      if (!row.albumId) continue;
      countMap.set(row.albumId, (countMap.get(row.albumId) || 0) + 1);
      if (!coverMap.has(row.albumId)) {
        const thumb = row.posterPath || (row.mediaType !== 'video' ? row.filePath : null);
        if (thumb) coverMap.set(row.albumId, thumb);
      }
    }

    const enriched = allAlbums.map((a) => ({
      ...a,
      authorUsername: a.authorUsername || 'anonymous',
      mediaCount: countMap.get(a.id) || 0,
      coverUrl: coverMap.get(a.id) || null,
    }));

    return NextResponse.json({
      albums: enriched.filter((a) => !a.deletedAt),
      recycleBin: enriched.filter((a) => !!a.deletedAt),
    });
  } catch (error) {
    console.error('Admin albums GET error:', error);
    return NextResponse.json({ error: 'Failed to retrieve albums.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json();
    const { action, albumId } = body;

    if (action === 'emptyBin') {
      const deletedList = await db
        .select({ id: albums.id })
        .from(albums)
        .where(isNotNull(albums.deletedAt));

      for (const a of deletedList) {
        const files = await collectAlbumFiles(a.id);
        await db.delete(albums).where(eq(albums.id, a.id));
        await removeFiles(files);
      }

      return NextResponse.json({
        success: true,
        message: `Permanently emptied ${deletedList.length} album(s) from the Recycle Bin.`,
      });
    }

    if (!albumId) {
      return NextResponse.json({ error: 'albumId is required.' }, { status: 400 });
    }

    const existing = (await db.select().from(albums).where(eq(albums.id, albumId)).limit(1))[0];
    if (!existing) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    switch (action) {
      case 'restore': {
        await db
          .update(albums)
          .set({ deletedAt: null, deletedBy: null, updatedAt: new Date() })
          .where(eq(albums.id, albumId));
        return NextResponse.json({ success: true, message: `Restored "${existing.title}" from Recycle Bin.` });
      }

      case 'softDelete': {
        await db
          .update(albums)
          .set({ deletedAt: new Date(), deletedBy: user.userId, updatedAt: new Date() })
          .where(eq(albums.id, albumId));
        return NextResponse.json({ success: true, message: `Moved "${existing.title}" to Recycle Bin.` });
      }

      case 'permanentDelete': {
        const files = await collectAlbumFiles(albumId);
        await db.delete(albums).where(eq(albums.id, albumId));
        await removeFiles(files);
        return NextResponse.json({ success: true, message: `Permanently deleted "${existing.title}".` });
      }

      default:
        return NextResponse.json({ error: 'Invalid admin album action.' }, { status: 400 });
    }
  } catch (error) {
    console.error('Admin albums POST error:', error);
    return NextResponse.json({ error: 'Failed to execute album action.' }, { status: 500 });
  }
}

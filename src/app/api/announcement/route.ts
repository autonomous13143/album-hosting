import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { siteAnnouncements, albums, mediaAssets } from '@/db/schema';
import { eq, isNull, and } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';

const ANNOUNCEMENT_ID = 'global';

function parseImageUrls(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((u): u is string => typeof u === 'string' && u.startsWith('/uploads/'))
      .slice(0, 6);
  } catch {
    return [];
  }
}

export async function GET() {
  try {
    await ensureDbInitialized();
    const rows = await db
      .select({
        id: siteAnnouncements.id,
        message: siteAnnouncements.message,
        albumId: siteAnnouncements.albumId,
        imageUrls: siteAnnouncements.imageUrls,
        isActive: siteAnnouncements.isActive,
        updatedAt: siteAnnouncements.updatedAt,
        albumTitle: albums.title,
        albumCoverMediaId: albums.coverMediaId,
        albumDeletedAt: albums.deletedAt,
      })
      .from(siteAnnouncements)
      .leftJoin(albums, eq(siteAnnouncements.albumId, albums.id))
      .where(eq(siteAnnouncements.id, ANNOUNCEMENT_ID))
      .limit(1);

    const row = rows[0];
    if (!row || row.isActive !== 1 || !row.message.trim()) {
      return NextResponse.json({ announcement: null });
    }

    const activeAlbumId = row.albumId && !row.albumDeletedAt ? row.albumId : null;
    let albumThumbnail: string | null = null;
    if (activeAlbumId) {
      if (row.albumCoverMediaId) {
        const cover = (
          await db
            .select({ posterPath: mediaAssets.posterPath, filePath: mediaAssets.filePath, mediaType: mediaAssets.mediaType })
            .from(mediaAssets)
            .where(eq(mediaAssets.id, row.albumCoverMediaId))
            .limit(1)
        )[0];
        if (cover) {
          albumThumbnail = cover.posterPath || (cover.mediaType !== 'video' ? cover.filePath : null);
        }
      }
      if (!albumThumbnail) {
        const first = (
          await db
            .select({ posterPath: mediaAssets.posterPath, filePath: mediaAssets.filePath, mediaType: mediaAssets.mediaType })
            .from(mediaAssets)
            .where(eq(mediaAssets.albumId, activeAlbumId))
            .limit(1)
        )[0];
        if (first) {
          albumThumbnail = first.posterPath || (first.mediaType !== 'video' ? first.filePath : null);
        }
      }
    }

    return NextResponse.json({
      announcement: {
        id: row.id,
        message: row.message,
        albumId: activeAlbumId,
        albumTitle: activeAlbumId ? row.albumTitle : null,
        albumThumbnail,
        imageUrls: parseImageUrls(row.imageUrls),
        updatedAt: row.updatedAt,
      },
    });
  } catch (error) {
    console.error('Announcement GET error:', error);
    return NextResponse.json({ announcement: null });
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
    const { message, albumId, imageUrls, isActive } = body;

    if (isActive === false) {
      await db
        .update(siteAnnouncements)
        .set({ isActive: 0, updatedBy: user.userId, updatedAt: new Date() })
        .where(eq(siteAnnouncements.id, ANNOUNCEMENT_ID));
      return NextResponse.json({ success: true, message: 'Site announcement cleared.' });
    }

    if (typeof message !== 'string' || !message.trim()) {
      return NextResponse.json({ error: 'Announcement message is required.' }, { status: 400 });
    }

    let validAlbumId: string | null = null;
    if (typeof albumId === 'string' && albumId.trim()) {
      const found = await db
        .select({ id: albums.id })
        .from(albums)
        .where(and(eq(albums.id, albumId.trim()), isNull(albums.deletedAt)))
        .limit(1);
      if (found.length > 0) {
        validAlbumId = found[0].id;
      }
    }

    const cleanImageUrls = Array.isArray(imageUrls)
      ? Array.from(
          new Set(
            imageUrls
              .filter((u): u is string => typeof u === 'string')
              .map((u) => u.trim())
              .filter((u) => u.startsWith('/uploads/'))
          )
        ).slice(0, 6)
      : [];
    const serializedImages = cleanImageUrls.length > 0 ? JSON.stringify(cleanImageUrls) : null;

    const cleanMessage = message.trim().slice(0, 500);
    const now = new Date();

    const existing = await db
      .select({ id: siteAnnouncements.id })
      .from(siteAnnouncements)
      .where(eq(siteAnnouncements.id, ANNOUNCEMENT_ID))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(siteAnnouncements)
        .set({
          message: cleanMessage,
          albumId: validAlbumId,
          imageUrls: serializedImages,
          isActive: 1,
          updatedBy: user.userId,
          updatedAt: now,
        })
        .where(eq(siteAnnouncements.id, ANNOUNCEMENT_ID));
    } else {
      await db.insert(siteAnnouncements).values({
        id: ANNOUNCEMENT_ID,
        message: cleanMessage,
        albumId: validAlbumId,
        imageUrls: serializedImages,
        isActive: 1,
        updatedBy: user.userId,
        updatedAt: now,
      });
    }

    return NextResponse.json({ success: true, message: 'Site-wide announcement published.' });
  } catch (error) {
    console.error('Announcement POST error:', error);
    return NextResponse.json({ error: 'Failed to publish announcement.' }, { status: 500 });
  }
}

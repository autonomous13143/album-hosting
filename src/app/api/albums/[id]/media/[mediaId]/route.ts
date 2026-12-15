import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, mediaAssets, albumItems, posts, moderationLogs } from '@/db/schema';
import crypto from 'crypto';
import { eq, and, isNull } from 'drizzle-orm';
import { getCurrentUser, canManageContent, isAdmin } from '@/lib/auth';
import { removeFiles } from '@/lib/purge';
import { invalidateCachePrefix } from '@/lib/cache';

interface RouteParams {
  params: Promise<{ id: string; mediaId: string }>;
}

export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id: albumId, mediaId } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const albumList = await db
      .select()
      .from(albums)
      .where(and(eq(albums.id, albumId), isNull(albums.deletedAt)))
      .limit(1);
    if (albumList.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    const album = albumList[0];
    if (!canManageContent(user, album.userId) && !isAdmin(user)) {
      return NextResponse.json({ error: 'Not authorized to modify this album.' }, { status: 403 });
    }
    if (album.status === 'restricted' && !isAdmin(user)) {
      return NextResponse.json({ error: 'Cannot delete media from a quarantined/restricted album.' }, { status: 403 });
    }

    // Locate target media asset
    const mediaList = await db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.albumId, albumId)))
      .limit(1);

    if (mediaList.length === 0) {
      return NextResponse.json({ error: 'Media asset not found in this album.' }, { status: 404 });
    }

    const media = mediaList[0];
    const filesToRemove: string[] = [];
    if (media.filePath) filesToRemove.push(media.filePath);
    if (media.posterPath) filesToRemove.push(media.posterPath);

    // 1. Remove media asset record from database FIRST
    await db.delete(mediaAssets).where(eq(mediaAssets.id, mediaId));

    // 2. Clean up parent post and album item if no remaining media
    if (media.postId) {
      const remainingForPost = await db
        .select({ id: mediaAssets.id })
        .from(mediaAssets)
        .where(eq(mediaAssets.postId, media.postId));

      if (remainingForPost.length === 0) {
        await db.delete(albumItems).where(eq(albumItems.postId, media.postId));
        await db.delete(posts).where(eq(posts.id, media.postId));
      }
    }

    // 3. Clear coverMediaId if the deleted media was the cover, and update timestamp
    await db
      .update(albums)
      .set({
        ...(album.coverMediaId === mediaId ? { coverMediaId: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(albums.id, albumId));

    // 4. Safely remove unreferenced physical files from storage AFTER DB commit
    if (filesToRemove.length > 0) {
      await removeFiles(filesToRemove);
    }

    if (isAdmin(user)) {
      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: mediaId,
        entityType: 'media',
        moderatorId: user.userId,
        action: 'delete',
        reason: 'Deleted media item by Administrator.',
        createdAt: new Date(),
      });
    }

    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('uploads-acl:');
    invalidateCachePrefix('recommended:');
    invalidateCachePrefix('connected:');

    return NextResponse.json({
      success: true,
      message: 'Media asset deleted successfully.',
    });
  } catch (error) {
    console.error('Delete media asset error:', error);
    return NextResponse.json({ error: 'Failed to delete media asset.' }, { status: 500 });
  }
}

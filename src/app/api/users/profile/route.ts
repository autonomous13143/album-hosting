import { NextResponse } from 'next/server';
import path from 'path';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { db, ensureDbInitialized } from '@/db';
import { albums, mediaAssets, users } from '@/db/schema';
import { eq, or } from 'drizzle-orm';
import { invalidateCachePrefix } from '@/lib/cache';

export async function PATCH(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const body = await request.json();
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 50) : undefined;
    const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : undefined;
    let avatarUrl: string | null | undefined = undefined;
    if (body.avatarUrl === null || body.avatarUrl === '') {
      avatarUrl = null;
    } else if (typeof body.avatarUrl === 'string') {
      const trimmedAvatar = body.avatarUrl.trim().slice(0, 300);
      const base = path.basename(trimmedAvatar);
      if (!trimmedAvatar.startsWith('/uploads/') || trimmedAvatar !== `/uploads/${base}` || base.startsWith('.')) {
        return NextResponse.json({ error: 'Invalid profile picture path.' }, { status: 400 });
      }

      // Verify ownership & image type to prevent IDOR on unattached/private uploads
      const [currentProfile] = await db
        .select({ avatarUrl: users.avatarUrl })
        .from(users)
        .where(eq(users.id, user.userId))
        .limit(1);

      if (currentProfile?.avatarUrl !== trimmedAvatar && !isAdmin(user)) {
        const [asset] = await db
          .select({
            id: mediaAssets.id,
            mediaType: mediaAssets.mediaType,
            uploaderId: mediaAssets.uploaderId,
            albumId: mediaAssets.albumId,
          })
          .from(mediaAssets)
          .where(or(eq(mediaAssets.filePath, trimmedAvatar), eq(mediaAssets.posterPath, trimmedAvatar)))
          .limit(1);

        if (!asset || asset.mediaType !== 'image') {
          return NextResponse.json({ error: 'Avatar must reference an image you uploaded.' }, { status: 403 });
        }

        let ownsAsset = asset.uploaderId === user.userId;
        if (!ownsAsset && asset.albumId) {
          const [album] = await db
            .select({ userId: albums.userId })
            .from(albums)
            .where(eq(albums.id, asset.albumId))
            .limit(1);
          ownsAsset = album?.userId === user.userId;
        }
        if (!ownsAsset) {
          return NextResponse.json({ error: 'You do not have permission to use this image as your avatar.' }, { status: 403 });
        }
      }

      avatarUrl = trimmedAvatar;
    }

    const updates: Partial<{ displayName: string; bio: string; avatarUrl: string | null }> = {};
    if (displayName !== undefined) updates.displayName = displayName;
    if (bio !== undefined) updates.bio = bio;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields provided to update.' }, { status: 400 });
    }

    await db.update(users).set(updates).where(eq(users.id, user.userId));
    invalidateCachePrefix(`user-session:${user.userId}`);
    if (avatarUrl !== undefined) {
      invalidateCachePrefix('uploads-acl:');
    }

    return NextResponse.json({ success: true, avatarUrl, message: 'Profile updated successfully.' });
  } catch (error) {
    console.error('Update profile error:', error);
    return NextResponse.json({ error: 'Failed to update profile.' }, { status: 500 });
  }
}

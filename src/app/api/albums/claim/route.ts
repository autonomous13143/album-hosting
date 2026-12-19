import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, posts, albumItems, mediaAssets } from '@/db/schema';
import { eq, and, inArray, isNull } from 'drizzle-orm';
import { getCurrentUser, canModerate } from '@/lib/auth';
import { invalidateCachePrefix } from '@/lib/cache';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'auth');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json(
        { error: 'You must be logged in or registered to claim an album.' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { claimToken } = body;

    if (!claimToken || typeof claimToken !== 'string' || !claimToken.trim()) {
      return NextResponse.json(
        { error: 'A valid claim token (e.g. CLAIM-2026-XXXXXX) is required.' },
        { status: 400 }
      );
    }

    const cleanToken = claimToken.trim();

    // Look for matching unclaimed album
    const matchingAlbums = await db
      .select()
      .from(albums)
      .where(and(eq(albums.guestSessionToken, cleanToken), eq(albums.isAnonymous, 1), isNull(albums.deletedAt)))
      .limit(1);

    if (matchingAlbums.length === 0) {
      return NextResponse.json(
        { error: 'No anonymous album found with this claim token, or it has already been claimed.' },
        { status: 404 }
      );
    }

    const album = matchingAlbums[0];
    const now = new Date();
    const shouldAutoApprove = canModerate(user) && album.status === 'pending_review';

    // Transfer ownership of album atomically to prevent concurrent claim races
    const claimedRows = await db
      .update(albums)
      .set({
        userId: user.userId,
        isAnonymous: 0,
        guestSessionToken: `CLAIMED_BY_${user.userId}_${cleanToken}`,
        ...(shouldAutoApprove ? { status: 'approved' as const } : {}),
        updatedAt: now,
      })
      .where(and(eq(albums.id, album.id), eq(albums.guestSessionToken, cleanToken), eq(albums.isAnonymous, 1)))
      .returning({ id: albums.id });

    if (claimedRows.length === 0) {
      return NextResponse.json(
        { error: 'This album has already been claimed.' },
        { status: 409 }
      );
    }

    await db
      .update(mediaAssets)
      .set({ uploaderId: user.userId })
      .where(eq(mediaAssets.albumId, album.id));

    // Find all album items/posts to update their ownership as well
    const items = await db
      .select({ postId: albumItems.postId })
      .from(albumItems)
      .where(eq(albumItems.albumId, album.id));

    const postIds = items.map((i) => i.postId);
    if (postIds.length > 0) {
      await db
        .update(posts)
        .set({
          userId: user.userId,
          isAnonymous: 0,
          ...(shouldAutoApprove ? { status: 'approved' as const } : {}),
          updatedAt: now,
        })
        .where(inArray(posts.id, postIds));
    }

    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('recommended:');

    return NextResponse.json({
      success: true,
      albumId: album.id,
      title: album.title,
      message: `Album "${album.title}" has been successfully transferred to your account!`,
    });
  } catch (error) {
    console.error('Claim album error:', error);
    invalidateCachePrefix('albums:');
    invalidateCachePrefix('reels:');
    invalidateCachePrefix('recommended:');

    return NextResponse.json({ error: 'Failed to claim album.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { albums, mediaAssets, users } from '@/db/schema';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';

interface RouteParams {
  params: Promise<{ username: string }>;
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const { username } = await params;
    let decodedUsername: string;
    try {
      decodedUsername = decodeURIComponent(username);
    } catch {
      return NextResponse.json({ error: 'Invalid username.' }, { status: 400 });
    }

    const viewer = await getCurrentUser();
    const profile = (await db.select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      bio: users.bio,
      avatarUrl: users.avatarUrl,
      role: users.role,
      isModHighlighted: users.isModHighlighted,
      status: users.status,
      createdAt: users.createdAt,
    }).from(users).where(eq(users.username, decodedUsername)).limit(1))[0];

    if (!profile || (profile.status !== 'active' && !isAdmin(viewer))) {
      return NextResponse.json({ error: 'Profile not found.' }, { status: 404 });
    }

    const isOwner = !!viewer && viewer.userId === profile.id;
    const canSeePrivate = isOwner || isAdmin(viewer);
    const now = new Date();
    const albumConditions = [eq(albums.userId, profile.id), isNull(albums.deletedAt)];
    if (!canSeePrivate) {
      albumConditions.push(or(
        eq(albums.status, 'approved'),
        and(eq(albums.status, 'staging'), isNotNull(albums.stagingReleaseAt), lte(albums.stagingReleaseAt, now)),
      )!);
      albumConditions.push(eq(albums.visibility, 'public'));
      albumConditions.push(isNull(albums.pinHash));
    }
    albumConditions.push(or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now))!);

    const albumRows = await db.select({
      id: albums.id,
      slug: albums.slug,
      title: albums.title,
      description: albums.description,
      type: albums.type,
      status: albums.status,
      visibility: albums.visibility,
      coverMediaId: albums.coverMediaId,
      isProtected: sql<boolean>`${albums.visibility} = 'unlisted' OR ${albums.pinHash} IS NOT NULL`,
      viewCount: albums.viewCount,
      likeCount: albums.likeCount,
      createdAt: albums.createdAt,
      tags: albums.tags,
    }).from(albums).where(and(...albumConditions)).orderBy(desc(albums.createdAt)).limit(100);

    const albumIds = albumRows.map((album) => album.id);
    const assets = albumIds.length ? await db.select({
      id: mediaAssets.id,
      albumId: mediaAssets.albumId,
      mediaType: mediaAssets.mediaType,
      filePath: mediaAssets.filePath,
      posterPath: mediaAssets.posterPath,
    }).from(mediaAssets).where(inArray(mediaAssets.albumId, albumIds)) : [];
    const albumsForProfile = albumRows.map((album) => {
      const albumAssets = assets.filter((asset) => asset.albumId === album.id);
      const preferredCover = album.coverMediaId ? albumAssets.find((asset) => asset.id === album.coverMediaId) : null;
      const visualFallback = albumAssets.find((asset) => Boolean(asset.posterPath) || asset.mediaType === 'image');
      const coverMedia = preferredCover || visualFallback || albumAssets[0] || null;
      let tags: string[] = [];
      if (album.tags) {
        try {
          const parsed: unknown = JSON.parse(album.tags);
          if (Array.isArray(parsed)) tags = parsed.filter((tag): tag is string => typeof tag === 'string');
        } catch {
          tags = album.tags.split(',').map((tag) => tag.trim()).filter(Boolean);
        }
      }
      return {
        ...album,
        coverMediaId: undefined,
        tags,
        author: { id: profile.id, username: profile.username, role: profile.role, isModHighlighted: profile.isModHighlighted },
        coverMedia,
        mediaCount: albumAssets.length,
        hasVideo: albumAssets.some((asset) => asset.mediaType === 'video'),
        hasImage: albumAssets.some((asset) => asset.mediaType === 'image'),
      };
    });

    return NextResponse.json({
      profile: {
        id: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        bio: profile.bio,
        avatarUrl: profile.avatarUrl,
        role: profile.role,
        isModHighlighted: profile.isModHighlighted,
        createdAt: profile.createdAt,
        isOwner,
        canSeePrivate,
      },
      albums: albumsForProfile,
    });
  } catch (error) {
    console.error('Fetch user profile error:', error);
    return NextResponse.json({ error: 'Failed to load this profile.' }, { status: 500 });
  }
}

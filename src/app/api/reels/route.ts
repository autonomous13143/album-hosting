import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, mediaAssets, posts, users, likes, comments } from '@/db/schema';
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, count } from 'drizzle-orm';
import { getCurrentUser, getClientIp } from '@/lib/auth';
import { getCached, setCached } from '@/lib/cache';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';

function shuffleSlice<T>(items: T[], limit: number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, limit);
}

export async function GET(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const albumIdParam = searchParams.get('albumId')?.trim() || null;
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit') || '30', 10) || 30), 60);
    const now = new Date();

    const poolCacheKey = `reels:pool:${albumIdParam || 'all'}`;
    let pool = getCached<Array<{
      mediaId: string;
      filePath: string;
      posterPath: string | null;
      originalName: string;
      formattedName: string | null;
      albumId: string;
      albumTitle: string;
      albumSlug: string;
      likeCount: number;
      authorId: string | null;
      authorUsername: string | null;
      authorDisplayName: string | null;
      authorRole: string | null;
      authorIsModHighlighted: number | null;
    }>>(poolCacheKey);

    if (!pool) {
      pool = await db
        .select({
          mediaId: mediaAssets.id,
          filePath: mediaAssets.filePath,
          posterPath: mediaAssets.posterPath,
          originalName: mediaAssets.originalName,
          formattedName: mediaAssets.formattedName,
          albumId: albums.id,
          albumTitle: albums.title,
          albumSlug: albums.slug,
          likeCount: albums.likeCount,
          authorId: users.id,
          authorUsername: users.username,
          authorDisplayName: users.displayName,
          authorRole: users.role,
          authorIsModHighlighted: users.isModHighlighted,
        })
        .from(mediaAssets)
        .innerJoin(albums, eq(mediaAssets.albumId, albums.id))
        .leftJoin(posts, eq(mediaAssets.postId, posts.id))
        .leftJoin(users, eq(albums.userId, users.id))
        .where(
          and(
            eq(mediaAssets.mediaType, 'video'),
            eq(mediaAssets.sourceType, 'upload'),
            isNull(albums.deletedAt),
            eq(albums.visibility, 'public'),
            isNull(albums.pinHash),
            eq(albums.status, 'approved'),
            or(isNull(posts.id), and(ne(posts.status, 'restricted'), ne(posts.status, 'rejected'))),
            or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now)),
            albumIdParam ? eq(albums.id, albumIdParam) : undefined
          )
        )
        .orderBy(albumIdParam ? asc(mediaAssets.createdAt) : desc(mediaAssets.createdAt))
        .limit(albumIdParam ? 100 : 250);

      setCached(poolCacheKey, pool, 30_000);
    }

    const rows = albumIdParam ? pool : shuffleSlice(pool, limit);

    const albumIds = Array.from(new Set(rows.map((r) => r.albumId)));
    const likedAlbumIds = new Set<string>();
    const commentCountMap = new Map<string, number>();

    if (albumIds.length > 0) {
      const commentCounts = await db
        .select({ albumId: comments.albumId, count: count(comments.id) })
        .from(comments)
        .where(inArray(comments.albumId, albumIds))
        .groupBy(comments.albumId);
      for (const c of commentCounts) {
        commentCountMap.set(c.albumId, Number(c.count) || 0);
      }

      if (user) {
        const userLikes = await db
          .select({ albumId: likes.albumId })
          .from(likes)
          .where(and(inArray(likes.albumId, albumIds), eq(likes.userId, user.userId)));
        for (const l of userLikes) likedAlbumIds.add(l.albumId);
      } else {
        const sessionHash = crypto
          .createHash('sha256')
          .update(`album_like_${getClientIp(request)}_${request.headers.get('user-agent') || 'unknown'}`)
          .digest('hex');
        const guestLikes = await db
          .select({ albumId: likes.albumId })
          .from(likes)
          .where(and(inArray(likes.albumId, albumIds), eq(likes.sessionHash, sessionHash)));
        for (const l of guestLikes) likedAlbumIds.add(l.albumId);
      }
    }

    const reels = rows.map((r) => ({
      mediaId: r.mediaId,
      filePath: r.filePath,
      posterPath: r.posterPath,
      originalName: r.originalName,
      formattedName: r.formattedName,
      albumId: r.albumId,
      albumTitle: r.albumTitle,
      albumSlug: r.albumSlug,
      likeCount: r.likeCount,
      isLiked: likedAlbumIds.has(r.albumId),
      commentCount: commentCountMap.get(r.albumId) || 0,
      author: {
        id: r.authorId || 'anonymous-system-user',
        username: r.authorUsername || 'anonymous',
        displayName: r.authorDisplayName || null,
        role: r.authorRole || 'anonymous',
        isModHighlighted: r.authorIsModHighlighted || 0,
      },
    }));

    return NextResponse.json({ reels });
  } catch (error) {
    console.error('Reels GET error:', error);
    return NextResponse.json({ error: 'Failed to load reels.' }, { status: 500 });
  }
}

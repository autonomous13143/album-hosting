import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, mediaAssets, posts, users, likes, savedAlbums } from '@/db/schema';
import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { getCurrentUser, getClientIp } from '@/lib/auth';
import { getCached, setCached } from '@/lib/cache';
import crypto from 'crypto';

function parseTagList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  } catch {
    // fallback CSV
  }
  return raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
}

export async function GET(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const currentAlbumId = searchParams.get('albumId')?.trim() || null;
    const clientInterests = (searchParams.get('interestTags') || '')
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit') || '6', 10) || 6), 12);
    const cacheKey = `recommended:${user ? user.userId : 'anon'}:${currentAlbumId || 'home'}:${clientInterests.join(',')}:${limit}`;
    const cachedRec = getCached<{ albums: unknown[] }>(cacheKey);
    if (cachedRec) {
      return NextResponse.json(cachedRec);
    }
    const now = new Date();

    // 1. Gather current album's tags/type/author + user's liked/saved history tags
    let currentTags: string[] = [];
    let currentType: string | null = null;
    let currentAuthorId: string | null = null;
    if (currentAlbumId) {
      const cur = (
        await db
          .select({ tags: albums.tags, type: albums.type, userId: albums.userId })
          .from(albums)
          .where(eq(albums.id, currentAlbumId))
          .limit(1)
      )[0];
      if (cur) {
        currentTags = parseTagList(cur.tags);
        currentType = cur.type;
        currentAuthorId = cur.userId;
      }
    }

    const userHistoryTags = new Set<string>(clientInterests);
    if (user) {
      const likedAlbums = await db
        .select({ tags: albums.tags })
        .from(likes)
        .innerJoin(albums, eq(likes.albumId, albums.id))
        .where(eq(likes.userId, user.userId))
        .limit(20);
      const savedRows = await db
        .select({ tags: albums.tags })
        .from(savedAlbums)
        .innerJoin(albums, eq(savedAlbums.albumId, albums.id))
        .where(eq(savedAlbums.userId, user.userId))
        .limit(20);
      for (const row of [...likedAlbums, ...savedRows]) {
        for (const t of parseTagList(row.tags)) userHistoryTags.add(t);
      }
    }

    // 2. Fetch candidate public approved albums
    const conditions = [
      isNull(albums.deletedAt),
      eq(albums.visibility, 'public'),
      isNull(albums.pinHash),
      eq(albums.status, 'approved'),
      or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now)),
    ];
    if (currentAlbumId) {
      conditions.push(ne(albums.id, currentAlbumId));
    }

    const candidates = await db
      .select({
        id: albums.id,
        slug: albums.slug,
        title: albums.title,
        description: albums.description,
        type: albums.type,
        status: albums.status,
        visibility: albums.visibility,
        coverMediaId: albums.coverMediaId,
        isProtected: sql<boolean>`false`,
        autoDeleteAt: albums.autoDeleteAt,
        viewCount: albums.viewCount,
        likeCount: albums.likeCount,
        createdAt: albums.createdAt,
        tags: albums.tags,
        author: {
          id: users.id,
          username: users.username,
          role: users.role,
          isModHighlighted: users.isModHighlighted,
        },
      })
      .from(albums)
      .innerJoin(users, eq(albums.userId, users.id))
      .where(and(...conditions))
      .orderBy(desc(albums.viewCount), desc(albums.createdAt))
      .limit(80);

    const currentTagSet = new Set(currentTags);

    const scored = candidates.map((a) => {
      const aTags = parseTagList(a.tags);
      let score = 0;
      for (const tag of aTags) {
        if (currentTagSet.has(tag)) score += 6;
        if (userHistoryTags.has(tag)) score += 4;
      }
      if (currentType && a.type === currentType) score += 2;
      if (currentAuthorId && a.author.id === currentAuthorId) score += 1.5;
      score += Math.log10((a.viewCount || 0) + 1) + (a.likeCount || 0) * 0.4;
      return { album: a, parsedTags: aTags, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const chosen = scored.slice(0, limit);
    const chosenIds = chosen.map((c) => c.album.id);

    // 3. Hydrate coverMedia, likes, saves, counts
    const viewerHash = crypto.createHash('sha256')
      .update(`album_like_${getClientIp(request)}_${request.headers.get('user-agent') || 'unknown'}`)
      .digest('hex');

    const likedRows = chosenIds.length === 0 ? [] : await db.select({ albumId: likes.albumId }).from(likes).where(and(
      inArray(likes.albumId, chosenIds),
      user ? eq(likes.userId, user.userId) : eq(likes.sessionHash, viewerHash),
    ));
    const likedSet = new Set(likedRows.map((r) => r.albumId));

    const savedRows = user && chosenIds.length > 0
      ? await db.select({ albumId: savedAlbums.albumId }).from(savedAlbums).where(and(
          eq(savedAlbums.userId, user.userId),
          inArray(savedAlbums.albumId, chosenIds),
        ))
      : [];
    const savedSet = new Set(savedRows.map((r) => r.albumId));

    let dbItems: Array<{ albumId: string; postId: string; postMediaType: string }> = [];
    let mediaRows: Array<{
      id: string;
      postId: string | null;
      albumId: string | null;
      mediaType: 'image' | 'video';
      filePath: string;
      posterPath: string | null;
    }> = [];

    if (chosenIds.length > 0) {
      dbItems = await db
        .select({
          albumId: albumItems.albumId,
          postId: posts.id,
          postMediaType: posts.mediaType,
        })
        .from(albumItems)
        .innerJoin(posts, eq(albumItems.postId, posts.id))
        .where(inArray(albumItems.albumId, chosenIds))
        .orderBy(albumItems.displayOrder);

      const postIds = dbItems.map((i) => i.postId);
      if (postIds.length > 0) {
        mediaRows = await db
          .select({
            id: mediaAssets.id,
            postId: mediaAssets.postId,
            albumId: mediaAssets.albumId,
            mediaType: mediaAssets.mediaType,
            filePath: mediaAssets.filePath,
            posterPath: mediaAssets.posterPath,
          })
          .from(mediaAssets)
          .innerJoin(posts, eq(mediaAssets.postId, posts.id))
          .where(and(
            inArray(mediaAssets.postId, postIds),
            ne(posts.status, 'restricted'),
            ne(posts.status, 'rejected'),
          ));
      }
    }

    const result = chosen.map(({ album: a, parsedTags }) => {
      const albumPostIds = new Set(dbItems.filter((i) => i.albumId === a.id).map((i) => i.postId));
      const allAssets = mediaRows.filter((m) => m.postId && albumPostIds.has(m.postId));
      const preferred = a.coverMediaId ? allAssets.find((m) => m.id === a.coverMediaId) : null;
      const visualFallback = allAssets.find((m) => Boolean(m.posterPath) || m.mediaType === 'image');
      const coverMedia = preferred || visualFallback || allAssets[0] || null;
      return {
        ...a,
        coverMediaId: undefined,
        tags: parsedTags,
        coverMedia,
        mediaCount: allAssets.length,
        isLiked: likedSet.has(a.id),
        isSaved: savedSet.has(a.id),
        hasVideo: allAssets.some((m) => m.mediaType === 'video'),
        hasImage: allAssets.some((m) => m.mediaType === 'image'),
      };
    });

    const payload = { albums: result };
    setCached(cacheKey, payload, 20_000);
    return NextResponse.json(payload);
  } catch (error) {
    console.error('Recommended albums error:', error);
    return NextResponse.json({ albums: [] });
  }
}

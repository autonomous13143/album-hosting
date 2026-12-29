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

const TITLE_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'new', 'hot', 'all', 'best',
  'part', 'vol', 'set', 'pics', 'pic', 'vids', 'vid', 'video', 'videos', 'photos',
  'photo', 'images', 'image', 'album', 'albums', 'collection', 'latest', 'full',
]);

function tokenizeTitle(title: string | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!title) return out;
  const words = title.toLowerCase().split(/[^a-z0-9]+/);
  for (const w of words) {
    if (w.length >= 3 && !TITLE_STOP_WORDS.has(w)) {
      out.add(w);
    }
  }
  return out;
}

function parseConnectedIds(raw: string | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        if (typeof id === 'string' && id.trim()) out.add(id.trim());
      }
    }
  } catch {
    // ignore malformed json
  }
  return out;
}

export async function GET(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const currentAlbumId = searchParams.get('albumId')?.trim() || null;
    const mode = (searchParams.get('mode') || 'all').toLowerCase();
    const favCreatorList = (searchParams.get('favCreators') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50)
      .sort();
    const favCreatorIds = new Set(favCreatorList);
    const clientInterests = (searchParams.get('interestTags') || '')
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const limit = Math.min(Math.max(1, parseInt(searchParams.get('limit') || '6', 10) || 6), 12);
    const cacheKey = `recommended:${user ? user.userId : 'anon'}:${currentAlbumId || 'home'}:${mode}:${favCreatorList.slice(0, 10).join(',')}:${clientInterests.join(',')}:${limit}`;
    const cachedRec = getCached<{ albums: unknown[] }>(cacheKey);
    if (cachedRec) {
      return NextResponse.json(cachedRec);
    }
    const now = new Date();

    // 1. Gather current album's tags/author/title/type/connections + user's liked/saved history tags
    let currentTags: string[] = [];
    let currentAuthorId: string | null = null;
    let currentType: string | null = null;
    let currentTitleTokens = new Set<string>();
    let currentConnectedIds = new Set<string>();
    if (currentAlbumId) {
      const cur = (
        await db
          .select({
            tags: albums.tags,
            userId: albums.userId,
            title: albums.title,
            type: albums.type,
            connectedAlbumIds: albums.connectedAlbumIds,
          })
          .from(albums)
          .where(and(eq(albums.id, currentAlbumId), isNull(albums.deletedAt)))
          .limit(1)
      )[0];
      if (cur) {
        currentTags = parseTagList(cur.tags);
        currentAuthorId = cur.userId;
        currentType = cur.type;
        currentTitleTokens = tokenizeTitle(cur.title);
        currentConnectedIds = parseConnectedIds(cur.connectedAlbumIds);
      }
    }

    const userHistoryTags = new Set<string>(clientInterests);
    if (user) {
      const likedAlbums = await db
        .select({ tags: albums.tags })
        .from(likes)
        .innerJoin(albums, eq(likes.albumId, albums.id))
        .where(and(eq(likes.userId, user.userId), isNull(albums.deletedAt)))
        .limit(20);
      const savedRows = await db
        .select({ tags: albums.tags })
        .from(savedAlbums)
        .innerJoin(albums, eq(savedAlbums.albumId, albums.id))
        .where(and(eq(savedAlbums.userId, user.userId), isNull(albums.deletedAt)))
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
    const nowMs = now.getTime();

    const scored = candidates.map((a) => {
      const aTags = parseTagList(a.tags);
      let score = 0;
      let matchReason: string | null = null;

      if (currentConnectedIds.has(a.id)) {
        score += 12;
        matchReason = 'Connected';
      }

      let firstSharedTag: string | null = null;
      for (const tag of aTags) {
        if (currentTagSet.has(tag)) {
          score += 6;
          if (!firstSharedTag) firstSharedTag = tag;
        }
        if (userHistoryTags.has(tag)) score += 4;
      }
      if (!matchReason && firstSharedTag) {
        matchReason = `#${firstSharedTag}`;
      }

      if (currentTitleTokens.size > 0) {
        const aTokens = tokenizeTitle(a.title);
        let titleOverlap = 0;
        for (const tok of aTokens) {
          if (currentTitleTokens.has(tok)) titleOverlap++;
        }
        if (titleOverlap > 0) {
          score += Math.min(9, titleOverlap * 3);
          if (!matchReason) matchReason = 'Similar topic';
        }
      }

      if (currentType) {
        if (a.type === currentType) score += 2;
        else if (a.type === 'combined' || currentType === 'combined') score += 0.75;
      }

      if (favCreatorIds.has(a.author.id)) {
        score += 5;
        if (!matchReason) matchReason = 'Favorite creator';
      }

      if (currentAuthorId && a.author.id === currentAuthorId) {
        score += 1.5;
        if (!matchReason) matchReason = 'Same creator';
      }

      // Mild freshness boost for recent albums (< 14 days old)
      const ageDays = Math.max(0, (nowMs - new Date(a.createdAt).getTime()) / 86_400_000);
      if (ageDays < 14) {
        score += (14 - ageDays) * 0.12;
      }

      const popularityScore = Math.log10((a.viewCount || 0) + 1) + (a.likeCount || 0) * 0.4;
      if (mode === 'trending') {
        score = popularityScore * 2.5 + (ageDays < 14 ? (14 - ageDays) * 0.4 : 0);
        matchReason = 'Trending';
      } else if (mode === 'likes') {
        let likeTagHits = 0;
        for (const tag of aTags) {
          if (userHistoryTags.has(tag)) likeTagHits++;
        }
        score = likeTagHits * 8 + (favCreatorIds.has(a.author.id) ? 6 : 0) + popularityScore * 0.35;
        if (likeTagHits > 0) matchReason = 'From your likes';
      } else if (mode === 'similar') {
        score += popularityScore * 0.25;
      } else {
        score += popularityScore;
      }
      return { album: a, parsedTags: aTags, score, matchReason };
    });

    scored.sort((a, b) => b.score - a.score);

    // Diversity pass: avoid one prolific author dominating all recommendation slots
    const chosen: typeof scored = [];
    const authorPickedCount = new Map<string, number>();
    const overflow: typeof scored = [];
    for (const item of scored) {
      if (chosen.length >= limit) break;
      const authorId = item.album.author.id;
      const used = authorPickedCount.get(authorId) || 0;
      if (used < 2) {
        chosen.push(item);
        authorPickedCount.set(authorId, used + 1);
      } else {
        overflow.push(item);
      }
    }
    for (const item of overflow) {
      if (chosen.length >= limit) break;
      chosen.push(item);
    }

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

    // Group items and media once in O(I + M) instead of nested O(A*I + A*M) scans
    const postIdsByAlbumId = new Map<string, string[]>();
    for (const item of dbItems) {
      const list = postIdsByAlbumId.get(item.albumId);
      if (list) list.push(item.postId);
      else postIdsByAlbumId.set(item.albumId, [item.postId]);
    }

    const mediaByPostId = new Map<string, typeof mediaRows>();
    for (const m of mediaRows) {
      if (!m.postId) continue;
      const list = mediaByPostId.get(m.postId);
      if (list) list.push(m);
      else mediaByPostId.set(m.postId, [m]);
    }

    const result = chosen.map(({ album: a, parsedTags, matchReason }) => {
      const albumPostIds = postIdsByAlbumId.get(a.id) || [];
      const allAssets: typeof mediaRows = [];
      for (const postId of albumPostIds) {
        const rows = mediaByPostId.get(postId);
        if (rows) allAssets.push(...rows);
      }
      const preferred = a.coverMediaId ? allAssets.find((m) => m.id === a.coverMediaId) : null;
      const visualFallback = allAssets.find((m) => Boolean(m.posterPath) || m.mediaType === 'image');
      const coverMedia = preferred || visualFallback || allAssets[0] || null;
      return {
        ...a,
        coverMediaId: undefined,
        tags: parsedTags,
        matchReason: matchReason || undefined,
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

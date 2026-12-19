import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, posts, mediaAssets, users, dmcaTickets, moderationLogs } from '@/db/schema';
import { and, desc, eq, gt, gte, inArray, isNull, like, ne, or, sql } from 'drizzle-orm';
import { buildAlbumSegment, parseAlbumIdentifier } from './seo';
import { getCached, setCached } from './cache';
import { getRedis } from './redis';
import type { AlbumCardData } from '@/components/AlbumCard';

export interface ServerAlbumMedia {
  id: string;
  filePath: string;
  posterPath: string | null;
  mediaType: 'image' | 'video';
  sourceType?: 'upload' | 'embed' | 'external_image';
  originalName: string;
  formattedName?: string;
  fileSize: number;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  exifStripped: number;
  createdAt: string;
  isRestricted?: boolean;
  restrictionNotes?: string | null;
}

export interface ServerAlbumDetail {
  id: string;
  slug: string;
  title: string;
  description?: string;
  type: string;
  rating: string;
  status: string;
  visibility: string;
  viewCount: number;
  likeCount: number;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  isProtected: boolean;
  coverMediaId: string | null;
  canViewRestrictedContent: boolean;
  author: {
    id: string;
    username: string;
    role: string;
    isModHighlighted: boolean;
  };
  items: {
    displayOrder: number;
    post: {
      id: string;
      title: string;
      description?: string;
      mediaType: string;
    };
    media: ServerAlbumMedia[];
  }[];
  coverUrl: string | null;
  allMedia: ServerAlbumMedia[];
}

export type PublicAlbumResolution =
  | { kind: 'found'; album: ServerAlbumDetail; canonicalSegment: string }
  | { kind: 'redirect'; canonicalSegment: string }
  | { kind: 'non_public' }
  | { kind: 'not_found' };

export async function resolveAlbumRowByIdentifier(rawIdentifier: string) {
  await ensureDbInitialized();
  const parsed = parseAlbumIdentifier(rawIdentifier);

  const selectShape = {
    id: albums.id,
    userId: albums.userId,
    title: albums.title,
    slug: albums.slug,
    description: albums.description,
    type: albums.type,
    rating: albums.rating,
    status: albums.status,
    visibility: albums.visibility,
    pinHash: albums.pinHash,
    deletedAt: albums.deletedAt,
    coverMediaId: albums.coverMediaId,
    autoDeleteAt: albums.autoDeleteAt,
    stagingReleaseAt: albums.stagingReleaseAt,
    viewCount: albums.viewCount,
    likeCount: albums.likeCount,
    createdAt: albums.createdAt,
    updatedAt: albums.updatedAt,
    tags: albums.tags,
    author: {
      id: users.id,
      username: users.username,
      role: users.role,
      isModHighlighted: users.isModHighlighted,
    },
  };

  // 1. Exact ID match
  const byId = await db
    .select(selectShape)
    .from(albums)
    .innerJoin(users, eq(albums.userId, users.id))
    .where(eq(albums.id, parsed.raw))
    .limit(1);
  if (byId[0]) return byId[0];

  // 2. Slug + ID prefix match (canonical format: <slug>--<shortId>)
  if (parsed.idPrefix) {
    const byPrefix = await db
      .select(selectShape)
      .from(albums)
      .innerJoin(users, eq(albums.userId, users.id))
      .where(like(albums.id, `${parsed.idPrefix}%`))
      .limit(1);
    if (byPrefix[0]) return byPrefix[0];
  }

  // 3. Fallback: exact slug match (prefer newest public approved)
  const bySlug = await db
    .select(selectShape)
    .from(albums)
    .innerJoin(users, eq(albums.userId, users.id))
    .where(eq(albums.slug, parsed.raw))
    .orderBy(desc(albums.createdAt))
    .limit(1);

  return bySlug[0] ?? null;
}

export async function getPublicAlbumForSeo(rawIdentifier: string): Promise<PublicAlbumResolution> {
  const row = await resolveAlbumRowByIdentifier(rawIdentifier);
  if (!row) return { kind: 'not_found' };

  const now = new Date();
  const isStagedReady =
    row.status === 'staging' && !!row.stagingReleaseAt && row.stagingReleaseAt <= now;
  const isPubliclyIndexable =
    !row.deletedAt &&
    row.visibility === 'public' &&
    !row.pinHash &&
    (!row.autoDeleteAt || row.autoDeleteAt > now) &&
    (row.status === 'approved' || isStagedReady);

  if (!isPubliclyIndexable) {
    return { kind: 'non_public' };
  }

  const canonicalSegment = buildAlbumSegment({ id: row.id, slug: row.slug });
  if (rawIdentifier !== canonicalSegment) {
    return { kind: 'redirect', canonicalSegment };
  }

  const dbItems = await db
    .select({
      displayOrder: albumItems.displayOrder,
      post: {
        id: posts.id,
        title: posts.title,
        description: posts.description,
        mediaType: posts.mediaType,
        status: posts.status,
      },
    })
    .from(albumItems)
    .innerJoin(posts, eq(albumItems.postId, posts.id))
    .where(and(eq(albumItems.albumId, row.id), sql`${posts.status} NOT IN ('restricted', 'rejected')`))
    .orderBy(albumItems.displayOrder);

  const postIds = dbItems.map((i) => i.post.id);
  const mediaList =
    postIds.length > 0
      ? await db
          .select({
            id: mediaAssets.id,
            postId: mediaAssets.postId,
            mediaType: mediaAssets.mediaType,
            sourceType: mediaAssets.sourceType,
            filePath: mediaAssets.filePath,
            posterPath: mediaAssets.posterPath,
            originalName: mediaAssets.originalName,
            formattedName: mediaAssets.formattedName,
            fileSize: mediaAssets.fileSize,
            width: mediaAssets.width,
            height: mediaAssets.height,
            duration: mediaAssets.duration,
            exifStripped: mediaAssets.exifStripped,
            createdAt: mediaAssets.createdAt,
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.postId, postIds))
      : [];

  const items = dbItems.map((item) => ({
    displayOrder: item.displayOrder,
    post: {
      id: item.post.id,
      title: item.post.title,
      description: item.post.description ?? undefined,
      mediaType: item.post.mediaType,
    },
    media: mediaList
      .filter((m) => m.postId === item.post.id)
      .map((m) => ({
        id: m.id,
        filePath: m.filePath,
        posterPath: m.posterPath,
        mediaType: m.mediaType,
        sourceType: m.sourceType,
        originalName: m.originalName,
        formattedName: m.formattedName ?? undefined,
        fileSize: m.fileSize,
        width: m.width,
        height: m.height,
        duration: m.duration,
        exifStripped: m.exifStripped,
        createdAt: m.createdAt.toISOString(),
        isRestricted: false,
        restrictionNotes: null,
      })),
  }));

  const allMedia = items.flatMap((i) => i.media);
  const chosenCover =
    (row.coverMediaId ? allMedia.find((m) => m.id === row.coverMediaId) : undefined) ||
    allMedia.find((m) => m.posterPath || m.mediaType === 'image') ||
    allMedia[0];
  const coverUrl = chosenCover
    ? chosenCover.posterPath || (chosenCover.mediaType === 'image' ? chosenCover.filePath : null)
    : null;

  let parsedTags: string[] = [];
  if (row.tags) {
    try {
      const candidate = JSON.parse(row.tags);
      if (Array.isArray(candidate)) parsedTags = candidate.map(String);
    } catch {
      parsedTags = row.tags.split(',').map((t) => t.trim()).filter(Boolean);
    }
  }

  return {
    kind: 'found',
    canonicalSegment,
    album: {
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description ?? undefined,
      type: row.type,
      rating: row.rating,
      status: row.status,
      visibility: row.visibility,
      viewCount: row.viewCount,
      likeCount: row.likeCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      tags: parsedTags,
      isProtected: false,
      coverMediaId: row.coverMediaId,
      canViewRestrictedContent: true,
      author: {
        id: row.author.id,
        username: row.author.username,
        role: row.author.role,
        isModHighlighted: Boolean(row.author.isModHighlighted),
      },
      items,
      coverUrl,
      allMedia,
    },
  };
}

export async function getPublicAlbumsForDiscovery(
  limit = 24,
  section: 'new' | 'top_24h' | 'top_week' = 'new'
): Promise<AlbumCardData[]> {
  await ensureDbInitialized();
  const now = new Date();
  const baseConds = [
    isNull(albums.deletedAt),
    isNull(albums.pinHash),
    eq(albums.visibility, 'public'),
    eq(albums.status, 'approved'),
    or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now)),
  ];

  if (section === 'top_24h') {
    baseConds.push(gte(albums.createdAt, new Date(now.getTime() - 24 * 60 * 60 * 1000)));
  } else if (section === 'top_week') {
    baseConds.push(gte(albums.createdAt, new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)));
  }

  const orderBy = section === 'new' ? desc(albums.createdAt) : desc(albums.viewCount);

  const rows = await db
    .select({
      id: albums.id,
      slug: albums.slug,
      title: albums.title,
      description: albums.description,
      type: albums.type,
      visibility: albums.visibility,
      autoDeleteAt: albums.autoDeleteAt,
      viewCount: albums.viewCount,
      likeCount: albums.likeCount,
      createdAt: albums.createdAt,
      tags: albums.tags,
      coverMediaId: albums.coverMediaId,
      authorId: users.id,
      authorUsername: users.username,
      authorRole: users.role,
      authorModHighlighted: users.isModHighlighted,
    })
    .from(albums)
    .innerJoin(users, eq(albums.userId, users.id))
    .where(and(...baseConds))
    .orderBy(orderBy)
    .limit(limit);

  if (rows.length === 0) return [];

  const albumIds = rows.map((r) => r.id);
  const assets = await db
    .select({
      id: mediaAssets.id,
      albumId: mediaAssets.albumId,
      mediaType: mediaAssets.mediaType,
      sourceType: mediaAssets.sourceType,
      filePath: mediaAssets.filePath,
      posterPath: mediaAssets.posterPath,
    })
    .from(mediaAssets)
    .innerJoin(posts, eq(mediaAssets.postId, posts.id))
    .where(and(inArray(mediaAssets.albumId, albumIds), sql`${posts.status} NOT IN ('restricted', 'rejected')`));

  const byAlbum = new Map<string, typeof assets>();
  for (const a of assets) {
    if (!a.albumId) continue;
    const list = byAlbum.get(a.albumId) || [];
    list.push(a);
    byAlbum.set(a.albumId, list);
  }

  return rows.map((r) => {
    const list = byAlbum.get(r.id) || [];
    const cover =
      (r.coverMediaId ? list.find((m) => m.id === r.coverMediaId) : undefined) ||
      list.find((m) => m.posterPath || m.mediaType === 'image') ||
      list[0] ||
      null;
    let parsedTags: string[] = [];
    if (r.tags) {
      try {
        const arr = JSON.parse(r.tags);
        if (Array.isArray(arr)) parsedTags = arr.map(String);
      } catch {
        parsedTags = [];
      }
    }
    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      description: r.description,
      type: r.type,
      visibility: r.visibility,
      isProtected: false,
      autoDeleteAt: r.autoDeleteAt ? r.autoDeleteAt.toISOString() : null,
      viewCount: r.viewCount,
      likeCount: r.likeCount,
      createdAt: r.createdAt.toISOString(),
      author: {
        id: r.authorId,
        username: r.authorUsername,
        role: r.authorRole,
        isModHighlighted: Boolean(r.authorModHighlighted),
      },
      coverMedia: cover
        ? {
            id: cover.id,
            filePath: cover.filePath,
            posterPath: cover.posterPath,
            mediaType: cover.mediaType,
          }
        : null,
      mediaCount: list.length,
      hasVideo: list.some((m) => m.mediaType === 'video'),
      hasImage: list.some((m) => m.mediaType === 'image'),
      tags: parsedTags,
    };
  });
}

export async function getDiscoveryBootstrapData() {
  const cacheKey = 'albums:discovery-bootstrap';
  type BootstrapPayload = {
    top24h: AlbumCardData[];
    topWeek: AlbumCardData[];
    newAlbums: AlbumCardData[];
    totalPages: number;
  };
  const cached = getCached<BootstrapPayload>(cacheKey);
  if (cached) return cached;

  const redis = getRedis();
  const redisKey = `cache:${cacheKey}`;
  if (redis) {
    try {
      const raw = await redis.get(redisKey);
      if (raw) {
        const parsed = JSON.parse(raw) as BootstrapPayload;
        setCached(cacheKey, parsed, 10_000);
        return parsed;
      }
    } catch {
      // Fall through to DB query if Redis transiently fails
    }
  }

  await ensureDbInitialized();
  const now = new Date();
  const [top24h, topWeek, newAlbums, countRow] = await Promise.all([
    getPublicAlbumsForDiscovery(8, 'top_24h'),
    getPublicAlbumsForDiscovery(8, 'top_week'),
    getPublicAlbumsForDiscovery(24, 'new'),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(albums)
      .where(
        and(
          isNull(albums.deletedAt),
          isNull(albums.pinHash),
          eq(albums.visibility, 'public'),
          eq(albums.status, 'approved'),
          or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now))
        )
      ),
  ]);
  const totalCount = Number(countRow[0]?.cnt || 0);
  const totalPages = totalCount <= 24 ? 1 : 1 + Math.ceil((totalCount - 24) / 48);
  const result: BootstrapPayload = { top24h, topWeek, newAlbums, totalPages };
  setCached(cacheKey, result, 10_000);
  if (redis) {
    void redis.set(redisKey, JSON.stringify(result), 'EX', 25).catch(() => {});
  }
  return result;
}

export async function getPublicAlbumsForSitemap(limit = 5000) {
  await ensureDbInitialized();
  const rows = await db
    .select({
      id: albums.id,
      slug: albums.slug,
      title: albums.title,
      description: albums.description,
      rating: albums.rating,
      viewCount: albums.viewCount,
      coverMediaId: albums.coverMediaId,
      createdAt: albums.createdAt,
      updatedAt: albums.updatedAt,
    })
    .from(albums)
    .where(
      and(
        isNull(albums.deletedAt),
        isNull(albums.pinHash),
        isNull(albums.autoDeleteAt),
        eq(albums.visibility, 'public'),
        eq(albums.status, 'approved'),
        ne(albums.status, 'restricted')
      )
    )
    .orderBy(desc(albums.updatedAt))
    .limit(limit);

  if (rows.length === 0) return [];

  const albumIds = rows.map((r) => r.id);
  const assets = await db
    .select({
      id: mediaAssets.id,
      albumId: mediaAssets.albumId,
      mediaType: mediaAssets.mediaType,
      sourceType: mediaAssets.sourceType,
      filePath: mediaAssets.filePath,
      posterPath: mediaAssets.posterPath,
      duration: mediaAssets.duration,
      createdAt: mediaAssets.createdAt,
    })
    .from(mediaAssets)
    .innerJoin(posts, eq(mediaAssets.postId, posts.id))
    .where(and(inArray(mediaAssets.albumId, albumIds), sql`${posts.status} NOT IN ('restricted', 'rejected')`));

  const byAlbum = new Map<string, typeof assets>();
  for (const a of assets) {
    if (!a.albumId) continue;
    const list = byAlbum.get(a.albumId) || [];
    list.push(a);
    byAlbum.set(a.albumId, list);
  }

  return rows.map((r) => ({
    ...r,
    media: byAlbum.get(r.id) || [],
  }));
}

export type AlbumUnavailableReason = 'copyright_removed' | 'deleted' | 'not_found';

export async function detectUnavailableAlbumReason(
  rawIdentifier: string,
  existingRow?: { id: string; deletedAt: Date | null; status: string } | null
): Promise<AlbumUnavailableReason> {
  try {
    await ensureDbInitialized();
    const parsed = parseAlbumIdentifier(rawIdentifier);
    const idCandidates = Array.from(
      new Set([existingRow?.id, parsed.raw].filter((v): v is string => Boolean(v)))
    );

    const dmcaConds = [];
    if (idCandidates.length > 0) {
      dmcaConds.push(inArray(dmcaTickets.targetAlbumId, idCandidates));
    }
    if (parsed.idPrefix) {
      dmcaConds.push(like(dmcaTickets.targetAlbumId, `${parsed.idPrefix}%`));
    }
    if (parsed.raw) {
      dmcaConds.push(like(dmcaTickets.infringingUrls, `%${parsed.raw}%`));
    }

    if (dmcaConds.length > 0) {
      const dmcaHit = await db
        .select({ id: dmcaTickets.id })
        .from(dmcaTickets)
        .where(
          and(
            inArray(dmcaTickets.status, ['completed', 'takedown_complete', 'frozen']),
            or(...dmcaConds)
          )
        )
        .limit(1);
      if (dmcaHit.length > 0) return 'copyright_removed';
    }

    const logConds = [];
    if (idCandidates.length > 0) {
      logConds.push(inArray(moderationLogs.entityId, idCandidates));
    }
    if (parsed.idPrefix) {
      logConds.push(like(moderationLogs.entityId, `${parsed.idPrefix}%`));
    }
    if (logConds.length > 0) {
      const logHits = await db
        .select({ action: moderationLogs.action, reason: moderationLogs.reason })
        .from(moderationLogs)
        .where(
          and(
            eq(moderationLogs.entityType, 'album'),
            inArray(moderationLogs.action, ['delete', 'restrict']),
            or(...logConds)
          )
        )
        .limit(20);
      if (logHits.some((row) => /dmca|copyright/i.test(row.reason || ''))) {
        return 'copyright_removed';
      }
      if (logHits.some((row) => row.action === 'delete')) {
        return 'deleted';
      }
    }

    if (existingRow?.deletedAt) {
      return 'deleted';
    }
  } catch {
    // Safe fallback to generic 404
  }
  return 'not_found';
}

export interface PinLockoutStatusShape {
  locked: boolean;
  failures: number;
  lockedUntil: Date | number | string | null;
  retryAfterSeconds: number;
  attemptsRemaining?: number;
}

export function computePinAttemptsRemaining(failures: number): number {
  if (failures < 5) return Math.max(0, 5 - failures);
  const mod = (failures - 5) % 3;
  return mod === 0 ? 0 : 3 - mod;
}

export function formatPinLockoutMessage(retryAfterSeconds: number): string {
  const safeSecs = Math.max(1, Math.ceil(retryAfterSeconds));
  const mins = Math.floor(safeSecs / 60);
  const secs = safeSecs % 60;
  const durationLabel = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  return `Too many incorrect PIN attempts. Access locked for ${durationLabel}.`;
}

export function createPinLockedJsonResponse(
  status: PinLockoutStatusShape,
  albumPreview?: { id: string; title: string; createdAt: Date | string; author: unknown }
): Response {
  const retryAfterSeconds = Math.max(1, Math.ceil(status.retryAfterSeconds || 600));
  const lockedUntilIso = status.lockedUntil ? new Date(status.lockedUntil).toISOString() : null;
  return new Response(
    JSON.stringify({
      isProtected: true,
      locked: true,
      retryAfterSeconds,
      lockedUntil: lockedUntilIso,
      ...(albumPreview ? { album: albumPreview } : {}),
      error: formatPinLockoutMessage(retryAfterSeconds),
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfterSeconds),
        'Cache-Control': 'private, no-store',
      },
    }
  );
}

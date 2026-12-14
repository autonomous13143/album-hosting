import path from 'path';
import { eq, inArray, or } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { albums, albumItems, mediaAssets, posts, siteAnnouncements, users } from '@/db/schema';
import { deleteUploadedFile } from '@/lib/storage';
import { deleteObjectFromR2, isR2Enabled } from '@/lib/r2';

/**
 * Deleting DB rows never removes files on disk. Pattern at every delete site:
 *   1. collect the file paths (BEFORE rows vanish via ON DELETE CASCADE)
 *   2. delete the DB rows
 *   3. removeFiles(paths)   <- only after the DB delete succeeded
 */

function toPaths(rows: { filePath: string; posterPath: string | null }[]): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.filePath) out.add(r.filePath);
    if (r.posterPath) out.add(r.posterPath);
  }
  return [...out];
}

export async function collectMediaFiles(mediaIds: string[]): Promise<string[]> {
  if (mediaIds.length === 0) return [];
  const rows = await db
    .select({ filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath })
    .from(mediaAssets)
    .where(inArray(mediaAssets.id, mediaIds));
  return toPaths(rows);
}

export async function collectAlbumFiles(albumId: string): Promise<string[]> {
  const items = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, albumId));
  const postIds = items.map((i) => i.postId);
  const cond = postIds.length
    ? or(eq(mediaAssets.albumId, albumId), inArray(mediaAssets.postId, postIds))
    : eq(mediaAssets.albumId, albumId);
  const rows = await db
    .select({ filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath })
    .from(mediaAssets)
    .where(cond);
  return toPaths(rows);
}

export async function collectUserFiles(userId: string): Promise<string[]> {
  const userAlbums = await db.select({ id: albums.id }).from(albums).where(eq(albums.userId, userId));
  const userPosts = await db.select({ id: posts.id }).from(posts).where(eq(posts.userId, userId));
  const albumIds = userAlbums.map((a) => a.id);
  const postIds = userPosts.map((p) => p.id);
  const conds = [];
  if (albumIds.length) conds.push(inArray(mediaAssets.albumId, albumIds));
  if (postIds.length) conds.push(inArray(mediaAssets.postId, postIds));
  if (conds.length === 0) return [];
  const rows = await db
    .select({ filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath })
    .from(mediaAssets)
    .where(or(...conds));
  return toPaths(rows);
}

export async function removeFiles(
  paths: string[],
  options?: { skipRefCheck?: boolean }
): Promise<void> {
  const uniquePaths = Array.from(new Set(paths.map((p) => p?.trim()).filter(Boolean) as string[]));
  if (uniquePaths.length === 0) return;

  let toDelete = uniquePaths;

  if (!options?.skipRefCheck) {
    await ensureDbInitialized();

    const lookupCandidates = new Set<string>();
    for (const p of uniquePaths) {
      lookupCandidates.add(p);
      if (!p.startsWith('http://') && !p.startsWith('https://')) {
        lookupCandidates.add(`/uploads/${path.basename(p)}`);
      }
    }
    const candidates = Array.from(lookupCandidates);

    const activeRefs = new Set<string>();

    const referencedAssets = await db
      .select({ filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath })
      .from(mediaAssets)
      .where(or(inArray(mediaAssets.filePath, candidates), inArray(mediaAssets.posterPath, candidates)));

    for (const row of referencedAssets) {
      if (row.filePath) activeRefs.add(row.filePath);
      if (row.posterPath) activeRefs.add(row.posterPath);
    }

    const referencedAvatars = await db
      .select({ avatarUrl: users.avatarUrl })
      .from(users)
      .where(inArray(users.avatarUrl, candidates));

    for (const row of referencedAvatars) {
      if (row.avatarUrl) activeRefs.add(row.avatarUrl);
    }

    const announcements = await db
      .select({ imageUrls: siteAnnouncements.imageUrls })
      .from(siteAnnouncements);

    for (const row of announcements) {
      if (!row.imageUrls) continue;
      try {
        const parsed = JSON.parse(row.imageUrls) as unknown;
        if (Array.isArray(parsed)) {
          for (const url of parsed) {
            if (typeof url === 'string') activeRefs.add(url);
          }
        }
      } catch {
        if (typeof row.imageUrls === 'string') activeRefs.add(row.imageUrls);
      }
    }

    toDelete = uniquePaths.filter((p) => {
      if (activeRefs.has(p)) return false;
      if (!p.startsWith('http://') && !p.startsWith('https://')) {
        const canonical = `/uploads/${path.basename(p)}`;
        if (activeRefs.has(canonical)) return false;
      }
      return true;
    });
  }

  const r2Active = isR2Enabled();
  await Promise.all(
    toDelete.map(async (p) => {
      await deleteUploadedFile(p);
      if (r2Active && (p.startsWith('http://') || p.startsWith('https://') || p.startsWith('/uploads/'))) {
        await deleteObjectFromR2(p);
      }
    })
  );
}

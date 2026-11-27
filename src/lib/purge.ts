import { inArray, or } from 'drizzle-orm';
import { db } from '@/db';
import { albums, albumItems, mediaAssets, posts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { deleteUploadedFile } from '@/lib/storage';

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

export async function removeFiles(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => deleteUploadedFile(p)));
}

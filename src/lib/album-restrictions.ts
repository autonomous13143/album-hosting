import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '@/db';
import { moderationLogs } from '@/db/schema';
import type { SessionPayload } from '@/lib/auth';
import { isAdmin } from '@/lib/auth';

export async function getAlbumRestriction(albumId: string) {
  return (await db.select({ moderatorId: moderationLogs.moderatorId, reason: moderationLogs.reason })
    .from(moderationLogs)
    .where(and(
      eq(moderationLogs.entityId, albumId),
      eq(moderationLogs.entityType, 'album'),
      eq(moderationLogs.action, 'restrict'),
    ))
    .orderBy(desc(moderationLogs.createdAt))
    .limit(1))[0] ?? null;
}

export async function getMediaRestrictionModerator(
  mediaId: string | null | undefined,
  postId: string | null | undefined,
): Promise<{ moderatorId: string; reason: string | null } | null> {
  const ids = [mediaId, postId].filter((v): v is string => Boolean(v));
  if (ids.length === 0) return null;
  return (await db.select({ moderatorId: moderationLogs.moderatorId, reason: moderationLogs.reason })
    .from(moderationLogs)
    .where(and(
      inArray(moderationLogs.entityId, ids),
      or(eq(moderationLogs.entityType, 'media'), eq(moderationLogs.entityType, 'post')),
      eq(moderationLogs.action, 'restrict'),
    ))
    .orderBy(desc(moderationLogs.createdAt))
    .limit(1))[0] ?? null;
}

export async function getRestrictedMediaModeratorsMap(
  mediaIds: string[],
  postIds: string[],
): Promise<Map<string, string>> {
  const ids = Array.from(new Set([...mediaIds, ...postIds].filter(Boolean)));
  const result = new Map<string, string>();
  if (ids.length === 0) return result;
  const rows = await db
    .select({
      entityId: moderationLogs.entityId,
      moderatorId: moderationLogs.moderatorId,
    })
    .from(moderationLogs)
    .where(and(
      inArray(moderationLogs.entityId, ids),
      or(eq(moderationLogs.entityType, 'media'), eq(moderationLogs.entityType, 'post')),
      eq(moderationLogs.action, 'restrict'),
    ))
    .orderBy(desc(moderationLogs.createdAt));
  for (const row of rows) {
    if (!result.has(row.entityId)) {
      result.set(row.entityId, row.moderatorId);
    }
  }
  return result;
}

export function canViewRestrictedAlbum(
  user: SessionPayload | null,
  ownerId: string,
  restrictingModeratorId: string | null | undefined,
) {
  return Boolean(user && (
    isAdmin(user) ||
    user.userId === ownerId ||
    (!!restrictingModeratorId && user.userId === restrictingModeratorId)
  ));
}

import { and, desc, eq } from 'drizzle-orm';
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

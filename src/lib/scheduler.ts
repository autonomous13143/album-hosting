import fs from 'fs';
import path from 'path';
import { and, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { albums, mediaAssets, siteAnnouncements, users } from '@/db/schema';
import { invalidateCachePrefix } from '@/lib/cache';
import { getRedis } from '@/lib/redis';
import { removeFiles } from '@/lib/purge';

const MAINTENANCE_INTERVAL_MS = 60_000;
const DISK_CLEANUP_INTERVAL_MS = 15 * 60_000;
const REDIS_LOCK_KEY = 'scheduler:maintenance';
const REDIS_LOCK_TTL_MS = 55_000;
const STALE_UPLOAD_MAX_AGE_MS = 12 * 60 * 60 * 1000;
let lastDiskCleanupAt = 0;

export interface MaintenanceSweepResult {
  expiredToRecycleBin: number;
  promotedStaging: number;
  purgedChunks: number;
  purgedOrphans: number;
}

function invalidateAlbumRelatedCaches(): void {
  invalidateCachePrefix('albums:');
  invalidateCachePrefix('reels:');
  invalidateCachePrefix('uploads-acl:');
  invalidateCachePrefix('recommended:');
  invalidateCachePrefix('connected:');
}

export async function runMaintenanceSweep(): Promise<MaintenanceSweepResult> {
  await ensureDbInitialized();
  const now = new Date();

  const expiredRows = await db
    .update(albums)
    .set({
      deletedAt: now,
      deletedBy: 'auto-delete',
      updatedAt: now,
    })
    .where(
      and(
        isNotNull(albums.autoDeleteAt),
        lte(albums.autoDeleteAt, now),
        isNull(albums.deletedAt)
      )
    )
    .returning({ id: albums.id });

  const promotedRows = await db
    .update(albums)
    .set({
      status: 'approved',
      updatedAt: now,
    })
    .where(
      and(
        eq(albums.status, 'staging'),
        isNotNull(albums.stagingReleaseAt),
        lte(albums.stagingReleaseAt, now),
        isNull(albums.deletedAt)
      )
    )
    .returning({ id: albums.id });

  const expiredToRecycleBin = expiredRows.length;
  const promotedStaging = promotedRows.length;

  if (expiredToRecycleBin > 0 || promotedStaging > 0) {
    invalidateAlbumRelatedCaches();
  }

  let purgedChunks = 0;
  let purgedOrphans = 0;
  const shouldRunDiskCleanup = Date.now() - lastDiskCleanupAt >= DISK_CLEANUP_INTERVAL_MS;
  if (!shouldRunDiskCleanup) {
    return { expiredToRecycleBin, promotedStaging, purgedChunks, purgedOrphans };
  }
  lastDiskCleanupAt = Date.now();
  const uploadDir = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
  const resolvedChunksRoot = path.resolve(uploadDir, '.chunks');
  const cutoffMs = Date.now() - STALE_UPLOAD_MAX_AGE_MS;
  const orphanCutoffDate = new Date(cutoffMs);

  // Purge abandoned unattached uploads (albumId IS NULL & postId IS NULL) older than 12 hours
  try {
    const staleAssets = await db
      .select({
        id: mediaAssets.id,
        filePath: mediaAssets.filePath,
        posterPath: mediaAssets.posterPath,
      })
      .from(mediaAssets)
      .where(
        and(
          isNull(mediaAssets.albumId),
          isNull(mediaAssets.postId),
          lte(mediaAssets.createdAt, orphanCutoffDate)
        )
      );

    if (staleAssets.length > 0) {
      const [avatarRows, announcementRows] = await Promise.all([
        db.select({ avatarUrl: users.avatarUrl }).from(users).where(isNotNull(users.avatarUrl)),
        db.select({ imageUrls: siteAnnouncements.imageUrls }).from(siteAnnouncements).where(eq(siteAnnouncements.isActive, 1)),
      ]);
      const protectedPaths = new Set<string>();
      for (const row of avatarRows) {
        if (row.avatarUrl) protectedPaths.add(row.avatarUrl);
      }
      for (const row of announcementRows) {
        if (!row.imageUrls) continue;
        try {
          const parsed = JSON.parse(row.imageUrls);
          if (Array.isArray(parsed)) {
            for (const p of parsed) if (typeof p === 'string') protectedPaths.add(p);
          }
        } catch {
          // ignore malformed announcement image JSON
        }
      }

      const deletableAssets = staleAssets.filter(
        (a) => !protectedPaths.has(a.filePath) && (!a.posterPath || !protectedPaths.has(a.posterPath))
      );

      if (deletableAssets.length > 0) {
        const staleIds = deletableAssets.map((a) => a.id);
        const pathsToRemove = Array.from(
          new Set(
            deletableAssets.flatMap((a) =>
              [a.filePath, a.posterPath].filter((p): p is string => Boolean(p))
            )
          )
        );
        await db.delete(mediaAssets).where(inArray(mediaAssets.id, staleIds));
        await removeFiles(pathsToRemove);
        purgedOrphans = deletableAssets.length;
      }
    }
  } catch {
    // Never crash scheduler on transient cleanup errors
  }

  if (fs.existsSync(resolvedChunksRoot)) {
    try {
      const entries = await fs.promises.readdir(resolvedChunksRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const entryPath = path.resolve(resolvedChunksRoot, entry.name);
        if (!entryPath.startsWith(resolvedChunksRoot + path.sep)) continue;
        const metaStat = await fs.promises.stat(path.join(entryPath, 'meta.json')).catch(() => null);
        const dirStat = metaStat || (await fs.promises.stat(entryPath).catch(() => null));
        if (!dirStat) continue;
        if (dirStat.mtimeMs <= cutoffMs) {
          await fs.promises.rm(entryPath, { recursive: true, force: true }).catch(() => {});
          purgedChunks++;
        }
      }
    } catch {
      // Never crash scheduler on transient FS read errors
    }
  }

  return {
    expiredToRecycleBin,
    promotedStaging,
    purgedChunks,
    purgedOrphans,
  };
}

let sweepInFlight = false;

async function runDistributedMaintenanceTick(): Promise<void> {
  if (sweepInFlight) return;
  sweepInFlight = true;
  try {
    const redis = getRedis();
    if (redis) {
      try {
        const acquired = await redis.set(REDIS_LOCK_KEY, '1', 'PX', REDIS_LOCK_TTL_MS, 'NX');
        if (acquired !== 'OK') {
          return;
        }
      } catch {
        // If Redis lock transiently fails, proceed cleanly so scheduled expiration isn't blocked
      }
    }
    await runMaintenanceSweep();
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[scheduler] maintenance sweep failed:', err);
    }
  } finally {
    sweepInFlight = false;
  }
}

export function startMaintenanceScheduler(): void {
  const g = globalThis as unknown as { __maintenanceSchedulerStarted?: boolean };
  if (g.__maintenanceSchedulerStarted) return;
  g.__maintenanceSchedulerStarted = true;

  void runDistributedMaintenanceTick();

  const timer = setInterval(() => {
    void runDistributedMaintenanceTick();
  }, MAINTENANCE_INTERVAL_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

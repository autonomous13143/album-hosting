import fs from 'fs';
import path from 'path';
import { and, eq, isNotNull, isNull, lte } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { albums } from '@/db/schema';
import { invalidateCachePrefix } from '@/lib/cache';
import { getRedis } from '@/lib/redis';

const MAINTENANCE_INTERVAL_MS = 15_000;
const REDIS_LOCK_KEY = 'scheduler:maintenance';
const REDIS_LOCK_TTL_MS = 14_000;
const STALE_CHUNK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface MaintenanceSweepResult {
  expiredToRecycleBin: number;
  promotedStaging: number;
  purgedChunks: number;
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
  const uploadDir = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
  const resolvedChunksRoot = path.resolve(uploadDir, '.chunks');

  if (fs.existsSync(resolvedChunksRoot)) {
    try {
      const entries = await fs.promises.readdir(resolvedChunksRoot, { withFileTypes: true });
      const cutoffMs = Date.now() - STALE_CHUNK_MAX_AGE_MS;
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

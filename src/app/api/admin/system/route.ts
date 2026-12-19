import { NextResponse } from 'next/server';
import { db, client, isPostgresDb, pgPool, ensureDbInitialized } from '@/db';
import { users, albums, mediaAssets, dmcaTickets, reports, moderationLogs } from '@/db/schema';
import { count, eq, and, lt } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { UPLOAD_DIR } from '@/lib/storage';
import { isRedisEnabled } from '@/lib/redis';
import { isR2Enabled } from '@/lib/r2';
import { getCached, setCached, invalidateCachePrefix } from '@/lib/cache';
import fs from 'fs';
import path from 'path';

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    // Counts
    const [userCount] = await db.select({ val: count() }).from(users);
    const [albumCount] = await db.select({ val: count() }).from(albums);
    const [mediaCount] = await db.select({ val: count() }).from(mediaAssets);
    const [dmcaCount] = await db.select({ val: count() }).from(dmcaTickets);
    const [reportCount] = await db.select({ val: count() }).from(reports);
    const [logCount] = await db.select({ val: count() }).from(moderationLogs);

    // Database Engine & Mode check
    let pragmaJournal = 'MVCC / Pooled';
    let dbEngine = 'PostgreSQL (Pooled)';
    let databaseBytes = 0;

    if (isPostgresDb && pgPool) {
      try {
        const res = await pgPool.query('SELECT pg_database_size(current_database())::bigint AS bytes');
        databaseBytes = Number(res.rows?.[0]?.bytes || 0);
      } catch {
        // ignore size query error
      }
    } else {
      dbEngine = 'SQLite (Local Dev)';
      pragmaJournal = 'wal';
      try {
        const res = await client.execute('PRAGMA journal_mode;');
        if (res.rows && res.rows[0]) {
          pragmaJournal = String(res.rows[0][0] || 'wal');
        }
      } catch {
        // fallback
      }
      try {
        const dbPath = path.join(process.cwd(), 'local.db');
        if (fs.existsSync(dbPath)) {
          databaseBytes += (await fs.promises.stat(dbPath)).size;
        }
        const walPath = path.join(process.cwd(), 'local.db-wal');
        if (fs.existsSync(walPath)) {
          databaseBytes += (await fs.promises.stat(walPath)).size;
        }
      } catch {
        // ignore
      }
    }

    // Storage calculations (cached 2 min to avoid scanning thousands of files on every admin load)
    const storageCacheKey = 'admin:system:upload-storage';
    const cachedStorage = getCached<{ totalUploadBytes: number; totalUploadFiles: number }>(storageCacheKey);
    let totalUploadBytes = cachedStorage?.totalUploadBytes ?? 0;
    let totalUploadFiles = cachedStorage?.totalUploadFiles ?? 0;
    if (!cachedStorage) {
      try {
        if (fs.existsSync(UPLOAD_DIR)) {
          const entries = await fs.promises.readdir(UPLOAD_DIR, { withFileTypes: true });
          const fileNames = entries.filter((e) => e.isFile()).map((e) => e.name);
          totalUploadFiles = fileNames.length;
          const BATCH = 100;
          for (let i = 0; i < fileNames.length; i += BATCH) {
            const stats = await Promise.all(
              fileNames.slice(i, i + BATCH).map((name) =>
                fs.promises.stat(path.join(UPLOAD_DIR, name)).catch(() => null)
              )
            );
            for (const st of stats) {
              if (st) totalUploadBytes += st.size;
            }
          }
          setCached(storageCacheKey, { totalUploadBytes, totalUploadFiles }, 120_000);
        }
      } catch (e) {
        console.error('Storage scan error:', e);
      }
    }

    const formatBytes = (bytes: number): string => {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    };

    return NextResponse.json({
      telemetry: {
        storage: {
          uploadsDir: UPLOAD_DIR,
          totalUploadFiles,
          totalUploadBytes,
          formattedUploadStorage: formatBytes(totalUploadBytes),
          databaseBytes,
          formattedDatabaseSize: formatBytes(databaseBytes),
          totalSystemBytes: totalUploadBytes + databaseBytes,
          formattedTotalStorage: formatBytes(totalUploadBytes + databaseBytes),
        },
        database: {
          engine: dbEngine,
          journalMode: pragmaJournal,
          totalUsers: Number(userCount?.val || 0),
          totalAlbums: Number(albumCount?.val || 0),
          totalMediaFiles: Number(mediaCount?.val || 0),
          totalDmcaNotices: Number(dmcaCount?.val || 0),
          totalReports: Number(reportCount?.val || 0),
          totalAuditLogs: Number(logCount?.val || 0),
        },
        server: {
          nodeVersion: process.version,
          platform: process.platform,
          uptimeSeconds: Math.floor(process.uptime()),
          memoryUsageMB: (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1),
          env: process.env.NODE_ENV || 'development',
          cacheEngine: isRedisEnabled() ? 'Redis' : 'In-Memory',
          storageEngine: isR2Enabled() ? 'Cloudflare R2 CDN' : 'Local Disk',
        },
      },
    });
  } catch (error) {
    console.error('System telemetry error:', error);
    return NextResponse.json({ error: 'Failed to retrieve system diagnostics.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json();
    const { action } = body;

    if (action === 'triggerDemotion') {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await db
        .update(users)
        .set({ role: 'user', isModHighlighted: 0 })
        .where(
          and(
            eq(users.role, 'moderator'),
            lt(users.lastActiveAt, thirtyDaysAgo)
          )
        );
      invalidateCachePrefix('user-session:');

      return NextResponse.json({
        success: true,
        message: 'Inactive moderator auto-demotion routine completed successfully.',
      });
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error) {
    console.error('System action error:', error);
    return NextResponse.json({ error: 'Failed to execute system action.' }, { status: 500 });
  }
}

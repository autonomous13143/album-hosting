import { NextResponse } from 'next/server';
import { db, client, ensureDbInitialized } from '@/db';
import { users, albums, mediaAssets, dmcaTickets, reports, moderationLogs } from '@/db/schema';
import { count, eq, and, lt } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { UPLOAD_DIR } from '@/lib/storage';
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

    // Pragma check
    let pragmaJournal = 'wal';
    try {
      const res = await client.execute('PRAGMA journal_mode;');
      if (res.rows && res.rows[0]) {
        pragmaJournal = String(res.rows[0][0] || 'wal');
      }
    } catch {
      // fallback
    }

    // Storage calculations
    let totalUploadBytes = 0;
    let totalUploadFiles = 0;
    try {
      if (fs.existsSync(UPLOAD_DIR)) {
        const fileNames = await fs.promises.readdir(UPLOAD_DIR);
        for (const name of fileNames) {
          const fullPath = path.join(UPLOAD_DIR, name);
          try {
            const stat = await fs.promises.stat(fullPath);
            if (stat.isFile()) {
              totalUploadFiles++;
              totalUploadBytes += stat.size;
            }
          } catch {
            // ignore inaccessible files
          }
        }
      }
    } catch (e) {
      console.error('Storage scan error:', e);
    }

    let databaseBytes = 0;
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
          engine: 'libSQL / SQLite',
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

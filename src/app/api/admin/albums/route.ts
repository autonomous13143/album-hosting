import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, users, mediaAssets, reports, moderationLogs } from '@/db/schema';
import crypto from 'crypto';
import { eq, desc, isNotNull, inArray, and, ne, or, count, sql } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { collectAlbumFiles, removeFiles } from '@/lib/purge';
import { invalidateCachePrefix } from '@/lib/cache';
import { runMaintenanceSweep } from '@/lib/scheduler';

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    await runMaintenanceSweep();

    const allAlbums = await db
      .select({
        id: albums.id,
        title: albums.title,
        slug: albums.slug,
        description: albums.description,
        type: albums.type,
        rating: albums.rating,
        status: albums.status,
        visibility: albums.visibility,
        coverMediaId: albums.coverMediaId,
        viewCount: albums.viewCount,
        likeCount: albums.likeCount,
        deletedAt: albums.deletedAt,
        deletedBy: albums.deletedBy,
        createdAt: albums.createdAt,
        userId: albums.userId,
        authorUsername: users.username,
      })
      .from(albums)
      .leftJoin(users, eq(albums.userId, users.id))
      .orderBy(desc(albums.createdAt));

    const mediaCountRows = await db
      .select({
        albumId: mediaAssets.albumId,
        count: count(mediaAssets.id),
      })
      .from(mediaAssets)
      .where(isNotNull(mediaAssets.albumId))
      .groupBy(mediaAssets.albumId);

    const countMap = new Map<string, number>();
    for (const row of mediaCountRows) {
      if (row.albumId) countMap.set(row.albumId, Number(row.count) || 0);
    }

    const coverMap = new Map<string, string>();
    const explicitCoverIds = Array.from(
      new Set(allAlbums.map((a) => a.coverMediaId).filter((v): v is string => Boolean(v)))
    );
    if (explicitCoverIds.length > 0) {
      const explicitCovers = await db
        .select({
          id: mediaAssets.id,
          albumId: mediaAssets.albumId,
          filePath: mediaAssets.filePath,
          posterPath: mediaAssets.posterPath,
          mediaType: mediaAssets.mediaType,
        })
        .from(mediaAssets)
        .where(inArray(mediaAssets.id, explicitCoverIds));
      for (const row of explicitCovers) {
        if (!row.albumId) continue;
        const thumb = row.posterPath || (row.mediaType !== 'video' ? row.filePath : null);
        if (thumb) coverMap.set(row.albumId, thumb);
      }
    }

    const missingCoverAlbumIds = allAlbums
      .filter((a) => (countMap.get(a.id) || 0) > 0 && !coverMap.has(a.id))
      .map((a) => a.id);

    if (missingCoverAlbumIds.length > 0) {
      const fallbackGroups = await db
        .select({
          albumId: mediaAssets.albumId,
          minId: sql<string>`MIN(${mediaAssets.id})`,
        })
        .from(mediaAssets)
        .where(
          and(
            inArray(mediaAssets.albumId, missingCoverAlbumIds),
            or(isNotNull(mediaAssets.posterPath), ne(mediaAssets.mediaType, 'video'))
          )
        )
        .groupBy(mediaAssets.albumId);

      const fallbackIds = fallbackGroups.map((g) => g.minId).filter(Boolean);
      if (fallbackIds.length > 0) {
        const fallbackCovers = await db
          .select({
            albumId: mediaAssets.albumId,
            filePath: mediaAssets.filePath,
            posterPath: mediaAssets.posterPath,
            mediaType: mediaAssets.mediaType,
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.id, fallbackIds));
        for (const row of fallbackCovers) {
          if (!row.albumId || coverMap.has(row.albumId)) continue;
          const thumb = row.posterPath || (row.mediaType !== 'video' ? row.filePath : null);
          if (thumb) coverMap.set(row.albumId, thumb);
        }
      }
    }

    const enriched = allAlbums.map((a) => ({
      ...a,
      coverMediaId: undefined,
      authorUsername: a.authorUsername || 'anonymous',
      mediaCount: countMap.get(a.id) || 0,
      coverUrl: coverMap.get(a.id) || null,
    }));

    const albumTitleMap = new Map<string, string>();
    for (const a of allAlbums) {
      albumTitleMap.set(a.id, a.title);
    }

    const handledReports = await db
      .select({
        id: reports.id,
        entityId: reports.entityId,
        entityType: reports.entityType,
        category: reports.category,
        reason: reports.reason,
        severity: reports.severity,
        status: reports.status,
        createdAt: reports.createdAt,
      })
      .from(reports)
      .where(inArray(reports.status, ['resolved', 'dismissed']))
      .orderBy(desc(reports.createdAt))
      .limit(100);

    const recycleBinReports = handledReports.map((r) => ({
      ...r,
      targetTitle: r.entityType === 'album' ? (albumTitleMap.get(r.entityId) || null) : null,
    }));

    return NextResponse.json({
      albums: enriched.filter((a) => !a.deletedAt),
      recycleBin: enriched.filter((a) => !!a.deletedAt),
      recycleBinReports,
    });
  } catch (error) {
    console.error('Admin albums GET error:', error);
    return NextResponse.json({ error: 'Failed to retrieve albums.' }, { status: 500 });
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
    const { action, albumId, reportId } = body;

    if (action === 'emptyReportsBin') {
      await db.delete(reports).where(inArray(reports.status, ['resolved', 'dismissed']));
      return NextResponse.json({
        success: true,
        message: 'Permanently cleared resolved/dismissed reports from Recycle Bin.',
      });
    }

    if (action === 'restoreReport') {
      if (!reportId) return NextResponse.json({ error: 'reportId is required.' }, { status: 400 });
      await db
        .update(reports)
        .set({ status: 'pending', handledBy: null })
        .where(eq(reports.id, reportId));
      return NextResponse.json({ success: true, message: 'Report restored to pending moderation queue.' });
    }

    if (action === 'deleteReport') {
      if (!reportId) return NextResponse.json({ error: 'reportId is required.' }, { status: 400 });
      await db.delete(reports).where(eq(reports.id, reportId));
      return NextResponse.json({ success: true, message: 'Report permanently deleted.' });
    }

    if (action === 'emptyBin') {
      const deletedList = await db
        .select({ id: albums.id })
        .from(albums)
        .where(isNotNull(albums.deletedAt));

      for (const a of deletedList) {
        const files = await collectAlbumFiles(a.id);
        await db.delete(albums).where(eq(albums.id, a.id));
        await removeFiles(files);
      }

      invalidateCachePrefix('albums:');
      invalidateCachePrefix('reels:');
      invalidateCachePrefix('uploads-acl:');
      invalidateCachePrefix('recommended:');
      invalidateCachePrefix('connected:');

      return NextResponse.json({
        success: true,
        message: `Permanently emptied ${deletedList.length} album(s) from the Recycle Bin.`,
      });
    }

    if (!albumId) {
      return NextResponse.json({ error: 'albumId is required.' }, { status: 400 });
    }

    const existing = (await db.select().from(albums).where(eq(albums.id, albumId)).limit(1))[0];
    if (!existing) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }

    switch (action) {
      case 'restore': {
        const now = new Date();
        await db
          .update(albums)
          .set({ deletedAt: null, deletedBy: null, autoDeleteAt: null, updatedAt: now })
          .where(eq(albums.id, albumId));
        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: albumId,
          entityType: 'album',
          moderatorId: user.userId,
          action: 'restore',
          reason: 'Restored from Recycle Bin by Administrator.',
          createdAt: now,
        });
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        invalidateCachePrefix('connected:');
        return NextResponse.json({ success: true, message: `Restored "${existing.title}" from Recycle Bin.` });
      }

      case 'softDelete': {
        const now = new Date();
        await db
          .update(albums)
          .set({ deletedAt: now, deletedBy: user.userId, updatedAt: now })
          .where(eq(albums.id, albumId));
        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: albumId,
          entityType: 'album',
          moderatorId: user.userId,
          action: 'delete',
          reason: 'Moved to Recycle Bin by Administrator.',
          createdAt: now,
        });
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        invalidateCachePrefix('connected:');
        return NextResponse.json({ success: true, message: `Moved "${existing.title}" to Recycle Bin.` });
      }

      case 'permanentDelete': {
        const files = await collectAlbumFiles(albumId);
        await db.delete(albums).where(eq(albums.id, albumId));
        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: albumId,
          entityType: 'album',
          moderatorId: user.userId,
          action: 'delete',
          reason: 'Permanently deleted by Administrator.',
          createdAt: new Date(),
        });
        await removeFiles(files);
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        invalidateCachePrefix('connected:');
        return NextResponse.json({ success: true, message: `Permanently deleted "${existing.title}".` });
      }

      default:
        return NextResponse.json({ error: 'Invalid admin album action.' }, { status: 400 });
    }
  } catch (error) {
    console.error('Admin albums POST error:', error);
    return NextResponse.json({ error: 'Failed to execute album action.' }, { status: 500 });
  }
}

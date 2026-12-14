import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { reports, albums, posts, albumItems, moderationLogs, mediaAssets, users } from '@/db/schema';
import { eq, desc, and, or, inArray, lte, count } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin, getClientIp } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { invalidateCachePrefix } from '@/lib/cache';
import { UPLOAD_DIR } from '@/lib/storage';
import {
  computeImageDHash,
  computeVideoKeyframeHashes,
  registerBlockedFingerprint,
} from '@/lib/fingerprint';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const VALID_REPORT_CATEGORIES = [
  'underage',
  'non_consensual',
  'spam',
  'marketing',
  'other',
] as const;

export type ReportCategory = (typeof VALID_REPORT_CATEGORIES)[number];

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const body = await request.json();
    const { entityId, entityType = 'album', category, reason } = body;

    if (!entityId || !category || !VALID_REPORT_CATEGORIES.includes(category)) {
      return NextResponse.json(
        {
          error:
            'Invalid report submission. A valid target entity and category (underage, non_consensual, spam, marketing, other) are required.',
        },
        { status: 400 }
      );
    }

    const currentUser = await getCurrentUser();
    const clientIp = getClientIp(request);

    // Prevent duplicate pending reports from the same user or IP for the same entity
    const duplicateCheck = await db
      .select({ id: reports.id })
      .from(reports)
      .where(
        and(
          eq(reports.entityId, entityId),
          eq(reports.status, 'pending'),
          currentUser
            ? or(eq(reports.reporterId, currentUser.userId), eq(reports.reporterIp, clientIp))
            : eq(reports.reporterIp, clientIp)
        )
      )
      .limit(1);

    if (duplicateCheck.length > 0) {
      return NextResponse.json(
        { error: 'You have already reported this item. Our moderation team is reviewing it.' },
        { status: 409 }
      );
    }

    // Map category to triage severity
    let severity: 'low' | 'medium' | 'high' | 'critical' = 'medium';
    if (category === 'underage') {
      severity = 'critical';
    } else if (category === 'non_consensual') {
      severity = 'high';
    }

    const finalReason = reason && typeof reason === 'string' && reason.trim()
      ? reason.trim().slice(0, 1000)
      : `Reported under category: ${category}`;

    const reportId = crypto.randomUUID();
    const now = new Date();

    await db.insert(reports).values({
      id: reportId,
      entityId,
      entityType: entityType as 'album' | 'post',
      category,
      reason: finalReason,
      severity,
      status: 'pending',
      reporterId: currentUser?.userId || null,
      reporterIp: clientIp,
      createdAt: now,
    });

    return NextResponse.json({
      success: true,
      message:
        'Report successfully submitted to our moderation team. Critical violations are prioritized immediately.',
    });
  } catch (error) {
    console.error('Submit community report error:', error);
    return NextResponse.json({ error: 'Failed to submit report.' }, { status: 500 });
  }
}

let lastReportsPruneAt = 0;

export async function GET(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const currentUser = await getCurrentUser();

    if (!currentUser || !canModerate(currentUser)) {
      return NextResponse.json(
        { error: 'Access restricted to moderators and administrators.' },
        { status: 403 }
      );
    }

    // Auto-delete resolved & dismissed reports older than 30 days (throttled hourly)
    if (Date.now() - lastReportsPruneAt > 60 * 60 * 1000) {
      lastReportsPruneAt = Date.now();
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await db
        .delete(reports)
        .where(
          and(
            inArray(reports.status, ['resolved', 'dismissed']),
            lte(reports.createdAt, cutoff)
          )
        )
        .catch(() => {});
    }

    const { searchParams } = new URL(request.url);
    const filterStatus = searchParams.get('status'); // 'pending' | 'resolved' | 'dismissed'
    const isAdminUser = isAdmin(currentUser);

    let query = db.select().from(reports).$dynamic();
    if (!isAdminUser) {
      // Moderators only see pending reports (resolved/dismissed are hidden from general mod view)
      query = query.where(eq(reports.status, 'pending'));
    } else if (filterStatus && ['pending', 'resolved', 'dismissed'].includes(filterStatus)) {
      query = query.where(eq(reports.status, filterStatus as 'pending' | 'resolved' | 'dismissed'));
    }

    const reportList = await query.orderBy(desc(reports.createdAt)).limit(200);

    // Group multiple reports on the same (entityId, status) so an album reported N times shows once with reportCount: N
    const groupedMap = new Map<string, (typeof reportList)[number] & { reportCount: number }>();
    for (const rep of reportList) {
      const groupKey = `${rep.entityId}:${rep.status}`;
      const existing = groupedMap.get(groupKey);
      if (existing) {
        existing.reportCount += 1;
      } else {
        groupedMap.set(groupKey, { ...rep, reportCount: 1 });
      }
    }
    const deduplicatedList = Array.from(groupedMap.values());

    const albumEntityIds = Array.from(
      new Set(deduplicatedList.filter((r) => r.entityType === 'album').map((r) => r.entityId))
    );

    const albumRowMap = new Map<
      string,
      {
        id: string;
        title: string;
        slug: string;
        type: string;
        status: string;
        visibility: string;
        pinHash: string | null;
        userId: string;
        viewCount: number;
        authorUsername: string | null;
      }
    >();
    const visibleAlbumIds: string[] = [];

    if (albumEntityIds.length > 0) {
      const matchedAlbums = await db
        .select({
          id: albums.id,
          title: albums.title,
          slug: albums.slug,
          type: albums.type,
          status: albums.status,
          visibility: albums.visibility,
          pinHash: albums.pinHash,
          userId: albums.userId,
          viewCount: albums.viewCount,
          authorUsername: users.username,
        })
        .from(albums)
        .leftJoin(users, eq(albums.userId, users.id))
        .where(inArray(albums.id, albumEntityIds));

      for (const found of matchedAlbums) {
        albumRowMap.set(found.id, found);
        if (isAdminUser || (found.visibility === 'public' && !found.pinHash)) {
          visibleAlbumIds.push(found.id);
        }
      }
    }

    const mediaCountMap = new Map<string, number>();
    const mediaListMap = new Map<
      string,
      Array<{ id: string; mediaType: string; filePath: string; posterPath: string | null }>
    >();

    if (visibleAlbumIds.length > 0) {
      const [mediaCountRows, albumMediaRows] = await Promise.all([
        db
          .select({
            albumId: mediaAssets.albumId,
            count: count(mediaAssets.id),
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.albumId, visibleAlbumIds))
          .groupBy(mediaAssets.albumId),
        db
          .select({
            id: mediaAssets.id,
            albumId: mediaAssets.albumId,
            mediaType: mediaAssets.mediaType,
            filePath: mediaAssets.filePath,
            posterPath: mediaAssets.posterPath,
          })
          .from(mediaAssets)
          .where(inArray(mediaAssets.albumId, visibleAlbumIds)),
      ]);

      for (const row of mediaCountRows) {
        if (row.albumId) mediaCountMap.set(row.albumId, Number(row.count) || 0);
      }

      for (const m of albumMediaRows) {
        if (!m.albumId) continue;
        const list = mediaListMap.get(m.albumId) || [];
        if (list.length < 20) {
          list.push({
            id: m.id,
            mediaType: m.mediaType,
            filePath: m.filePath,
            posterPath: m.posterPath,
          });
          mediaListMap.set(m.albumId, list);
        }
      }
    }

    const enrichedReports = deduplicatedList
      .map((rep) => {
        let albumInfo: {
          id: string;
          title: string;
          slug: string;
          type: string;
          status: string;
          visibility: string;
          pinHash: string | null;
          userId: string;
          viewCount: number;
          authorUsername: string;
          mediaCount: number;
          media: Array<{ id: string; mediaType: string; filePath: string; posterPath: string | null }>;
        } | null = null;

        if (rep.entityType === 'album') {
          const found = albumRowMap.get(rep.entityId);
          if (found) {
            // Strictly hide private (unlisted) and PIN-protected albums from non-admin moderators
            if (!isAdminUser && (found.visibility !== 'public' || Boolean(found.pinHash))) {
              return null;
            }
            const albumMedia = mediaListMap.get(rep.entityId) || [];
            albumInfo = {
              ...found,
              pinHash: null,
              authorUsername: found.authorUsername || 'anonymous',
              mediaCount: mediaCountMap.get(rep.entityId) ?? albumMedia.length,
              media: albumMedia,
            };
          }
        }

        return {
          id: rep.id,
          entityId: rep.entityId,
          entityType: rep.entityType,
          category: rep.category,
          reason: rep.reason,
          severity: rep.severity,
          status: rep.status,
          reportCount: rep.reportCount,
          createdAt: rep.createdAt,
          album: albumInfo,
        };
      })
      .filter((r) => r !== null);

    return NextResponse.json({
      reports: enrichedReports,
    });
  } catch (error) {
    console.error('Fetch community reports error:', error);
    return NextResponse.json({ error: 'Failed to retrieve reports.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureDbInitialized();
    const currentUser = await getCurrentUser();

    if (!currentUser || !canModerate(currentUser)) {
      return NextResponse.json(
        { error: 'Access restricted to moderators and administrators.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { reportId, status, restrictAlbum, actionNotes } = body;

    if (!reportId || !['pending', 'resolved', 'dismissed'].includes(status)) {
      return NextResponse.json(
        { error: 'reportId and valid status (pending, resolved, dismissed) are required.' },
        { status: 400 }
      );
    }

    const existingList = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
    if (existingList.length === 0) {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 });
    }

    const report = existingList[0];
    const now = new Date();

    if (restrictAlbum && report.entityType === 'album') {
      const [targetAlbum] = await db
        .select({ visibility: albums.visibility, pinHash: albums.pinHash })
        .from(albums)
        .where(eq(albums.id, report.entityId))
        .limit(1);
      if (targetAlbum && (targetAlbum.visibility !== 'public' || Boolean(targetAlbum.pinHash)) && !isAdmin(currentUser)) {
        return NextResponse.json(
          { error: 'Only administrators can restrict private or PIN-protected albums.' },
          { status: 403 }
        );
      }
    }

    await db
      .update(reports)
      .set({
        status: status as 'pending' | 'resolved' | 'dismissed',
        handledBy: currentUser.userId,
      })
      .where(
        status === 'pending'
          ? eq(reports.id, reportId)
          : and(eq(reports.entityId, report.entityId), eq(reports.status, 'pending'))
      );

    // Optional 1-click album freeze upon report resolution
    if (restrictAlbum && report.entityType === 'album') {
      // Auto-register takedown fingerprints for severe policy violations (non_consensual / underage)
      if (report.category === 'non_consensual' || report.category === 'underage') {
        const blockCat = report.category === 'underage' ? 'csam_illegal' : 'non_consensual';
        const targetAssets = await db.select().from(mediaAssets).where(eq(mediaAssets.albumId, report.entityId));
        for (const asset of targetAssets) {
          let pHash: string | null = null;
          if (asset.sourceType === 'upload') {
            const diskPath = path.join(UPLOAD_DIR, path.basename(asset.filePath));
            if (fs.existsSync(diskPath)) {
              if (asset.mediaType === 'image') {
                const buf = await fs.promises.readFile(diskPath).catch(() => null);
                if (buf) pHash = await computeImageDHash(buf);
              } else if (asset.mediaType === 'video') {
                pHash = await computeVideoKeyframeHashes(diskPath);
              }
            }
          }
          await registerBlockedFingerprint({
            sha256: asset.fileHash,
            perceptualHash: pHash,
            externalUrl: asset.sourceType !== 'upload' ? asset.filePath : null,
            mediaType: asset.sourceType === 'upload' ? asset.mediaType : 'external',
            category: blockCat,
            reason: `Report Enforcement (${report.category})`,
            sourceReportId: report.id,
            blockedBy: currentUser.userId,
          });
        }
      }

      await db
        .update(albums)
        .set({ status: 'restricted', updatedAt: now })
        .where(eq(albums.id, report.entityId));
      const items = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, report.entityId));
      const postIds = items.map((i) => i.postId);
      if (postIds.length > 0) {
        await db.update(posts).set({ status: 'restricted', updatedAt: now }).where(inArray(posts.id, postIds));
      }
      invalidateCachePrefix('albums:');
      invalidateCachePrefix('reels:');
      invalidateCachePrefix('uploads-acl:');
      invalidateCachePrefix('recommended:');
      invalidateCachePrefix('connected:');

      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: report.entityId,
        entityType: 'album',
        moderatorId: currentUser.userId,
        action: 'restrict',
        reason: `Community Report Enforcement (${report.category}): ${actionNotes || report.reason}`,
        createdAt: now,
      });
    } else if (status !== 'pending') {
      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: report.entityId,
        entityType: report.entityType,
        moderatorId: currentUser.userId,
        action: status === 'resolved' ? 'approve' : 'reject',
        reason: `Report ${status} (${report.category}): ${actionNotes || report.reason}`,
        createdAt: now,
      });
    }

    return NextResponse.json({
      success: true,
      message: `Report status marked as ${status}.`,
    });
  } catch (error) {
    console.error('Update report error:', error);
    return NextResponse.json({ error: 'Failed to update report status.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureDbInitialized();
    const currentUser = await getCurrentUser();

    if (!currentUser || !isAdmin(currentUser)) {
      return NextResponse.json(
        { error: 'Only administrators can permanently delete reports.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const reportId = searchParams.get('id');

    if (!reportId) {
      return NextResponse.json({ error: 'Report ID is required.' }, { status: 400 });
    }

    await db.delete(reports).where(eq(reports.id, reportId));
    await db.insert(moderationLogs).values({
      id: crypto.randomUUID(),
      entityId: reportId,
      entityType: 'album',
      moderatorId: currentUser.userId,
      action: 'delete',
      reason: `Report ${reportId} deleted by admin.`,
      createdAt: new Date(),
    });

    return NextResponse.json({
      success: true,
      message: 'Report deleted successfully.',
    });
  } catch (error) {
    console.error('Delete report error:', error);
    return NextResponse.json({ error: 'Failed to delete report.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { deleteUploadedFile, saveUploadedStream, UPLOAD_DIR } from '@/lib/storage';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cookies } from 'next/headers';
import { getCurrentUser, canModerate, getClientIp } from '@/lib/auth';
import { getSiteSettings } from '@/lib/site-settings';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { MAX_ANONYMOUS_ALBUM_SIZE } from '@/lib/storage';
import {
  buildBlockedWarningMessage,
  checkPerceptualHashBlocked,
  checkSha256Blocked,
  computeImageDHash,
  computeVideoKeyframeHashes,
  recordUploadStrike,
} from '@/lib/fingerprint';

const UPLOAD_SESSION_COOKIE = 'media_upload_session';

export async function POST(request: Request) {
  try {
    const contentLengthHeader = request.headers.get('content-length');
    const contentLength = Number(contentLengthHeader || 0);
    if (!request.body || !Number.isSafeInteger(contentLength) || contentLength <= 0) {
      return NextResponse.json({ error: 'Upload must include a file body and a valid Content-Length header.' }, { status: 411 });
    }
    if (contentLength > 210 * 1024 * 1024) {
      return NextResponse.json({ error: 'Upload request exceeds the 200 MB file limit.' }, { status: 413 });
    }
    const rateCheck = checkRateLimit(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const isAvatarUpload = searchParams.get('purpose') === 'avatar' && !!user;
    if (!isAvatarUpload && !canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json(
          { error: 'Uploads are currently paused by the site administrator.' },
          { status: 403 }
        );
      }
    }

    const cookieStore = await cookies();
    let uploadSession = user ? null : cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
    const isNewUploadSession = !user && !uploadSession;
    if (isNewUploadSession) uploadSession = crypto.randomBytes(32).toString('hex');

    const albumTitle = searchParams.get('albumTitle') || undefined;
    const rawIndex = searchParams.get('index');
    const index = rawIndex !== null ? parseInt(rawIndex, 10) : undefined;
    const declaredMime = request.headers.get('content-type')?.split(';')[0].trim() || '';
    if (isAvatarUpload && !declaredMime.startsWith('image/')) {
      return NextResponse.json({ error: 'Avatar uploads must be an image.' }, { status: 400 });
    }
    const encodedName = request.headers.get('x-upload-name') || '';
    let originalName = 'upload';
    try { originalName = decodeURIComponent(encodedName) || originalName; } catch { /* keep fallback */ }

    if (!user && uploadSession) {
      const sessionHash = crypto.createHash('sha256').update(uploadSession).digest('hex');
      const currentTotal = await db.select({
        bytes: sql<number>`coalesce(sum(${mediaAssets.fileSize}), 0)`,
      }).from(mediaAssets).where(and(
        eq(mediaAssets.uploadSessionHash, sessionHash),
        isNull(mediaAssets.albumId),
        isNull(mediaAssets.postId),
      ));
      if (Number(currentTotal[0]?.bytes || 0) + contentLength > MAX_ANONYMOUS_ALBUM_SIZE) {
        return NextResponse.json({ error: 'Anonymous uploads are limited to 500 MB per album.' }, { status: 413 });
      }
    }

    // Save with automatic sequential renaming if albumTitle is passed
    const saved = await saveUploadedStream(request.body, originalName, declaredMime, contentLength, albumTitle, index);
    const sessionHash = uploadSession ? crypto.createHash('sha256').update(uploadSession).digest('hex') : null;

    // Layer 1 & Layer 2 Takedown Content Fingerprint Check
    const shaHit = await checkSha256Blocked(saved.fileHash);
    if (shaHit.matched) {
      await deleteUploadedFile(saved.filePath);
      if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
      await recordUploadStrike({
        userId: user?.userId ?? null,
        ipAddress: getClientIp(request),
        fingerprintId: shaHit.fingerprintId,
        category: shaHit.category || 'other',
        actionTaken: 'upload_sha256_blocked',
      });
      return NextResponse.json(
        {
          blocked: true,
          category: shaHit.category,
          error: buildBlockedWarningMessage(shaHit.category),
        },
        { status: 451 }
      );
    }

    const diskPath = path.join(UPLOAD_DIR, path.basename(saved.filePath));
    let candidatePHash: string | null = null;
    if (saved.mediaType === 'image' && fs.existsSync(diskPath)) {
      const buf = await fs.promises.readFile(diskPath).catch(() => null);
      if (buf) candidatePHash = await computeImageDHash(buf);
    } else if (saved.mediaType === 'video' && fs.existsSync(diskPath)) {
      candidatePHash = await computeVideoKeyframeHashes(diskPath);
    }
    if (candidatePHash) {
      const pHit = await checkPerceptualHashBlocked(candidatePHash, saved.mediaType);
      if (pHit.matched && pHit.confidence === 'high') {
        await deleteUploadedFile(saved.filePath);
        if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
        await recordUploadStrike({
          userId: user?.userId ?? null,
          ipAddress: getClientIp(request),
          fingerprintId: pHit.fingerprintId,
          category: pHit.category || 'other',
          actionTaken: 'upload_perceptual_blocked',
        });
        return NextResponse.json(
          {
            blocked: true,
            category: pHit.category,
            error: buildBlockedWarningMessage(pHit.category),
          },
          { status: 451 }
        );
      }
    }

    // Deduplicate identical files within the current unattached upload batch
    const duplicateExisting = (
      await db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.fileHash, saved.fileHash),
            isNull(mediaAssets.albumId),
            isNull(mediaAssets.postId),
            user ? eq(mediaAssets.uploaderId, user.userId) : sessionHash ? eq(mediaAssets.uploadSessionHash, sessionHash) : undefined
          )
        )
        .limit(1)
    )[0];

    if (duplicateExisting) {
      await deleteUploadedFile(saved.filePath);
      if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
      return NextResponse.json({
        success: true,
        duplicateSkipped: true,
        asset: {
          id: duplicateExisting.id,
          filePath: duplicateExisting.filePath,
          posterPath: duplicateExisting.posterPath,
          originalName: duplicateExisting.originalName,
          formattedName: duplicateExisting.formattedName,
          mimeType: duplicateExisting.mimeType,
          fileSize: duplicateExisting.fileSize,
          mediaType: duplicateExisting.mediaType,
          exifStripped: Boolean(duplicateExisting.exifStripped),
        },
      });
    }

    const assetId = crypto.randomUUID();

    try {
      await db.insert(mediaAssets).values({
        id: assetId,
        mediaType: saved.mediaType,
        filePath: saved.filePath,
        posterPath: saved.posterPath,
        originalName: saved.originalName,
        formattedName: saved.formattedName,
        mimeType: saved.mimeType,
        fileSize: saved.fileSize,
        fileHash: saved.fileHash,
        uploaderId: user?.userId ?? null,
        uploadSessionHash: sessionHash,
        exifStripped: saved.exifStripped ? 1 : 0,
        createdAt: new Date(),
      });
    } catch (error) {
      await deleteUploadedFile(saved.filePath);
      if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
      throw error;
    }

    const response = NextResponse.json({
      success: true,
      asset: {
        id: assetId,
        filePath: saved.filePath,
        posterPath: saved.posterPath,
        originalName: saved.originalName,
        formattedName: saved.formattedName,
        mimeType: saved.mimeType,
        fileSize: saved.fileSize,
        mediaType: saved.mediaType,
        exifStripped: saved.exifStripped,
      },
    });
    if (isNewUploadSession && uploadSession) {
      response.cookies.set(UPLOAD_SESSION_COOKIE, uploadSession, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24,
      });
    }
    return response;
  } catch (error: unknown) {
    const err = error as Error;
    console.error('Upload failed:', err);
    const isSizeError = err.message?.includes('exceeds maximum allowed size');
    return NextResponse.json(
      { error: err.message || 'File upload failed.' },
      { status: isSizeError ? 413 : 400 }
    );
  }
}

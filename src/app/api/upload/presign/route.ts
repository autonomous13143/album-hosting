import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { canModerate, getClientIp, getCurrentUser } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getSiteSettings } from '@/lib/site-settings';
import { getActiveChunkStagingStats, MAX_ANONYMOUS_ALBUM_SIZE, validateFile } from '@/lib/storage';
import { createPresignedUploadUrl, isR2Enabled } from '@/lib/r2';
import { buildBlockedWarningMessage, checkSha256Blocked, recordUploadStrike } from '@/lib/fingerprint';

const PRESIGN_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
};

const UPLOAD_SESSION_COOKIE = 'media_upload_session';

export async function POST(request: Request) {
  try {
    const rate = await checkRateLimitAsync(request, 'upload');
    if (!rate.success) return createRateLimitResponse(rate);

    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json({ error: 'Uploads are currently paused by the site administrator.' }, { status: 403 });
      }
    }

    const body = await request.json();
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
    const fileSize = Number(body.fileSize || 0);
    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';

    const validation = validateFile(mimeType, fileSize);
    if (!validation.valid) {
      const isSizeError = validation.error?.includes('exceeds maximum allowed size');
      return NextResponse.json(
        { error: validation.error || 'Invalid file.' },
        { status: isSizeError ? 413 : 400 }
      );
    }

    if (!user) {
      const cookieStore = await cookies();
      const uploadSession = cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
      if (uploadSession) {
        const sessionHash = crypto.createHash('sha256').update(uploadSession).digest('hex');
        const currentTotal = await db
          .select({
            bytes: sql<number>`coalesce(sum(${mediaAssets.fileSize}), 0)`,
          })
          .from(mediaAssets)
          .where(
            and(
              eq(mediaAssets.uploadSessionHash, sessionHash),
              isNull(mediaAssets.albumId),
              isNull(mediaAssets.postId)
            )
          );
        const staging = await getActiveChunkStagingStats(sessionHash);
        if (Number(currentTotal[0]?.bytes || 0) + staging.totalBytes + fileSize > MAX_ANONYMOUS_ALBUM_SIZE) {
          return NextResponse.json(
            { error: 'Anonymous uploads are limited to 500 MB per album.' },
            { status: 413 }
          );
        }
      }
    }

    if (sha256 && /^[a-f0-9]{64}$/.test(sha256)) {
      const hit = await checkSha256Blocked(sha256);
      if (hit.matched) {
        await recordUploadStrike({
          userId: user?.userId ?? null,
          ipAddress: getClientIp(request),
          fingerprintId: hit.fingerprintId,
          category: hit.category || 'other',
          actionTaken: 'presign_sha256_blocked',
        });
        return NextResponse.json(
          { blocked: true, category: hit.category, error: buildBlockedWarningMessage(hit.category) },
          { status: 451 }
        );
      }
    }

    if (!isR2Enabled()) {
      return NextResponse.json({ mode: 'direct' });
    }

    const ext = PRESIGN_EXT_BY_MIME[mimeType];
    if (!ext) {
      return NextResponse.json({ error: 'Unsupported MIME type for direct upload.' }, { status: 400 });
    }
    const objectKey = `media/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}${ext}`;
    const presigned = await createPresignedUploadUrl(objectKey, mimeType, fileSize);

    return NextResponse.json({
      mode: 'r2',
      uploadUrl: presigned.uploadUrl,
      objectKey: presigned.objectKey,
      publicUrl: presigned.publicUrl,
      mediaType: validation.mediaType,
    });
  } catch (error) {
    console.error('Presign error:', error);
    return NextResponse.json({ error: 'Failed to prepare upload.' }, { status: 500 });
  }
}

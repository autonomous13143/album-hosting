import { NextResponse } from 'next/server';
import crypto from 'crypto';
import path from 'path';
import { canModerate, getClientIp, getCurrentUser } from '@/lib/auth';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import { getSiteSettings } from '@/lib/site-settings';
import { validateFile } from '@/lib/storage';
import { createPresignedUploadUrl, isR2Enabled } from '@/lib/r2';
import { buildBlockedWarningMessage, checkSha256Blocked, recordUploadStrike } from '@/lib/fingerprint';

export async function POST(request: Request) {
  try {
    const rate = checkRateLimit(request, 'upload');
    if (!rate.success) return createRateLimitResponse(rate);

    const user = await getCurrentUser();
    if (!canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json({ error: 'Uploads are currently paused by the site administrator.' }, { status: 403 });
      }
    }

    const body = await request.json();
    const fileName = typeof body.fileName === 'string' ? path.basename(body.fileName).slice(0, 200) : 'upload.bin';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
    const fileSize = Number(body.fileSize || 0);
    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';

    const validation = validateFile(mimeType, fileSize);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error || 'Invalid file.' }, { status: 400 });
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

    const ext = path.extname(fileName).toLowerCase() || (validation.mediaType === 'video' ? '.mp4' : '.jpg');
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

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { getClientIp, getCurrentUser } from '@/lib/auth';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import { deleteObjectFromR2, getR2PublicUrl } from '@/lib/r2';
import { buildBlockedWarningMessage, checkSha256Blocked, recordUploadStrike } from '@/lib/fingerprint';
import { validateFile } from '@/lib/storage';

const UPLOAD_SESSION_COOKIE = 'media_upload_session';

export async function POST(request: Request) {
  try {
    const rate = checkRateLimit(request, 'upload');
    if (!rate.success) return createRateLimitResponse(rate);

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const body = await request.json();

    const objectKey = typeof body.objectKey === 'string' ? body.objectKey.trim().replace(/^\/+/, '') : '';
    const originalName = typeof body.originalName === 'string' ? body.originalName.slice(0, 255) : 'upload';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
    const fileSize = Number(body.fileSize || 0);
    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';

    if (!objectKey || objectKey.includes('..')) {
      return NextResponse.json({ error: 'Invalid objectKey.' }, { status: 400 });
    }

    const validation = validateFile(mimeType, fileSize);
    if (!validation.valid || !validation.mediaType) {
      await deleteObjectFromR2(objectKey);
      return NextResponse.json({ error: validation.error || 'Invalid file.' }, { status: 400 });
    }

    if (sha256 && /^[a-f0-9]{64}$/.test(sha256)) {
      const hit = await checkSha256Blocked(sha256);
      if (hit.matched) {
        await deleteObjectFromR2(objectKey);
        await recordUploadStrike({
          userId: user?.userId ?? null,
          ipAddress: getClientIp(request),
          fingerprintId: hit.fingerprintId,
          category: hit.category || 'other',
          actionTaken: 'r2_complete_sha256_blocked',
        });
        return NextResponse.json(
          { blocked: true, category: hit.category, error: buildBlockedWarningMessage(hit.category) },
          { status: 451 }
        );
      }
    }

    const cookieStore = await cookies();
    let uploadSession = user ? null : cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
    const isNewUploadSession = !user && !uploadSession;
    if (isNewUploadSession) uploadSession = crypto.randomBytes(32).toString('hex');
    const sessionHash = uploadSession ? crypto.createHash('sha256').update(uploadSession).digest('hex') : null;

    const assetId = crypto.randomUUID();
    const publicUrl = getR2PublicUrl(objectKey);

    await db.insert(mediaAssets).values({
      id: assetId,
      mediaType: validation.mediaType,
      sourceType: 'upload',
      filePath: publicUrl,
      originalName,
      formattedName: originalName,
      mimeType,
      fileSize,
      fileHash: sha256 || null,
      uploaderId: user?.userId ?? null,
      uploadSessionHash: sessionHash,
      exifStripped: 1,
      createdAt: new Date(),
    });

    const res = NextResponse.json({
      success: true,
      asset: {
        id: assetId,
        filePath: publicUrl,
        mediaType: validation.mediaType,
        originalName,
        formattedName: originalName,
        fileSize,
      },
    });

    if (isNewUploadSession && uploadSession) {
      res.cookies.set(UPLOAD_SESSION_COOKIE, uploadSession, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24,
      });
    }
    return res;
  } catch (error) {
    console.error('R2 complete upload error:', error);
    return NextResponse.json({ error: 'Failed to finalize R2 upload.' }, { status: 500 });
  }
}

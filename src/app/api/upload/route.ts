import { NextResponse } from 'next/server';
import { deleteUploadedFile, saveUploadedStream } from '@/lib/storage';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';
import { cookies } from 'next/headers';
import { getCurrentUser } from '@/lib/auth';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { MAX_ANONYMOUS_ALBUM_SIZE } from '@/lib/storage';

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
    const cookieStore = await cookies();
    let uploadSession = user ? null : cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
    const isNewUploadSession = !user && !uploadSession;
    if (isNewUploadSession) uploadSession = crypto.randomBytes(32).toString('hex');

    const { searchParams } = new URL(request.url);
    const albumTitle = searchParams.get('albumTitle') || undefined;
    const rawIndex = searchParams.get('index');
    const index = rawIndex !== null ? parseInt(rawIndex, 10) : undefined;
    const declaredMime = request.headers.get('content-type')?.split(';')[0].trim() || '';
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
        uploaderId: user?.userId ?? null,
        uploadSessionHash: uploadSession ? crypto.createHash('sha256').update(uploadSession).digest('hex') : null,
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

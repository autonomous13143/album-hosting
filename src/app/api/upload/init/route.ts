import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { canModerate, getClientIp, getCurrentUser } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getSiteSettings } from '@/lib/site-settings';
import {
  CHUNK_SIZE,
  type ChunkSessionMeta,
  ensureUploadDirExists,
  getActiveChunkStagingStats,
  getChunkSessionDir,
  isValidUploadId,
  MAX_ACTIVE_CHUNK_SESSIONS_ANON,
  MAX_ANONYMOUS_ALBUM_SIZE,
  signUploadToken,
  validateFile,
  verifyUploadToken,
} from '@/lib/storage';
import {
  buildBlockedWarningMessage,
  checkSha256Blocked,
  recordUploadStrike,
} from '@/lib/fingerprint';

const UPLOAD_SESSION_COOKIE = 'media_upload_session';

async function writeMetaAtomic(metaPath: string, meta: ChunkSessionMeta): Promise<void> {
  const tmpPath = `${metaPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(meta), 'utf8');
  await fs.promises.rename(tmpPath, metaPath);
}

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json(
          { error: 'Uploads are currently paused by the site administrator.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json();
    const rawFileName = typeof body.fileName === 'string' ? body.fileName : 'upload';
    const fileName = path.basename(rawFileName).slice(0, 255) || 'upload';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
    const fileSize = Number(body.fileSize || 0);
    const fingerprint = typeof body.fingerprint === 'string' ? body.fingerprint.trim().slice(0, 200) : '';
    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';

    if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
      return NextResponse.json({ error: 'Invalid file size.' }, { status: 400 });
    }

    const validation = validateFile(mimeType, fileSize);
    if (!validation.valid || !validation.mediaType) {
      const isSizeError = validation.error?.includes('exceeds maximum allowed size');
      return NextResponse.json(
        { error: validation.error || 'Invalid file.' },
        { status: isSizeError ? 413 : 400 }
      );
    }

    if (sha256 && /^[a-f0-9]{64}$/.test(sha256)) {
      const hit = await checkSha256Blocked(sha256);
      if (hit.matched) {
        await recordUploadStrike({
          userId: user?.userId ?? null,
          ipAddress: getClientIp(request),
          fingerprintId: hit.fingerprintId,
          category: hit.category || 'other',
          actionTaken: 'chunk_init_sha256_blocked',
        });
        return NextResponse.json(
          {
            blocked: true,
            category: hit.category,
            error: buildBlockedWarningMessage(hit.category),
          },
          { status: 451 }
        );
      }
    }

    const cookieStore = await cookies();
    let uploadSession = user ? null : cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
    const isNewUploadSession = !user && !uploadSession;
    if (isNewUploadSession) {
      uploadSession = crypto.randomBytes(32).toString('hex');
    }
    const sessionHash = uploadSession
      ? crypto.createHash('sha256').update(uploadSession).digest('hex')
      : null;

    const ownerKey = user?.userId
      ? `user:${user.userId}`
      : `session:${sessionHash}`;

    const identitySeed = sha256 || fingerprint || `${fileName}:${fileSize}`;
    const uploadId = crypto
      .createHash('sha256')
      .update(`${ownerKey}|${identitySeed}|${fileName}|${fileSize}`)
      .digest('hex')
      .slice(0, 32);

    const totalChunks = Math.max(1, Math.ceil(fileSize / CHUNK_SIZE));
    ensureUploadDirExists();
    const sessionDir = getChunkSessionDir(uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    const sessionAlreadyExists = fs.existsSync(metaPath);

    if (!user && sessionHash) {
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
      const staging = await getActiveChunkStagingStats(sessionHash, uploadId);
      if (!sessionAlreadyExists && staging.sessionCount >= MAX_ACTIVE_CHUNK_SESSIONS_ANON) {
        return NextResponse.json(
          { error: 'Too many active chunked uploads in progress. Finish or remove existing items first.' },
          { status: 429 }
        );
      }
      if (Number(currentTotal[0]?.bytes || 0) + staging.totalBytes + fileSize > MAX_ANONYMOUS_ALBUM_SIZE) {
        return NextResponse.json(
          { error: 'Anonymous uploads are limited to 500 MB per album.' },
          { status: 413 }
        );
      }
    }

    await fs.promises.mkdir(sessionDir, { recursive: true });

    let meta: ChunkSessionMeta | null = null;
    if (sessionAlreadyExists) {
      try {
        const existingRaw = await fs.promises.readFile(metaPath, 'utf8');
        const parsed = JSON.parse(existingRaw) as ChunkSessionMeta;
        if (
          parsed.ownerKey === ownerKey &&
          parsed.fileSize === fileSize &&
          parsed.totalChunks === totalChunks &&
          parsed.chunkSize === CHUNK_SIZE
        ) {
          meta = {
            ...parsed,
            updatedAt: Date.now(),
          };
          await writeMetaAtomic(metaPath, meta);
        }
      } catch {
        meta = null;
      }
    }

    if (!meta) {
      // Remove stale part files if metadata did not match
      const existingFiles = await fs.promises.readdir(sessionDir).catch(() => []);
      for (const f of existingFiles) {
        if (f.endsWith('.part') || f.includes('.tmp')) {
          await fs.promises.unlink(path.join(sessionDir, f)).catch(() => {});
        }
      }
      const now = Date.now();
      meta = {
        uploadId,
        ownerKey,
        uploaderId: user?.userId ?? null,
        sessionHash,
        fileName,
        mimeType,
        mediaType: validation.mediaType,
        fileSize,
        chunkSize: CHUNK_SIZE,
        totalChunks,
        fingerprint,
        sha256: sha256 || null,
        createdAt: now,
        updatedAt: now,
      };
      await writeMetaAtomic(metaPath, meta);
    }

    // Scan already-uploaded valid .part files
    const uploadedChunks: number[] = [];
    for (let idx = 0; idx < totalChunks; idx++) {
      const partPath = path.join(sessionDir, `${idx}.part`);
      const expectedSize =
        idx === totalChunks - 1
          ? fileSize - idx * CHUNK_SIZE
          : CHUNK_SIZE;
      const stat = await fs.promises.stat(partPath).catch(() => null);
      if (stat && stat.isFile() && stat.size === expectedSize) {
        uploadedChunks.push(idx);
      }
    }

    const uploadToken = signUploadToken(uploadId, ownerKey);
    const response = NextResponse.json({
      uploadId,
      uploadToken,
      chunkSize: CHUNK_SIZE,
      uploadedChunks,
      totalChunks,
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
  } catch (error) {
    console.error('Chunk upload init error:', error);
    return NextResponse.json({ error: 'Failed to initialize chunked upload.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    const { searchParams } = new URL(request.url);
    const uploadId = searchParams.get('uploadId')?.trim() || '';
    if (!isValidUploadId(uploadId)) {
      return NextResponse.json({ error: 'Invalid uploadId.' }, { status: 400 });
    }

    const sessionDir = getChunkSessionDir(uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    if (!fs.existsSync(sessionDir)) {
      return NextResponse.json({ success: true });
    }

    let meta: ChunkSessionMeta | null = null;
    try {
      const raw = await fs.promises.readFile(metaPath, 'utf8');
      meta = JSON.parse(raw) as ChunkSessionMeta;
    } catch {
      meta = null;
    }

    if (meta) {
      const token = request.headers.get('x-upload-token')?.trim() || searchParams.get('uploadToken')?.trim() || '';
      const tokenValid = token ? verifyUploadToken(token, uploadId, meta.ownerKey) : false;

      let callerOwns = false;
      if (!tokenValid) {
        const user = await getCurrentUser();
        const cookieStore = await cookies();
        const uploadSession = cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
        const sessionHash = uploadSession
          ? crypto.createHash('sha256').update(uploadSession).digest('hex')
          : null;
        const callerKey = user?.userId
          ? `user:${user.userId}`
          : sessionHash
          ? `session:${sessionHash}`
          : null;
        callerOwns = Boolean(callerKey && callerKey === meta.ownerKey);
      }

      if (!tokenValid && !callerOwns) {
        return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
      }
    }

    await fs.promises.rm(sessionDir, { recursive: true, force: true });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Chunk upload delete error:', error);
    return NextResponse.json({ error: 'Failed to remove chunk staging session.' }, { status: 500 });
  }
}

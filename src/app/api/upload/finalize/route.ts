import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { and, eq, isNull } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { getClientIp } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import {
  type ChunkSessionMeta,
  deleteUploadedFile,
  getChunkSessionDir,
  isValidUploadId,
  saveFinalizedFileFromDisk,
  UPLOAD_DIR,
  verifyUploadToken,
} from '@/lib/storage';
import {
  buildBlockedWarningMessage,
  checkPerceptualHashBlocked,
  checkSha256Blocked,
  computeImageDHash,
  computeVideoKeyframeHashes,
  recordUploadStrike,
} from '@/lib/fingerprint';

async function assemblePartsToFile(sessionDir: string, totalChunks: number, outputPath: string): Promise<void> {
  const outHandle = await fs.promises.open(outputPath, 'w');
  try {
    for (let idx = 0; idx < totalChunks; idx++) {
      const partPath = path.join(sessionDir, `${idx}.part`);
      for await (const chunk of fs.createReadStream(partPath)) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await outHandle.write(buf, offset, buf.length - offset);
          if (bytesWritten <= 0) {
            throw new Error('Failed to write assembled chunk bytes to disk.');
          }
          offset += bytesWritten;
        }
      }
    }
  } catch (err) {
    await outHandle.close().catch(() => {});
    await fs.promises.unlink(outputPath).catch(() => {});
    throw err;
  }
  await outHandle.close();
}

export async function POST(request: Request) {
  let sessionDirToCleanOnFatal: string | null = null;
  let assembledTempPath: string | null = null;

  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const body = await request.json();
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
    const uploadToken = typeof body.uploadToken === 'string' ? body.uploadToken.trim() : '';
    const albumTitle = typeof body.albumTitle === 'string' && body.albumTitle.trim() ? body.albumTitle : undefined;
    const rawIndex = body.index;
    const index = typeof rawIndex === 'number' && Number.isInteger(rawIndex) ? rawIndex : undefined;

    if (!isValidUploadId(uploadId) || !uploadToken) {
      return NextResponse.json({ error: 'Invalid uploadId or uploadToken.' }, { status: 400 });
    }

    const sessionDir = getChunkSessionDir(uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    let meta: ChunkSessionMeta;
    try {
      const rawMeta = await fs.promises.readFile(metaPath, 'utf8');
      meta = JSON.parse(rawMeta) as ChunkSessionMeta;
    } catch {
      return NextResponse.json({ error: 'Upload session not found or expired.' }, { status: 404 });
    }

    if (!verifyUploadToken(uploadToken, uploadId, meta.ownerKey)) {
      return NextResponse.json({ error: 'Invalid upload token.' }, { status: 401 });
    }

    // Verify all parts exist and total byte size matches
    let totalSize = 0;
    for (let idx = 0; idx < meta.totalChunks; idx++) {
      const partPath = path.join(sessionDir, `${idx}.part`);
      const stat = await fs.promises.stat(partPath).catch(() => null);
      if (!stat || !stat.isFile()) {
        return NextResponse.json(
          { error: `Missing chunk ${idx} of ${meta.totalChunks}.` },
          { status: 400 }
        );
      }
      totalSize += stat.size;
    }

    if (totalSize !== meta.fileSize) {
      return NextResponse.json(
        { error: 'Assembled chunk size does not match expected file size.' },
        { status: 400 }
      );
    }

    assembledTempPath = path.join(sessionDir, `assembled.${crypto.randomBytes(4).toString('hex')}.tmp`);
    await assemblePartsToFile(sessionDir, meta.totalChunks, assembledTempPath);

    sessionDirToCleanOnFatal = sessionDir;
    const saved = await saveFinalizedFileFromDisk(
      assembledTempPath,
      meta.fileName,
      meta.mimeType,
      meta.fileSize,
      albumTitle,
      index
    );
    await fs.promises.unlink(assembledTempPath).catch(() => {});
    assembledTempPath = null;

    // Layer 1 SHA-256 fingerprint check
    const shaHit = await checkSha256Blocked(saved.fileHash);
    if (shaHit.matched) {
      await deleteUploadedFile(saved.filePath);
      if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
      await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
      await recordUploadStrike({
        userId: meta.uploaderId,
        ipAddress: getClientIp(request),
        fingerprintId: shaHit.fingerprintId,
        category: shaHit.category || 'other',
        actionTaken: 'chunk_finalize_sha256_blocked',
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

    // Layer 2 Perceptual fingerprint check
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
        await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
        await recordUploadStrike({
          userId: meta.uploaderId,
          ipAddress: getClientIp(request),
          fingerprintId: pHit.fingerprintId,
          category: pHit.category || 'other',
          actionTaken: 'chunk_finalize_perceptual_blocked',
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
    const ownerCondition = meta.uploaderId
      ? eq(mediaAssets.uploaderId, meta.uploaderId)
      : meta.sessionHash
      ? eq(mediaAssets.uploadSessionHash, meta.sessionHash)
      : null;

    const duplicateExisting = ownerCondition
      ? (
          await db
            .select()
            .from(mediaAssets)
            .where(
              and(
                eq(mediaAssets.fileHash, saved.fileHash),
                isNull(mediaAssets.albumId),
                isNull(mediaAssets.postId),
                ownerCondition
              )
            )
            .limit(1)
        )[0]
      : undefined;

    if (duplicateExisting) {
      await deleteUploadedFile(saved.filePath);
      if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
      await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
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
        uploaderId: meta.uploaderId,
        uploadSessionHash: meta.sessionHash,
        exifStripped: saved.exifStripped ? 1 : 0,
        createdAt: new Date(),
      });
    } catch (err) {
      await deleteUploadedFile(saved.filePath);
      if (saved.posterPath) await deleteUploadedFile(saved.posterPath);
      throw err;
    }

    await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});

    return NextResponse.json({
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
  } catch (error: unknown) {
    if (assembledTempPath) {
      await fs.promises.unlink(assembledTempPath).catch(() => {});
    }
    const err = error as Error;
    const isValidationError =
      err.message?.includes('not a recognised') ||
      err.message?.includes('does not match') ||
      err.message?.includes('exceeds maximum allowed size');
    if (isValidationError && sessionDirToCleanOnFatal) {
      await fs.promises.rm(sessionDirToCleanOnFatal, { recursive: true, force: true }).catch(() => {});
    }
    console.error('Chunk upload finalize error:', err);
    const isSizeError = err.message?.includes('exceeds maximum allowed size');
    return NextResponse.json(
      { error: err.message || 'Failed to finalize chunked upload.' },
      { status: isSizeError ? 413 : isValidationError ? 400 : 500 }
    );
  }
}

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import {
  type ChunkSessionMeta,
  getChunkSessionDir,
  isValidUploadId,
  MAX_CHUNK_BODY_SIZE,
  verifyUploadToken,
} from '@/lib/storage';

export async function PUT(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload_chunk');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    const uploadId = request.headers.get('x-upload-id')?.trim() || '';
    const uploadToken = request.headers.get('x-upload-token')?.trim() || '';
    const rawChunkIndex = request.headers.get('x-chunk-index');
    const rawChunkTotal = request.headers.get('x-chunk-total');

    if (!isValidUploadId(uploadId)) {
      return NextResponse.json({ error: 'Invalid X-Upload-Id header.' }, { status: 400 });
    }

    const chunkIndex = Number(rawChunkIndex);
    const chunkTotal = Number(rawChunkTotal);
    if (
      rawChunkIndex === null ||
      rawChunkTotal === null ||
      !Number.isInteger(chunkIndex) ||
      !Number.isInteger(chunkTotal) ||
      chunkIndex < 0 ||
      chunkTotal < 1 ||
      chunkIndex >= chunkTotal
    ) {
      return NextResponse.json({ error: 'Invalid chunk index or total.' }, { status: 400 });
    }

    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader !== null && Number(contentLengthHeader) > MAX_CHUNK_BODY_SIZE) {
      return NextResponse.json({ error: 'Chunk exceeds maximum 2.5 MB size.' }, { status: 413 });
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

    if (chunkTotal !== meta.totalChunks || chunkIndex >= meta.totalChunks) {
      return NextResponse.json({ error: 'Chunk bounds do not match upload session.' }, { status: 400 });
    }

    const bodyBuffer = Buffer.from(await request.arrayBuffer());
    if (bodyBuffer.length === 0 || bodyBuffer.length > MAX_CHUNK_BODY_SIZE) {
      return NextResponse.json({ error: 'Chunk payload size is invalid.' }, { status: 413 });
    }

    const expectedSize =
      chunkIndex === meta.totalChunks - 1
        ? meta.fileSize - chunkIndex * meta.chunkSize
        : meta.chunkSize;

    if (bodyBuffer.length !== expectedSize) {
      return NextResponse.json(
        { error: `Chunk ${chunkIndex} size mismatch (expected ${expectedSize}, got ${bodyBuffer.length}).` },
        { status: 400 }
      );
    }

    const partPath = path.join(sessionDir, `${chunkIndex}.part`);
    const tmpPath = path.join(sessionDir, `${chunkIndex}.part.tmp.${crypto.randomBytes(4).toString('hex')}`);
    try {
      await fs.promises.writeFile(tmpPath, bodyBuffer);
      await fs.promises.rename(tmpPath, partPath);
    } catch (err) {
      await fs.promises.unlink(tmpPath).catch(() => {});
      throw err;
    }

    const now = new Date();
    await fs.promises.utimes(metaPath, now, now).catch(() => {});

    const dirEntries = await fs.promises.readdir(sessionDir).catch(() => []);
    let uploadedCount = 0;
    for (const name of dirEntries) {
      if (/^\d+\.part$/.test(name)) {
        uploadedCount++;
      }
    }

    return NextResponse.json({
      ok: true,
      chunkIndex,
      uploadedCount,
    });
  } catch (error) {
    console.error('Chunk upload error:', error);
    return NextResponse.json({ error: 'Failed to store upload chunk.' }, { status: 500 });
  }
}

import { Worker } from 'bullmq';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { eq, inArray } from 'drizzle-orm';
import { db, ensureDbInitialized } from '../db';
import { albums, albumItems, mediaAssets, moderationLogs, posts } from '../db/schema';
import { UPLOAD_DIR, deleteUploadedFile, purgeStaleChunkSessions } from '../lib/storage';
import { deleteObjectFromR2, getR2PublicUrl } from '../lib/r2';
import {
  checkPerceptualHashBlocked,
  checkSha256Blocked,
  computeImageDHash,
  computeVideoKeyframeHashes,
  recordUploadStrike,
} from '../lib/fingerprint';
import { invalidateCachePrefix } from '../lib/cache';
import { fetchImageEmbedding, upsertMediaEmbedding } from '../lib/embeddings';
import type { MediaJobPayload } from '../lib/queue';

const redisUrl = process.env.REDIS_URL?.trim();
if (!redisUrl) {
  console.error('REDIS_URL is required to run the media worker.');
  process.exit(1);
}

const worker = new Worker<MediaJobPayload>(
  'media-process',
  async (job) => {
    await ensureDbInitialized();

    if (job.data.type === 'purge-r2-keys') {
      for (const key of job.data.keys) {
        await deleteObjectFromR2(key);
        await deleteUploadedFile(key);
      }
      return;
    }

    if (job.data.type === 'verify-r2-asset') {
      const { assetId, objectKey, mediaType, userId, ipAddress } = job.data;
      const publicUrl = getR2PublicUrl(objectKey);
      let tempPath: string | null = null;
      try {
        const res = await fetch(publicUrl, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) return;
        const buf = Buffer.from(await res.arrayBuffer());
        const realSha256 = crypto.createHash('sha256').update(buf).digest('hex');

        const shaHit = await checkSha256Blocked(realSha256);
        let blockedMatch = shaHit.matched
          ? { fingerprintId: shaHit.fingerprintId, category: shaHit.category || 'other', action: 'r2_worker_sha256_blocked' }
          : null;

        if (!blockedMatch) {
          let pHash: string | null = null;
          if (mediaType === 'image') {
            pHash = await computeImageDHash(buf);
          } else {
            tempPath = path.join(os.tmpdir(), `r2-verify-${crypto.randomUUID()}.mp4`);
            await fs.promises.writeFile(tempPath, buf);
            pHash = await computeVideoKeyframeHashes(tempPath);
          }
          if (pHash) {
            const pHit = await checkPerceptualHashBlocked(pHash, mediaType);
            if (pHit.matched && pHit.confidence === 'high') {
              blockedMatch = {
                fingerprintId: pHit.fingerprintId,
                category: pHit.category || 'other',
                action: 'r2_worker_dhash_blocked',
              };
            }
          }
        }

        if (blockedMatch) {
          await deleteObjectFromR2(objectKey);
          await db.delete(mediaAssets).where(eq(mediaAssets.id, assetId));
          await recordUploadStrike({
            userId: userId ?? null,
            ipAddress: ipAddress ?? null,
            fingerprintId: blockedMatch.fingerprintId,
            category: blockedMatch.category,
            actionTaken: blockedMatch.action,
          });
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');
          return;
        }

        await db
          .update(mediaAssets)
          .set({ fileHash: realSha256 })
          .where(eq(mediaAssets.id, assetId));
      } finally {
        if (tempPath) {
          await fs.promises.unlink(tempPath).catch(() => {});
        }
      }
      return;
    }

    if (job.data.type === 'embed-album') {
      const { albumId } = job.data;
      const assets = await db.select().from(mediaAssets).where(eq(mediaAssets.albumId, albumId));
      for (const asset of assets) {
        const candidate = asset.posterPath || (asset.mediaType === 'image' ? asset.filePath : null);
        if (!candidate) continue;
        try {
          let buf: Buffer | null = null;
          let mimeType = 'image/jpeg';
          if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
            const res = await fetch(candidate, { signal: AbortSignal.timeout(10_000) });
            if (!res.ok) continue;
            buf = Buffer.from(await res.arrayBuffer());
            mimeType = res.headers.get('content-type') || 'image/jpeg';
          } else {
            const diskPath = path.join(UPLOAD_DIR, path.basename(candidate));
            if (!fs.existsSync(diskPath)) continue;
            buf = await fs.promises.readFile(diskPath);
          }
          const { embedding, model } = await fetchImageEmbedding(buf, mimeType, 'thumb.jpg');
          await upsertMediaEmbedding(asset.id, albumId, embedding, model);
        } catch {
          // Non-fatal: continue indexing remaining thumbnails in the album
        }
      }
      return;
    }

    if (job.data.type === 'scan-staging-album') {
      const { albumId } = job.data;
      const [album] = await db.select().from(albums).where(eq(albums.id, albumId)).limit(1);
      if (!album || album.deletedAt) return;

      const assets = await db.select().from(mediaAssets).where(eq(mediaAssets.albumId, albumId));
      for (const asset of assets) {
        if (asset.sourceType !== 'upload') continue;
        const diskPath = path.join(UPLOAD_DIR, path.basename(asset.filePath));
        if (!fs.existsSync(diskPath)) continue;

        let pHash: string | null = null;
        if (asset.mediaType === 'image') {
          const buf = await fs.promises.readFile(diskPath);
          pHash = await computeImageDHash(buf);
        } else if (asset.mediaType === 'video') {
          pHash = await computeVideoKeyframeHashes(diskPath);
        }
        if (!pHash) continue;

        const match = await checkPerceptualHashBlocked(pHash, asset.mediaType);
        if (match.matched && match.confidence === 'high') {
          const items = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, albumId));
          const postIds = items.map((i) => i.postId);

          await db.update(albums).set({ status: 'restricted', updatedAt: new Date() }).where(eq(albums.id, albumId));
          if (postIds.length > 0) {
            await db.update(posts).set({ status: 'restricted', updatedAt: new Date() }).where(inArray(posts.id, postIds));
          }
          await db.insert(moderationLogs).values({
            id: crypto.randomUUID(),
            entityId: albumId,
            entityType: 'album',
            moderatorId: album.userId,
            action: 'restrict',
            reason: `Auto-blocked by Layer 2 perceptual fingerprint (${match.category}, distance=${match.distance}).`,
            createdAt: new Date(),
          });
          await recordUploadStrike({
            userId: album.userId,
            ipAddress: album.ipAddress,
            fingerprintId: match.fingerprintId,
            category: match.category || 'other',
            actionTaken: 'staging_auto_restrict',
          });
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');
          invalidateCachePrefix('uploads-acl:');
          return;
        }

        if (match.matched && match.confidence === 'borderline') {
          await db.update(albums).set({ status: 'pending_review', updatedAt: new Date() }).where(eq(albums.id, albumId));
          invalidateCachePrefix('albums:');
          return;
        }
      }
    }
  },
  {
    connection: { url: redisUrl },
    concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
  }
);

worker.on('failed', (job, err) => {
  console.error(`[media-worker] job ${job?.id} failed:`, err);
});

void purgeStaleChunkSessions().catch((err) => {
  console.error('[media-worker] initial chunk purge failed:', err);
});

const chunkCleanupTimer = setInterval(() => {
  void purgeStaleChunkSessions().catch((err) => {
    console.error('[media-worker] periodic chunk purge failed:', err);
  });
}, 60 * 60 * 1000);
chunkCleanupTimer.unref?.();

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(chunkCleanupTimer);
  console.log(`[media-worker] received ${signal}, closing worker...`);
  try {
    await worker.close();
  } catch (err) {
    console.error('[media-worker] error closing worker:', err);
  }
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

console.log('[media-worker] listening for jobs...');

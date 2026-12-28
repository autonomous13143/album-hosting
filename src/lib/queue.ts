import { Queue } from 'bullmq';

export type MediaJobPayload =
  | { type: 'scan-staging-album'; albumId: string; userId?: string | null }
  | { type: 'embed-album'; albumId: string }
  | { type: 'purge-r2-keys'; keys: string[] }
  | {
      type: 'verify-r2-asset';
      assetId: string;
      objectKey: string;
      mediaType: 'image' | 'video';
      userId?: string | null;
      ipAddress?: string | null;
    };

let mediaQueue: Queue<MediaJobPayload> | null = null;

export function getMediaQueue(): Queue<MediaJobPayload> | null {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) return null;
  if (!mediaQueue) {
    mediaQueue = new Queue<MediaJobPayload>('media-process', {
      connection: { url: redisUrl },
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
  }
  return mediaQueue;
}

export async function enqueueMediaJob(payload: MediaJobPayload): Promise<void> {
  const q = getMediaQueue();
  if (!q) return;
  await q.add(payload.type, payload);
}

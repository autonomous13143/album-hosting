import Redis from 'ioredis';

const redisUrl = process.env.REDIS_URL?.trim();

let redisClient: Redis | null = null;

export function getRedis(): Redis | null {
  if (!redisUrl) return null;
  if (!redisClient) {
    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      lazyConnect: true,
    });
    redisClient.on('error', (err) => {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[Redis] connection warning:', err.message);
      }
    });
  }
  return redisClient;
}

export function isRedisEnabled(): boolean {
  return Boolean(redisUrl);
}

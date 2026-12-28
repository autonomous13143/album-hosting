import Redis from 'ioredis';

const redisUrl = process.env.REDIS_URL?.trim();

let redisClient: Redis | null = null;
let consecutiveErrors = 0;
let circuitOpenUntil = 0;
const CIRCUIT_ERROR_THRESHOLD = 5;
const CIRCUIT_COOLDOWN_MS = 15_000;

export function getRedis(): Redis | null {
  if (!redisUrl) return null;
  if (Date.now() < circuitOpenUntil) {
    return null;
  }
  if (!redisClient) {
    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 500,
      enableReadyCheck: true,
      lazyConnect: true,
    });
    redisClient.on('ready', () => {
      consecutiveErrors = 0;
      circuitOpenUntil = 0;
    });
    redisClient.on('error', (err) => {
      consecutiveErrors += 1;
      if (consecutiveErrors >= CIRCUIT_ERROR_THRESHOLD) {
        circuitOpenUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
      }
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

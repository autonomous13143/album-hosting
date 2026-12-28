import { and, eq } from 'drizzle-orm';
import { db, ensureDbInitialized, isPostgresDb, pgPool } from '@/db';
import { pinLockouts } from '@/db/schema';
import { getClientIp } from './auth';
import { getRedis } from './redis';

interface RateLimitRecord {
  timestamps: number[];
}

// In-memory sliding window store keyed by IP + prefix (bounded to prevent OOM under DDoS)
const MAX_TRACKED_KEYS = 50_000;
const rateLimitStore = new Map<string, RateLimitRecord>();

// Cleanup stale entries every 5 minutes to prevent memory leaks
if (typeof setInterval !== 'undefined') {
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of rateLimitStore.entries()) {
      record.timestamps = record.timestamps.filter((ts) => now - ts < 60_000);
      if (record.timestamps.length === 0) {
        rateLimitStore.delete(key);
      }
    }
  }, 5 * 60_000);
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
}

export type RateLimitType = 'api' | 'auth' | 'upload' | 'upload_chunk' | 'dmca' | 'chat' | 'media' | 'search_image';

const LIMITS: Record<RateLimitType, { max: number; windowMs: number }> = {
  api: { max: 300, windowMs: 60_000 },         // 300 requests/min accommodates heavy browsing & shared NAT IPs
  media: { max: 300, windowMs: 60_000 },       // 300 requests/min accommodates gallery grids & video Range chunks
  auth: { max: 15, windowMs: 60_000 },         // 15 requests/min for login/register (brute-force defense)
  upload: { max: 600, windowMs: 60_000 },      // 600 init/finalize/single-shot requests/min supports 200-file albums on fast links
  upload_chunk: { max: 1500, windowMs: 60_000 }, // 1500 chunk PUTs/min prevents 429 stalls on multi-video/200-file uploads
  dmca: { max: 25, windowMs: 60_000 },         // 25 statutory actions/min
  chat: { max: 40, windowMs: 60_000 },         // 40 messages/min
  search_image: { max: 15, windowMs: 60_000 }, // 15 visual searches/min (protects CPU ONNX embed-service)
};

// Known scraper user agents attempting headless bulk extraction
const DISALLOWED_SCRAPER_BOTS = [
  'scrapy',
  'aiohttp',
  'httpx',
  'python-urllib',
  'python-requests',
  'go-http-client',
  'headlesschrome',
  'phantomjs',
  'curl/',
  'wget/',
  'libwww-perl',
  'mechanize',
  'colly',
  'gallery-dl',
  'yt-dlp',
  'httrack',
  'puppeteer',
  'playwright',
  'selenium',
  'jdownloader',
  'aria2',
  'idm/',
];

const SEARCH_ENGINE_BOTS = [
  'googlebot',
  'googlebot-image',
  'googlebot-video',
  'bingbot',
  'bingpreview',
  'duckduckbot',
  'yandexbot',
  'applebot',
  'slurp',
];

export function isSearchEngineBot(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  return SEARCH_ENGINE_BOTS.some((bot) => ua.includes(bot));
}

const SEARCH_REFERER_HOSTS = [
  'bing.com',
  'duckduckgo.com',
  'yahoo.com',
  'ecosia.org',
  'startpage.com',
  'baidu.com',
];

/**
 * Blocks third-party hotlink embeds on full-resolution media while allowing
 * same-origin browsing, search engine previews, direct crawler hits, and thumbnails.
 */
export function isAllowedMediaReferer(request: Request, fileName: string, configuredSiteOrigin?: string | null): boolean {
  if (fileName.includes('_thumb.')) return true;

  // Block casual browser-extension rippers sending extension origins/referers
  const originHeader = (request.headers.get('origin') || '').toLowerCase();
  const rawRefHeader = (request.headers.get('referer') || '').toLowerCase();
  if (
    originHeader.startsWith('chrome-extension://') ||
    originHeader.startsWith('moz-extension://') ||
    rawRefHeader.startsWith('chrome-extension://') ||
    rawRefHeader.startsWith('moz-extension://')
  ) {
    return false;
  }

  const secFetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (secFetchSite === 'same-origin' || secFetchSite === 'none') return true;

  const referer = request.headers.get('referer');
  if (!referer) return true;

  try {
    const refHost = new URL(referer).hostname.toLowerCase();
    const requestHostHeader = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const requestHostname = requestHostHeader.replace(/:\d+$/, '');

    if (requestHostname && refHost === requestHostname) return true;

    if (configuredSiteOrigin) {
      const configuredHost = new URL(configuredSiteOrigin).hostname.toLowerCase();
      if (refHost === configuredHost) return true;
    }

    if (/(^|\.)google\.[a-z.]{2,6}$/.test(refHost) || /(^|\.)yandex\.[a-z.]{2,6}$/.test(refHost)) {
      return true;
    }
    if (SEARCH_REFERER_HOSTS.some((domain) => refHost === domain || refHost.endsWith(`.${domain}`))) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
  isBot?: boolean;
}

/**
 * High-performance sliding-window rate limiter & scraper shield.
 */
export function checkRateLimit(request: Request, type: RateLimitType = 'api'): RateLimitResult {
  const ip = getClientIp(request);
  const userAgent = (request.headers.get('user-agent') || '').toLowerCase();

  // Basic headless bot detection for scraping resistance on sensitive & public bulk endpoints
  const isAggressiveScraper =
    !isSearchEngineBot(userAgent) &&
    DISALLOWED_SCRAPER_BOTS.some((bot) => userAgent.includes(bot));
  if (isAggressiveScraper && (type === 'upload' || type === 'upload_chunk' || type === 'auth' || type === 'dmca' || type === 'api' || type === 'media' || type === 'search_image')) {
    return {
      success: false,
      limit: 0,
      remaining: 0,
      reset: Math.floor(Date.now() / 1000) + 3600,
      isBot: true,
    };
  }

  const { max, windowMs } = LIMITS[type];
  const now = Date.now();
  const key = `${type}:${ip}`;

  let record = rateLimitStore.get(key);
  if (!record) {
    if (rateLimitStore.size >= MAX_TRACKED_KEYS) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey) rateLimitStore.delete(oldestKey);
    }
    record = { timestamps: [] };
    rateLimitStore.set(key, record);
  }

  // Remove timestamps outside the sliding window
  record.timestamps = record.timestamps.filter((ts) => now - ts < windowMs);

  if (record.timestamps.length >= max) {
    const oldest = record.timestamps[0];
    const reset = Math.ceil((oldest + windowMs) / 1000);
    return {
      success: false,
      limit: max,
      remaining: 0,
      reset,
    };
  }

  record.timestamps.push(now);
  const remaining = Math.max(0, max - record.timestamps.length);
  const reset = Math.ceil((now + windowMs) / 1000);

  return {
    success: true,
    limit: max,
    remaining,
    reset,
  };
}

const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local pttl = redis.call('PTTL', KEYS[1])
if pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
  pttl = tonumber(ARGV[1])
end
return { count, pttl }
`;

/**
 * Distributed sliding/fixed-window rate limiter backed by Redis atomic Lua script
 * with automatic fallback to in-memory sliding window when Redis is disabled/unavailable.
 */
export async function checkRateLimitAsync(
  request: Request,
  type: RateLimitType = 'api'
): Promise<RateLimitResult> {
  const ip = getClientIp(request);
  const userAgent = (request.headers.get('user-agent') || '').toLowerCase();

  const isAggressiveScraper =
    !isSearchEngineBot(userAgent) &&
    DISALLOWED_SCRAPER_BOTS.some((bot) => userAgent.includes(bot));
  if (isAggressiveScraper && (type === 'upload' || type === 'upload_chunk' || type === 'auth' || type === 'dmca' || type === 'api' || type === 'media' || type === 'search_image')) {
    return {
      success: false,
      limit: 0,
      remaining: 0,
      reset: Math.floor(Date.now() / 1000) + 3600,
      isBot: true,
    };
  }

  const redis = getRedis();
  if (!redis) {
    return checkRateLimit(request, type);
  }

  const { max, windowMs } = LIMITS[type];
  const key = `ratelimit:${type}:${ip}`;
  try {
    const res = (await redis.eval(RATE_LIMIT_LUA, 1, key, String(windowMs))) as [number | string, number | string];
    const count = Number(res?.[0] ?? 1);
    const pttl = Math.max(1000, Number(res?.[1] ?? windowMs));
    const reset = Math.ceil((Date.now() + pttl) / 1000);
    if (count > max) {
      return {
        success: false,
        limit: max,
        remaining: 0,
        reset,
      };
    }
    return {
      success: true,
      limit: max,
      remaining: Math.max(0, max - count),
      reset,
    };
  } catch {
    return checkRateLimit(request, type);
  }
}

// --- Progressive PIN brute-force lockout (per albumId + actorKey) ---
// Sequence: 5 failures -> 10 min lock; +3 failures (8, 11, 14...) -> 30 min lock repeatedly.
const PIN_LOCKOUT_REDIS_TTL_SEC = 86_400; // 24 hours
const PIN_LOCK_FIRST_THRESHOLD = 5;
const PIN_LOCK_FIRST_MS = 10 * 60 * 1000;
const PIN_LOCK_REPEAT_STEP = 3;
const PIN_LOCK_REPEAT_MS = 30 * 60 * 1000;

export interface PinLockoutStatus {
  locked: boolean;
  failures: number;
  lockedUntil: number | null;
  retryAfterSeconds: number;
  attemptsRemaining?: number;
}

interface PinLockoutState {
  failures: number;
  lockedUntil: number | null;
}

const pinLockoutMemory = new Map<string, PinLockoutState>();
const pinLockoutQueues = new Map<string, Promise<unknown>>();

const PIN_LOCKOUT_LUA = `
local raw = redis.call('GET', KEYS[1])
local nowMs = tonumber(ARGV[1])
local failures = 0
local lockedUntilMs = nil
if raw then
  local ok, decoded = pcall(cjson.decode, raw)
  if ok and type(decoded) == 'table' then
    failures = tonumber(decoded.failures) or 0
    if decoded.lockedUntilMs ~= nil and decoded.lockedUntilMs ~= cjson.null then
      lockedUntilMs = tonumber(decoded.lockedUntilMs)
    end
  end
else
  failures = tonumber(ARGV[7]) or 0
  if ARGV[8] ~= '' then
    lockedUntilMs = tonumber(ARGV[8])
  end
end

if lockedUntilMs ~= nil and nowMs < lockedUntilMs then
  return { 1, failures, tostring(lockedUntilMs), 0 }
end

local nextFailures = failures + 1
local nextLockedUntil = nil
local firstThreshold = tonumber(ARGV[2])
local firstMs = tonumber(ARGV[3])
local repeatStep = tonumber(ARGV[4])
local repeatMs = tonumber(ARGV[5])
if nextFailures == firstThreshold then
  nextLockedUntil = nowMs + firstMs
elseif nextFailures > firstThreshold and ((nextFailures - firstThreshold) % repeatStep == 0) then
  nextLockedUntil = nowMs + repeatMs
end

local payload = cjson.encode({
  failures = nextFailures,
  lockedUntilMs = nextLockedUntil ~= nil and nextLockedUntil or cjson.null
})
redis.call('SET', KEYS[1], payload, 'EX', tonumber(ARGV[6]))
return { nextLockedUntil ~= nil and 1 or 0, nextFailures, nextLockedUntil ~= nil and tostring(nextLockedUntil) or '', 1 }
`;

async function withPinLockoutQueue<T>(rowId: string, fn: () => Promise<T>): Promise<T> {
  const prev = pinLockoutQueues.get(rowId) || Promise.resolve();
  const next = prev.then(fn, fn);
  const marker = next.catch(() => undefined);
  pinLockoutQueues.set(rowId, marker);
  try {
    return await next;
  } finally {
    if (pinLockoutQueues.get(rowId) === marker) {
      pinLockoutQueues.delete(rowId);
    }
  }
}

function pinLockoutRedisKey(albumId: string, actorKey: string): string {
  return `pin_lockout:${albumId}:${actorKey}`;
}

function pinLockoutRowId(albumId: string, actorKey: string): string {
  return `${albumId}:${actorKey}`;
}

function computePinAttemptsRemaining(failures: number): number {
  if (failures < PIN_LOCK_FIRST_THRESHOLD) {
    return PIN_LOCK_FIRST_THRESHOLD - failures;
  }
  return PIN_LOCK_REPEAT_STEP - ((failures - PIN_LOCK_FIRST_THRESHOLD) % PIN_LOCK_REPEAT_STEP);
}

function computeNextLockedUntil(nextFailures: number, now: number): number | null {
  if (nextFailures === PIN_LOCK_FIRST_THRESHOLD) {
    return now + PIN_LOCK_FIRST_MS;
  }
  if (
    nextFailures > PIN_LOCK_FIRST_THRESHOLD &&
    (nextFailures - PIN_LOCK_FIRST_THRESHOLD) % PIN_LOCK_REPEAT_STEP === 0
  ) {
    return now + PIN_LOCK_REPEAT_MS;
  }
  return null;
}

function toPinLockoutStatus(failures: number, lockedUntil: number | null, now: number): PinLockoutStatus {
  if (lockedUntil && now < lockedUntil) {
    return {
      locked: true,
      failures,
      lockedUntil,
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil - now) / 1000)),
      attemptsRemaining: 0,
    };
  }
  return {
    locked: false,
    failures,
    lockedUntil: null,
    retryAfterSeconds: 0,
    attemptsRemaining: computePinAttemptsRemaining(failures),
  };
}

async function loadDbPinLockoutState(albumId: string, actorKey: string): Promise<PinLockoutState | null> {
  try {
    await ensureDbInitialized();
    const rows = await db
      .select({
        failures: pinLockouts.failures,
        lockedUntil: pinLockouts.lockedUntil,
      })
      .from(pinLockouts)
      .where(and(eq(pinLockouts.albumId, albumId), eq(pinLockouts.actorKey, actorKey)))
      .limit(1);

    if (rows.length > 0) {
      const row = rows[0];
      return {
        failures: row.failures,
        lockedUntil: row.lockedUntil ? row.lockedUntil.getTime() : null,
      };
    }
  } catch {
    // Fall back when DB is unavailable
  }
  return null;
}

async function loadPinLockoutState(albumId: string, actorKey: string): Promise<PinLockoutState> {
  const redis = getRedis();
  const redisKey = pinLockoutRedisKey(albumId, actorKey);
  if (redis) {
    try {
      const raw = await redis.get(redisKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { failures?: unknown; lockedUntilMs?: unknown };
        const failures = Math.max(0, Number(parsed.failures) || 0);
        const lockedUntil = parsed.lockedUntilMs != null ? Number(parsed.lockedUntilMs) : null;
        return {
          failures,
          lockedUntil: lockedUntil && Number.isFinite(lockedUntil) ? lockedUntil : null,
        };
      }
    } catch {
      // Fall through to DB
    }
  }

  const rowId = pinLockoutRowId(albumId, actorKey);
  const dbState = await loadDbPinLockoutState(albumId, actorKey);
  if (dbState) {
    if (redis) {
      void redis
        .set(
          redisKey,
          JSON.stringify({ failures: dbState.failures, lockedUntilMs: dbState.lockedUntil }),
          'EX',
          PIN_LOCKOUT_REDIS_TTL_SEC
        )
        .catch(() => {});
    }
    return dbState;
  }

  return pinLockoutMemory.get(rowId) || { failures: 0, lockedUntil: null };
}

async function saveDbPinLockoutState(
  albumId: string,
  actorKey: string,
  failures: number,
  lockedUntil: number | null,
  nowMs: number
): Promise<void> {
  const rowId = pinLockoutRowId(albumId, actorKey);
  try {
    await ensureDbInitialized();
    const lockedUntilDate = lockedUntil ? new Date(lockedUntil) : null;
    const updatedAtDate = new Date(nowMs);
    await db
      .insert(pinLockouts)
      .values({
        id: rowId,
        albumId,
        actorKey,
        failures,
        lockedUntil: lockedUntilDate,
        updatedAt: updatedAtDate,
      })
      .onConflictDoUpdate({
        target: pinLockouts.id,
        set: {
          failures,
          lockedUntil: lockedUntilDate,
          updatedAt: updatedAtDate,
        },
      });
    // DB persisted successfully; remove any stale fallback entry
    pinLockoutMemory.delete(rowId);
  } catch {
    // Keep bounded in-memory fallback when DB write cannot persist (e.g. synthetic albumId in unit test)
    if (!pinLockoutMemory.has(rowId) && pinLockoutMemory.size >= MAX_TRACKED_KEYS) {
      const oldestKey = pinLockoutMemory.keys().next().value;
      if (oldestKey) pinLockoutMemory.delete(oldestKey);
    }
    pinLockoutMemory.set(rowId, { failures, lockedUntil });
  }
}

async function savePinLockoutState(
  albumId: string,
  actorKey: string,
  failures: number,
  lockedUntil: number | null,
  nowMs: number
): Promise<void> {
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(
        pinLockoutRedisKey(albumId, actorKey),
        JSON.stringify({ failures, lockedUntilMs: lockedUntil }),
        'EX',
        PIN_LOCKOUT_REDIS_TTL_SEC
      );
    } catch {
      // Continue to DB persistence
    }
  }
  await saveDbPinLockoutState(albumId, actorKey, failures, lockedUntil, nowMs);
}

async function recordPgPinFailureAtomic(
  albumId: string,
  actorKey: string,
  nowMs: number
): Promise<PinLockoutState | null> {
  if (!isPostgresDb || !pgPool) return null;
  await ensureDbInitialized();
  const rowId = pinLockoutRowId(albumId, actorKey);
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO pin_lockouts (id, album_id, actor_key, failures, locked_until, updated_at)
       VALUES ($1, $2, $3, 0, NULL, $4)
       ON CONFLICT (id) DO NOTHING`,
      [rowId, albumId, actorKey, new Date(nowMs)]
    );
    const lockRes = await client.query<{ failures: number; locked_until: Date | null }>(
      `SELECT failures, locked_until FROM pin_lockouts WHERE id = $1 FOR UPDATE`,
      [rowId]
    );
    const existing = lockRes.rows[0];
    const currentFailures = Number(existing?.failures ?? 0);
    const currentLockedUntil = existing?.locked_until ? new Date(existing.locked_until).getTime() : null;
    if (currentLockedUntil && nowMs < currentLockedUntil) {
      await client.query('COMMIT');
      return { failures: currentFailures, lockedUntil: currentLockedUntil };
    }
    const nextFailures = currentFailures + 1;
    const nextLockedUntil = computeNextLockedUntil(nextFailures, nowMs);
    await client.query(
      `UPDATE pin_lockouts SET failures = $2, locked_until = $3, updated_at = $4 WHERE id = $1`,
      [rowId, nextFailures, nextLockedUntil ? new Date(nextLockedUntil) : null, new Date(nowMs)]
    );
    await client.query('COMMIT');
    pinLockoutMemory.delete(rowId);
    return { failures: nextFailures, lockedUntil: nextLockedUntil };
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    return null;
  } finally {
    client.release();
  }
}

export async function getPinLockoutStatus(albumId: string, actorKey: string): Promise<PinLockoutStatus> {
  return withPinLockoutQueue(pinLockoutRowId(albumId, actorKey), async () => {
    const now = Date.now();
    const state = await loadPinLockoutState(albumId, actorKey);
    return toPinLockoutStatus(state.failures, state.lockedUntil, now);
  });
}

export async function recordPinFailure(albumId: string, actorKey: string): Promise<PinLockoutStatus> {
  const rowId = pinLockoutRowId(albumId, actorKey);
  return withPinLockoutQueue(rowId, async () => {
    const now = Date.now();
    const redis = getRedis();

    if (redis) {
      const redisKey = pinLockoutRedisKey(albumId, actorKey);
      try {
        const exists = await redis.exists(redisKey);
        let seedFailures = 0;
        let seedLockedUntil: number | null = null;
        if (!exists) {
          const dbState = await loadDbPinLockoutState(albumId, actorKey);
          if (dbState) {
            seedFailures = dbState.failures;
            seedLockedUntil = dbState.lockedUntil;
          } else {
            const memState = pinLockoutMemory.get(rowId);
            if (memState) {
              seedFailures = memState.failures;
              seedLockedUntil = memState.lockedUntil;
            }
          }
        }
        const luaRes = (await redis.eval(
          PIN_LOCKOUT_LUA,
          1,
          redisKey,
          String(now),
          String(PIN_LOCK_FIRST_THRESHOLD),
          String(PIN_LOCK_FIRST_MS),
          String(PIN_LOCK_REPEAT_STEP),
          String(PIN_LOCK_REPEAT_MS),
          String(PIN_LOCKOUT_REDIS_TTL_SEC),
          String(seedFailures),
          seedLockedUntil !== null ? String(seedLockedUntil) : ''
        )) as [number | string, number | string, string, number | string];

        const failures = Number(luaRes?.[1] ?? 1);
        const lockedUntilRaw = luaRes?.[2] ? Number(luaRes[2]) : null;
        const lockedUntil = lockedUntilRaw && Number.isFinite(lockedUntilRaw) ? lockedUntilRaw : null;
        const updated = Number(luaRes?.[3] ?? 0) === 1;
        if (updated) {
          await saveDbPinLockoutState(albumId, actorKey, failures, lockedUntil, now);
        }
        return toPinLockoutStatus(failures, lockedUntil, now);
      } catch {
        // Fall through to DB / serialized fallback
      }
    }

    if (isPostgresDb && pgPool) {
      const pgState = await recordPgPinFailureAtomic(albumId, actorKey, now);
      if (pgState) {
        return toPinLockoutStatus(pgState.failures, pgState.lockedUntil, now);
      }
    }

    const current = await loadPinLockoutState(albumId, actorKey);

    // Do NOT increment failures while an active lock is in effect
    if (current.lockedUntil && now < current.lockedUntil) {
      return toPinLockoutStatus(current.failures, current.lockedUntil, now);
    }

    const nextFailures = current.failures + 1;
    const nextLockedUntil = computeNextLockedUntil(nextFailures, now);

    await savePinLockoutState(albumId, actorKey, nextFailures, nextLockedUntil, now);
    return toPinLockoutStatus(nextFailures, nextLockedUntil, now);
  });
}

export async function clearPinLockout(albumId: string, actorKey: string): Promise<void> {
  const rowId = pinLockoutRowId(albumId, actorKey);
  await withPinLockoutQueue(rowId, async () => {
    pinLockoutMemory.delete(rowId);

    const redis = getRedis();
    if (redis) {
      try {
        await redis.del(pinLockoutRedisKey(albumId, actorKey));
      } catch {
        // Ignore Redis transient errors
      }
    }

    try {
      await ensureDbInitialized();
      await db
        .delete(pinLockouts)
        .where(and(eq(pinLockouts.albumId, albumId), eq(pinLockouts.actorKey, actorKey)));
    } catch {
      // Ignore DB errors
    }
  });
}


/**
 * Creates standard HTTP 429 response with RateLimit headers.
 */
export function createRateLimitResponse(result: RateLimitResult): Response {
  return new Response(
    JSON.stringify({
      error: result.isBot
        ? 'Automated scraping and bot scripts are blocked on this endpoint.'
        : 'Rate limit exceeded. Please wait before making more requests.',
      retryAfter: Math.max(1, result.reset - Math.floor(Date.now() / 1000)),
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(Math.max(1, result.reset - Math.floor(Date.now() / 1000))),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(result.reset),
      },
    }
  );
}

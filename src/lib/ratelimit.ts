import { getClientIp } from './auth';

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

export type RateLimitType = 'api' | 'auth' | 'upload' | 'dmca' | 'chat' | 'media';

const LIMITS: Record<RateLimitType, { max: number; windowMs: number }> = {
  api: { max: 300, windowMs: 60_000 },      // 300 requests/min accommodates heavy browsing & shared NAT IPs
  media: { max: 300, windowMs: 60_000 },    // 300 requests/min accommodates gallery grids & video Range chunks
  auth: { max: 15, windowMs: 60_000 },      // 15 requests/min for login/register (brute-force defense)
  upload: { max: 120, windowMs: 60_000 },   // Allows large multi-file albums while limiting cheap request floods.
  dmca: { max: 25, windowMs: 60_000 },      // 25 statutory actions/min
  chat: { max: 40, windowMs: 60_000 },      // 40 messages/min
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
  if (isAggressiveScraper && (type === 'upload' || type === 'auth' || type === 'dmca' || type === 'api' || type === 'media')) {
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

// --- PIN brute-force lockout (6 digits = 1M guesses; throttle wrong attempts per IP + album) ---
const PIN_MAX_FAILURES = 8;
const PIN_WINDOW_MS = 15 * 60_000;
const pinFailures = new Map<string, number[]>();

function pinKey(request: Request, albumId: string) {
  return `${getClientIp(request)}:${albumId}`;
}

export function isPinLocked(request: Request, albumId: string): boolean {
  const key = pinKey(request, albumId);
  const now = Date.now();
  const recent = (pinFailures.get(key) || []).filter((t) => now - t < PIN_WINDOW_MS);
  if (recent.length === 0) pinFailures.delete(key);
  else pinFailures.set(key, recent);
  return recent.length >= PIN_MAX_FAILURES;
}

export function recordPinFailure(request: Request, albumId: string): void {
  const key = pinKey(request, albumId);
  if (!pinFailures.has(key) && pinFailures.size >= MAX_TRACKED_KEYS) {
    const oldestKey = pinFailures.keys().next().value;
    if (oldestKey) pinFailures.delete(oldestKey);
  }
  const list = pinFailures.get(key) || [];
  list.push(Date.now());
  pinFailures.set(key, list);
}

export function pinLockedResponse(): Response {
  return new Response(
    JSON.stringify({ error: 'Too many incorrect PIN attempts. Try again in 15 minutes.' }),
    { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '900' } }
  );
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

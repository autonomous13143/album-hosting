export type ExternalMediaSourceType = 'embed' | 'external_image';

export interface ParsedExternalMedia {
  sourceType: ExternalMediaSourceType;
  mediaType: 'image' | 'video';
  /** Normalized embed URL (for video embeds) or direct image URL (for external images). */
  url: string;
  /** Original page URL when a user pasted a watch/photo page (used for og:image thumbnail extraction). */
  pageUrl: string;
  host: string;
  providerLabel: string;
  epornerVideoId?: string;
}

export interface BulkExternalParseResult {
  items: ParsedExternalMedia[];
  invalidEntries: string[];
}

export const EMBED_CSP_ORIGINS = [
  'https://www.eporner.com',
  'https://eporner.com',
  'https://*.eporner.com',
  'https://www.xvideos.com',
  'https://xvideos.com',
  'https://*.xvideos.com',
  'https://xhamster.com',
  'https://www.xhamster.com',
  'https://*.xhamster.com',
  'https://spankbang.com',
  'https://www.spankbang.com',
  'https://*.spankbang.com',
  'https://www.pornhub.com',
  'https://pornhub.com',
  'https://*.pornhub.com',
  'https://embed.redtube.com',
  'https://www.redtube.com',
  'https://*.redtube.com',
  'https://www.youporn.com',
  'https://*.youporn.com',
  'https://lulu.st',
  'https://luluvdo.com',
  'https://*.luluvdo.com',
  'https://lulustream.com',
  'https://streamtape.com',
  'https://*.streamtape.com',
  'https://vidara.so',
  'https://*.vidara.so',
  'https://dood.yt',
  'https://dood.la',
  'https://doodstream.com',
  'https://*.doodstream.com',
] as const;

const IMAGE_HOST_SUFFIXES = [
  'ibb.co',
  'postimg.cc',
  'postimages.org',
  'imagetwist.com',
  'pixhost.to',
  'catbox.moe',
  'imgur.com',
  'eporner.com',
];

const DIRECT_IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|gif|avif)(\?.*)?$/i;

function extractIframeSrc(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase().includes('<iframe')) {
    const match = /src\s*=\s*["']([^"']+)["']/i.exec(trimmed);
    if (match?.[1]) return match[1].trim();
  }
  return trimmed;
}

export function isDisallowedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.includes(':') || h.startsWith('[')) return true;
  return false;
}

function hostMatchesSuffix(hostname: string, suffix: string): boolean {
  const h = hostname.toLowerCase();
  return h === suffix || h.endsWith(`.${suffix}`);
}

export function isAllowedImageHost(hostname: string): boolean {
  return IMAGE_HOST_SUFFIXES.some((s) => hostMatchesSuffix(hostname, s));
}

export function parseExternalMediaInput(
  rawInput: string,
  preferredMode: 'auto' | 'embed' | 'external_image' = 'auto'
): ParsedExternalMedia | null {
  const candidate = extractIframeSrc(rawInput);
  if (!candidate || candidate.length > 2048) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (isDisallowedHostname(parsed.hostname)) return null;

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // 1. Video Embed Providers (unless user explicitly requested external_image)
  if (preferredMode !== 'external_image') {
    // Eporner video watch or embed URL
    if (hostMatchesSuffix(host, 'eporner.com')) {
      const embedMatch = /^\/embed\/([a-zA-Z0-9_-]+)\/?/i.exec(pathname);
      if (embedMatch?.[1]) {
        const embedUrl = `https://www.eporner.com/embed/${embedMatch[1]}/`;
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: embedUrl,
          pageUrl: `https://www.eporner.com/video-${embedMatch[1]}/`,
          host: 'eporner.com',
          providerLabel: 'Eporner',
          epornerVideoId: embedMatch[1],
        };
      }
      const watchMatch = /^\/(?:video-|hd-porn\/)([a-zA-Z0-9_-]+)(?:\/|$)/i.exec(pathname);
      if (watchMatch?.[1]) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://www.eporner.com/embed/${watchMatch[1]}/`,
          pageUrl: parsed.toString(),
          host: 'eporner.com',
          providerLabel: 'Eporner',
          epornerVideoId: watchMatch[1],
        };
      }
    }

    // xVideos
    if (hostMatchesSuffix(host, 'xvideos.com')) {
      const m = /^\/(?:embedframe\/|video\.?)([a-zA-Z0-9]+)/i.exec(pathname);
      if (m?.[1]) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://www.xvideos.com/embedframe/${m[1]}`,
          pageUrl: parsed.toString(),
          host: 'xvideos.com',
          providerLabel: 'xVideos',
        };
      }
    }

    // xHamster
    if (hostMatchesSuffix(host, 'xhamster.com')) {
      const embedMatch = /^\/embed\/([a-zA-Z0-9_-]+)/i.exec(pathname);
      const watchMatch = /-([a-zA-Z0-9]+)\/?$/.exec(pathname);
      const vidId = embedMatch?.[1] || (pathname.startsWith('/videos/') ? watchMatch?.[1] : null);
      if (vidId) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://xhamster.com/embed/${vidId}`,
          pageUrl: parsed.toString(),
          host: 'xhamster.com',
          providerLabel: 'xHamster',
        };
      }
    }

    // SpankBang
    if (hostMatchesSuffix(host, 'spankbang.com')) {
      const m = /^\/([a-zA-Z0-9]+)\/(?:embed|video)\b/i.exec(pathname);
      if (m?.[1]) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://spankbang.com/${m[1]}/embed/`,
          pageUrl: parsed.toString(),
          host: 'spankbang.com',
          providerLabel: 'SpankBang',
        };
      }
    }

    // Pornhub
    if (hostMatchesSuffix(host, 'pornhub.com')) {
      const embedMatch = /^\/embed\/([a-zA-Z0-9]+)/i.exec(pathname);
      const viewkey = embedMatch?.[1] || parsed.searchParams.get('viewkey');
      if (viewkey && /^[a-zA-Z0-9]+$/.test(viewkey)) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://www.pornhub.com/embed/${viewkey}`,
          pageUrl: parsed.toString(),
          host: 'pornhub.com',
          providerLabel: 'Pornhub',
        };
      }
    }

    // RedTube
    if (hostMatchesSuffix(host, 'redtube.com')) {
      const id = parsed.searchParams.get('id') || /^\/(\d+)\/?/.exec(pathname)?.[1];
      if (id && /^\d+$/.test(id)) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://embed.redtube.com/?id=${id}`,
          pageUrl: parsed.toString(),
          host: 'redtube.com',
          providerLabel: 'RedTube',
        };
      }
    }

    // YouPorn
    if (hostMatchesSuffix(host, 'youporn.com')) {
      const m = /^\/(?:embed|watch)\/(\d+)/i.exec(pathname);
      if (m?.[1]) {
        return {
          sourceType: 'embed',
          mediaType: 'video',
          url: `https://www.youporn.com/embed/${m[1]}/`,
          pageUrl: parsed.toString(),
          host: 'youporn.com',
          providerLabel: 'YouPorn',
        };
      }
    }

    // File/stream embed hosts (LuluVideo, Streamtape, Vidara, Dood)
    const streamEmbedSuffixes = ['lulu.st', 'luluvdo.com', 'lulustream.com', 'streamtape.com', 'vidara.so', 'dood.yt', 'dood.la', 'doodstream.com'];
    const matchedStreamHost = streamEmbedSuffixes.find((s) => hostMatchesSuffix(host, s));
    if (matchedStreamHost && /^\/(?:e|v|embed)\/[a-zA-Z0-9_-]+/i.test(pathname)) {
      return {
        sourceType: 'embed',
        mediaType: 'video',
        url: parsed.toString(),
        pageUrl: parsed.toString(),
        host: matchedStreamHost,
        providerLabel: matchedStreamHost,
      };
    }
  }

  // 2. External Image Hosts (direct image URLs or allowlisted image page URLs)
  if (preferredMode !== 'embed') {
    // Reject private management/delete URLs (e.g. pixhost.to/manage/...)
    if (hostMatchesSuffix(host, 'pixhost.to') && pathname.startsWith('/manage/')) {
      return null;
    }
    if (isAllowedImageHost(host) || DIRECT_IMAGE_EXT_RE.test(pathname)) {
      const cleanHost = host.replace(/^www\./, '');
      return {
        sourceType: 'external_image',
        mediaType: 'image',
        url: parsed.toString(),
        pageUrl: parsed.toString(),
        host: cleanHost,
        providerLabel: cleanHost,
      };
    }
  }

  return null;
}

/**
 * Splits a multi-line / bulk paste of URLs and <iframe> embeds into unique parsed items.
 */
export function parseBulkExternalMediaInput(
  rawInput: string,
  preferredMode: 'auto' | 'embed' | 'external_image' = 'auto'
): BulkExternalParseResult {
  const items: ParsedExternalMedia[] = [];
  const invalidEntries: string[] = [];
  const seenUrls = new Set<string>();

  if (!rawInput || !rawInput.trim()) {
    return { items, invalidEntries };
  }

  // Preserve full <iframe ...>...</iframe> blocks first, then split remaining tokens by whitespace/commas
  const iframeBlocks: string[] = [];
  const withoutIframes = rawInput.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>|<iframe\b[^>]*\/?>/gi, (match) => {
    iframeBlocks.push(match);
    return ' ';
  });

  const rawTokens = [
    ...iframeBlocks,
    ...withoutIframes
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean),
  ];

  for (const token of rawTokens) {
    const parsed = parseExternalMediaInput(token, preferredMode);
    if (!parsed) {
      invalidEntries.push(token);
      continue;
    }
    if (!seenUrls.has(parsed.url)) {
      seenUrls.add(parsed.url);
      items.push(parsed);
    }
  }

  return { items, invalidEntries };
}

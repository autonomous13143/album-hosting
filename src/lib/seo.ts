export interface SeoAlbumIdentity {
  id: string;
  slug?: string | null;
}

export interface SeoMediaInput {
  id: string;
  mediaType: 'image' | 'video';
  sourceType?: 'upload' | 'embed' | 'external_image';
  filePath: string;
  posterPath?: string | null;
  originalName: string;
  formattedName?: string | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  createdAt?: string | Date;
}

export interface SeoAlbumJsonLdInput {
  id: string;
  slug?: string | null;
  title: string;
  description?: string | null;
  createdAt: string | Date;
  updatedAt?: string | Date;
  tags?: string[];
  rating?: string | null;
  viewCount?: number;
  author: {
    username: string;
  };
  coverUrl?: string | null;
  media: SeoMediaInput[];
}

export function getConfiguredSiteUrl(): string | null {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getRequestOrigin(headerList?: Pick<Headers, 'get'> | null): string {
  const configured = getConfiguredSiteUrl();
  if (configured) return configured;

  const allowedHosts = (process.env.ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (headerList) {
    const rawForwardedHost = headerList.get('x-forwarded-host')?.split(',')[0]?.trim();
    const rawHost = headerList.get('host')?.split(',')[0]?.trim();
    const candidate = rawForwardedHost || rawHost;
    // Strict host[:port] validation to prevent host-header injection / open redirects
    if (candidate && /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(candidate)) {
      const lower = candidate.toLowerCase();
      const hostname = lower.replace(/:\d+$/, '');
      const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
      const isProd = process.env.NODE_ENV === 'production';
      if (!isProd || isLocal || allowedHosts.includes(lower) || allowedHosts.includes(hostname)) {
        const forwardedProto = headerList.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
        const proto = isProd
          ? 'https'
          : forwardedProto === 'https' || forwardedProto === 'http'
          ? forwardedProto
          : isLocal
          ? 'http'
          : 'https';
        return `${proto}://${lower}`;
      }
    }
  }

  return 'http://localhost:3000';
}

export function normalizeSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'album'
  );
}

export function buildAlbumSegment(album: SeoAlbumIdentity): string {
  const clean = album.slug ? normalizeSlug(album.slug) : '';
  if (!clean) return album.id;
  const shortId = album.id.slice(0, 8);
  return `${clean}--${shortId}`;
}

export function buildAlbumPath(album: SeoAlbumIdentity): string {
  return `/albums/${buildAlbumSegment(album)}`;
}

export function parseAlbumIdentifier(rawParam: string): {
  raw: string;
  slugPart: string | null;
  idPrefix: string | null;
} {
  let decoded = rawParam;
  try {
    decoded = decodeURIComponent(rawParam);
  } catch {
    // keep raw
  }
  const trimmed = decoded.trim();
  const splitIdx = trimmed.lastIndexOf('--');
  if (splitIdx > 0) {
    const slugPart = trimmed.slice(0, splitIdx);
    const tail = trimmed.slice(splitIdx + 2);
    if (/^[a-z0-9_-]{6,36}$/i.test(tail)) {
      return { raw: trimmed, slugPart, idPrefix: tail };
    }
  }
  return { raw: trimmed, slugPart: null, idPrefix: null };
}

export function toAbsoluteUrl(origin: string, relativeOrAbs: string): string {
  if (!relativeOrAbs) return origin;
  if (relativeOrAbs.startsWith('http://') || relativeOrAbs.startsWith('https://')) {
    return relativeOrAbs;
  }
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanPath = relativeOrAbs.startsWith('/') ? relativeOrAbs : `/${relativeOrAbs}`;
  return `${cleanOrigin}${cleanPath}`;
}

export function formatIsoDuration(seconds?: number | null): string | undefined {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return `PT${Math.max(1, Math.round(seconds))}S`;
}

export function escapeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildAlbumJsonLd(album: SeoAlbumJsonLdInput, origin: string) {
  const pageUrl = toAbsoluteUrl(origin, buildAlbumPath(album));
  const uploadDate = new Date(album.createdAt).toISOString();
  const modifiedDate = album.updatedAt ? new Date(album.updatedAt).toISOString() : uploadDate;
  const fallbackThumb = album.coverUrl ? toAbsoluteUrl(origin, album.coverUrl) : undefined;

  const images = album.media
    .filter((m) => m.mediaType === 'image')
    .slice(0, 24)
    .map((m, idx) => {
      const preferredUrl = m.sourceType === 'external_image' && m.posterPath ? m.posterPath : m.filePath;
      return {
        '@type': 'ImageObject',
        '@id': `${pageUrl}#image-${m.id}`,
        name: `${album.title} (${idx + 1})`,
        caption: album.description || album.title,
        contentUrl: toAbsoluteUrl(origin, preferredUrl),
        thumbnailUrl: toAbsoluteUrl(origin, m.posterPath || m.filePath),
        uploadDate: m.createdAt ? new Date(m.createdAt).toISOString() : uploadDate,
        ...(m.width ? { width: m.width } : {}),
        ...(m.height ? { height: m.height } : {}),
        isFamilyFriendly: album.rating !== 'nsfw',
      };
    });

  const videos = album.media
    .filter((m) => m.mediaType === 'video')
    .slice(0, 24)
    .map((m, idx) => {
      const thumb = m.posterPath ? toAbsoluteUrl(origin, m.posterPath) : fallbackThumb;
      if (!thumb) return null;
      const duration = formatIsoDuration(m.duration);
      const isEmbed = m.sourceType === 'embed';
      return {
        '@type': 'VideoObject',
        '@id': `${pageUrl}#video-${m.id}`,
        name: `${album.title} - Video ${idx + 1}`,
        description: album.description || `${album.title} video`,
        thumbnailUrl: [thumb],
        ...(isEmbed
          ? { embedUrl: toAbsoluteUrl(origin, m.filePath) }
          : { contentUrl: toAbsoluteUrl(origin, m.filePath), embedUrl: pageUrl }),
        uploadDate: m.createdAt ? new Date(m.createdAt).toISOString() : uploadDate,
        ...(duration ? { duration } : {}),
        isFamilyFriendly: album.rating !== 'nsfw',
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ImageGallery',
        '@id': pageUrl,
        url: pageUrl,
        name: album.title,
        description: album.description || `${album.title} media gallery`,
        datePublished: uploadDate,
        dateModified: modifiedDate,
        ...(fallbackThumb ? { primaryImageOfPage: { '@type': 'ImageObject', url: fallbackThumb } } : {}),
        ...(album.tags && album.tags.length > 0 ? { keywords: album.tags.join(', ') } : {}),
        author: {
          '@type': 'Person',
          name: album.author.username || 'Anonymous',
        },
        isFamilyFriendly: album.rating !== 'nsfw',
      },
      ...images,
      ...videos,
    ],
  };
}

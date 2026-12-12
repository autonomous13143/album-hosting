import { describe, it, expect } from 'vitest';
import {
  buildAlbumJsonLd,
  buildAlbumPath,
  buildAlbumSegment,
  escapeJsonLd,
  parseAlbumIdentifier,
  toAbsoluteUrl,
} from './seo';
import { checkRateLimit, isAllowedMediaReferer } from './ratelimit';

describe('SEO URL & Schema Helpers', () => {
  it('builds canonical slug--shortId paths and parses them cleanly', () => {
    const album = { id: '9f2a1b3c-1111-2222-3333-444455556666', slug: 'neon-city-nights' };
    expect(buildAlbumSegment(album)).toBe('neon-city-nights--9f2a1b3c');
    expect(buildAlbumPath(album)).toBe('/albums/neon-city-nights--9f2a1b3c');

    const parsed = parseAlbumIdentifier('neon-city-nights--9f2a1b3c');
    expect(parsed.slugPart).toBe('neon-city-nights');
    expect(parsed.idPrefix).toBe('9f2a1b3c');
  });

  it('falls back to album id when slug is missing', () => {
    const album = { id: 'abc12345-dead-beef-0000-111122223333', slug: '' };
    expect(buildAlbumPath(album)).toBe('/albums/abc12345-dead-beef-0000-111122223333');
  });

  it('builds ImageGallery, ImageObject, and VideoObject JSON-LD and escapes script tags', () => {
    const jsonLd = buildAlbumJsonLd(
      {
        id: '9f2a1b3c-1111-2222-3333-444455556666',
        slug: 'summer-vibes',
        title: 'Summer </script> Vibes',
        description: 'Beach photos and clips',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-02T10:00:00.000Z',
        tags: ['beach', 'sunset'],
        rating: 'sfw',
        author: { username: 'creator1' },
        coverUrl: '/uploads/pic1_thumb.jpg',
        media: [
          {
            id: 'm1',
            mediaType: 'image',
            filePath: '/uploads/pic1.jpg',
            posterPath: '/uploads/pic1_thumb.jpg',
            originalName: 'pic1.jpg',
          },
          {
            id: 'm2',
            mediaType: 'video',
            filePath: '/uploads/vid1.mp4',
            posterPath: '/uploads/vid1_thumb.jpg',
            originalName: 'vid1.mp4',
            duration: 45,
          },
        ],
      },
      'https://example.com'
    );

    const graph = jsonLd['@graph'] as Array<Record<string, unknown>>;
    expect(graph.some((n) => n['@type'] === 'ImageGallery')).toBe(true);
    expect(graph.some((n) => n['@type'] === 'ImageObject')).toBe(true);
    const videoNode = graph.find((n) => n['@type'] === 'VideoObject');
    expect(videoNode).toBeDefined();
    expect(videoNode?.thumbnailUrl).toEqual(['https://example.com/uploads/vid1_thumb.jpg']);
    expect(videoNode?.duration).toBe('PT45S');

    const serialized = escapeJsonLd(jsonLd);
    expect(serialized).not.toContain('</script>');
    expect(toAbsoluteUrl('https://example.com/', '/uploads/a.jpg')).toBe('https://example.com/uploads/a.jpg');
  });
});

describe('Anti-Scraper & Hotlink Guard', () => {
  it('blocks curl/scrapy on media and api endpoints while allowing Googlebot-Image', () => {
    const curlReq = new Request('https://example.com/uploads/clip.mp4', {
      headers: { 'x-forwarded-for': '198.51.100.77', 'user-agent': 'curl/8.4.0' },
    });
    const curlRes = checkRateLimit(curlReq, 'media');
    expect(curlRes.success).toBe(false);
    expect(curlRes.isBot).toBe(true);

    const googleBotReq = new Request('https://example.com/uploads/pic_thumb.jpg', {
      headers: { 'x-forwarded-for': '66.249.66.1', 'user-agent': 'Googlebot-Image/1.0' },
    });
    const googleRes = checkRateLimit(googleBotReq, 'media');
    expect(googleRes.success).toBe(true);
  });

  it('blocks third-party hotlinks on full media while allowing search engines, same-origin, and thumbs', () => {
    const hotlinkReq = new Request('https://example.com/uploads/video.mp4', {
      headers: {
        host: 'example.com',
        referer: 'https://pirate-embed-site.xyz/watch',
      },
    });
    expect(isAllowedMediaReferer(hotlinkReq, 'video.mp4', 'https://example.com')).toBe(false);

    // Thumbnails stay embeddable
    expect(isAllowedMediaReferer(hotlinkReq, 'video_thumb.jpg', 'https://example.com')).toBe(true);

    // Same-origin allowed
    const sameOriginReq = new Request('https://example.com/uploads/video.mp4', {
      headers: {
        host: 'example.com',
        referer: 'https://example.com/albums/test--12345678',
      },
    });
    expect(isAllowedMediaReferer(sameOriginReq, 'video.mp4', 'https://example.com')).toBe(true);

    // Google Images referer allowed
    const googleRefReq = new Request('https://example.com/uploads/photo.jpg', {
      headers: {
        host: 'example.com',
        referer: 'https://www.google.com/',
      },
    });
    expect(isAllowedMediaReferer(googleRefReq, 'photo.jpg', 'https://example.com')).toBe(true);
  });
});

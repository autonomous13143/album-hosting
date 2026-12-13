import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getPublicAlbumsForSitemap } from '@/lib/album-server';
import { buildAlbumPath, getRequestOrigin, toAbsoluteUrl } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const headerList = await headers();
  const origin = getRequestOrigin(headerList);
  const publicAlbums = await getPublicAlbumsForSitemap(5000);

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${origin}/`, changeFrequency: 'hourly', priority: 1.0 },
    { url: `${origin}/albums`, changeFrequency: 'hourly', priority: 0.9 },
    { url: `${origin}/albums?type=pics_only`, changeFrequency: 'hourly', priority: 0.85 },
    { url: `${origin}/albums?type=vids_only`, changeFrequency: 'hourly', priority: 0.85 },
    { url: `${origin}/albums/most-viewed`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${origin}/albums/most-liked`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${origin}/albums/best-month`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${origin}/reels`, changeFrequency: 'hourly', priority: 0.8 },
  ];

  const albumRoutes: MetadataRoute.Sitemap = publicAlbums.map((album) => {
    const albumUrl = toAbsoluteUrl(origin, buildAlbumPath(album));
    const coverAsset =
      (album.coverMediaId ? album.media.find((m) => m.id === album.coverMediaId) : undefined) ||
      album.media.find((m) => m.posterPath || m.mediaType === 'image') ||
      album.media[0];
    const fallbackThumb = coverAsset
      ? toAbsoluteUrl(origin, coverAsset.posterPath || (coverAsset.mediaType === 'image' ? coverAsset.filePath : ''))
      : '';

    const imageSet = new Set<string>();
    for (const m of album.media) {
      if (m.posterPath) {
        imageSet.add(toAbsoluteUrl(origin, m.posterPath));
      } else if (m.mediaType === 'image' && (!m.sourceType || m.sourceType === 'upload')) {
        imageSet.add(toAbsoluteUrl(origin, m.filePath));
      }
      if (imageSet.size >= 25) break;
    }

    const videos = album.media
      .filter((m) => m.mediaType === 'video')
      .slice(0, 10)
      .map((m) => {
        const thumb = m.posterPath ? toAbsoluteUrl(origin, m.posterPath) : fallbackThumb;
        if (!thumb || thumb === origin) return null;
        const isEmbed = m.sourceType === 'embed';
        return {
          title: album.title,
          description: (album.description || `${album.title} video`).slice(0, 2000),
          thumbnail_loc: thumb,
          ...(isEmbed
            ? { player_loc: toAbsoluteUrl(origin, m.filePath) }
            : { content_loc: toAbsoluteUrl(origin, m.filePath), player_loc: albumUrl }),
          ...(m.duration && m.duration > 0 ? { duration: Math.round(m.duration) } : {}),
          view_count: album.viewCount,
          publication_date: album.createdAt.toISOString(),
          family_friendly: (album.rating === 'nsfw' ? 'no' : 'yes') as 'no' | 'yes',
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    return {
      url: albumUrl,
      lastModified: album.updatedAt,
      changeFrequency: 'daily',
      priority: 0.8,
      ...(imageSet.size > 0 ? { images: Array.from(imageSet) } : {}),
      ...(videos.length > 0 ? { videos } : {}),
    };
  });

  return [...staticRoutes, ...albumRoutes];
}

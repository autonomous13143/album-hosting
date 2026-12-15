import { cache } from 'react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { permanentRedirect } from 'next/navigation';
import AlbumDetailClient from '@/components/AlbumDetailClient';
import NotFoundWithFreshAlbums from '@/components/NotFoundWithFreshAlbums';
import {
  detectUnavailableAlbumReason,
  getPublicAlbumForSeo,
  getPublicAlbumsForDiscovery,
} from '@/lib/album-server';
import { buildAlbumJsonLd, buildAlbumPath, escapeJsonLd, getRequestOrigin, toAbsoluteUrl } from '@/lib/seo';

const getCachedPublicAlbumForSeo = cache((id: string) => getPublicAlbumForSeo(id));

export const dynamic = 'force-dynamic';

interface AlbumPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: AlbumPageProps): Promise<Metadata> {
  const { id } = await params;
  const resolution = await getCachedPublicAlbumForSeo(id);

  if (resolution.kind !== 'found') {
    if (resolution.kind === 'redirect') {
      const origin = getRequestOrigin(await headers());
      return {
        alternates: { canonical: toAbsoluteUrl(origin, `/albums/${resolution.canonicalSegment}`) },
      };
    }
    return {
      title: 'Album',
      robots: { index: false, follow: false },
    };
  }

  const { album } = resolution;
  const origin = getRequestOrigin(await headers());
  const canonicalUrl = toAbsoluteUrl(origin, buildAlbumPath({ id: album.id, slug: album.slug }));
  const description =
    album.description?.trim() ||
    `${album.title} — ${album.allMedia.length} media item${album.allMedia.length === 1 ? '' : 's'} by ${album.author.username}.`;

  const ogImages: { url: string; alt: string }[] = [];
  if (album.coverUrl) {
    ogImages.push({ url: toAbsoluteUrl(origin, album.coverUrl), alt: album.title });
  }
  for (const m of album.allMedia) {
    if (ogImages.length >= 4) break;
    const candidate = m.posterPath || (m.mediaType === 'image' ? m.filePath : null);
    if (!candidate) continue;
    const abs = toAbsoluteUrl(origin, candidate);
    if (!ogImages.some((img) => img.url === abs)) {
      ogImages.push({ url: abs, alt: `${album.title} thumbnail` });
    }
  }

  const ogVideos = album.allMedia
    .filter((m) => m.mediaType === 'video')
    .slice(0, 4)
    .map((m) => ({
      url: toAbsoluteUrl(origin, m.filePath),
      ...(m.width ? { width: m.width } : {}),
      ...(m.height ? { height: m.height } : {}),
    }));

  return {
    title: album.title,
    description: description.slice(0, 300),
    keywords: album.tags.length > 0 ? album.tags : undefined,
    alternates: {
      canonical: canonicalUrl,
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-image-preview': 'large',
        'max-video-preview': -1,
      },
    },
    openGraph: {
      type: 'article',
      url: canonicalUrl,
      title: album.title,
      description: description.slice(0, 300),
      publishedTime: album.createdAt,
      modifiedTime: album.updatedAt,
      images: ogImages.length > 0 ? ogImages : [{ url: toAbsoluteUrl(origin, '/logo.jpg'), alt: album.title }],
      ...(ogVideos.length > 0 ? { videos: ogVideos } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: album.title,
      description: description.slice(0, 200),
      images: ogImages.length > 0 ? ogImages.map((i) => i.url) : [toAbsoluteUrl(origin, '/logo.jpg')],
    },
  };
}

export default async function AlbumDetailPage({ params, searchParams }: AlbumPageProps) {
  const { id } = await params;
  const query = await searchParams;
  const mediaQuery = typeof query.media === 'string' && query.media.trim() ? query.media.trim() : null;
  const resolution = await getCachedPublicAlbumForSeo(id);

  if (resolution.kind === 'redirect' && !query.action) {
    permanentRedirect(
      `/albums/${resolution.canonicalSegment}${mediaQuery ? `?media=${encodeURIComponent(mediaQuery)}` : ''}`
    );
  }

  if (resolution.kind === 'found') {
    const origin = getRequestOrigin(await headers());
    const jsonLd = buildAlbumJsonLd(
      {
        id: resolution.album.id,
        slug: resolution.album.slug,
        title: resolution.album.title,
        description: resolution.album.description,
        createdAt: resolution.album.createdAt,
        updatedAt: resolution.album.updatedAt,
        tags: resolution.album.tags,
        rating: resolution.album.rating,
        viewCount: resolution.album.viewCount,
        author: { username: resolution.album.author.username },
        coverUrl: resolution.album.coverUrl,
        media: resolution.album.allMedia,
      },
      origin
    );

    return (
      <>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: escapeJsonLd(jsonLd) }}
        />
        <AlbumDetailClient
          routeParam={id}
          initialAlbum={resolution.album}
          initialMediaId={mediaQuery}
        />
      </>
    );
  }

  const freshAlbums = await getPublicAlbumsForDiscovery(12, 'new').catch(() => []);

  if (resolution.kind === 'not_found') {
    const reason = await detectUnavailableAlbumReason(id, null);
    return <NotFoundWithFreshAlbums reason={reason} freshAlbums={freshAlbums} />;
  }

  return (
    <AlbumDetailClient
      routeParam={id}
      initialAlbum={null}
      initialMediaId={mediaQuery}
      freshAlbums={freshAlbums}
    />
  );
}

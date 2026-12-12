import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getRequestOrigin } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const headerList = await headers();
  const origin = getRequestOrigin(headerList);

  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/albums', '/albums/', '/reels', '/uploads/'],
        disallow: ['/admin', '/moderation', '/profile', '/upload', '/api/'],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}

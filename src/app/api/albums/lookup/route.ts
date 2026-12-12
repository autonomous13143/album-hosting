import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums, mediaAssets } from '@/db/schema';
import { eq, or, sql, desc, and, isNull } from 'drizzle-orm';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';

/**
 * Validates and looks up an album on our platform to be linked as a "Connected Album".
 * Strictly forbids external URLs (e.g., third-party image hosts, external sites).
 */
export async function GET(request: Request) {
  try {
    const rateCheck = checkRateLimit(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const { searchParams } = new URL(request.url);
    const rawQuery = (searchParams.get('query') || '').trim();

    if (!rawQuery) {
      return NextResponse.json({ error: 'Album query or URL is required.' }, { status: 400 });
    }

    // 1. Strict Site-Only Validation
    let candidateIdentifier = rawQuery;

    if (rawQuery.startsWith('http://') || rawQuery.startsWith('https://')) {
      try {
        const parsedUrl = new URL(rawQuery);
        // Must contain /albums/ in path
        if (!parsedUrl.pathname.includes('/albums/')) {
          return NextResponse.json(
            { error: 'Invalid URL. Only platform album links (e.g. /albums/[slug]) can be connected.' },
            { status: 400 }
          );
        }

        // Extract identifier after /albums/
        const parts = parsedUrl.pathname.split('/albums/')[1]?.split('/')[0];
        if (!parts) {
          return NextResponse.json({ error: 'Could not extract album slug from URL.' }, { status: 400 });
        }
        candidateIdentifier = decodeURIComponent(parts).trim();
      } catch {
        return NextResponse.json({ error: 'Malformed URL provided.' }, { status: 400 });
      }
    } else if (rawQuery.includes('/albums/')) {
      const parts = rawQuery.split('/albums/')[1]?.split('/')[0];
      if (parts) candidateIdentifier = decodeURIComponent(parts).trim();
    } else if (rawQuery.startsWith('/') || rawQuery.includes('.') && rawQuery.includes('/')) {
      // Looks like an external domain or invalid path without /albums/
      return NextResponse.json(
        { error: 'Only albums hosted on this platform can be connected. External links are prohibited.' },
        { status: 400 }
      );
    }

    // 2. Query Database for matching album by ID or Slug
    const matchingAlbums = await db
      .select({
        id: albums.id,
        title: albums.title,
        slug: albums.slug,
        type: albums.type,
        status: albums.status,
        visibility: albums.visibility,
        createdAt: albums.createdAt,
      })
      .from(albums)
      .where(
        and(
          isNull(albums.deletedAt),
          isNull(albums.pinHash),
          eq(albums.visibility, 'public'),
          eq(albums.status, 'approved'),
          or(
            eq(albums.slug, candidateIdentifier),
            eq(albums.id, candidateIdentifier)
          )
        )
      )
      .limit(1);

    if (matchingAlbums.length === 0) {
      return NextResponse.json(
        { error: 'Album not found on our platform. Please ensure the album is published.' },
        { status: 404 }
      );
    }

    const album = matchingAlbums[0];

    // 3. Retrieve Cover Thumbnail & Media Count
    const mediaCountResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(mediaAssets)
      .where(eq(mediaAssets.albumId, album.id));
    const mediaCount = mediaCountResult[0]?.count || 0;

    let coverUrl = '/default-cover.jpg';
    const firstMedia = await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.albumId, album.id))
      .orderBy(desc(mediaAssets.createdAt))
      .limit(1);

    if (firstMedia.length > 0) {
      coverUrl = firstMedia[0].posterPath || (firstMedia[0].mediaType === 'image' ? firstMedia[0].filePath : '/default-cover.jpg');
    }

    return NextResponse.json({
      success: true,
      album: {
        id: album.id,
        title: album.title,
        slug: album.slug,
        type: album.type,
        mediaCount,
        coverUrl,
      },
    });
  } catch (error) {
    console.error('Album lookup error:', error);
    return NextResponse.json({ error: 'Failed to look up album.' }, { status: 500 });
  }
}

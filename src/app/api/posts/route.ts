import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { posts, mediaAssets, users, tags, postTags, albumItems, albums, type MediaAsset } from '@/db/schema';
import { eq, desc, and, or, inArray } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin, hashPassword } from '@/lib/auth';
import { getSiteSettings } from '@/lib/site-settings';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';

const GUEST_USER_ID = 'system-anonymous-guest-user';

async function ensureGuestUserExists() {
  const existing = await db.select().from(users).where(eq(users.id, GUEST_USER_ID)).limit(1);
  if (existing.length === 0) {
    const dummyHash = await hashPassword('GuestUserSecretPass123!');
    await db.insert(users).values({
      id: GUEST_USER_ID,
      email: 'guest@site.local',
      username: 'guest',
      passwordHash: dummyHash,
      role: 'anonymous',
      status: 'active',
      createdAt: new Date(),
    });
  }
}

export async function GET(request: Request) {
  try {
    const rateCheck = checkRateLimit(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const { searchParams } = new URL(request.url);
    const user = await getCurrentUser();
    const filterTag = searchParams.get('tag');
    const filterType = searchParams.get('type');
    const filterAuthor = searchParams.get('author');
    const filterRating = searchParams.get('rating'); // 'sfw' | 'nsfw'
    const guestToken = searchParams.get('guestToken') || request.headers.get('x-guest-token');

    const conditions = [];
    const publiclyVisiblePost = or(
      eq(posts.postType, 'standalone'),
      and(eq(posts.postType, 'album_entry'), eq(albums.visibility, 'public'), eq(albums.status, 'approved')),
    );

    // Rating filter (SFW / NSFW)
    if (filterRating) {
      conditions.push(eq(posts.rating, filterRating as 'sfw' | 'nsfw'));
    }

    // Role-based visibility
    if (filterAuthor) {
      conditions.push(eq(posts.userId, filterAuthor));
      if (!user || (user.userId !== filterAuthor && !isAdmin(user))) {
        conditions.push(and(eq(posts.status, 'approved'), publiclyVisiblePost));
      }
    } else if (guestToken) {
      // Guest viewing their own uploads via claim token OR public approved posts
      conditions.push(
        or(and(eq(posts.status, 'approved'), publiclyVisiblePost), eq(posts.guestSessionToken, guestToken))
      );
    } else if (!isAdmin(user)) {
      if (canModerate(user)) conditions.push(publiclyVisiblePost);
      if (user) {
        // Can see approved posts OR own posts
        conditions.push(or(and(eq(posts.status, 'approved'), publiclyVisiblePost), eq(posts.userId, user.userId)));
      } else {
        // Anonymous visitor: strictly approved
        conditions.push(and(eq(posts.status, 'approved'), publiclyVisiblePost));
      }
    }

    if (filterType) {
      conditions.push(eq(posts.mediaType, filterType as 'pic' | 'vid' | 'combined' | 'text' | 'link'));
    }

    const postList = await db
      .select({
        id: posts.id,
        title: posts.title,
        description: posts.description,
        linkUrl: posts.linkUrl,
        postType: posts.postType,
        mediaType: posts.mediaType,
        rating: posts.rating,
        status: posts.status,
        isAnonymous: posts.isAnonymous,
        rejectionReason: posts.rejectionReason,
        restrictionNotes: posts.restrictionNotes,
        createdAt: posts.createdAt,
        updatedAt: posts.updatedAt,
        author: {
          id: users.id,
          username: users.username,
        },
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .leftJoin(albumItems, eq(albumItems.postId, posts.id))
      .leftJoin(albums, eq(albumItems.albumId, albums.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(posts.createdAt))
      .limit(50);

    const postIds = postList.map((p) => p.id);
    let allMedia: Array<Pick<MediaAsset, 'id' | 'postId' | 'mediaType' | 'filePath' | 'posterPath' | 'originalName' | 'formattedName' | 'mimeType' | 'fileSize' | 'width' | 'height' | 'duration' | 'exifStripped' | 'createdAt'>> = [];
    let allTags: { postId: string; tag: { id: string; name: string; slug: string } }[] = [];

    if (postIds.length > 0) {
      allMedia = await db
        .select({
          id: mediaAssets.id, postId: mediaAssets.postId, mediaType: mediaAssets.mediaType,
          filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath,
          originalName: mediaAssets.originalName, formattedName: mediaAssets.formattedName,
          mimeType: mediaAssets.mimeType, fileSize: mediaAssets.fileSize, width: mediaAssets.width,
          height: mediaAssets.height, duration: mediaAssets.duration, exifStripped: mediaAssets.exifStripped,
          createdAt: mediaAssets.createdAt,
        })
        .from(mediaAssets)
        .where(inArray(mediaAssets.postId, postIds));

      allTags = await db
        .select({
          postId: postTags.postId,
          tag: {
            id: tags.id,
            name: tags.name,
            slug: tags.slug,
          },
        })
        .from(postTags)
        .innerJoin(tags, eq(postTags.tagId, tags.id))
        .where(inArray(postTags.postId, postIds));
    }

    const postsWithAssets = postList.map((p) => ({
      ...p,
      media: allMedia.filter((m) => m.postId === p.id),
      tags: allTags.filter((t) => t.postId === p.id).map((t) => t.tag),
    }));

    const filteredResult = filterTag
      ? postsWithAssets.filter((p) => p.tags.some((t) => t.slug === filterTag.toLowerCase()))
      : postsWithAssets;

    return NextResponse.json({ posts: filteredResult });
  } catch (error) {
    console.error('Fetch posts error:', error);
    return NextResponse.json({ error: 'Failed to retrieve posts.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    await ensureGuestUserExists();
    const user = await getCurrentUser();

    if (!canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json(
          { error: 'Public uploads are currently paused by the site administrator.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json();
    const {
      title,
      description,
      linkUrl,
      mediaType,
      rating,
      assetIds,
      tags: tagNames,
      guestToken: providedGuestToken,
    } = body;

    if (!title || !title.trim()) {
      return NextResponse.json({ error: 'Post title is required.' }, { status: 400 });
    }

    const postId = crypto.randomUUID();
    const now = new Date();
    const isAnonymous = !user;
    const authorId = user ? user.userId : GUEST_USER_ID;
    const guestToken = isAnonymous ? (providedGuestToken || crypto.randomUUID()) : null;

    // Anonymous uploads go into pre-moderation (pending_review)
    // Registered users publish as approved (post-moderation)
    const initialStatus = isAnonymous ? 'pending_review' : 'approved';
    const contentRating = rating === 'nsfw' ? 'nsfw' : 'sfw';

    let determinedMediaType: 'pic' | 'vid' | 'combined' | 'text' | 'link' = mediaType || 'pic';
    if (!mediaType) {
      if (linkUrl) determinedMediaType = 'link';
      else if (!assetIds || assetIds.length === 0) determinedMediaType = 'text';
    }

    await db.insert(posts).values({
      id: postId,
      userId: authorId,
      title: title.trim(),
      description: description ? description.trim() : null,
      linkUrl: linkUrl ? linkUrl.trim() : null,
      postType: 'standalone',
      mediaType: determinedMediaType,
      rating: contentRating,
      status: initialStatus,
      isAnonymous: isAnonymous ? 1 : 0,
      guestSessionToken: guestToken,
      createdAt: now,
      updatedAt: now,
    });

    // Link uploaded media assets
    if (assetIds && Array.isArray(assetIds) && assetIds.length > 0) {
      await db
        .update(mediaAssets)
        .set({ postId })
        .where(inArray(mediaAssets.id, assetIds));
    }

    // Process Tags
    if (tagNames && Array.isArray(tagNames)) {
      for (const rawName of tagNames) {
        const cleanedName = String(rawName).trim();
        if (!cleanedName) continue;
        const slug = cleanedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

        const tagRecord = await db.select().from(tags).where(eq(tags.slug, slug)).limit(1);
        let tagId: string;

        if (tagRecord.length === 0) {
          tagId = crypto.randomUUID();
          await db.insert(tags).values({
            id: tagId,
            name: cleanedName,
            slug,
            createdAt: now,
          });
        } else {
          tagId = tagRecord[0].id;
        }

        await db.insert(postTags).values({
          id: crypto.randomUUID(),
          postId,
          tagId,
        });
      }
    }

    return NextResponse.json({
      success: true,
      postId,
      guestToken,
      status: initialStatus,
      message: isAnonymous
        ? 'Uploaded successfully. Anonymous uploads enter the moderation queue before public appearance.'
        : 'Published successfully!',
    });
  } catch (error) {
    console.error('Create post error:', error);
    return NextResponse.json({ error: 'Failed to create post.' }, { status: 500 });
  }
}

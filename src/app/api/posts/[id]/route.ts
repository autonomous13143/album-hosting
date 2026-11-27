import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { posts, mediaAssets, users, tags, postTags, moderationLogs, albumItems, albums } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getCurrentUser, canManageContent, canModerate, isAdmin, hasAlbumAccessCookie } from '@/lib/auth';
import { deleteUploadedFile } from '@/lib/storage';
import crypto from 'crypto';
import { canViewRestrictedAlbum, getAlbumRestriction } from '@/lib/album-restrictions';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    const postResults = await db
      .select({
        id: posts.id,
        userId: posts.userId,
        title: posts.title,
        description: posts.description,
        linkUrl: posts.linkUrl,
        postType: posts.postType,
        mediaType: posts.mediaType,
        status: posts.status,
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
      .where(eq(posts.id, id))
      .limit(1);

    if (postResults.length === 0) {
      return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
    }

    const post = postResults[0];

    // QUARANTINE / VISIBILITY CHECK
    // If post is not approved (e.g. restricted, pending, rejected):
    // Only author, moderator, or admin can access it.
    // Anonymous or other users get 404 to protect quarantined content.
    if (post.status !== 'approved') {
      const isAuthor = user && user.userId === post.userId;
      const isModOrAdmin = canModerate(user);
      if (!isAuthor && !isModOrAdmin) {
        return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
      }
    }

    if (post.postType === 'album_entry') {
      const albumItem = await db.select({ albumId: albumItems.albumId }).from(albumItems)
        .where(eq(albumItems.postId, post.id)).limit(1);
      const album = albumItem[0]
        ? (await db.select().from(albums).where(eq(albums.id, albumItem[0].albumId)).limit(1))[0]
        : undefined;
      const isOwner = !!user && user.userId === post.userId;
      if (album?.status === 'restricted') {
        const restriction = await getAlbumRestriction(album.id);
        if (!canViewRestrictedAlbum(user, album.userId, restriction?.moderatorId)) {
          return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
        }
      }
      if (album?.visibility !== 'public' && !isOwner && !isAdmin(user)) {
        return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
      }
      const canViewAlbumEntry = isOwner || canModerate(user) ||
        (album?.visibility === 'public' && album.status === 'approved') ||
        (!!album?.pinHash && await hasAlbumAccessCookie(album.id));
      if (!canViewAlbumEntry) return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
    }

    // Fetch media and tags
    const media = await db.select({
      id: mediaAssets.id, postId: mediaAssets.postId, mediaType: mediaAssets.mediaType,
      filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath,
      originalName: mediaAssets.originalName, formattedName: mediaAssets.formattedName,
      mimeType: mediaAssets.mimeType, fileSize: mediaAssets.fileSize, width: mediaAssets.width,
      height: mediaAssets.height, duration: mediaAssets.duration, exifStripped: mediaAssets.exifStripped,
      createdAt: mediaAssets.createdAt,
    }).from(mediaAssets).where(eq(mediaAssets.postId, post.id));
    const postTagsList = await db
      .select({
        id: tags.id,
        name: tags.name,
        slug: tags.slug,
      })
      .from(postTags)
      .innerJoin(tags, eq(postTags.tagId, tags.id))
      .where(eq(postTags.postId, post.id));

    return NextResponse.json({
      post: {
        ...post,
        media,
        tags: postTagsList,
      },
    });
  } catch (error) {
    console.error('Fetch post detail error:', error);
    return NextResponse.json({ error: 'Failed to retrieve post details.' }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const existingList = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
    if (existingList.length === 0) {
      return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
    }

    const post = existingList[0];
    const body = await request.json();
    const { title, description, linkUrl, status, reason } = body;

    const updates: Partial<typeof posts.$inferInsert> = {
      updatedAt: new Date(),
    };

    // Case 1: Moderator / Admin status change (Approve, Restrict, Reject)
    if (status !== undefined) {
      if (!canModerate(user)) {
        return NextResponse.json({ error: 'Only moderators or administrators can update review status.' }, { status: 403 });
      }

      // If user is a Moderator (not Admin) attempting to restore or finalize a restricted item:
      // Moderator can restrict or reject, but final restore of restricted item is reserved for Admin
      if (post.status === 'restricted' && status === 'approved' && !isAdmin(user)) {
        return NextResponse.json({ error: 'Restricted items require Administrator approval to be restored.' }, { status: 403 });
      }

      updates.status = status;
      if (status === 'rejected') {
        updates.rejectionReason = reason || 'Content does not meet community guidelines.';
      } else if (status === 'restricted') {
        updates.restrictionNotes = reason || 'Content quarantined for policy review.';
      } else if (status === 'approved') {
        updates.rejectionReason = null;
        updates.restrictionNotes = null;
      }

      // Record Moderation Log
      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: id,
        entityType: 'post',
        moderatorId: user.userId,
        action: status === 'approved' ? 'approve' : status === 'restricted' ? 'restrict' : 'reject',
        reason: reason || null,
        createdAt: new Date(),
      });
    }

    // Case 2: Author updating metadata (title, description, linkUrl)
    if (title !== undefined || description !== undefined || linkUrl !== undefined) {
      if (!canManageContent(user, post.userId)) {
        return NextResponse.json({ error: 'You are not authorized to edit this content.' }, { status: 403 });
      }

      if (title !== undefined) updates.title = title.trim();
      if (description !== undefined) updates.description = description ? description.trim() : null;
      if (linkUrl !== undefined) updates.linkUrl = linkUrl ? linkUrl.trim() : null;
    }

    await db.update(posts).set(updates).where(eq(posts.id, id));

    return NextResponse.json({ success: true, message: 'Post updated successfully.' });
  } catch (error) {
    console.error('Update post error:', error);
    return NextResponse.json({ error: 'Failed to update post.' }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    await ensureDbInitialized();
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const existingList = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
    if (existingList.length === 0) {
      return NextResponse.json({ error: 'Post not found.' }, { status: 404 });
    }

    const post = existingList[0];

    // Authorization rule:
    // If post is restricted: ONLY Admin can execute final deletion (per prompt specification)
    if (post.status === 'restricted' && !isAdmin(user)) {
      return NextResponse.json(
        { error: 'Restricted items are under quarantine. Final deletion must be performed by an Administrator.' },
        { status: 403 }
      );
    }

    // Otherwise, author can delete their own post, or Admin can delete any post
    if (!canManageContent(user, post.userId)) {
      return NextResponse.json({ error: 'You are not authorized to delete this post.' }, { status: 403 });
    }

    // Find and delete physical media files
    const media = await db.select().from(mediaAssets).where(eq(mediaAssets.postId, id));
    for (const asset of media) {
      await deleteUploadedFile(asset.filePath);
      if (asset.posterPath) await deleteUploadedFile(asset.posterPath);
    }

    // Delete post (cascades to mediaAssets and postTags in database)
    await db.delete(posts).where(eq(posts.id, id));

    return NextResponse.json({ success: true, message: 'Post and associated media deleted successfully.' });
  } catch (error) {
    console.error('Delete post error:', error);
    return NextResponse.json({ error: 'Failed to delete post.' }, { status: 500 });
  }
}

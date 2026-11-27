import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { comments, albums, users } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { getCurrentUser } from '@/lib/auth';
import crypto from 'crypto';
import { canViewRestrictedAlbum, getAlbumRestriction } from '@/lib/album-restrictions';

export async function GET(request: Request) {
  try {
    await ensureDbInitialized();
    const { searchParams } = new URL(request.url);
    const albumId = searchParams.get('albumId');

    if (!albumId) {
      return NextResponse.json({ error: 'albumId is required.' }, { status: 400 });
    }

    const album = (await db.select({ id: albums.id, userId: albums.userId, status: albums.status })
      .from(albums).where(eq(albums.id, albumId)).limit(1))[0];
    if (!album) return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    if (album.status === 'restricted') {
      const viewer = await getCurrentUser();
      const restriction = await getAlbumRestriction(albumId);
      if (!canViewRestrictedAlbum(viewer, album.userId, restriction?.moderatorId)) {
        return NextResponse.json({ comments: [] });
      }
    }

    const commentList = await db
      .select({
        id: comments.id,
        albumId: comments.albumId,
        content: comments.content,
        authorName: comments.authorName,
        createdAt: comments.createdAt,
        user: {
          id: users.id,
          username: users.username,
          role: users.role,
        },
      })
      .from(comments)
      .leftJoin(users, eq(comments.userId, users.id))
      .where(eq(comments.albumId, albumId))
      .orderBy(desc(comments.createdAt))
      .limit(100);

    return NextResponse.json({ comments: commentList });
  } catch (error) {
    console.error('Comments GET error:', error);
    return NextResponse.json({ error: 'Failed to retrieve comments.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    const body = await request.json();
    const { albumId, content, authorName } = body;

    if (!albumId || !content || !content.trim()) {
      return NextResponse.json({ error: 'Album ID and comment message are required.' }, { status: 400 });
    }

    if (content.length > 300) {
      return NextResponse.json({ error: 'Comment must be 300 characters or fewer.' }, { status: 400 });
    }

    // Verify album exists
    const albumExists = await db.select().from(albums).where(eq(albums.id, albumId)).limit(1);
    if (albumExists.length === 0) {
      return NextResponse.json({ error: 'Album not found.' }, { status: 404 });
    }
    if (albumExists[0].status === 'restricted') {
      const restriction = await getAlbumRestriction(albumId);
      if (!canViewRestrictedAlbum(user, albumExists[0].userId, restriction?.moderatorId)) {
        return NextResponse.json({ error: 'This album is restricted.' }, { status: 403 });
      }
    }

    // Anti-spam link filtering for non-staff
    const isStaff = user && (user.role === 'moderator' || user.role === 'admin');
    if (!isStaff) {
      const spamLinkRegex = /(https?:\/\/|t\.me\/|telegram\.me\/|wa\.me\/|bit\.ly\/)/i;
      if (spamLinkRegex.test(content)) {
        return NextResponse.json(
          { error: 'External links and promotion are prohibited in comments to protect user safety.' },
          { status: 400 }
        );
      }
    }

    const finalAuthorName = user
      ? user.username
      : (authorName && authorName.trim() ? authorName.trim().slice(0, 30) : 'Anonymous');

    const newId = crypto.randomUUID();
    const now = new Date();

    await db.insert(comments).values({
      id: newId,
      albumId,
      userId: user ? user.userId : null,
      authorName: finalAuthorName,
      content: content.trim(),
      createdAt: now,
    });

    return NextResponse.json({
      success: true,
      comment: {
        id: newId,
        albumId,
        content: content.trim(),
        authorName: finalAuthorName,
        createdAt: now,
        user: user
          ? {
              id: user.userId,
              username: user.username,
              role: user.role,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Comments POST error:', error);
    return NextResponse.json({ error: 'Failed to post comment.' }, { status: 500 });
  }
}

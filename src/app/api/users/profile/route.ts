import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { invalidateCachePrefix } from '@/lib/cache';

export async function PATCH(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const body = await request.json();
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 50) : undefined;
    const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : undefined;
    let avatarUrl: string | null | undefined = undefined;
    if (body.avatarUrl === null || body.avatarUrl === '') {
      avatarUrl = null;
    } else if (typeof body.avatarUrl === 'string') {
      const trimmedAvatar = body.avatarUrl.trim().slice(0, 300);
      if (trimmedAvatar.startsWith('/uploads/')) {
        avatarUrl = trimmedAvatar;
      } else {
        return NextResponse.json({ error: 'Invalid profile picture path.' }, { status: 400 });
      }
    }

    const updates: Partial<{ displayName: string; bio: string; avatarUrl: string | null }> = {};
    if (displayName !== undefined) updates.displayName = displayName;
    if (bio !== undefined) updates.bio = bio;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields provided to update.' }, { status: 400 });
    }

    await db.update(users).set(updates).where(eq(users.id, user.userId));
    invalidateCachePrefix(`user-session:${user.userId}`);
    if (avatarUrl !== undefined) {
      invalidateCachePrefix('uploads-acl:');
    }

    return NextResponse.json({ success: true, avatarUrl, message: 'Profile updated successfully.' });
  } catch (error) {
    console.error('Update profile error:', error);
    return NextResponse.json({ error: 'Failed to update profile.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';

export async function GET() {
  await ensureDbInitialized();
  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ user: null });
  }

  const profile = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      email: users.email,
      bio: users.bio,
      avatarUrl: users.avatarUrl,
      role: users.role,
      isModHighlighted: users.isModHighlighted,
      reviewsCount: users.reviewsCount,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (profile.length === 0) {
    return NextResponse.json({ user: null });
  }

  return NextResponse.json({ user: profile[0] });
}


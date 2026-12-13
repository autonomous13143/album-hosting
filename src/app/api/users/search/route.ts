import { NextResponse } from 'next/server';
import { db, isPostgresDb, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { and, eq, ilike, like, ne } from 'drizzle-orm';

export async function GET(request: Request) {
  try {
    await ensureDbInitialized();
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim().toLowerCase();

    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        role: users.role,
        isModHighlighted: users.isModHighlighted,
      })
      .from(users)
      .where(
        and(
          eq(users.status, 'active'),
          ne(users.role, 'anonymous'),
          q ? (isPostgresDb ? ilike : like)(users.username, `${q}%`) : undefined
        )
      )
      .limit(8);

    return NextResponse.json({ users: rows });
  } catch (error) {
    console.error('User search error:', error);
    return NextResponse.json({ users: [] });
  }
}

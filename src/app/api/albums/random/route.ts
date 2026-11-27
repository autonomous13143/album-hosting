import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { albums } from '@/db/schema';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';

export async function GET() {
  try {
    await ensureDbInitialized();
    const now = new Date();
    const rows = await db
      .select({ id: albums.id })
      .from(albums)
      .where(
        and(
          isNull(albums.deletedAt),
          eq(albums.visibility, 'public'),
          isNull(albums.pinHash),
          or(isNull(albums.autoDeleteAt), gt(albums.autoDeleteAt, now)),
          eq(albums.status, 'approved')
        )
      )
      .orderBy(sql`RANDOM()`)
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No public albums available.' }, { status: 404 });
    }

    return NextResponse.json({ id: rows[0].id });
  } catch (error) {
    console.error('Random album error:', error);
    return NextResponse.json({ error: 'Failed to pick random album.' }, { status: 500 });
  }
}

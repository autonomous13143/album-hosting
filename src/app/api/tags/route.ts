import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { tags, postTags } from '@/db/schema';
import { sql } from 'drizzle-orm';

export async function GET() {
  try {
    await ensureDbInitialized();
    const tagList = await db
      .select({
        id: tags.id,
        name: tags.name,
        slug: tags.slug,
        count: sql<number>`count(${postTags.id})`,
      })
      .from(tags)
      .leftJoin(postTags, sql`${tags.id} = ${postTags.tagId}`)
      .groupBy(tags.id)
      .orderBy(sql`count(${postTags.id}) DESC`)
      .limit(30);

    return NextResponse.json({ tags: tagList });
  } catch (error) {
    console.error('Fetch tags error:', error);
    return NextResponse.json({ error: 'Failed to retrieve tags.' }, { status: 500 });
  }
}

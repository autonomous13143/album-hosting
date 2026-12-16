import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { chatMessages } from '@/db/schema';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

type SupportTopic = 'general' | 'urgent_abuse' | 'moderation';

const CONTACT_FORMAT_REGEX = /^\[CONTACT:([A-Z_]+)\]\s*From:\s*(.*?)\s*\|\s*Subject:\s*(.*?)\n([\s\S]*)$/;

function parseTopic(raw: string | undefined): SupportTopic {
  const lower = (raw || '').toLowerCase();
  if (lower === 'urgent_abuse' || lower === 'moderation' || lower === 'general') {
    return lower;
  }
  return 'general';
}

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.channel, 'support'))
      .orderBy(desc(chatMessages.createdAt))
      .limit(500);

    const counts: Record<'all' | SupportTopic, number> = {
      all: 0,
      general: 0,
      urgent_abuse: 0,
      moderation: 0,
    };

    const tickets = rows.map((row) => {
      const match = CONTACT_FORMAT_REGEX.exec(row.message);
      const topic: SupportTopic = match ? parseTopic(match[1]) : 'general';
      const email = match ? match[2].trim() : '';
      const subject = match ? match[3].trim() || '(no subject)' : '(no subject)';
      const message = match ? match[4].trim() : row.message;

      counts.all += 1;
      counts[topic] += 1;

      return {
        id: row.id,
        topic,
        email,
        subject,
        message,
        senderUsername: row.senderUsername,
        senderRole: row.senderRole,
        createdAt: row.createdAt,
      };
    });

    return NextResponse.json(
      { tickets, counts },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Admin support GET error:', error);
    return NextResponse.json({ error: 'Failed to load support tickets.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const idList: string[] = Array.isArray(body.ids)
      ? body.ids.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
      : typeof body.id === 'string' && body.id.trim().length > 0
        ? [body.id.trim()]
        : [];

    if (idList.length === 0) {
      return NextResponse.json({ error: 'Ticket id or ids required.' }, { status: 400 });
    }

    const deletedRows = await db
      .delete(chatMessages)
      .where(and(eq(chatMessages.channel, 'support'), inArray(chatMessages.id, idList)))
      .returning({ id: chatMessages.id });

    return NextResponse.json({ success: true, deleted: deletedRows.length });
  } catch (error) {
    console.error('Admin support DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete support ticket.' }, { status: 500 });
  }
}

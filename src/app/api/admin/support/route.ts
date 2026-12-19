import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { chatMessages } from '@/db/schema';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { getCurrentUser, isAdmin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

type SupportTopic = 'general' | 'urgent_abuse' | 'moderation';
type SupportStatus = 'open' | 'answered' | 'spam';

const CONTACT_FORMAT_REGEX =
  /^\[CONTACT:([A-Z_]+?)(?::(OPEN|ANSWERED|SPAM))?\]\s*From:\s*(.*?)\s*\|\s*Subject:\s*(.*?)\n([\s\S]*)$/;

function parseTopic(raw: string | undefined): SupportTopic {
  const lower = (raw || '').toLowerCase();
  if (lower === 'urgent_abuse' || lower === 'moderation' || lower === 'general') {
    return lower;
  }
  return 'general';
}

function parseStatus(raw: string | undefined): SupportStatus {
  const lower = (raw || '').toLowerCase();
  if (lower === 'answered' || lower === 'spam') {
    return lower;
  }
  return 'open';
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

    const statusCounts: Record<SupportStatus, number> = {
      open: 0,
      answered: 0,
      spam: 0,
    };

    const tickets = rows.map((row) => {
      const match = CONTACT_FORMAT_REGEX.exec(row.message);
      const topic: SupportTopic = match ? parseTopic(match[1]) : 'general';
      const status: SupportStatus = match ? parseStatus(match[2]) : 'open';
      const email = match ? match[3].trim() : '';
      const subject = match ? match[4].trim() || '(no subject)' : '(no subject)';
      const message = match ? match[5].trim() : row.message;

      counts.all += 1;
      counts[topic] += 1;
      statusCounts[status] += 1;

      return {
        id: row.id,
        topic,
        status,
        email,
        subject,
        message,
        senderUsername: row.senderUsername,
        senderRole: row.senderRole,
        createdAt: row.createdAt,
      };
    });

    return NextResponse.json(
      { tickets, counts, statusCounts },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Admin support GET error:', error);
    return NextResponse.json({ error: 'Failed to load support tickets.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const nextStatus = parseStatus(typeof body.status === 'string' ? body.status : undefined);
    const validStatus = body.status === 'open' || body.status === 'answered' || body.status === 'spam';

    if (!id || !validStatus) {
      return NextResponse.json({ error: 'Valid id and status (open, answered, spam) are required.' }, { status: 400 });
    }

    const existing = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.channel, 'support'), eq(chatMessages.id, id)))
      .limit(1);

    if (existing.length === 0) {
      return NextResponse.json({ error: 'Support ticket not found.' }, { status: 404 });
    }

    const row = existing[0];
    const match = CONTACT_FORMAT_REGEX.exec(row.message);
    const statusSuffix = nextStatus === 'open' ? '' : `:${nextStatus.toUpperCase()}`;

    let updatedMessage: string;
    if (match) {
      const topicUpper = match[1];
      const email = match[3].trim();
      const subject = match[4].trim();
      const bodyText = match[5];
      updatedMessage = `[CONTACT:${topicUpper}${statusSuffix}] From: ${email} | Subject: ${subject}\n${bodyText}`.slice(0, 4000);
    } else {
      updatedMessage = `[CONTACT:GENERAL${statusSuffix}] From: ${row.senderUsername} | Subject: (no subject)\n${row.message}`.slice(0, 4000);
    }

    await db
      .update(chatMessages)
      .set({ message: updatedMessage })
      .where(and(eq(chatMessages.channel, 'support'), eq(chatMessages.id, id)));

    return NextResponse.json({ success: true, id, status: nextStatus });
  } catch (error) {
    console.error('Admin support PATCH error:', error);
    return NextResponse.json({ error: 'Failed to update support ticket status.' }, { status: 500 });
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

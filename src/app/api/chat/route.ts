import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { chatMessages } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';

export async function GET(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'api');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const { searchParams } = new URL(request.url);
    const channel = searchParams.get('channel') || 'community';
    if (channel !== 'community' && channel !== 'mod_staff' && channel !== 'support') {
      return NextResponse.json({ error: 'Invalid chat channel.' }, { status: 400 });
    }

    // Channel access check: mod_staff is strictly for staff, support is strictly for admins
    if (channel === 'mod_staff') {
      if (!user || !canModerate(user)) {
        return NextResponse.json(
          { error: 'Staff coordination intercom is restricted to moderators and administrators.' },
          { status: 403 }
        );
      }
    } else if (channel === 'support') {
      if (!user || !isAdmin(user)) {
        return NextResponse.json(
          { error: 'Support inbox is restricted to administrators.' },
          { status: 403 }
        );
      }
    }

    const messages = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.channel, channel as 'community' | 'mod_staff' | 'support'))
      .orderBy(desc(chatMessages.createdAt))
      .limit(60);

    // Return in chronological order
    return NextResponse.json({
      messages: messages.reverse(),
      currentUser: user
        ? {
            id: user.userId,
            username: user.username,
            role: user.role,
          }
        : null,
    });
  } catch (error) {
    console.error('Chat GET error:', error);
    return NextResponse.json({ error: 'Failed to retrieve messages.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'chat');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const body = await request.json();
    const { channel = 'community', message, guestName } = body;

    if (typeof message !== 'string' || !message.trim()) {
      return NextResponse.json({ error: 'Message cannot be empty.' }, { status: 400 });
    }

    if (message.length > 1000) {
      return NextResponse.json({ error: 'Message must be 1000 characters or fewer.' }, { status: 400 });
    }

    // Channel permission enforcement
    if (channel !== 'community' && channel !== 'mod_staff' && channel !== 'support') {
      return NextResponse.json({ error: 'Invalid chat channel.' }, { status: 400 });
    }
    if (channel === 'support') {
      return NextResponse.json(
        { error: 'Use the contact form to reach support.' },
        { status: 403 }
      );
    }
    if (channel === 'mod_staff') {
      if (!user || !canModerate(user)) {
        return NextResponse.json(
          { error: 'Only moderators and administrators can post in the staff intercom.' },
          { status: 403 }
        );
      }
    }

    // Auto-URL & spam link detection for non-staff users
    const isStaff = Boolean(user && canModerate(user));
    if (!isStaff) {
      const spamLinkRegex = /(https?:\/\/|www\.|t\.me\/|telegram\.me\/|wa\.me\/|bit\.ly\/|discord\.gg\/|tinyurl\.com\/)/i;
      if (spamLinkRegex.test(message)) {
        return NextResponse.json(
          { error: 'External URLs and promotional links are blocked in chat.' },
          { status: 400 }
        );
      }
    }

    const senderUsername = user
      ? user.username
      : (typeof guestName === 'string' && guestName.trim() ? guestName.trim().slice(0, 25) : 'AnonymousGuest');
    const senderRole = user ? user.role : 'user';

    const newId = crypto.randomUUID();
    const now = new Date();

    const [inserted] = await db
      .insert(chatMessages)
      .values({
        id: newId,
        channel: channel as 'community' | 'mod_staff' | 'support',
        senderId: user ? user.userId : null,
        senderUsername,
        senderRole,
        message: message.trim(),
        createdAt: now,
      })
      .returning();

    return NextResponse.json({
      success: true,
      message: inserted || {
        id: newId,
        channel,
        senderId: user ? user.userId : null,
        senderUsername,
        senderRole,
        message: message.trim(),
        createdAt: now,
      },
    });
  } catch (error) {
    console.error('Chat POST error:', error);
    return NextResponse.json({ error: 'Failed to send chat message.' }, { status: 500 });
  }
}

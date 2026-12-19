import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { db, ensureDbInitialized } from '@/db';
import { chatMessages } from '@/db/schema';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getCurrentUser } from '@/lib/auth';

const VALID_TOPICS = new Set(['general', 'urgent_abuse', 'moderation']);

export async function POST(request: Request) {
  try {
    const rateLimit = await checkRateLimitAsync(request, 'dmca');
    if (!rateLimit.success) {
      return createRateLimitResponse(rateLimit);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    const body = await request.json();

    const topic = typeof body.topic === 'string' && VALID_TOPICS.has(body.topic) ? body.topic : 'general';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'A valid email address is required.' }, { status: 400 });
    }
    if (!subject || subject.length > 160) {
      return NextResponse.json({ error: 'Subject is required (max 160 characters).' }, { status: 400 });
    }
    if (!message || message.length < 10 || message.length > 4000) {
      return NextResponse.json({ error: 'Message must be between 10 and 4000 characters.' }, { status: 400 });
    }

    const safeSubject = subject.replace(/[\r\n|]+/g, ' ').trim();
    const safeEmail = email.replace(/[\r\n|]+/g, '').trim();
    const formatted = `[CONTACT:${topic.toUpperCase()}] From: ${safeEmail} | Subject: ${safeSubject}\n${message}`;

    await db.insert(chatMessages).values({
      id: crypto.randomUUID(),
      channel: 'support',
      senderId: user?.userId ?? null,
      senderUsername: user?.username || email.split('@')[0].slice(0, 32) || 'visitor',
      senderRole: user?.role || 'anonymous',
      message: formatted.slice(0, 4000),
      createdAt: new Date(),
    });

    return NextResponse.json({
      success: true,
      message: 'Your inquiry has been received by the support & abuse desk.',
    });
  } catch (error) {
    console.error('Contact form submission error:', error);
    return NextResponse.json({ error: 'Failed to submit contact message.' }, { status: 500 });
  }
}

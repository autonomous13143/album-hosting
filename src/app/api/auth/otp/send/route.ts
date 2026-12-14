import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { db, ensureDbInitialized } from '@/db';
import { emailOtps, users } from '@/db/schema';
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { hashOtpCode } from '@/lib/auth';
import { getConfiguredMailProvider, sendOtpEmail } from '@/lib/mailer';

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'auth');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const body = await request.json();
    const email = String(body.email || '').toLowerCase().trim();
    const purpose = body.purpose === 'register' ? 'register' : 'login';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
    }

    if (purpose === 'register') {
      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing.length > 0) {
        return NextResponse.json({ error: 'An account with that email already exists.' }, { status: 409 });
      }
    }

    // 45-second cooldown per email to prevent OTP spam
    const cooldownCutoff = new Date(Date.now() - 45_000);
    const recentOtp = await db
      .select({ id: emailOtps.id })
      .from(emailOtps)
      .where(and(eq(emailOtps.email, email), isNull(emailOtps.consumedAt), gte(emailOtps.createdAt, cooldownCutoff)))
      .orderBy(desc(emailOtps.createdAt))
      .limit(1);

    if (recentOtp.length > 0) {
      return NextResponse.json({ error: 'Please wait 45 seconds before requesting another code.' }, { status: 429 });
    }

    const provider = getConfiguredMailProvider();
    const allowDevPreview = process.env.ALLOW_DEV_OTP_PREVIEW === 'true';
    if (provider === 'none' && !allowDevPreview) {
      return NextResponse.json(
        { error: 'Email OTP delivery is not configured yet (add SMTP_* or RESEND_API_KEY in .env).' },
        { status: 503 }
      );
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60_000);

    await db.insert(emailOtps).values({
      id: crypto.randomUUID(),
      email,
      codeHash: hashOtpCode(email, code),
      purpose,
      attempts: 0,
      expiresAt,
      createdAt: now,
    });

    if (provider !== 'none') {
      const result = await sendOtpEmail(email, code, purpose);
      if (!result.sent) {
        return NextResponse.json({ error: result.error || 'Failed to send verification email.' }, { status: 502 });
      }
    }

    return NextResponse.json({
      success: true,
      message:
        provider === 'none'
          ? `Dev preview OTP generated: ${code}`
          : `Verification code sent to ${email}. Check your inbox (and spam folder).`,
      ...(provider === 'none' && allowDevPreview ? { devCode: code } : {}),
    });
  } catch (err) {
    console.error('Send OTP error:', err);
    return NextResponse.json({ error: 'Failed to send verification code.' }, { status: 500 });
  }
}

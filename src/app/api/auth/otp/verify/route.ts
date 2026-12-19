import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { db, ensureDbInitialized } from '@/db';
import { emailOtps, users } from '@/db/schema';
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { COOKIE_NAME, createSessionToken, getClientIp, hashOtpCode, hashPassword, shouldUseSecureCookie } from '@/lib/auth';

const USERNAME_REGEX = /^[a-z0-9_.-]{3,30}$/;

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'auth');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const body = await request.json();
    const email = String(body.email || '').toLowerCase().trim();
    const code = String(body.code || '').trim();
    const purpose = body.purpose === 'register' ? 'register' : 'login';
    const usernameInput = String(body.username || '').toLowerCase().trim();
    const passwordInput = String(body.password || '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) {
      return NextResponse.json({ error: 'Valid email and 6-digit OTP code are required.' }, { status: 400 });
    }

    const now = new Date();
    const otpRows = await db
      .select()
      .from(emailOtps)
      .where(
        and(
          eq(emailOtps.email, email),
          eq(emailOtps.purpose, purpose),
          isNull(emailOtps.consumedAt),
          gt(emailOtps.expiresAt, now)
        )
      )
      .orderBy(desc(emailOtps.createdAt))
      .limit(1);

    const otp = otpRows[0];
    if (!otp) {
      return NextResponse.json({ error: 'No active verification code found or it expired. Request a new code.' }, { status: 400 });
    }

    if (otp.attempts >= 5) {
      return NextResponse.json({ error: 'Too many invalid code attempts. Request a new code.' }, { status: 429 });
    }

    const submittedHash = hashOtpCode(email, code);
    const storedBuf = Buffer.from(otp.codeHash, 'utf8');
    const submittedBuf = Buffer.from(submittedHash, 'utf8');
    const matches = storedBuf.length === submittedBuf.length && crypto.timingSafeEqual(storedBuf, submittedBuf);
    if (!matches) {
      await db
        .update(emailOtps)
        .set({ attempts: sql`${emailOtps.attempts} + 1` })
        .where(and(eq(emailOtps.id, otp.id), lt(emailOtps.attempts, 5)));
      return NextResponse.json({ error: 'Incorrect verification code.' }, { status: 401 });
    }

    await db.update(emailOtps).set({ consumedAt: now }).where(eq(emailOtps.id, otp.id));

    const clientIp = getClientIp(request);
    let userRecord = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];

    if (purpose === 'register') {
      if (!USERNAME_REGEX.test(usernameInput) || passwordInput.length < 8) {
        return NextResponse.json(
          { error: 'Username (3–30 valid characters: a-z, 0-9, _, ., -) and password (min 8 chars) are required.' },
          { status: 400 }
        );
      }
      const clash = await db
        .select({ id: users.id })
        .from(users)
        .where(or(eq(users.email, email), eq(users.username, usernameInput)))
        .limit(1);
      if (clash.length > 0) {
        return NextResponse.json({ error: 'A user with that username or email already exists.' }, { status: 409 });
      }

      const userId = crypto.randomUUID();
      const passwordHash = await hashPassword(passwordInput);
      await db.insert(users).values({
        id: userId,
        email,
        username: usernameInput,
        passwordHash,
        role: 'user',
        status: 'active',
        ipAddress: clientIp,
        lastActiveAt: now,
        createdAt: now,
      });
      userRecord = (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
    } else {
      if (!userRecord) {
        const base =
          email
            .split('@')[0]
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, '')
            .slice(0, 18) || 'user';
        let finalUsername = base;
        const clash = await db.select({ id: users.id }).from(users).where(eq(users.username, finalUsername)).limit(1);
        if (clash.length > 0) finalUsername = `${base}_${crypto.randomBytes(2).toString('hex')}`;
        const userId = crypto.randomUUID();
        const randomHash = await hashPassword(crypto.randomBytes(24).toString('hex'));
        await db.insert(users).values({
          id: userId,
          email,
          username: finalUsername,
          passwordHash: randomHash,
          role: 'user',
          status: 'active',
          ipAddress: clientIp,
          lastActiveAt: now,
          createdAt: now,
        });
        userRecord = (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
      } else {
        if (userRecord.role === 'anonymous') {
          return NextResponse.json({ error: 'Account cannot sign in via OTP.' }, { status: 403 });
        }
        if (userRecord.status === 'banned' && (!userRecord.banExpiresAt || userRecord.banExpiresAt > now)) {
          return NextResponse.json({ error: 'Account has been banned.' }, { status: 403 });
        }
        if (userRecord.status !== 'active' && userRecord.status !== 'banned') {
          return NextResponse.json({ error: `Account is ${userRecord.status}. Access denied.` }, { status: 403 });
        }
        await db
          .update(users)
          .set({ ipAddress: clientIp, lastActiveAt: now })
          .where(eq(users.id, userRecord.id));
      }
    }

    const token = await createSessionToken({
      userId: userRecord.id,
      email: userRecord.email,
      username: userRecord.username,
      role: userRecord.role,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: userRecord.id,
        username: userRecord.username,
        email: userRecord.email,
        role: userRecord.role,
      },
    });
    response.cookies.set({
      name: COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: shouldUseSecureCookie(request),
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return response;
  } catch (err) {
    console.error('Verify OTP error:', err);
    return NextResponse.json({ error: 'Failed to verify OTP code.' }, { status: 500 });
  }
}

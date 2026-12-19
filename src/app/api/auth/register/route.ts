import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq, or } from 'drizzle-orm';
import { hashPassword, createSessionToken, COOKIE_NAME, getClientIp, shouldUseSecureCookie } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import crypto from 'crypto';

const USERNAME_REGEX = /^[a-z0-9_.-]{3,30}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'auth');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const body = await request.json();
    const rawUsername = typeof body.username === 'string' ? body.username.toLowerCase().trim() : '';
    const rawEmail = typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!rawUsername || !rawEmail || !password) {
      return NextResponse.json(
        { error: 'Username, email, and password are required.' },
        { status: 400 }
      );
    }

    if (!USERNAME_REGEX.test(rawUsername)) {
      return NextResponse.json(
        { error: 'Username must be 3–30 characters using only lowercase letters, numbers, dots, underscores, or hyphens.' },
        { status: 400 }
      );
    }

    if (!EMAIL_REGEX.test(rawEmail) || rawEmail.length > 254) {
      return NextResponse.json(
        { error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: 'Password must be at least 8 characters long.' },
        { status: 400 }
      );
    }

    // Check existing
    const existing = await db
      .select()
      .from(users)
      .where(or(eq(users.email, rawEmail), eq(users.username, rawUsername)))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { error: 'A user with that username or email already exists.' },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(password);
    const userId = crypto.randomUUID();
    const now = new Date();
    const clientIp = getClientIp(request);

    const newUser = {
      id: userId,
      username: rawUsername,
      email: rawEmail,
      passwordHash,
      role: 'user' as const,
      status: 'active' as const,
      ipAddress: clientIp,
      lastActiveAt: now,
      createdAt: now,
    };

    await db.insert(users).values(newUser);

    const token = await createSessionToken({
      userId: newUser.id,
      email: newUser.email,
      username: newUser.username,
      role: newUser.role,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: newUser.id,
        username: newUser.username,
        email: newUser.email,
        role: newUser.role,
      },
    });

    response.cookies.set({
      name: COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: shouldUseSecureCookie(request),
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return response;
  } catch (error) {
    console.error('Registration error:', error);
    return NextResponse.json({ error: 'Failed to register account.' }, { status: 500 });
  }
}

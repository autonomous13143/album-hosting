import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq, or } from 'drizzle-orm';
import { verifyPassword, createSessionToken, COOKIE_NAME, getClientIp, shouldUseSecureCookie } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'auth');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();

    const body = await request.json();
    const loginInput = (body.login || body.username || body.email || '').toLowerCase().trim();
    const password = body.password;

    if (!loginInput || !password) {
      return NextResponse.json(
        { error: 'Username or email, and password are required.' },
        { status: 400 }
      );
    }

    const identifier = loginInput;

    const foundUsers = await db
      .select()
      .from(users)
      .where(or(eq(users.email, identifier), eq(users.username, identifier)))
      .limit(1);

    if (foundUsers.length === 0) {
      // Constant-ish work when user doesn't exist to reduce timing enumeration
      await verifyPassword(password, '$2b$10$CwTycUXWue0Thq9StjUM0uJ8lK1o1nK2nN3o4p5q6r7s8t9u0v1w2');
      return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 });
    }

    const user = foundUsers[0];

    if (user.role === 'anonymous') {
      return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 });
    }

    // Verify password BEFORE revealing ban/suspended status to prevent pre-auth enumeration
    const isValid = await verifyPassword(password, user.passwordHash);
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 });
    }

    // Ban & status verification
    if (user.status === 'banned') {
      const now = new Date();
      if (user.banExpiresAt && user.banExpiresAt <= now) {
        await db.update(users).set({ status: 'active', bannedAt: null, banExpiresAt: null, banReason: null }).where(eq(users.id, user.id));
      } else {
        const expiresMsg = user.banExpiresAt ? ` until ${new Date(user.banExpiresAt).toLocaleDateString()}` : ' permanently';
        return NextResponse.json(
          { error: `Account has been banned${expiresMsg}. Reason: ${user.banReason || 'Violation of community standards'}.` },
          { status: 403 }
        );
      }
    } else if (user.status !== 'active') {
      return NextResponse.json({ error: `Account is ${user.status}. Access denied.` }, { status: 403 });
    }

    // Capture client IP for admin internal security (NEVER shown publicly) and record lastActiveAt
    const clientIp = getClientIp(request);
    await db
      .update(users)
      .set({
        ipAddress: clientIp,
        lastActiveAt: new Date(),
      })
      .where(eq(users.id, user.id));


    const token = await createSessionToken({
      userId: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
    });

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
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
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Authentication failed.' }, { status: 500 });
  }
}

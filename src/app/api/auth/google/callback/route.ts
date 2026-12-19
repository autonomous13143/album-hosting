import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { cookies } from 'next/headers';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { COOKIE_NAME, createSessionToken, getClientIp, hashPassword, shouldUseSecureCookie } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getRequestOrigin } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rateCheck = await checkRateLimitAsync(request, 'auth');
  if (!rateCheck.success) {
    return createRateLimitResponse(rateCheck);
  }

  const origin = getRequestOrigin(request.headers);
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const errorParam = searchParams.get('error');

  if (errorParam || !code || !state) {
    return NextResponse.redirect(`${origin}/profile?auth_error=google_cancelled`);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${origin}/profile?auth_error=google_not_configured`);
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get('google_oauth_state')?.value;
  const stateBuf = Buffer.from(state, 'utf8');
  const expectedBuf = Buffer.from(expectedState || '', 'utf8');
  if (!expectedState || stateBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(stateBuf, expectedBuf)) {
    return NextResponse.redirect(`${origin}/profile?auth_error=google_state_mismatch`);
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(`${origin}/profile?auth_error=google_token_failed`);
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return NextResponse.redirect(`${origin}/profile?auth_error=google_token_failed`);
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!userRes.ok) {
      return NextResponse.redirect(`${origin}/profile?auth_error=google_profile_failed`);
    }

    const profile = (await userRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!profile.email || !profile.email_verified) {
      return NextResponse.redirect(`${origin}/profile?auth_error=google_unverified_email`);
    }

    await ensureDbInitialized();
    const email = profile.email.toLowerCase().trim();
    const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const now = new Date();
    const clientIp = getClientIp(request);

    let userRecord = existing[0];
    if (userRecord) {
      if (userRecord.role === 'anonymous') {
        return NextResponse.redirect(`${origin}/profile?auth_error=account_inactive`);
      }
      if (userRecord.status === 'banned' && (!userRecord.banExpiresAt || userRecord.banExpiresAt > now)) {
        return NextResponse.redirect(`${origin}/profile?auth_error=account_banned`);
      }
      if (userRecord.status !== 'active' && userRecord.status !== 'banned') {
        return NextResponse.redirect(`${origin}/profile?auth_error=account_inactive`);
      }

      await db
        .update(users)
        .set({
          status: 'active',
          bannedAt: null,
          banExpiresAt: null,
          banReason: null,
          ipAddress: clientIp,
          lastActiveAt: now,
          ...(profile.picture && !userRecord.avatarUrl ? { avatarUrl: profile.picture } : {}),
        })
        .where(eq(users.id, userRecord.id));
    } else {
      const baseSlug =
        email
          .split('@')[0]
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '')
          .slice(0, 18) || 'user';
      let candidateUsername = baseSlug;
      const usernameClash = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, candidateUsername))
        .limit(1);
      if (usernameClash.length > 0) {
        candidateUsername = `${baseSlug}_${crypto.randomBytes(2).toString('hex')}`;
      }

      const randomPasswordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));
      const userId = crypto.randomUUID();
      await db.insert(users).values({
        id: userId,
        email,
        username: candidateUsername,
        displayName: profile.name?.slice(0, 60) || candidateUsername,
        avatarUrl: profile.picture || null,
        passwordHash: randomPasswordHash,
        role: 'user',
        status: 'active',
        ipAddress: clientIp,
        lastActiveAt: now,
        createdAt: now,
      });

      const created = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      userRecord = created[0];
    }

    const sessionToken = await createSessionToken({
      userId: userRecord.id,
      email: userRecord.email,
      username: userRecord.username,
      role: userRecord.role,
    });

    const response = NextResponse.redirect(`${origin}/profile`);
    response.cookies.delete('google_oauth_state');
    response.cookies.set({
      name: COOKIE_NAME,
      value: sessionToken,
      httpOnly: true,
      secure: shouldUseSecureCookie(request),
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return response;
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    return NextResponse.redirect(`${origin}/profile?auth_error=google_failed`);
  }
}

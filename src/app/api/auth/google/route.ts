import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { getRequestOrigin } from '@/lib/seo';
import { shouldUseSecureCookie } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rateCheck = await checkRateLimitAsync(request, 'auth');
  if (!rateCheck.success) {
    return createRateLimitResponse(rateCheck);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const origin = getRequestOrigin(request.headers);

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${origin}/profile?auth_error=google_not_configured`);
  }

  const state = crypto.randomBytes(24).toString('hex');
  const redirectUri = `${origin}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });

  const response = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  response.cookies.set({
    name: 'google_oauth_state',
    value: state,
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return response;
}

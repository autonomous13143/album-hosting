import { NextResponse } from 'next/server';
import { getPresenceCountsAsync, recordPresenceAsync } from '@/lib/presence';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rate = await checkRateLimitAsync(request, 'api');
  if (!rate.success) return createRateLimitResponse(rate);

  const { searchParams } = new URL(request.url);
  const albumId = searchParams.get('albumId');
  return NextResponse.json(await getPresenceCountsAsync(albumId));
}

export async function POST(request: Request) {
  try {
    const rate = await checkRateLimitAsync(request, 'api');
    if (!rate.success) return createRateLimitResponse(rate);

    const body = await request.json();
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 64) : '';
    const albumId = typeof body.albumId === 'string' && body.albumId.trim() ? body.albumId.trim().slice(0, 64) : null;
    if (!sessionId) {
      return NextResponse.json(await getPresenceCountsAsync(albumId));
    }
    return NextResponse.json(await recordPresenceAsync(sessionId, albumId));
  } catch {
    return NextResponse.json({ siteActive: 1, albumActive: 0 });
  }
}

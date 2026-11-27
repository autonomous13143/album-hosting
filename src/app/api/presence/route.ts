import { NextResponse } from 'next/server';
import { getPresenceCounts, recordPresence } from '@/lib/presence';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const albumId = searchParams.get('albumId');
  return NextResponse.json(getPresenceCounts(albumId));
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 64) : '';
    const albumId = typeof body.albumId === 'string' && body.albumId.trim() ? body.albumId.trim().slice(0, 64) : null;
    if (!sessionId) {
      return NextResponse.json(getPresenceCounts(albumId));
    }
    return NextResponse.json(recordPresence(sessionId, albumId));
  } catch {
    return NextResponse.json({ siteActive: 1, albumActive: 0 });
  }
}

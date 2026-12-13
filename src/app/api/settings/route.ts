import { NextResponse } from 'next/server';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getSiteSettings, updateSiteSettings } from '@/lib/site-settings';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const settings = await getSiteSettings();
    return NextResponse.json(settings, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (error) {
    console.error('Settings GET error:', error);
    return NextResponse.json({
      disableDownloads: false,
      blockCapture: false,
      blockPublicUploads: false,
      showAds: false,
    });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }
    const body = await request.json();
    const updated = await updateSiteSettings({
      ...(typeof body.disableDownloads === 'boolean' ? { disableDownloads: body.disableDownloads } : {}),
      ...(typeof body.blockCapture === 'boolean' ? { blockCapture: body.blockCapture } : {}),
      ...(typeof body.blockPublicUploads === 'boolean' ? { blockPublicUploads: body.blockPublicUploads } : {}),
      ...(typeof body.showAds === 'boolean' ? { showAds: body.showAds } : {}),
    });
    return NextResponse.json({ success: true, ...updated });
  } catch (error) {
    console.error('Settings POST error:', error);
    return NextResponse.json({ error: 'Failed to update settings.' }, { status: 500 });
  }
}

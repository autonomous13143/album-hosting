import { NextResponse } from 'next/server';
import { ensureDbInitialized } from '@/db';
import { getCurrentUser, getClientIp } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import {
  buildBlockedWarningMessage,
  checkExternalUrlBlocked,
  checkSha256Blocked,
  recordUploadStrike,
} from '@/lib/fingerprint';

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
    }

    await ensureDbInitialized();
    const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';
    const externalUrl = typeof body.externalUrl === 'string' ? body.externalUrl.trim() : '';

    const user = await getCurrentUser();
    const clientIp = getClientIp(request);

    if (sha256 && /^[a-f0-9]{64}$/.test(sha256)) {
      const hit = await checkSha256Blocked(sha256);
      if (hit.matched) {
        const strike = await recordUploadStrike({
          userId: user?.userId ?? null,
          ipAddress: clientIp,
          fingerprintId: hit.fingerprintId,
          category: hit.category || 'other',
          actionTaken: 'preflight_sha256_blocked',
        });
        return NextResponse.json(
          {
            blocked: true,
            category: hit.category,
            warning: buildBlockedWarningMessage(hit.category),
            suspended: strike.suspended,
          },
          { status: 451 }
        );
      }
    }

    if (externalUrl) {
      const hit = await checkExternalUrlBlocked(externalUrl);
      if (hit.matched) {
        const strike = await recordUploadStrike({
          userId: user?.userId ?? null,
          ipAddress: clientIp,
          fingerprintId: hit.fingerprintId,
          category: hit.category || 'other',
          actionTaken: 'preflight_url_blocked',
        });
        return NextResponse.json(
          {
            blocked: true,
            category: hit.category,
            warning: buildBlockedWarningMessage(hit.category),
            suspended: strike.suspended,
          },
          { status: 451 }
        );
      }
    }

    return NextResponse.json({ blocked: false });
  } catch (error) {
    console.error('Upload preflight error:', error);
    return NextResponse.json({ error: 'Preflight check failed.' }, { status: 500 });
  }
}

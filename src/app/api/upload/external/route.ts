import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { canModerate, getClientIp, getCurrentUser } from '@/lib/auth';
import {
  buildBlockedWarningMessage,
  checkExternalUrlBlocked,
  recordUploadStrike,
} from '@/lib/fingerprint';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { getSiteSettings } from '@/lib/site-settings';
import { isAllowedImageHost, parseExternalMediaInput } from '@/lib/external-media';
import { saveThumbnailFromBuffer } from '@/lib/storage';
import { assertSafePublicUrl } from '@/lib/ssrf';

const UPLOAD_SESSION_COOKIE = 'media_upload_session';

async function safeFetchBytes(urlStr: string, maxBytes: number, hops = 0): Promise<{ buffer: Buffer; contentType: string; finalUrl: string } | null> {
  if (hops > 2) return null;
  const { url: safeUrl, dispatcher } = await assertSafePublicUrl(urlStr);
  let res: Response | null = null;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await fetch(safeUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(20_000),
          // @ts-expect-error undici dispatcher supported in Node fetch
          dispatcher,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,application/json,text/html;q=0.9,*/*;q=0.8',
          },
        });
        break;
      } catch {
        if (attempt === 1) return null;
      }
    }
    if (!res) return null;

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return null;
      const nextUrl = new URL(loc, safeUrl).toString();
      return safeFetchBytes(nextUrl, maxBytes, hops + 1);
    }

    if (!res.ok || !res.body) return null;

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > maxBytes) return null;

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    }

    return {
      buffer: Buffer.concat(chunks),
      contentType: (res.headers.get('content-type') || '').toLowerCase(),
      finalUrl: safeUrl.toString(),
    };
  } finally {
    await dispatcher.close().catch(() => {});
  }
}

function extractMetaImageFromHtml(html: string, baseUrl: string): string | null {
  const ogMatch =
    /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html) ||
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i.exec(html);
  if (!ogMatch?.[1]) return null;
  try {
    const resolved = new URL(ogMatch[1].trim(), baseUrl);
    return resolved.protocol === 'https:' ? resolved.toString() : null;
  } catch {
    return null;
  }
}

async function fetchEpornerApiThumbUrl(videoId: string): Promise<string | null> {
  try {
    const apiUrl = `https://www.eporner.com/api/v2/video/id/?id=${encodeURIComponent(videoId)}&thumbsize=big&format=json`;
    const res = await safeFetchBytes(apiUrl, 512 * 1024);
    if (!res) return null;
    const json = JSON.parse(res.buffer.toString('utf8')) as {
      default_thumb?: { src?: string };
      thumbs?: Array<{ src?: string }>;
    };
    const candidate = json.default_thumb?.src || json.thumbs?.[0]?.src;
    if (candidate && candidate.startsWith('https://')) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'upload');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!canModerate(user)) {
      const settings = await getSiteSettings();
      if (settings.blockPublicUploads) {
        return NextResponse.json(
          { error: 'Uploads are currently paused by the site administrator.' },
          { status: 403 }
        );
      }
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
    }
    const rawInput = typeof body.url === 'string' ? body.url.trim() : '';
    const mode = body.mode === 'embed' || body.mode === 'external_image' ? body.mode : 'auto';
    const posterAssetId = typeof body.posterAssetId === 'string' ? body.posterAssetId.trim() : null;

    const cookieStore = await cookies();
    let uploadSession = user ? null : cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
    const isNewUploadSession = !user && !uploadSession;
    if (isNewUploadSession) uploadSession = crypto.randomBytes(32).toString('hex');
    const sessionHash = uploadSession ? crypto.createHash('sha256').update(uploadSession).digest('hex') : null;

    // Verify ownership if caller supplied a posterAssetId; never trust raw client posterPath strings (IDOR prevention)
    let customPosterPath: string | null = null;
    if (posterAssetId) {
      const [posterRow] = await db
        .select({
          filePath: mediaAssets.filePath,
          mediaType: mediaAssets.mediaType,
          uploaderId: mediaAssets.uploaderId,
          uploadSessionHash: mediaAssets.uploadSessionHash,
        })
        .from(mediaAssets)
        .where(and(eq(mediaAssets.id, posterAssetId), isNull(mediaAssets.albumId), isNull(mediaAssets.postId)))
        .limit(1);
      if (
        posterRow &&
        posterRow.mediaType === 'image' &&
        ((user && posterRow.uploaderId === user.userId) || (!user && sessionHash && posterRow.uploadSessionHash === sessionHash))
      ) {
        customPosterPath = posterRow.filePath;
      }
    }

    const parsed = parseExternalMediaInput(rawInput, mode);
    if (!parsed) {
      return NextResponse.json(
        { error: 'Unsupported or invalid HTTPS external image/embed URL.' },
        { status: 400 }
      );
    }

    const urlBlocked = await checkExternalUrlBlocked(parsed.url);
    if (urlBlocked.matched) {
      await recordUploadStrike({
        userId: user?.userId ?? null,
        ipAddress: getClientIp(request),
        fingerprintId: urlBlocked.fingerprintId,
        category: urlBlocked.category || 'other',
        actionTaken: 'external_url_blocked',
      });
      return NextResponse.json(
        {
          blocked: true,
          category: urlBlocked.category,
          error: buildBlockedWarningMessage(urlBlocked.category),
        },
        { status: 451 }
      );
    }

    let resolvedFileUrl = parsed.url;
    let savedPosterPath = customPosterPath;

    // Best-effort safe thumbnail mirror to local storage (ready for R2) so SEO & grids never break
    if (!savedPosterPath) {
      try {
        if (parsed.epornerVideoId) {
          const epornerThumb = await fetchEpornerApiThumbUrl(parsed.epornerVideoId);
          if (epornerThumb) {
            const thumbRes = await safeFetchBytes(epornerThumb, 5 * 1024 * 1024);
            if (thumbRes && thumbRes.contentType.startsWith('image/')) {
              savedPosterPath = await saveThumbnailFromBuffer(thumbRes.buffer, parsed.host);
            }
          }
        }
        if (!savedPosterPath) {
          const fetched = await safeFetchBytes(parsed.pageUrl, 5 * 1024 * 1024);
          if (fetched) {
            if (fetched.contentType.startsWith('image/')) {
              savedPosterPath = await saveThumbnailFromBuffer(fetched.buffer, parsed.host);
            } else if (fetched.contentType.includes('text/html')) {
              const html = fetched.buffer.toString('utf8').slice(0, 250_000);
              const metaImg = extractMetaImageFromHtml(html, fetched.finalUrl);
              if (metaImg) {
                if (parsed.sourceType === 'external_image' && isAllowedImageHost(new URL(metaImg).hostname)) {
                  resolvedFileUrl = metaImg;
                }
                const imgRes = await safeFetchBytes(metaImg, 5 * 1024 * 1024);
                if (imgRes && imgRes.contentType.startsWith('image/')) {
                  savedPosterPath = await saveThumbnailFromBuffer(imgRes.buffer, parsed.host);
                }
              }
            }
          }
        }
      } catch {
        // Non-fatal: external media can still attach without auto-fetched poster or with user-supplied cover
      }
    }

    const assetId = crypto.randomUUID();
    const displayName = `${parsed.providerLabel} (${parsed.mediaType === 'video' ? 'Embed' : 'Image'})`;

    await db.insert(mediaAssets).values({
      id: assetId,
      mediaType: parsed.mediaType,
      sourceType: parsed.sourceType,
      externalHost: parsed.host,
      filePath: resolvedFileUrl,
      posterPath: savedPosterPath,
      originalName: displayName,
      formattedName: displayName,
      mimeType: parsed.sourceType === 'embed' ? 'text/html' : 'image/jpeg',
      fileSize: 0,
      uploaderId: user?.userId ?? null,
      uploadSessionHash: sessionHash,
      exifStripped: 1,
      createdAt: new Date(),
    });

    const response = NextResponse.json({
      success: true,
      asset: {
        id: assetId,
        filePath: resolvedFileUrl,
        posterPath: savedPosterPath,
        mediaType: parsed.mediaType,
        sourceType: parsed.sourceType,
        externalHost: parsed.host,
        originalName: displayName,
        formattedName: displayName,
        fileSize: 0,
      },
    });

    if (isNewUploadSession && uploadSession) {
      response.cookies.set(UPLOAD_SESSION_COOKIE, uploadSession, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 60 * 60 * 24,
        path: '/',
      });
    }

    return response;
  } catch (error) {
    console.error('External media attach error:', error);
    return NextResponse.json({ error: 'Failed to attach external media URL.' }, { status: 500 });
  }
}

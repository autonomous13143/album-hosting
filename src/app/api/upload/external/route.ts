import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { canModerate, getCurrentUser } from '@/lib/auth';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import { getSiteSettings } from '@/lib/site-settings';
import { isAllowedImageHost, parseExternalMediaInput } from '@/lib/external-media';
import { saveThumbnailFromBuffer } from '@/lib/storage';

const UPLOAD_SESSION_COOKIE = 'media_upload_session';

function isPrivateIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    );
  }
  return true;
}

async function assertSafePublicUrl(urlStr: string): Promise<URL> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') throw new Error('HTTPS required');
  const records = await dns.promises.lookup(parsed.hostname, { all: true });
  if (!records || records.length === 0) throw new Error('DNS resolution failed');
  for (const r of records) {
    if (isPrivateIpAddress(r.address)) {
      throw new Error('Blocked private network target');
    }
  }
  return parsed;
}

async function safeFetchBytes(urlStr: string, maxBytes: number, hops = 0): Promise<{ buffer: Buffer; contentType: string; finalUrl: string } | null> {
  if (hops > 2) return null;
  const safeUrl = await assertSafePublicUrl(urlStr);
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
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
    const rateCheck = checkRateLimit(request, 'upload');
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

    const body = await request.json();
    const rawInput = typeof body.url === 'string' ? body.url.trim() : '';
    const mode = body.mode === 'embed' || body.mode === 'external_image' ? body.mode : 'auto';
    const customPosterPath = typeof body.posterPath === 'string' && body.posterPath.startsWith('/uploads/')
      ? body.posterPath.trim()
      : null;

    const parsed = parseExternalMediaInput(rawInput, mode);
    if (!parsed) {
      return NextResponse.json(
        { error: 'Unsupported or invalid HTTPS external image/embed URL.' },
        { status: 400 }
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

    const cookieStore = await cookies();
    let uploadSession = user ? null : cookieStore.get(UPLOAD_SESSION_COOKIE)?.value || null;
    const isNewUploadSession = !user && !uploadSession;
    if (isNewUploadSession) uploadSession = crypto.randomBytes(32).toString('hex');
    const sessionHash = uploadSession ? crypto.createHash('sha256').update(uploadSession).digest('hex') : null;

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

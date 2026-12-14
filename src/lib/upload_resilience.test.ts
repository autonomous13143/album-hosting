import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { eq } from 'drizzle-orm';

const mockCookieJar = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockCookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      mockCookieJar.set(name, value);
    },
    delete: (name: string) => {
      mockCookieJar.delete(name);
    },
  }),
}));

import { db, ensureDbInitialized } from '@/db';
import { mediaAssets } from '@/db/schema';
import { CHUNK_SIZE, getChunkSessionDir, MAX_ANONYMOUS_ALBUM_SIZE, UPLOAD_DIR } from '@/lib/storage';
import { registerBlockedFingerprint } from '@/lib/fingerprint';
import { updateSiteSettings } from '@/lib/site-settings';
import { POST as uploadInitPost, DELETE as uploadInitDelete } from '@/app/api/upload/init/route';
import { PUT as uploadChunkPut } from '@/app/api/upload/chunk/route';
import { POST as uploadFinalizePost } from '@/app/api/upload/finalize/route';
import { POST as uploadDirectPost, DELETE as uploadAssetDelete } from '@/app/api/upload/route';
import { POST as uploadCompletePost } from '@/app/api/upload/complete/route';

function syncCookiesFromResponse(res: Response) {
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) return;
  const match = /media_upload_session=([^;]+)/.exec(setCookie);
  if (match?.[1]) {
    mockCookieJar.set('media_upload_session', match[1]);
  }
}

describe('Network-Resilient Chunked Uploads & Lifecycle Cleanup', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
  });

  beforeEach(async () => {
    mockCookieJar.clear();
    await updateSiteSettings({ blockPublicUploads: false });
  });

  it('mints anonymous session cookie, resumes after IP switch, strips EXIF, and cleans up via DELETE', async () => {
    // Create a ~2.2 MB JPEG with EXIF metadata so it spans 2 chunks (2 MB + ~0.2 MB)
    const baseJpeg = await sharp({
      create: { width: 1200, height: 1200, channels: 3, background: { r: 60, g: 130, b: 200 } },
    })
      .jpeg({ quality: 92 })
      .withExif({ IFD0: { Make: 'ResumeTestCamera', Copyright: 'PrivateGPS' } })
      .toBuffer();

    const paddingNeeded = Math.max(0, CHUNK_SIZE + 128 * 1024 - baseJpeg.length);
    const largeJpeg = paddingNeeded > 0 ? Buffer.concat([baseJpeg, Buffer.alloc(paddingNeeded, 0)]) : baseJpeg;
    const sha256 = crypto.createHash('sha256').update(largeJpeg).digest('hex');

    // 1. Initialize upload from IP #1 (cellular)
    const initReq1 = new Request('http://localhost/api/upload/init', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.10',
      },
      body: JSON.stringify({
        fileName: 'network-switch-shot.jpg',
        mimeType: 'image/jpeg',
        fileSize: largeJpeg.length,
        fingerprint: `${largeJpeg.length}:testfp`,
        sha256,
      }),
    });

    const initRes1 = await uploadInitPost(initReq1);
    expect(initRes1.status).toBe(200);
    expect(initRes1.headers.get('set-cookie')).toContain('media_upload_session=');
    syncCookiesFromResponse(initRes1);

    const initData1 = await initRes1.json();
    expect(initData1.uploadId).toMatch(/^[a-f0-9]{32}$/);
    expect(initData1.chunkSize).toBe(CHUNK_SIZE);
    expect(initData1.totalChunks).toBe(2);
    expect(initData1.uploadedChunks).toEqual([]);

    // 2. Upload chunk 0 from IP #1
    const chunk0 = largeJpeg.subarray(0, CHUNK_SIZE);
    const chunk0Req = new Request('http://localhost/api/upload/chunk', {
      method: 'PUT',
      headers: {
        'x-forwarded-for': '198.51.100.10',
        'x-upload-id': initData1.uploadId,
        'x-upload-token': initData1.uploadToken,
        'x-chunk-index': '0',
        'x-chunk-total': String(initData1.totalChunks),
        'content-length': String(chunk0.length),
      },
      body: chunk0,
    });
    const chunk0Res = await uploadChunkPut(chunk0Req);
    expect(chunk0Res.status).toBe(200);
    const chunk0Data = await chunk0Res.json();
    expect(chunk0Data).toEqual({ ok: true, chunkIndex: 0, uploadedCount: 1 });

    // 3. Simulate network switch to Wi-Fi (completely different IP #2) and resume init
    const initReq2 = new Request('http://localhost/api/upload/init', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.77',
      },
      body: JSON.stringify({
        fileName: 'network-switch-shot.jpg',
        mimeType: 'image/jpeg',
        fileSize: largeJpeg.length,
        fingerprint: `${largeJpeg.length}:testfp`,
        sha256,
      }),
    });
    const initRes2 = await uploadInitPost(initReq2);
    expect(initRes2.status).toBe(200);
    const initData2 = await initRes2.json();
    expect(initData2.uploadId).toBe(initData1.uploadId);
    expect(initData2.uploadedChunks).toEqual([0]);

    // 4. Upload remaining chunk 1 from IP #2 using token
    const chunk1 = largeJpeg.subarray(CHUNK_SIZE);
    const chunk1Req = new Request('http://localhost/api/upload/chunk', {
      method: 'PUT',
      headers: {
        'x-forwarded-for': '203.0.113.77',
        'x-upload-id': initData2.uploadId,
        'x-upload-token': initData2.uploadToken,
        'x-chunk-index': '1',
        'x-chunk-total': String(initData2.totalChunks),
        'content-length': String(chunk1.length),
      },
      body: chunk1,
    });
    const chunk1Res = await uploadChunkPut(chunk1Req);
    expect(chunk1Res.status).toBe(200);
    expect(await chunk1Res.json()).toEqual({ ok: true, chunkIndex: 1, uploadedCount: 2 });

    // 5. Finalize from IP #2
    const finalizeReq = new Request('http://localhost/api/upload/finalize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.77',
      },
      body: JSON.stringify({
        uploadId: initData2.uploadId,
        uploadToken: initData2.uploadToken,
        albumTitle: 'WiFi Resume Album',
        index: 1,
      }),
    });
    const finalizeRes = await uploadFinalizePost(finalizeReq);
    expect(finalizeRes.status).toBe(200);
    const finalizeData = await finalizeRes.json();
    expect(finalizeData.success).toBe(true);
    expect(finalizeData.asset.id).toBeTruthy();
    expect(finalizeData.asset.exifStripped).toBe(true);

    // Chunk staging directory must be cleaned up after finalize
    expect(fs.existsSync(getChunkSessionDir(initData2.uploadId))).toBe(false);

    // Saved file on disk must exist and have EXIF stripped
    const savedDiskPath = path.join(UPLOAD_DIR, path.basename(finalizeData.asset.filePath));
    expect(fs.existsSync(savedDiskPath)).toBe(true);
    const savedMeta = await sharp(await fs.promises.readFile(savedDiskPath)).metadata();
    expect(savedMeta.exif).toBeUndefined();

    // 6. Verify DELETE /api/upload?assetId=<id> removes unattached DB row + disk files
    const delReq = new Request(`http://localhost/api/upload?assetId=${encodeURIComponent(finalizeData.asset.id)}`, {
      method: 'DELETE',
    });
    const delRes = await uploadAssetDelete(delReq);
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(savedDiskPath)).toBe(false);

    const [deletedRow] = await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, finalizeData.asset.id))
      .limit(1);
    expect(deletedRow).toBeUndefined();
  });

  it('cleans up unfinalized chunk staging dir via DELETE /api/upload/init', async () => {
    const sample = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();

    const initRes = await uploadInitPost(
      new Request('http://localhost/api/upload/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'cancel-me.png',
          mimeType: 'image/png',
          fileSize: sample.length,
          fingerprint: `${sample.length}:cancel`,
        }),
      })
    );
    syncCookiesFromResponse(initRes);
    const { uploadId } = await initRes.json();
    const sessionDir = getChunkSessionDir(uploadId);
    expect(fs.existsSync(sessionDir)).toBe(true);

    const delRes = await uploadInitDelete(
      new Request(`http://localhost/api/upload/init?uploadId=${uploadId}`, { method: 'DELETE' })
    );
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(sessionDir)).toBe(false);
  });

  it('rejects blocked Layer 1 fingerprints during init and enforces anonymous quota/session caps', async () => {
    const blockedSha = crypto.createHash('sha256').update(`blocked-${Date.now()}`).digest('hex');
    await registerBlockedFingerprint({
      sha256: blockedSha,
      mediaType: 'image',
      category: 'dmca',
    });

    const blockedRes = await uploadInitPost(
      new Request('http://localhost/api/upload/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'blocked.jpg',
          mimeType: 'image/jpeg',
          fileSize: 1024,
          fingerprint: '1024:blocked',
          sha256: blockedSha,
        }),
      })
    );
    expect(blockedRes.status).toBe(451);

    // Test 500 MB anonymous quota across active chunk staging
    mockCookieJar.set('media_upload_session', `quota-session-${Date.now()}`);
    const createdIds: string[] = [];
    // Initialize 3 x 180 MB videos -> 3rd exceeds 500 MB (360 + 180 = 540 MB)
    for (let i = 0; i < 2; i++) {
      const r = await uploadInitPost(
        new Request('http://localhost/api/upload/init', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fileName: `big-${i}.mp4`,
            mimeType: 'video/mp4',
            fileSize: 180 * 1024 * 1024,
            fingerprint: `180mb:${i}`,
          }),
        })
      );
      expect(r.status).toBe(200);
      const d = await r.json();
      createdIds.push(d.uploadId);
    }

    const overQuotaRes = await uploadInitPost(
      new Request('http://localhost/api/upload/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'big-2.mp4',
          mimeType: 'video/mp4',
          fileSize: MAX_ANONYMOUS_ALBUM_SIZE - 350 * 1024 * 1024,
          fingerprint: 'over-quota',
        }),
      })
    );
    expect(overQuotaRes.status).toBe(413);

    for (const id of createdIds) {
      await fs.promises.rm(getChunkSessionDir(id), { recursive: true, force: true });
    }
  });

  it('isolates anonymous deduplication by sessionHash in POST /api/upload', async () => {
    const pngBuf = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 255, g: 0, b: 128 } },
    })
      .png()
      .toBuffer();

    // Anonymous user A uploads PNG
    const sessionA = `anon-a-${Date.now()}`;
    mockCookieJar.set('media_upload_session', sessionA);
    const resA = await uploadDirectPost(
      new Request('http://localhost/api/upload', {
        method: 'POST',
        headers: {
          'content-type': 'image/png',
          'content-length': String(pngBuf.length),
          'x-upload-name': 'same.png',
        },
        body: new Uint8Array(pngBuf),
      })
    );
    expect(resA.status).toBe(200);
    const dataA = await resA.json();

    // Anonymous user B uploads identical PNG -> gets their own asset, NOT user A's asset
    mockCookieJar.set('media_upload_session', `anon-b-${Date.now()}`);
    const resB = await uploadDirectPost(
      new Request('http://localhost/api/upload', {
        method: 'POST',
        headers: {
          'content-type': 'image/png',
          'content-length': String(pngBuf.length),
          'x-upload-name': 'same.png',
        },
        body: new Uint8Array(pngBuf),
      })
    );
    expect(resB.status).toBe(200);
    const dataB = await resB.json();
    expect(dataB.asset.id).not.toBe(dataA.asset.id);
    expect(dataB.duplicateSkipped).toBeUndefined();

    // User B cannot delete User A's asset
    const forbidDel = await uploadAssetDelete(
      new Request(`http://localhost/api/upload?assetId=${dataA.asset.id}`, { method: 'DELETE' })
    );
    expect(forbidDel.status).toBe(403);

    // Clean up both
    await uploadAssetDelete(new Request(`http://localhost/api/upload?assetId=${dataB.asset.id}`, { method: 'DELETE' }));
    mockCookieJar.set('media_upload_session', sessionA);
    const delA = await uploadAssetDelete(
      new Request(`http://localhost/api/upload?assetId=${dataA.asset.id}`, { method: 'DELETE' })
    );
    expect(delA.status).toBe(200);
  });

  it('enforces blockPublicUploads and marks R2 complete uploads exifStripped=false', async () => {
    await updateSiteSettings({ blockPublicUploads: true });
    const lockedRes = await uploadCompletePost(
      new Request('http://localhost/api/upload/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          objectKey: 'media/test/file.jpg',
          originalName: 'file.jpg',
          mimeType: 'image/jpeg',
          fileSize: 1024,
        }),
      })
    );
    expect(lockedRes.status).toBe(403);

    await updateSiteSettings({ blockPublicUploads: false });
    const okRes = await uploadCompletePost(
      new Request('http://localhost/api/upload/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          objectKey: 'media/test/file.jpg',
          originalName: 'file.jpg',
          mimeType: 'image/jpeg',
          fileSize: 1024,
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const data = await okRes.json();
    expect(data.asset.exifStripped).toBe(false);
    await db.delete(mediaAssets).where(eq(mediaAssets.id, data.asset.id));
  });
});

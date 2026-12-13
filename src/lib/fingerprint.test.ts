import { describe, it, expect, beforeAll } from 'vitest';
import sharp from 'sharp';
import crypto from 'crypto';
import { ensureDbInitialized, db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { isPrivateOrReservedIp } from './ssrf';
import {
  checkExternalUrlBlocked,
  checkPerceptualHashBlocked,
  checkSha256Blocked,
  computeImageDHash,
  hammingDistanceHex64,
  normalizeCanonicalUrl,
  recordUploadStrike,
  registerBlockedFingerprint,
} from './fingerprint';

describe('SSRF & 2-Layer Takedown Content Fingerprinting', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
  });

  it('blocks IPv4 private, metadata, IPv4-mapped IPv6, and NAT64 addresses', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('64:ff9b::1')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
  });

  it('blocks exact SHA-256 and canonicalized external URLs', async () => {
    const sha = crypto.createHash('sha256').update(`takedown-sample-${Date.now()}`).digest('hex');
    const url = `https://example.com/media/leaked-clip?utm_source=x&fbclid=123#top`;

    await registerBlockedFingerprint({
      sha256: sha,
      externalUrl: url,
      mediaType: 'external',
      category: 'dmca',
      sourceTicketId: 'ticket-123',
    });

    const shaHit = await checkSha256Blocked(sha);
    expect(shaHit.matched).toBe(true);
    expect(shaHit.confidence).toBe('exact');
    expect(shaHit.category).toBe('dmca');

    expect(normalizeCanonicalUrl(url)).toBe('https://example.com/media/leaked-clip');
    const urlHit = await checkExternalUrlBlocked('https://EXAMPLE.COM/media/leaked-clip/?ref=abc');
    expect(urlHit.matched).toBe(true);
    expect(urlHit.confidence).toBe('exact');
  });

  it('detects resized/recompressed images via Layer 2 perceptual dHash', async () => {
    // Create a synthetic 128x128 gradient PNG
    const pixels = Buffer.alloc(128 * 128 * 3);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const i = (y * 128 + x) * 3;
        pixels[i] = (x * 2) % 256;
        pixels[i + 1] = (y * 2) % 256;
        pixels[i + 2] = ((x + y) * 2) % 256;
      }
    }
    const origPng = await sharp(pixels, { raw: { width: 128, height: 128, channels: 3 } }).png().toBuffer();
    const resizedJpg = await sharp(origPng).resize(96, 96).jpeg({ quality: 65 }).toBuffer();

    const hashOrig = await computeImageDHash(origPng);
    const hashResized = await computeImageDHash(resizedJpg);
    expect(hashOrig).toHaveLength(16);
    expect(hashResized).toHaveLength(16);
    expect(hammingDistanceHex64(hashOrig!, hashResized!)).toBeLessThanOrEqual(5);

    await registerBlockedFingerprint({
      perceptualHash: hashOrig,
      mediaType: 'image',
      category: 'non_consensual',
    });

    const match = await checkPerceptualHashBlocked(hashResized, 'image');
    expect(match.matched).toBe(true);
    expect(match.confidence).toBe('high');
    expect(match.category).toBe('non_consensual');
  });

  it('expires ALL takedown hashes after 90 days (no permanent blocks)', async () => {
    const expiredSha = crypto.randomBytes(32).toString('hex');
    const pastDate = new Date(Date.now() - 60_000);

    await registerBlockedFingerprint({
      sha256: expiredSha,
      mediaType: 'image',
      category: 'non_consensual',
      expiresAt: pastDate,
    });

    const hit = await checkSha256Blocked(expiredSha);
    expect(hit.matched).toBe(false);
  });

  it('logs blocked upload attempts as warning-only without suspending the user', async () => {
    const userId = crypto.randomUUID();
    await db.insert(users).values({
      id: userId,
      email: `strike_${Date.now()}@example.com`,
      username: `strike_${Date.now()}`,
      passwordHash: 'hash',
      role: 'user',
      status: 'active',
      createdAt: new Date(),
    });

    const r1 = await recordUploadStrike({ userId, category: 'dmca', actionTaken: 'test' });
    const r2 = await recordUploadStrike({ userId, category: 'non_consensual', actionTaken: 'test' });
    const r3 = await recordUploadStrike({ userId, category: 'csam_illegal', actionTaken: 'test' });
    expect(r1.suspended).toBe(false);
    expect(r2.suspended).toBe(false);
    expect(r3.suspended).toBe(false);

    const [u] = await db.select({ status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
    expect(u.status).toBe('active');
  });
});

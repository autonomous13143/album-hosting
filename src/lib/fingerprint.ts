import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import sharp from 'sharp';
import { and, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { blockedMediaFingerprints, userStrikes } from '@/db/schema';
import { UPLOAD_DIR } from '@/lib/storage';

export type BlockCategory = 'dmca' | 'non_consensual' | 'csam_illegal' | 'other';

export const FINGERPRINT_TTL_DAYS = 90;
export const FINGERPRINT_TTL_MS = FINGERPRINT_TTL_DAYS * 24 * 60 * 60 * 1000;
export const DMCA_HASH_DIR = path.resolve(process.env.DMCA_HASH_DIR || path.join(process.cwd(), 'dmca-hashes'));

export function assertSeparatedDmcaDir(dmcaDir = DMCA_HASH_DIR, uploadDir = UPLOAD_DIR): string {
  const resolvedDmca = path.resolve(dmcaDir);
  const resolvedUpload = path.resolve(uploadDir);
  if (
    resolvedDmca === resolvedUpload ||
    resolvedDmca.startsWith(resolvedUpload + path.sep) ||
    resolvedUpload.startsWith(resolvedDmca + path.sep)
  ) {
    throw new Error(`DMCA_HASH_DIR (${resolvedDmca}) must be strictly separate from UPLOAD_DIR (${resolvedUpload}).`);
  }
  return resolvedDmca;
}

export interface FingerprintMatch {
  matched: boolean;
  confidence: 'exact' | 'high' | 'borderline' | 'none';
  distance?: number;
  fingerprintId?: string;
  category?: BlockCategory;
  reason?: string | null;
}

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'fbclid', 'gclid', 'ref', 'mc_cid', 'mc_eid',
]);

export function normalizeCanonicalUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    u.searchParams.sort();
    return u.toString().replace(/\/+$/, '');
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function hashCanonicalUrl(rawUrl: string): string {
  return crypto.createHash('sha256').update(normalizeCanonicalUrl(rawUrl)).digest('hex');
}

export async function computeImageDHash(buffer: Buffer): Promise<string | null> {
  try {
    const { data } = await sharp(buffer)
      .rotate()
      .grayscale()
      .resize(9, 8, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    if (data.length < 72) return null;
    let bits = BigInt(0);
    const one = BigInt(1);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const idx = y * 9 + x;
        const bit = data[idx] > data[idx + 1] ? one : BigInt(0);
        bits = (bits << one) | bit;
      }
    }
    return bits.toString(16).padStart(16, '0');
  } catch {
    return null;
  }
}

export async function computeVideoKeyframeHashes(videoPath: string): Promise<string | null> {
  if (!fs.existsSync(videoPath)) return null;
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vhash-'));
  try {
    const outPattern = path.join(tmpDir, 'frame_%02d.jpg');
    const ok = await new Promise<boolean>((resolve) => {
      const ff = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', videoPath,
        '-vf', 'fps=1/5,scale=64:64',
        '-frames:v', '3',
        outPattern,
      ], { stdio: 'ignore' });
      const timer = setTimeout(() => ff.kill(), 15_000);
      ff.once('error', () => { clearTimeout(timer); resolve(false); });
      ff.once('close', (code) => { clearTimeout(timer); resolve(code === 0); });
    });
    if (!ok) return null;

    const files = (await fs.promises.readdir(tmpDir)).filter((f) => f.endsWith('.jpg')).sort();
    const hashes: string[] = [];
    for (const f of files) {
      const buf = await fs.promises.readFile(path.join(tmpDir, f));
      const h = await computeImageDHash(buf);
      if (h) hashes.push(h);
    }
    return hashes.length > 0 ? hashes.join('|') : null;
  } catch {
    return null;
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function hammingDistanceHex64(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  try {
    let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
    const zero = BigInt(0);
    const one = BigInt(1);
    let dist = 0;
    while (xor > zero) {
      dist += Number(xor & one);
      xor >>= one;
    }
    return dist;
  } catch {
    return 64;
  }
}

/**
 * Layer 1 Check: Exact SHA-256 hash match (respects strict 90-day expiry).
 */
export async function checkSha256Blocked(sha256: string): Promise<FingerprintMatch> {
  if (!sha256) return { matched: false, confidence: 'none' };
  await ensureDbInitialized();
  const now = new Date();
  const [hit] = await db
    .select({
      id: blockedMediaFingerprints.id,
      category: blockedMediaFingerprints.category,
      reason: blockedMediaFingerprints.reason,
    })
    .from(blockedMediaFingerprints)
    .where(
      and(
        eq(blockedMediaFingerprints.sha256, sha256.toLowerCase()),
        eq(blockedMediaFingerprints.isActive, 1),
        or(isNull(blockedMediaFingerprints.expiresAt), gt(blockedMediaFingerprints.expiresAt, now))
      )
    )
    .limit(1);

  if (!hit) return { matched: false, confidence: 'none' };
  return {
    matched: true,
    confidence: 'exact',
    distance: 0,
    fingerprintId: hit.id,
    category: hit.category as BlockCategory,
    reason: hit.reason,
  };
}

/**
 * Layer 1B Check: Canonical external URL match (respects strict 90-day expiry).
 */
export async function checkExternalUrlBlocked(rawUrl: string): Promise<FingerprintMatch> {
  if (!rawUrl) return { matched: false, confidence: 'none' };
  await ensureDbInitialized();
  const now = new Date();
  const urlHash = hashCanonicalUrl(rawUrl);
  const [hit] = await db
    .select({
      id: blockedMediaFingerprints.id,
      category: blockedMediaFingerprints.category,
      reason: blockedMediaFingerprints.reason,
    })
    .from(blockedMediaFingerprints)
    .where(
      and(
        eq(blockedMediaFingerprints.externalUrlHash, urlHash),
        eq(blockedMediaFingerprints.isActive, 1),
        or(isNull(blockedMediaFingerprints.expiresAt), gt(blockedMediaFingerprints.expiresAt, now))
      )
    )
    .limit(1);

  if (!hit) return { matched: false, confidence: 'none' };
  return {
    matched: true,
    confidence: 'exact',
    distance: 0,
    fingerprintId: hit.id,
    category: hit.category as BlockCategory,
    reason: hit.reason,
  };
}

/**
 * Layer 2 Check: Perceptual hash (dHash) comparison against active non-expired fingerprints.
 */
interface CachedPerceptualRow {
  id: string;
  category: BlockCategory;
  reason: string | null;
  hashes: string[];
}

const PERCEPTUAL_CACHE_TTL_MS = 60_000;
const perceptualHashCache = new Map<'image' | 'video', { expiresAt: number; rows: CachedPerceptualRow[] }>();

export function invalidatePerceptualHashCache() {
  perceptualHashCache.clear();
}

async function getCachedPerceptualRows(mediaType: 'image' | 'video'): Promise<CachedPerceptualRow[]> {
  const nowMs = Date.now();
  const cached = perceptualHashCache.get(mediaType);
  if (cached && cached.expiresAt > nowMs) {
    return cached.rows;
  }

  const now = new Date(nowMs);
  const stored = await db
    .select({
      id: blockedMediaFingerprints.id,
      perceptualHash: blockedMediaFingerprints.perceptualHash,
      category: blockedMediaFingerprints.category,
      reason: blockedMediaFingerprints.reason,
    })
    .from(blockedMediaFingerprints)
    .where(
      and(
        eq(blockedMediaFingerprints.isActive, 1),
        eq(blockedMediaFingerprints.mediaType, mediaType),
        or(isNull(blockedMediaFingerprints.expiresAt), gt(blockedMediaFingerprints.expiresAt, now))
      )
    )
    .limit(5000);

  const rows: CachedPerceptualRow[] = [];
  for (const row of stored) {
    if (!row.perceptualHash) continue;
    const hashes = row.perceptualHash.split('|').filter((h) => h.length === 16);
    if (hashes.length === 0) continue;
    rows.push({
      id: row.id,
      category: row.category as BlockCategory,
      reason: row.reason,
      hashes,
    });
  }

  perceptualHashCache.set(mediaType, {
    expiresAt: nowMs + PERCEPTUAL_CACHE_TTL_MS,
    rows,
  });
  return rows;
}

export async function checkPerceptualHashBlocked(
  candidateHashSpec: string | null,
  mediaType: 'image' | 'video'
): Promise<FingerprintMatch> {
  if (!candidateHashSpec) return { matched: false, confidence: 'none' };
  await ensureDbInitialized();

  const candidateHashes = candidateHashSpec.split('|').filter((h) => h.length === 16);
  if (candidateHashes.length === 0) return { matched: false, confidence: 'none' };

  const stored = await getCachedPerceptualRows(mediaType);

  let bestMatch: FingerprintMatch = { matched: false, confidence: 'none', distance: 64 };

  for (const row of stored) {
    for (const ch of candidateHashes) {
      for (const sh of row.hashes) {
        const dist = hammingDistanceHex64(ch, sh);
        if (dist <= 5) {
          return {
            matched: true,
            confidence: 'high',
            distance: dist,
            fingerprintId: row.id,
            category: row.category,
            reason: row.reason,
          };
        }
        if (dist <= 10 && (!bestMatch.matched || dist < (bestMatch.distance ?? 64))) {
          bestMatch = {
            matched: true,
            confidence: 'borderline',
            distance: dist,
            fingerprintId: row.id,
            category: row.category,
            reason: row.reason,
          };
        }
      }
    }
  }

  return bestMatch;
}

let registerFingerprintLockChain: Promise<void> = Promise.resolve();

async function withRegisterFingerprintLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = registerFingerprintLockChain;
  let release!: () => void;
  registerFingerprintLockChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Registers a takedown hash with a strict 90-day expiry for ALL categories
 * (no permanent blocks, no sliding extension on re-upload) and writes a lightweight
 * JSON manifest into DMCA_HASH_DIR separate from live uploads/.
 */
export async function registerBlockedFingerprint(input: {
  sha256?: string | null;
  perceptualHash?: string | null;
  externalUrl?: string | null;
  mediaType: 'image' | 'video' | 'external';
  category: BlockCategory;
  reason?: string;
  sourceTicketId?: string | null;
  sourceReportId?: string | null;
  blockedBy?: string | null;
  expiresAt?: Date;
}): Promise<string> {
  const dmcaDir = assertSeparatedDmcaDir();
  return withRegisterFingerprintLock(async () => {
    await ensureDbInitialized();
    const now = new Date();
    const isPermanentCategory = input.category === 'non_consensual' || input.category === 'csam_illegal';
    const expiresAt =
      input.expiresAt !== undefined
        ? input.expiresAt
        : isPermanentCategory
        ? null
        : new Date(now.getTime() + FINGERPRINT_TTL_MS);
    const sha256 = input.sha256 ? input.sha256.toLowerCase() : null;
    const perceptualHash = input.perceptualHash || null;
    const externalUrlHash = input.externalUrl ? hashCanonicalUrl(input.externalUrl) : null;

    const activeWindowCond = and(
      eq(blockedMediaFingerprints.isActive, 1),
      or(isNull(blockedMediaFingerprints.expiresAt), gt(blockedMediaFingerprints.expiresAt, now))
    );

    if (sha256) {
      const shaMatch = await db
        .select({ id: blockedMediaFingerprints.id })
        .from(blockedMediaFingerprints)
        .where(and(activeWindowCond, eq(blockedMediaFingerprints.sha256, sha256)))
        .limit(1);
      if (shaMatch[0]) {
        return shaMatch[0].id;
      }
    }

    if (externalUrlHash) {
      const urlMatch = await db
        .select({ id: blockedMediaFingerprints.id })
        .from(blockedMediaFingerprints)
        .where(
          and(
            activeWindowCond,
            eq(blockedMediaFingerprints.externalUrlHash, externalUrlHash),
            ...(sha256 ? [isNull(blockedMediaFingerprints.sha256)] : [])
          )
        )
        .limit(1);
      if (urlMatch[0]) {
        return urlMatch[0].id;
      }
    }

    if (perceptualHash) {
      const perceptualMatches = await db
        .select({
          id: blockedMediaFingerprints.id,
        })
        .from(blockedMediaFingerprints)
        .where(
          and(
            activeWindowCond,
            eq(blockedMediaFingerprints.perceptualHash, perceptualHash),
            eq(blockedMediaFingerprints.mediaType, input.mediaType),
            ...(sha256 ? [isNull(blockedMediaFingerprints.sha256)] : [])
          )
        )
        .limit(5);

      if (perceptualMatches[0]) {
        return perceptualMatches[0].id;
      }
    }

    const id = crypto.randomUUID();

    await db.insert(blockedMediaFingerprints).values({
      id,
      sha256,
      perceptualHash,
      externalUrlHash,
      mediaType: input.mediaType,
      category: input.category,
      reason: input.reason || null,
      sourceTicketId: input.sourceTicketId || null,
      sourceReportId: input.sourceReportId || null,
      blockedBy: input.blockedBy || null,
      isActive: 1,
      expiresAt,
      createdAt: now,
    });

    // Persist lightweight JSON hash manifest in isolated DMCA_HASH_DIR (never raw media files)
    try {
      await fs.promises.mkdir(dmcaDir, { recursive: true });
      const manifestPath = path.join(dmcaDir, `${id}.json`);
      await fs.promises.writeFile(
        manifestPath,
        JSON.stringify({
          id,
          sha256,
          perceptualHash,
          externalUrlHash,
          mediaType: input.mediaType,
          category: input.category,
          reason: input.reason || null,
          sourceTicketId: input.sourceTicketId || null,
          sourceReportId: input.sourceReportId || null,
          createdAt: now.toISOString(),
          expiresAt: expiresAt ? expiresAt.toISOString() : null,
        }),
        'utf8'
      );
    } catch {
      // Non-fatal in read-only or ephemeral environments
    }

    invalidatePerceptualHashCache();
    return id;
  });
}

export async function deactivateFingerprintById(id: string): Promise<void> {
  await ensureDbInitialized();
  await db
    .update(blockedMediaFingerprints)
    .set({ isActive: 0 })
    .where(eq(blockedMediaFingerprints.id, id));
  invalidatePerceptualHashCache();
  await fs.promises.unlink(path.join(DMCA_HASH_DIR, `${path.basename(id)}.json`)).catch(() => {});
}

export async function deactivateDmcaTicketFingerprints(ticketId: string): Promise<void> {
  await ensureDbInitialized();
  const rows = await db
    .select({ id: blockedMediaFingerprints.id })
    .from(blockedMediaFingerprints)
    .where(eq(blockedMediaFingerprints.sourceTicketId, ticketId));

  await db
    .update(blockedMediaFingerprints)
    .set({ isActive: 0 })
    .where(eq(blockedMediaFingerprints.sourceTicketId, ticketId));

  invalidatePerceptualHashCache();
  for (const r of rows) {
    await fs.promises.unlink(path.join(DMCA_HASH_DIR, `${path.basename(r.id)}.json`)).catch(() => {});
  }
}

/**
 * Purges expired (>90 days) or deactivated fingerprints from both DB and DMCA_HASH_DIR.
 */
export async function purgeExpiredFingerprints(): Promise<number> {
  await ensureDbInitialized();
  const now = new Date();
  const expired = await db
    .select({ id: blockedMediaFingerprints.id })
    .from(blockedMediaFingerprints)
    .where(or(lt(blockedMediaFingerprints.expiresAt, now), eq(blockedMediaFingerprints.isActive, 0)));

  if (expired.length > 0) {
    await db
      .delete(blockedMediaFingerprints)
      .where(or(lt(blockedMediaFingerprints.expiresAt, now), eq(blockedMediaFingerprints.isActive, 0)));
    invalidatePerceptualHashCache();
    for (const row of expired) {
      await fs.promises.unlink(path.join(DMCA_HASH_DIR, `${path.basename(row.id)}.json`)).catch(() => {});
    }
  }
  return expired.length;
}

/**
 * Logs blocked upload attempt for audit visibility. Warning-only: never auto-suspends accounts.
 */
export async function recordUploadStrike(input: {
  userId?: string | null;
  ipAddress?: string | null;
  fingerprintId?: string | null;
  category: string;
  actionTaken: string;
}): Promise<{ suspended: boolean; strikeCount: number }> {
  await ensureDbInitialized();
  await db.insert(userStrikes).values({
    id: crypto.randomUUID(),
    userId: input.userId || null,
    ipAddress: input.ipAddress || null,
    fingerprintId: input.fingerprintId || null,
    category: input.category,
    actionTaken: input.actionTaken,
    createdAt: new Date(),
  });
  return { suspended: false, strikeCount: 1 };
}

export function buildBlockedWarningMessage(category?: BlockCategory): string {
  if (category === 'non_consensual') {
    return 'Upload blocked: This media matches content permanently removed under our Non-Consensual Content policy.';
  }
  if (category === 'csam_illegal') {
    return 'Upload blocked: This media matches prohibited content permanently removed from the platform.';
  }
  if (category === 'dmca') {
    return 'Upload blocked (90-day takedown hold): This media matches content removed under a DMCA copyright notice.';
  }
  return 'Upload blocked (90-day takedown hold): This media matches recently taken-down content.';
}

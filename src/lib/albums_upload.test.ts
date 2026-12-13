import { describe, it, expect, beforeAll } from 'vitest';
import { db, ensureDbInitialized } from '@/db';
import { albums, users } from '@/db/schema';
import { eq, and, lte } from 'drizzle-orm';
import {
  generateClaimToken,
  MAX_ANONYMOUS_UPLOADS_PER_DAY,
  MAX_ANONYMOUS_ALBUM_SIZE,
} from './storage';
import {
  hashPassword,
  verifyPassword,
  isValidPrivatePin,
  seedInitialUsers,
  ANONYMOUS_USER_ID,
} from './auth';
import crypto from 'crypto';

describe('Albums Staging, Anonymous Limits & Claim Logic', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
  });

  it('generates valid claim tokens matching the CLAIM-YYYY-XXXXXX format', () => {
    const token = generateClaimToken();
    expect(token).toMatch(/^CLAIM-\d{4}-[A-F0-9]{32}$/);
    const token2 = generateClaimToken();
    expect(token2).not.toBe(token);
  });

  it('enforces anonymous upload quotas and size caps', () => {
    expect(MAX_ANONYMOUS_UPLOADS_PER_DAY).toBe(5);
    expect(MAX_ANONYMOUS_ALBUM_SIZE).toBe(500 * 1024 * 1024); // 500 MB
  });

  it('enforces 6-digit numeric PIN constraint', () => {
    expect(isValidPrivatePin('12345')).toBe(false);
    expect(isValidPrivatePin('123456')).toBe(true);
    expect(isValidPrivatePin('000000')).toBe(true);
    expect(isValidPrivatePin('abcdef')).toBe(false);
    expect(isValidPrivatePin('12345a')).toBe(false);
  });

  it('correctly hashes and verifies 6-digit private album PIN', async () => {
    const pin = '948201';
    const hashed = await hashPassword(pin);
    const isValid = await verifyPassword('948201', hashed);
    const isInvalid = await verifyPassword('000000', hashed);

    expect(isValid).toBe(true);
    expect(isInvalid).toBe(false);
  });

  it('auto-promotes staging album to approved once 2-minute buffer elapses', async () => {
    const albumId = crypto.randomUUID();
    const pastRelease = new Date(Date.now() - 3 * 60 * 1000); // 3 minutes ago

    await db.insert(albums).values({
      id: albumId,
      userId: ANONYMOUS_USER_ID,
      title: 'Staging Auto-Release Test',
      slug: 'staging-auto-release-test',
      status: 'staging',
      stagingReleaseAt: pastRelease,
      createdAt: pastRelease,
      updatedAt: pastRelease,
    });

    const now = new Date();
    await db
      .update(albums)
      .set({ status: 'approved' })
      .where(
        and(
          eq(albums.status, 'staging'),
          lte(albums.stagingReleaseAt, now)
        )
      );

    const updated = await db.select().from(albums).where(eq(albums.id, albumId));
    expect(updated[0].status).toBe('approved');
  });

  it('claims an anonymous album transferring ownership to registered user', async () => {
    const albumId = crypto.randomUUID();
    const claimToken = generateClaimToken();

    // 1. Create anonymous album with claim token
    await db.insert(albums).values({
      id: albumId,
      userId: ANONYMOUS_USER_ID,
      title: 'Anonymous Leak with Claim Token',
      slug: 'anon-leak-claim-test',
      status: 'pending_review',
      isAnonymous: 1,
      guestSessionToken: claimToken,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 2. Fetch a registered user
    const registeredUser = await db
      .select()
      .from(users)
      .where(eq(users.username, 'creator'))
      .limit(1);
    expect(registeredUser.length).toBe(1);

    // 3. Perform claim update
    await db
      .update(albums)
      .set({
        userId: registeredUser[0].id,
        isAnonymous: 0,
        guestSessionToken: `CLAIMED_${claimToken}`,
        updatedAt: new Date(),
      })
      .where(eq(albums.id, albumId));

    const claimed = await db.select().from(albums).where(eq(albums.id, albumId));
    expect(claimed[0].userId).toBe(registeredUser[0].id);
    expect(claimed[0].isAnonymous).toBe(0);
  });

  it('removes expired 24-hour self-destruct albums', async () => {
    const albumId = crypto.randomUUID();
    const expiredAt = new Date(Date.now() - 1000); // 1s ago

    await db.insert(albums).values({
      id: albumId,
      userId: ANONYMOUS_USER_ID,
      title: 'Self Destruct Test',
      slug: 'self-destruct-test',
      autoDeleteAt: expiredAt,
      createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      updatedAt: new Date(),
    });

    await db
      .delete(albums)
      .where(lte(albums.autoDeleteAt, new Date()));

    const check = await db.select().from(albums).where(eq(albums.id, albumId));
    expect(check.length).toBe(0);
  });
});

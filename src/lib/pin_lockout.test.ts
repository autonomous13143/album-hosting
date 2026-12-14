import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { db, ensureDbInitialized } from '@/db';
import { albums, pinLockouts } from '@/db/schema';
import { ANONYMOUS_USER_ID, ensureAnonymousUserExists } from './auth';
import { getPinLockoutStatus, recordPinFailure, clearPinLockout } from './ratelimit';
import { eq } from 'drizzle-orm';

describe('Private Album Progressive PIN Lockout', () => {
  let albumId: string;
  let otherAlbumId: string;

  beforeAll(async () => {
    await ensureDbInitialized();
    await ensureAnonymousUserExists();

    const now = new Date();
    albumId = crypto.randomUUID();
    otherAlbumId = crypto.randomUUID();

    await db.insert(albums).values([
      {
        id: albumId,
        userId: ANONYMOUS_USER_ID,
        title: 'PIN Lockout Test Album',
        slug: `pin-lockout-test-${albumId.slice(0, 8)}`,
        visibility: 'unlisted',
        pinHash: 'dummy-hash',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: otherAlbumId,
        userId: ANONYMOUS_USER_ID,
        title: 'PIN Lockout Other Album',
        slug: `pin-lockout-other-${otherAlbumId.slice(0, 8)}`,
        visibility: 'unlisted',
        pinHash: 'dummy-hash',
        createdAt: now,
        updatedAt: now,
      },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces exact progressive lockout sequence (5 -> 10m, 8 -> 30m, 11 -> 30m) and clears on success', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));

    const actor = `ip:203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const otherActor = `user:other-${crypto.randomUUID()}`;

    const initial = await getPinLockoutStatus(albumId, actor);
    expect(initial).toMatchObject({
      locked: false,
      failures: 0,
      lockedUntil: null,
      retryAfterSeconds: 0,
      attemptsRemaining: 5,
    });

    // Failures 1..4 do not lock
    for (let i = 1; i <= 4; i++) {
      const s = await recordPinFailure(albumId, actor);
      expect(s.locked).toBe(false);
      expect(s.failures).toBe(i);
      expect(s.retryAfterSeconds).toBe(0);
    }

    // Failure 5 triggers 10-minute lock (600s)
    const lock1 = await recordPinFailure(albumId, actor);
    expect(lock1.locked).toBe(true);
    expect(lock1.failures).toBe(5);
    expect(lock1.retryAfterSeconds).toBe(600);

    // Attempting while locked MUST NOT increment failures
    const whileLocked = await recordPinFailure(albumId, actor);
    expect(whileLocked.locked).toBe(true);
    expect(whileLocked.failures).toBe(5);

    // Isolation check: another actor or another album is unaffected
    expect((await getPinLockoutStatus(albumId, otherActor)).locked).toBe(false);
    expect((await getPinLockoutStatus(otherAlbumId, actor)).locked).toBe(false);

    // Advance past 10 minutes
    vi.advanceTimersByTime(10 * 60 * 1000 + 1000);
    const afterLock1 = await getPinLockoutStatus(albumId, actor);
    expect(afterLock1.locked).toBe(false);
    expect(afterLock1.failures).toBe(5);
    expect(afterLock1.retryAfterSeconds).toBe(0);

    // Failures 6..7 do not lock
    const f6 = await recordPinFailure(albumId, actor);
    expect(f6.locked).toBe(false);
    expect(f6.failures).toBe(6);
    const f7 = await recordPinFailure(albumId, actor);
    expect(f7.locked).toBe(false);
    expect(f7.failures).toBe(7);

    // Failure 8 triggers 30-minute lock (1800s)
    const lock2 = await recordPinFailure(albumId, actor);
    expect(lock2.locked).toBe(true);
    expect(lock2.failures).toBe(8);
    expect(lock2.retryAfterSeconds).toBe(1800);

    // Still locked -> does not increment
    const whileLocked2 = await recordPinFailure(albumId, actor);
    expect(whileLocked2.failures).toBe(8);

    // Advance past 30 minutes
    vi.advanceTimersByTime(30 * 60 * 1000 + 1000);
    expect((await getPinLockoutStatus(albumId, actor)).locked).toBe(false);

    // Failures 9..10 do not lock, failure 11 triggers another 30-minute lock
    expect((await recordPinFailure(albumId, actor)).locked).toBe(false);
    expect((await recordPinFailure(albumId, actor)).locked).toBe(false);
    const lock3 = await recordPinFailure(albumId, actor);
    expect(lock3.locked).toBe(true);
    expect(lock3.failures).toBe(11);
    expect(lock3.retryAfterSeconds).toBe(1800);

    // Correct PIN clears lockout from DB and cache
    await clearPinLockout(albumId, actor);
    const cleared = await getPinLockoutStatus(albumId, actor);
    expect(cleared).toMatchObject({
      locked: false,
      failures: 0,
      lockedUntil: null,
      retryAfterSeconds: 0,
      attemptsRemaining: 5,
    });
    const dbRows = await db.select().from(pinLockouts).where(eq(pinLockouts.albumId, albumId));
    expect(dbRows.some((r) => r.actorKey === actor)).toBe(false);
  });

  it('atomically serializes 5 parallel recordPinFailure calls without lost updates', async () => {
    const actor = `ip:198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => recordPinFailure(albumId, actor))
    );
    const [row] = await db
      .select()
      .from(pinLockouts)
      .where(eq(pinLockouts.id, `${albumId}:${actor}`))
      .limit(1);

    expect(row?.failures).toBe(5);
    expect(results.some((r) => r.locked && r.retryAfterSeconds === 600)).toBe(true);
    await clearPinLockout(albumId, actor);
  });
});

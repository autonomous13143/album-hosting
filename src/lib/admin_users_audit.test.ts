import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { eq } from 'drizzle-orm';

const mockCookieJar = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockCookieJar.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (nameOrObj: string | { name: string; value: string }, val?: string) => {
      if (typeof nameOrObj === 'string') {
        if (val !== undefined) mockCookieJar.set(nameOrObj, val);
      } else if (nameOrObj && typeof nameOrObj.name === 'string') {
        mockCookieJar.set(nameOrObj.name, nameOrObj.value);
      }
    },
    delete: (name: string) => {
      mockCookieJar.delete(name);
    },
  }),
  headers: async () => new Headers(),
}));

import { db, ensureDbInitialized } from '@/db';
import { moderationLogs, users } from '@/db/schema';
import {
  ANONYMOUS_USER_ID,
  COOKIE_NAME,
  createSessionToken,
  ensureAnonymousUserExists,
  hashPassword,
  seedInitialUsers,
} from './auth';
import { POST as adminUsersPost } from '@/app/api/admin/users/route';
import { POST as adminPrunePost } from '@/app/api/admin/prune/route';

describe('Admin user protection and deletion audit trail', () => {
  let adminUserId = '';

  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
    await ensureAnonymousUserExists();

    const adminRows = await db
      .select({ id: users.id, username: users.username, email: users.email })
      .from(users)
      .where(eq(users.role, 'admin'))
      .limit(1);
    adminUserId = adminRows[0].id;
  });

  beforeEach(async () => {
    mockCookieJar.clear();
    const token = await createSessionToken({
      userId: adminUserId,
      username: 'uadmin',
      email: 'uadmin@albumhosting.local',
      role: 'admin',
    });
    mockCookieJar.set(COOKIE_NAME, token);
  });

  it('blocks deleting, banning, or changing role of the anonymous system user', async () => {
    for (const payload of [
      { action: 'delete', targetUserId: ANONYMOUS_USER_ID },
      { action: 'ban', targetUserId: ANONYMOUS_USER_ID, banDuration: '7d' },
      { action: 'setRole', targetUserId: ANONYMOUS_USER_ID, role: 'user' },
    ]) {
      const req = new Request('http://localhost:3000/api/admin/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const res = await adminUsersPost(req);
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toContain('protected');
    }

    const anonAfter = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, ANONYMOUS_USER_ID))
      .limit(1);
    expect(anonAfter).toHaveLength(1);
  });

  it('records deleted user IP and details in moderation_logs and allows pruning them', async () => {
    const targetId = `del-test-${crypto.randomUUID()}`;
    const targetUsername = `deluser_${Date.now()}`;
    const targetEmail = `${targetUsername}@example.test`;
    const targetIp = '203.0.113.42';

    await db.insert(users).values({
      id: targetId,
      username: targetUsername,
      email: targetEmail,
      passwordHash: await hashPassword('TempPass123!'),
      role: 'user',
      status: 'active',
      ipAddress: targetIp,
      createdAt: new Date(),
    });

    const delReq = new Request('http://localhost:3000/api/admin/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'delete', targetUserId: targetId }),
    });
    const delRes = await adminUsersPost(delReq);
    expect(delRes.status).toBe(200);

    const deletedUser = await db.select().from(users).where(eq(users.id, targetId));
    expect(deletedUser).toHaveLength(0);

    const logs = await db
      .select()
      .from(moderationLogs)
      .where(eq(moderationLogs.entityId, targetId));
    expect(logs).toHaveLength(1);
    expect(logs[0].entityType).toBe('user');
    expect(logs[0].action).toBe('delete');
    expect(logs[0].reason).toContain(`@${targetUsername}`);
    expect(logs[0].reason).toContain(targetIp);
    expect(logs[0].reason).toContain(targetEmail);

    // Verify admin can purge the log on demand via /api/admin/prune
    const today = new Date().toISOString().slice(0, 10);
    const pruneReq = new Request('http://localhost:3000/api/admin/prune', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        categories: ['mod_logs'],
        timeline: 'custom',
        startDate: today,
        endDate: today,
        dryRun: false,
      }),
    });
    const pruneRes = await adminPrunePost(pruneReq);
    expect(pruneRes.status).toBe(200);

    const logsAfterPrune = await db
      .select()
      .from(moderationLogs)
      .where(eq(moderationLogs.entityId, targetId));
    expect(logsAfterPrune).toHaveLength(0);
  });
});

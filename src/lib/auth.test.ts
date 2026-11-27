import { describe, it, expect, beforeAll } from 'vitest';
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  canManageContent,
  canModerate,
  isAdmin,
  canBypassPrivatePin,
  isValidPrivatePin,
  seedInitialUsers,
  type SessionPayload,
} from './auth';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';

describe('Auth & RBAC Logic', () => {
  beforeAll(async () => {
    await ensureDbInitialized();
    await seedInitialUsers();
  });

  it('hashes and verifies passwords accurately', async () => {
    const raw = 'SuperSecret123!';
    const hashed = await hashPassword(raw);
    expect(await verifyPassword(raw, hashed)).toBe(true);
    expect(await verifyPassword('WrongPassword', hashed)).toBe(false);
  });

  it('signs and decodes valid JWT sessions', async () => {
    const payload: SessionPayload = {
      userId: 'user-xyz-123',
      email: 'alex@example.com',
      username: 'alex',
      role: 'user',
    };

    const token = await createSessionToken(payload);
    const decoded = await verifySessionToken(token);

    expect(decoded).not.toBeNull();
    expect(decoded?.userId).toBe(payload.userId);
    expect(decoded?.role).toBe('user');
  });

  it('rejects tampered or invalid tokens', async () => {
    const decoded = await verifySessionToken('invalid.token.structure');
    expect(decoded).toBeNull();
  });

  it('enforces RBAC permissions', () => {
    const regularUser: SessionPayload = {
      userId: 'user-1',
      email: 'u1@test.com',
      username: 'u1',
      role: 'user',
    };
    const modUser: SessionPayload = {
      userId: 'mod-1',
      email: 'm1@test.com',
      username: 'm1',
      role: 'moderator',
    };
    const adminUser: SessionPayload = {
      userId: 'admin-1',
      email: 'a1@test.com',
      username: 'a1',
      role: 'admin',
    };

    // User can manage own content
    expect(canManageContent(regularUser, 'user-1')).toBe(true);
    expect(canManageContent(regularUser, 'user-2')).toBe(false);

    // Admin can manage everything
    expect(canManageContent(adminUser, 'user-1')).toBe(true);
    expect(canManageContent(adminUser, 'user-2')).toBe(true);

    // Moderation rights
    expect(canModerate(regularUser)).toBe(false);
    expect(canModerate(modUser)).toBe(true);
    expect(canModerate(adminUser)).toBe(true);

    // Admin exclusive rights
    expect(isAdmin(regularUser)).toBe(false);
    expect(isAdmin(modUser)).toBe(false);
    expect(isAdmin(adminUser)).toBe(true);

    // Private PIN bypass rights: ONLY Admin, never Moderator
    expect(canBypassPrivatePin(regularUser)).toBe(false);
    expect(canBypassPrivatePin(modUser)).toBe(false);
    expect(canBypassPrivatePin(adminUser)).toBe(true);
  });

  it('enforces minimum 6-digit PIN validation for private albums', () => {
    expect(isValidPrivatePin('12345')).toBe(false); // only 5 digits
    expect(isValidPrivatePin('1234')).toBe(false);  // 4 digits
    expect(isValidPrivatePin('abcdef')).toBe(false); // non-digits
    expect(isValidPrivatePin('123456')).toBe(true); // 6 digits valid
    expect(isValidPrivatePin('987654321')).toBe(true); // 9 digits valid
  });

  it('seeds default admin, moderator, and creator accounts', async () => {
    const admin = await db.select().from(users).where(eq(users.email, 'admin@site.local'));
    expect(admin.length).toBe(1);
    expect(admin[0].role).toBe('admin');

    const mod = await db.select().from(users).where(eq(users.email, 'mod@site.local'));
    expect(mod.length).toBe(1);
    expect(mod[0].role).toBe('moderator');

    const anon = await db.select().from(users).where(eq(users.id, 'anonymous-system-user'));
    expect(anon.length).toBe(1);
    expect(anon[0].role).toBe('anonymous');
    expect(anon[0].username).toBe('anonymous');
  });
});


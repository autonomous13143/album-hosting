import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { db, ensureDbInitialized } from '@/db';
import { users } from '@/db/schema';
import { eq, or } from 'drizzle-orm';
import crypto from 'crypto';
import { getCached, setCached, invalidateCachePrefix } from '@/lib/cache';

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required in production.');
}
const JWT_SECRET_STRING = process.env.JWT_SECRET || 'dev_only_insecure_jwt_secret_do_not_use_in_production';
const JWT_SECRET = new TextEncoder().encode(JWT_SECRET_STRING);
export const COOKIE_NAME = 'site_session';

export type UserRole = 'anonymous' | 'user' | 'moderator' | 'admin';

export interface SessionPayload {
  userId: string;
  email: string;
  username: string;
  role: UserRole;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export function hashOtpCode(email: string, code: string): string {
  return crypto
    .createHmac('sha256', JWT_SECRET_STRING)
    .update(`${email.toLowerCase().trim()}:${code.trim()}`)
    .digest('hex');
}

export function shouldUseSecureCookie(request: Request): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  const forwardedProto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (forwardedProto === 'https') return true;
  if (forwardedProto === 'http') return false;
  return request.url.startsWith('https://');
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(JWT_SECRET);
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    return {
      userId: payload.userId as string,
      email: payload.email as string,
      username: payload.username as string,
      role: payload.role as UserRole,
    };
  } catch {
    return null;
  }
}

/**
 * Client IP behind reverse proxies. The FIRST x-forwarded-for entry is attacker-controlled
 * (clients can send their own header), so we take the entry added by our own trusted proxy:
 * the Nth from the right, N = TRUSTED_PROXY_HOPS (default 1, e.g. a single nginx/Caddy).
 * Set TRUSTED_PROXY_HOPS=0 if the app is exposed directly to the internet.
 */
export function getClientIp(request: Request): string {
  const hops = Math.max(0, parseInt(process.env.TRUSTED_PROXY_HOPS ?? '1', 10) || 0);
  if (hops > 0) {
    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded) {
      const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.length > 0) return parts[Math.max(0, parts.length - hops)];
    }
    const realIp = request.headers.get('x-real-ip');
    if (realIp) return realIp.trim();
  }
  return '127.0.0.1';
}

export async function getCurrentUser(): Promise<SessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;
    const session = await verifySessionToken(token);
    if (!session) return null;

    const cacheKey = `user-session:${session.userId}`;
    const cachedUser = getCached<SessionPayload | null>(cacheKey);
    if (cachedUser !== null) {
      return cachedUser;
    }

    // Check live user record (role, status, ban expiry) so role promotions/demotions take effect cleanly
    const userRecords = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        role: users.role,
        status: users.status,
        bannedAt: users.bannedAt,
        banExpiresAt: users.banExpiresAt,
      })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    if (userRecords.length === 0) {
      return null;
    }

    const u = userRecords[0];
    if (u.status === 'banned') {
      const now = new Date();
      if (u.banExpiresAt && u.banExpiresAt <= now) {
        // Temporary ban has expired, auto-unban
        await db.update(users).set({ status: 'active', bannedAt: null, banExpiresAt: null, banReason: null }).where(eq(users.id, u.id));
        invalidateCachePrefix(`user-session:${u.id}`);
      } else {
        return null; // Active ban, deny session
      }
    } else if (u.status !== 'active') {
      return null; // Suspended or non-active user, deny session
    }

    const resolved: SessionPayload = {
      userId: u.id,
      email: u.email,
      username: u.username,
      role: u.role as UserRole,
    };
    // Short 5s TTL coalesces bursts of concurrent requests on one page load
    setCached(cacheKey, resolved, 5_000);
    return resolved;
  } catch {
    return null;
  }
}


/**
 * Checks role hierarchies and permissions.
 */
export function canManageContent(user: SessionPayload | null, authorId: string): boolean {
  if (!user) return false;
  // Admin can manage everything
  if (user.role === 'admin') return true;
  // Registered user or moderator can manage their own uploads
  return user.userId === authorId;
}

export function canModerate(user: SessionPayload | null): boolean {
  if (!user) return false;
  return user.role === 'moderator' || user.role === 'admin';
}

export function isAdmin(user: SessionPayload | null): boolean {
  if (!user) return false;
  return user.role === 'admin';
}

/**
 * Strict Authority Rule: ONLY Administrators can inspect private albums
 * without a PIN to protect the community from illegal content.
 * Normal moderators CANNOT bypass private album PINs.
 */
export function canBypassPrivatePin(user: SessionPayload | null): boolean {
  if (!user) return false;
  return user.role === 'admin';
}

/**
 * Enforces 4-12 digit numeric PIN requirement for private albums.
 */
export function isValidPrivatePin(pin: string): boolean {
  if (typeof pin !== 'string') return false;
  return /^\d{4,12}$/.test(pin);
}

export function getPinActorKey(request: Request, user: { userId: string } | null): string {
  if (user?.userId) return `user:${user.userId}`;
  return `ip:${getClientIp(request)}`;
}

export const ANONYMOUS_USER_ID = 'anonymous-system-user';

export async function ensureAnonymousUserExists() {
  await ensureDbInitialized();
  const existing = await db
    .select()
    .from(users)
    .where(or(eq(users.id, ANONYMOUS_USER_ID), eq(users.username, 'anonymous')))
    .limit(1);
  if (existing.length === 0) {
    const anonPass = await hashPassword(crypto.randomBytes(16).toString('hex'));
    await db.insert(users).values({
      id: ANONYMOUS_USER_ID,
      username: 'anonymous',
      email: 'anonymous@albumhosting.local',
      passwordHash: anonPass,
      role: 'anonymous',
      status: 'active',
      createdAt: new Date(),
    });
  }
}

/**
 * Seeds default demo accounts if missing or resets them to known credentials.
 */
export async function seedInitialUsers() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seedInitialUsers() is disabled in production.');
  }
  await ensureDbInitialized();
  await ensureAnonymousUserExists();

  const ensureUser = async (username: string, email: string, passwordPlain: string, role: UserRole) => {
    const existing = await db.select().from(users).where(eq(users.username, username)).limit(1);
    const passwordHash = await hashPassword(passwordPlain);

    if (existing.length === 0) {
      await db.insert(users).values({
        id: crypto.randomUUID(),
        username,
        email,
        passwordHash,
        role,
        status: 'active',
        isModHighlighted: role === 'moderator' || role === 'admin' ? 1 : 0,
        createdAt: new Date(),
      });
    } else {
      await db
        .update(users)
        .set({
          passwordHash,
          email,
          role,
          status: 'active',
          isModHighlighted: role === 'moderator' || role === 'admin' ? 1 : 0,
        })
        .where(eq(users.username, username));
    }
  };

  await ensureUser('admin', 'admin@site.local', 'Admin1234!', 'admin');
  await ensureUser('moderator', 'mod@site.local', 'Mod1234!', 'moderator');
  await ensureUser('creator', 'creator@site.local', 'User1234!', 'user');
}

export const albumAccessCookieName = (albumId: string) => `album_access_${albumId}`;

export async function setAlbumAccessCookie(albumId: string): Promise<void> {
  const token = await new SignJWT({ albumId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(JWT_SECRET);
  const cookieStore = await cookies();
  cookieStore.set(albumAccessCookieName(albumId), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 3600,
  });
}

export async function hasAlbumAccessCookie(albumId: string): Promise<boolean> {
  try {
    const token = (await cookies()).get(albumAccessCookieName(albumId))?.value;
    if (!token) return false;
    const { payload } = await jwtVerify(token, JWT_SECRET);
    return payload.albumId === albumId;
  } catch {
    return false;
  }
}


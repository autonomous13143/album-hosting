import { NextResponse } from 'next/server';
import { collectUserFiles, removeFiles } from '@/lib/purge';
import { db, ensureDbInitialized } from '@/db';
import { users, albums, dmcaTickets, moderationLogs, reports } from '@/db/schema';
import { eq, desc, and, lte, inArray, count } from 'drizzle-orm';
import crypto from 'crypto';
import { ANONYMOUS_USER_ID, getCurrentUser, isAdmin } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { invalidateCachePrefix } from '@/lib/cache';

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const allUsers = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        status: users.status,
        ipAddress: users.ipAddress, // Strictly internal for administrators (never rendered in public profiles)
        lastActiveAt: users.lastActiveAt,
        bannedAt: users.bannedAt,
        banReason: users.banReason,
        banExpiresAt: users.banExpiresAt,
        isModHighlighted: users.isModHighlighted,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt));

    // Get album count for each user
    const userAlbumCounts = await db
      .select({
        userId: albums.userId,
        count: count(albums.id),
      })
      .from(albums)
      .groupBy(albums.userId);

    const countsMap = new Map<string, number>();
    for (const row of userAlbumCounts) {
      countsMap.set(row.userId, Number(row.count) || 0);
    }

    const enriched = allUsers.map((u) => ({
      ...u,
      albumCount: countsMap.get(u.id) || 0,
    }));

    return NextResponse.json({ users: enriched });
  } catch (error) {
    console.error('Fetch admin users error:', error);
    return NextResponse.json({ error: 'Failed to retrieve users.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const rateCheck = await checkRateLimitAsync(request, 'auth');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const currentUser = await getCurrentUser();

    if (!currentUser || !isAdmin(currentUser)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json();
    const { action, targetUserId, banDuration, banReason, role, pruneDays, username, displayName, email, bio, status, newPassword } = body;

    if (action === 'pruneDmca') {
      const days = typeof pruneDays === 'number' && pruneDays > 0 ? pruneDays : 90;
      const cutoffDate = new Date(Date.now() - (days * 24 * 60 * 60 * 1000));

      await db
        .delete(dmcaTickets)
        .where(
          and(
            lte(dmcaTickets.createdAt, cutoffDate),
            inArray(dmcaTickets.status, ['closed', 'takedown_complete', 'completed', 'rejected'])
          )
        );
      await db
        .delete(reports)
        .where(
          and(
            lte(reports.createdAt, cutoffDate),
            inArray(reports.status, ['resolved', 'dismissed'])
          )
        );
      await db
        .update(albums)
        .set({ deletedAt: new Date(), deletedBy: currentUser.userId, updatedAt: new Date() })
        .where(and(eq(albums.status, 'restricted'), lte(albums.updatedAt, cutoffDate)));
      await db.delete(moderationLogs).where(lte(moderationLogs.createdAt, cutoffDate));

      return NextResponse.json({
        success: true,
        message: `Pruned DMCA statutory records older than ${days} days.`,
      });
    }

    if (!targetUserId) {
      return NextResponse.json({ error: 'Target user ID is required.' }, { status: 400 });
    }

    // Safety: prevent admin from banning/deleting themselves
    if (targetUserId === currentUser.userId) {
      return NextResponse.json({ error: 'Cannot perform destructive administrative actions on your own account.' }, { status: 400 });
    }

    const targetList = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
    if (targetList.length === 0) {
      return NextResponse.json({ error: 'Target user not found.' }, { status: 404 });
    }

    const targetUser = targetList[0];

    const protectedRootUsernames = new Set([
      'uadmin',
      ...(process.env.ROOT_ADMIN_USERNAME ? [process.env.ROOT_ADMIN_USERNAME.trim().toLowerCase()] : []),
    ]);
    const isProtectedRoot = protectedRootUsernames.has(targetUser.username.toLowerCase());
    const isProtectedAnonymous = targetUser.id === ANONYMOUS_USER_ID || targetUser.role === 'anonymous';

    if (isProtectedRoot || isProtectedAnonymous) {
      const blockedByAction =
        action === 'ban' ||
        action === 'delete' ||
        (action === 'setRole' && (isProtectedAnonymous || role !== 'admin')) ||
        (action === 'editUser' && (
          (role && (isProtectedAnonymous ? role !== 'anonymous' : role !== 'admin')) ||
          (status && status !== 'active') ||
          (typeof username === 'string' && username.trim().toLowerCase() !== targetUser.username.toLowerCase()) ||
          (typeof newPassword === 'string' && newPassword.trim().length > 0)
        ));
      if (blockedByAction) {
        return NextResponse.json(
          {
            error: isProtectedAnonymous
              ? `System account @${targetUser.username} is protected and cannot be deleted, banned, renamed, or have its role changed.`
              : `Root administrator @${targetUser.username} is protected and cannot be deleted, banned, renamed, or downgraded.`,
          },
          { status: 403 }
        );
      }
    }

    switch (action) {
      case 'ban': {
        const now = new Date();
        let expiresAt: Date | null = null;

        if (banDuration === '7d') {
          expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        } else if (banDuration === '30d') {
          expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        } // Otherwise permanent ban (null expiresAt)

        await db
          .update(users)
          .set({
            status: 'banned',
            bannedAt: now,
            banExpiresAt: expiresAt,
            banReason: banReason ? String(banReason).trim().slice(0, 500) : 'Violation of community terms',
          })
          .where(eq(users.id, targetUserId));
        invalidateCachePrefix(`user-session:${targetUserId}`);
        invalidateCachePrefix('albums:');

        return NextResponse.json({
          success: true,
          message: `User @${targetUser.username} has been ${expiresAt ? `temporarily banned until ${expiresAt.toLocaleDateString()}` : 'permanently banned'}.`,
        });
      }

      case 'unban': {
        await db
          .update(users)
          .set({
            status: 'active',
            bannedAt: null,
            banExpiresAt: null,
            banReason: null,
          })
          .where(eq(users.id, targetUserId));
        invalidateCachePrefix(`user-session:${targetUserId}`);
        invalidateCachePrefix('albums:');

        return NextResponse.json({
          success: true,
          message: `User @${targetUser.username} has been unbanned.`,
        });
      }

      case 'delete': {
        const userFiles = await collectUserFiles(targetUserId);
        await db.delete(users).where(eq(users.id, targetUserId));
        await removeFiles(userFiles);
        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: targetUser.id,
          entityType: 'user',
          moderatorId: currentUser.userId,
          action: 'delete',
          reason: `Deleted user @${targetUser.username} | email: ${targetUser.email} | role: ${targetUser.role} | ip: ${targetUser.ipAddress || 'unknown'} | filesPurged: ${userFiles.length}`,
          createdAt: new Date(),
        });
        invalidateCachePrefix(`user-session:${targetUserId}`);
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        invalidateCachePrefix('connected:');
        return NextResponse.json({
          success: true,
          message: `User @${targetUser.username} and associated uploads have been permanently deleted.`,
        });
      }

      case 'setRole': {
        if (!['user', 'moderator', 'admin'].includes(role)) {
          return NextResponse.json({ error: 'Invalid role specified.' }, { status: 400 });
        }

        await db
          .update(users)
          .set({
            role: role as 'user' | 'moderator' | 'admin',
            isModHighlighted: role === 'moderator' || role === 'admin' ? 1 : 0,
          })
          .where(eq(users.id, targetUserId));
        invalidateCachePrefix(`user-session:${targetUserId}`);
        invalidateCachePrefix('albums:');

        return NextResponse.json({
          success: true,
          message: `Updated @${targetUser.username} role to ${role.toUpperCase()}.`,
        });
      }

      case 'editUser': {
        const userUpdates: Partial<typeof users.$inferInsert> = {};
        if (typeof username === 'string' && username.trim()) {
          const clean = username.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
          if (clean.length < 3) {
            return NextResponse.json({ error: 'Username must be at least 3 valid characters.' }, { status: 400 });
          }
          userUpdates.username = clean;
        }
        if (typeof email === 'string' && email.trim()) {
          const cleanEmail = email.trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) {
            return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
          }
          userUpdates.email = cleanEmail;
        }
        if (displayName !== undefined) {
          userUpdates.displayName = typeof displayName === 'string' ? displayName.trim().slice(0, 60) || null : null;
        }
        if (bio !== undefined) {
          userUpdates.bio = typeof bio === 'string' ? bio.trim().slice(0, 500) || null : null;
        }
        if (status && ['active', 'suspended', 'banned'].includes(status)) {
          userUpdates.status = status;
          if (status === 'active') {
            userUpdates.bannedAt = null;
            userUpdates.banExpiresAt = null;
            userUpdates.banReason = null;
          }
        }
        if (role && ['user', 'moderator', 'admin'].includes(role)) {
          userUpdates.role = role;
          userUpdates.isModHighlighted = role === 'moderator' || role === 'admin' ? 1 : 0;
        }
        if (typeof newPassword === 'string' && newPassword.length > 0) {
          if (newPassword.length < 8) {
            return NextResponse.json({ error: 'New password must be at least 8 characters.' }, { status: 400 });
          }
          const { hashPassword } = await import('@/lib/auth');
          userUpdates.passwordHash = await hashPassword(newPassword);
        }

        if (Object.keys(userUpdates).length === 0) {
          return NextResponse.json({ error: 'No valid fields provided to update.' }, { status: 400 });
        }

        await db.update(users).set(userUpdates).where(eq(users.id, targetUserId));
        invalidateCachePrefix(`user-session:${targetUserId}`);
        invalidateCachePrefix('albums:');
        return NextResponse.json({
          success: true,
          message: `Updated user @${userUpdates.username || targetUser.username}.`,
        });
      }

      default:
        return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
    }
  } catch (error) {
    console.error('Admin user action error:', error);
    return NextResponse.json({ error: 'Failed to execute user action.' }, { status: 500 });
  }
}

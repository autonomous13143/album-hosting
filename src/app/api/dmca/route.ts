import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { dmcaTickets, dmcaMessages, albums, moderationLogs } from '@/db/schema';
import { eq, asc, or } from 'drizzle-orm';
import { getCurrentUser, canModerate } from '@/lib/auth';
import { checkRateLimit, createRateLimitResponse } from '@/lib/ratelimit';
import { invalidateCachePrefix } from '@/lib/cache';
import crypto from 'crypto';

function sanitizeLegacyProof(text: string) {
  return text.replace(/\s*\[Claimant Photo ID \/ Proof URL:[^\]]*\]/gi, '').trim();
}

function toPublicTicket(ticket: typeof dmcaTickets.$inferSelect) {
  return {
    id: ticket.id,
    token: ticket.token,
    status: ticket.status,
    resolutionReason: ticket.resolutionReason,
    slaDeadline: ticket.slaDueAt,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    workDescription: sanitizeLegacyProof(ticket.workDescription),
    targetUrls: ticket.infringingUrls,
  };
}

function toStaffTicket(ticket: typeof dmcaTickets.$inferSelect) {
  const containsLegacyProof = /\[Claimant Photo ID \/ Proof URL:/i.test(ticket.workDescription);
  return {
    id: ticket.id,
    token: ticket.token,
    fullName: ticket.fullName,
    email: ticket.email,
    workDescription: sanitizeLegacyProof(ticket.workDescription),
    originalWorkUrl: containsLegacyProof ? null : ticket.originalWorkUrl,
    infringingUrls: ticket.infringingUrls,
    targetAlbumId: ticket.targetAlbumId,
    status: ticket.status,
    resolutionReason: ticket.resolutionReason,
    handledBy: ticket.handledBy,
    slaDueAt: ticket.slaDueAt,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
  };
}

function toPublicMessages(messages: Array<typeof dmcaMessages.$inferSelect>) {
  return messages.map((message) => ({
    id: message.id,
    ticketId: message.ticketId,
    senderType: message.senderType,
    senderName: message.senderName,
    message: sanitizeLegacyProof(message.message).replace(/\n\s*Notes:[\s\S]*$/i, ''),
    createdAt: message.createdAt,
  }));
}

function noStoreJson(body: unknown, init?: { status?: number }) {
  return NextResponse.json(body, {
    ...init,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  });
}

export async function POST(request: Request) {
  try {
    const rateCheck = checkRateLimit(request, 'dmca');
    if (!rateCheck.success) {
      return createRateLimitResponse(rateCheck);
    }

    await ensureDbInitialized();
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'A valid request body is required.' }, { status: 400 });
    }
    const now = new Date();

    if (body.action === 'lookup') {
      if (typeof body.token !== 'string' || !body.token.trim()) {
        return noStoreJson({ error: 'A tracking token is required.' }, { status: 400 });
      }
      const found = await db
        .select()
        .from(dmcaTickets)
        .where(eq(dmcaTickets.token, body.token.trim().toUpperCase()))
        .limit(1);
      if (found.length === 0) {
        return noStoreJson({ error: 'No DMCA notice found matching this token.' }, { status: 404 });
      }
      const ticket = found[0];
      const messages = await db
        .select({
          id: dmcaMessages.id,
          ticketId: dmcaMessages.ticketId,
          senderType: dmcaMessages.senderType,
          senderName: dmcaMessages.senderName,
          message: dmcaMessages.message,
          createdAt: dmcaMessages.createdAt,
        })
        .from(dmcaMessages)
        .where(eq(dmcaMessages.ticketId, ticket.id))
        .orderBy(asc(dmcaMessages.createdAt));
      return noStoreJson({ ticket: toPublicTicket(ticket), messages: toPublicMessages(messages) });
    }

    // 1. Two-Way Communication Reply Action
    if (body.action === 'reply') {
      const { token, ticketId, message } = body;

      if (typeof message !== 'string' || !message.trim() || message.length > 4000) {
        return NextResponse.json({ error: 'Message is required and must be 4,000 characters or fewer.' }, { status: 400 });
      }

      let ticket;
      if (token) {
        const found = await db
          .select()
          .from(dmcaTickets)
          .where(eq(dmcaTickets.token, token.trim().toUpperCase()))
          .limit(1);
        if (found.length > 0) ticket = found[0];
      } else if (ticketId) {
        const found = await db
          .select()
          .from(dmcaTickets)
          .where(eq(dmcaTickets.id, ticketId))
          .limit(1);
        if (found.length > 0) ticket = found[0];
      }

      if (!ticket) {
        return NextResponse.json({ error: 'DMCA ticket not found.' }, { status: 404 });
      }

      const currentUser = await getCurrentUser();
      const isStaff = canModerate(currentUser);
      if (!isStaff && !token) {
        return NextResponse.json({ error: 'A valid tracking token is required.' }, { status: 404 });
      }

      const senderType: 'complainant' | 'staff' = isStaff ? 'staff' : 'complainant';
      const finalSenderName = isStaff
        ? `${currentUser?.username || 'Staff'} [✓ Staff]`
        : ticket.fullName || 'Claimant';

      await db.insert(dmcaMessages).values({
        id: crypto.randomUUID(),
        ticketId: ticket.id,
        senderType,
        senderName: finalSenderName,
        message: message.trim(),
        createdAt: now,
      });

      // If claimant replied with additional info/clarification, keep or move status to pending
      const updates: { updatedAt: Date; status?: 'pending' } = { updatedAt: now };
      if (!isStaff) {
        updates.status = 'pending';
      }

      await db.update(dmcaTickets).set(updates).where(eq(dmcaTickets.id, ticket.id));

      const updatedMessages = await db
        .select()
        .from(dmcaMessages)
        .where(eq(dmcaMessages.ticketId, ticket.id))
        .orderBy(asc(dmcaMessages.createdAt));

      return NextResponse.json({
        success: true,
        message: 'Message sent successfully.',
        ticket: {
          ...toPublicTicket({ ...ticket, ...updates }),
        },
        messages: toPublicMessages(updatedMessages),
      });
    }

    // 2. Staff Ticket Deletion Action (Admin Only)
    if (body.action === 'delete_ticket') {
      const currentUser = await getCurrentUser();
      if (!currentUser || currentUser.role !== 'admin') {
        return NextResponse.json(
          { error: 'Only administrators can permanently delete DMCA records.' },
          { status: 403 }
        );
      }

      const { ticketId, token } = body;
      if (ticketId) {
        await db.delete(dmcaTickets).where(eq(dmcaTickets.id, ticketId));
      } else if (token) {
        await db.delete(dmcaTickets).where(eq(dmcaTickets.token, token.trim().toUpperCase()));
      } else {
        return NextResponse.json({ error: 'ticketId or token is required.' }, { status: 400 });
      }

      return NextResponse.json({
        success: true,
        message: 'DMCA notice record purged successfully.',
      });
    }

    // 3. Staff Status Transition & Resolution Action ('pending' | 'completed' | 'rejected')
    if (body.action === 'update_status') {
      const currentUser = await getCurrentUser();
      if (!currentUser || !canModerate(currentUser)) {
        return NextResponse.json(
          { error: 'Access restricted to moderators and administrators.' },
          { status: 403 }
        );
      }

      const { ticketId, token, status: rawStatus, resolutionReason, restrictAlbum } = body;
      const { getNormalizedDmcaStatus } = await import('@/lib/dmca');
      const normalizedStatus = getNormalizedDmcaStatus(rawStatus);

      if (!resolutionReason || !resolutionReason.trim()) {
        return NextResponse.json(
          { error: 'A resolution or closing reason is required for status updates.' },
          { status: 400 }
        );
      }

      let ticket;
      if (ticketId) {
        const found = await db
          .select()
          .from(dmcaTickets)
          .where(eq(dmcaTickets.id, ticketId))
          .limit(1);
        if (found.length > 0) ticket = found[0];
      } else if (token) {
        const found = await db
          .select()
          .from(dmcaTickets)
          .where(eq(dmcaTickets.token, token.trim().toUpperCase()))
          .limit(1);
        if (found.length > 0) ticket = found[0];
      }

      if (!ticket) {
        return NextResponse.json({ error: 'DMCA ticket not found.' }, { status: 404 });
      }

      // Update ticket status, resolution reason, and handledBy
      await db
        .update(dmcaTickets)
        .set({
          status: normalizedStatus as 'pending' | 'completed' | 'rejected',
          resolutionReason: resolutionReason.trim(),
          handledBy: currentUser.userId,
          updatedAt: now,
        })
        .where(eq(dmcaTickets.id, ticket.id));

      // Append transparency update into ticket messages thread
      const statusTitle =
        normalizedStatus === 'completed'
          ? 'Completed (Takedown Enforced)'
          : normalizedStatus === 'rejected'
          ? 'Rejected (Dismissed)'
          : 'Pending (Action Required / Reviewing)';

      await db.insert(dmcaMessages).values({
        id: crypto.randomUUID(),
        ticketId: ticket.id,
        senderType: 'staff',
        senderName: `${currentUser.username} [✓ Staff]`,
        message: `[STATUS UPDATE: ${statusTitle}]\n${resolutionReason.trim()}`,
        createdAt: now,
      });

      // DMCA Lifecycle:
      // - If marked 'completed': Takedown enforced -> move album to Recycle Bin, retain statutory DMCA report.
      // - If restrict requested without completing: Quarantine in DB as 'restricted' (files kept, hidden from public).
      if (normalizedStatus === 'completed' && ticket.targetAlbumId) {
        try {
          await db
            .update(albums)
            .set({ deletedAt: now, deletedBy: currentUser.userId, updatedAt: now })
            .where(eq(albums.id, ticket.targetAlbumId));
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');

          await db.insert(moderationLogs).values({
            id: crypto.randomUUID(),
            entityId: ticket.targetAlbumId,
            entityType: 'album',
            moderatorId: currentUser.userId,
            action: 'delete',
            reason: `DMCA Takedown Enforcement (${ticket.token}): Album moved to Recycle Bin. Statutory DMCA report retained.`,
            createdAt: now,
          });
        } catch (purgeErr) {
          console.error('Failed to soft-delete album during DMCA completion:', purgeErr);
        }
      } else if (restrictAlbum && ticket.targetAlbumId) {
        await db
          .update(albums)
          .set({ status: 'restricted', updatedAt: now })
          .where(eq(albums.id, ticket.targetAlbumId));
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');

        await db.insert(moderationLogs).values({
          id: crypto.randomUUID(),
          entityId: ticket.targetAlbumId,
          entityType: 'album',
          moderatorId: currentUser.userId,
          action: 'restrict',
          reason: `DMCA Quarantine (${ticket.token}): Album restricted in DB pending review.`,
          createdAt: now,
        });
      }

      const updatedMessages = await db
        .select()
        .from(dmcaMessages)
        .where(eq(dmcaMessages.ticketId, ticket.id))
        .orderBy(asc(dmcaMessages.createdAt));

      return NextResponse.json({
        success: true,
        message: `DMCA notice marked as ${normalizedStatus}.`,
        ticket: toStaffTicket({
          ...ticket,
          status: normalizedStatus,
          resolutionReason: resolutionReason.trim(),
          updatedAt: now,
        }),
        messages: toPublicMessages(updatedMessages),
      });
    }

    // 3. New DMCA Statutory Notice Submission
    const {
      claimantName,
      claimantEmail,
      workDescription,
      targetUrls,
      originalWorkUrl,
      goodFaithCheck,
      perjuryCheck,
      signature,
    } = body;

    if (
      typeof claimantName !== 'string' || !claimantName.trim() || claimantName.length > 200 ||
      typeof claimantEmail !== 'string' || !claimantEmail.trim() || claimantEmail.length > 320 ||
      typeof workDescription !== 'string' || !workDescription.trim() || workDescription.length > 5000 ||
      typeof targetUrls !== 'string' || !targetUrls.trim() || targetUrls.length > 5000 ||
      typeof signature !== 'string' || !signature.trim() || signature.length > 200
    ) {
      return NextResponse.json(
        { error: 'Enter a name, email, work description, target URLs, and signature within the allowed length limits.' },
        { status: 400 }
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claimantEmail.trim())) {
      return NextResponse.json({ error: 'Enter a valid contact email address.' }, { status: 400 });
    }

    const originalUrl = typeof originalWorkUrl === 'string' && originalWorkUrl.trim() ? originalWorkUrl.trim() : null;
    if (originalUrl && originalUrl.length > 2000) {
      return NextResponse.json({ error: 'The original-work link is too long.' }, { status: 400 });
    }
    if (originalUrl) {
      try {
        if (!['http:', 'https:'].includes(new URL(originalUrl).protocol)) throw new Error('Invalid protocol');
      } catch {
        return NextResponse.json({ error: 'Original-work links must use HTTP or HTTPS.' }, { status: 400 });
      }
    }

    if (!goodFaithCheck || !perjuryCheck) {
      return NextResponse.json(
        { error: 'You must check both the Good Faith and Penalty of Perjury affirmations.' },
        { status: 400 }
      );
    }

    const ticketId = crypto.randomUUID();
    const token = `DMCA-${new Date().getFullYear()}-${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
      const slaDueAt = new Date(now.getTime() + 24 * 60 * 60 * 1000); // Internal review target; no automated enforcement.

    // Automatically detect targetAlbumId from targetUrls and verify it exists in DB (avoids FK constraint crash)
    let targetAlbumId: string | null = null;
    const urlString = typeof targetUrls === 'string' ? targetUrls : JSON.stringify(targetUrls);
    const albumMatch = urlString.match(/\/albums\/([a-zA-Z0-9_-]+)/);
    if (albumMatch && albumMatch[1]) {
      const candidate = albumMatch[1];
      const matchedAlbum = await db
        .select({ id: albums.id })
        .from(albums)
        .where(or(eq(albums.id, candidate), eq(albums.slug, candidate)))
        .limit(1);
      if (matchedAlbum.length > 0) {
        targetAlbumId = matchedAlbum[0].id;
      }
    }

    await db.insert(dmcaTickets).values({
      id: ticketId,
      token,
      fullName: claimantName.trim(),
      email: claimantEmail.trim().toLowerCase(),
      workDescription: sanitizeLegacyProof(workDescription),
      originalWorkUrl: originalUrl || 'N/A',
      infringingUrls: urlString.trim(),
      targetAlbumId,
      swornPerjuryAffirmed: perjuryCheck ? 1 : 0,
      signature: signature.trim(),
      status: 'pending',
      resolutionReason: null,
      slaDueAt,
      createdAt: now,
      updatedAt: now,
    });

    // Automatically seed first transparency message
    await db.insert(dmcaMessages).values({
      id: crypto.randomUUID(),
      ticketId,
      senderType: 'staff',
      senderName: 'Album Hosting Legal Desk',
      message:
        'Your takedown notice has been received. The case has an internal 24-hour review target, but this application does not guarantee a response by that time. Staff may reply here if further clarification is required. You can reply using your tracking token.',
      createdAt: now,
    });

    return NextResponse.json({
      success: true,
      token,
      message: 'DMCA Takedown Notice successfully submitted. Our legal and moderation team will respond within 24 hours.',
      slaHours: 24,
    });
  } catch (error) {
    console.error('DMCA submission error:', error);
    return NextResponse.json({ error: 'Failed to process DMCA notice.' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const rateCheck = checkRateLimit(request, 'dmca');
    if (!rateCheck.success) return createRateLimitResponse(rateCheck);

    await ensureDbInitialized();
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');
    if (!token) {
      return noStoreJson({ error: 'A tracking token is required.' }, { status: 400 });
    }

    let ticket;
    if (token) {
      const tickets = await db
        .select()
        .from(dmcaTickets)
        .where(eq(dmcaTickets.token, token.trim().toUpperCase()))
        .limit(1);
      if (tickets.length > 0) ticket = tickets[0];
    }

    if (!ticket) {
      return NextResponse.json({ error: 'No DMCA notice found matching this token.' }, { status: 404 });
    }

    const messages = await db
      .select()
      .from(dmcaMessages)
      .where(eq(dmcaMessages.ticketId, ticket.id))
      .orderBy(asc(dmcaMessages.createdAt));

    return noStoreJson({ ticket: toPublicTicket(ticket), messages: toPublicMessages(messages) });
  } catch (error) {
    console.error('DMCA lookup error:', error);
    return NextResponse.json({ error: 'Failed to retrieve ticket status.' }, { status: 500 });
  }
}

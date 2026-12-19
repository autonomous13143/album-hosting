import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { dmcaTickets, dmcaMessages, albums, posts, albumItems, mediaAssets, moderationLogs, users, siteAnnouncements } from '@/db/schema';
import { eq, asc, or, inArray, like, and, isNull, notInArray } from 'drizzle-orm';
import { getCurrentUser, canModerate, isAdmin } from '@/lib/auth';
import { checkRateLimitAsync, createRateLimitResponse } from '@/lib/ratelimit';
import { invalidateCachePrefix } from '@/lib/cache';
import { collectAlbumFiles, removeFiles } from '@/lib/purge';
import { UPLOAD_DIR } from '@/lib/storage';
import { parseAlbumIdentifier } from '@/lib/seo';
import {
  computeImageDHash,
  computeVideoKeyframeHashes,
  registerBlockedFingerprint,
} from '@/lib/fingerprint';
import { getNormalizedDmcaStatus, isPendingDmcaStatus } from '@/lib/dmca';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

async function captureAlbumFingerprints90d(
  targetId: string,
  postIds: string[],
  reason: string,
  sourceTicketId: string,
  moderatorId: string
): Promise<void> {
  const cond = postIds.length > 0
    ? or(eq(mediaAssets.albumId, targetId), inArray(mediaAssets.postId, postIds))
    : eq(mediaAssets.albumId, targetId);
  const targetAssets = await db.select().from(mediaAssets).where(cond);
  for (const asset of targetAssets) {
    let pHash: string | null = null;
    if (asset.sourceType === 'upload') {
      const diskPath = path.join(UPLOAD_DIR, path.basename(asset.filePath));
      if (fs.existsSync(diskPath)) {
        if (asset.mediaType === 'image') {
          const buf = await fs.promises.readFile(diskPath).catch(() => null);
          if (buf) pHash = await computeImageDHash(buf);
        } else if (asset.mediaType === 'video') {
          pHash = await computeVideoKeyframeHashes(diskPath);
        }
      }
    }
    await registerBlockedFingerprint({
      sha256: asset.fileHash,
      perceptualHash: pHash,
      externalUrl: asset.sourceType !== 'upload' ? asset.filePath : null,
      mediaType: asset.sourceType === 'upload' ? asset.mediaType : 'external',
      category: 'dmca',
      reason,
      sourceTicketId,
      blockedBy: moderatorId,
    });
  }
}

async function resolveAlbumIdsFromUrls(rawUrls: string, fallbackAlbumId?: string | null): Promise<string[]> {
  const ids = new Set<string>();
  if (fallbackAlbumId) ids.add(fallbackAlbumId);

  const matches = [...rawUrls.matchAll(/\/albums\/([a-zA-Z0-9_%-]+)/g)];
  for (const m of matches) {
    const candidate = m[1];
    if (!candidate) continue;

    const parsed = parseAlbumIdentifier(candidate);
    if (parsed.idPrefix) {
      const byPrefix = await db
        .select({ id: albums.id })
        .from(albums)
        .where(like(albums.id, `${parsed.idPrefix}%`))
        .limit(5);
      if (byPrefix.length > 0) {
        ids.add(byPrefix[0].id);
        continue;
      }
    }

    const direct = await db
      .select({ id: albums.id })
      .from(albums)
      .where(or(eq(albums.id, parsed.raw), eq(albums.slug, parsed.raw)))
      .limit(1);
    if (direct.length > 0) {
      ids.add(direct[0].id);
      continue;
    }

    if (parsed.slugPart) {
      const slugRows = await db
        .select({ id: albums.id })
        .from(albums)
        .where(eq(albums.slug, parsed.slugPart))
        .limit(10);
      if (slugRows.length > 0) {
        ids.add(slugRows[0].id);
      }
    }
  }
  return [...ids];
}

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
    const rateCheck = await checkRateLimitAsync(request, 'dmca');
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

      // Never allow non-staff replies to reopen already completed/rejected tickets
      const updates: { updatedAt: Date; status?: 'pending' } = { updatedAt: now };
      if (!isStaff && isPendingDmcaStatus(ticket.status)) {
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
      if (!currentUser || !isAdmin(currentUser)) {
        return NextResponse.json(
          { error: 'Only administrators can permanently delete DMCA records.' },
          { status: 403 }
        );
      }

      const { ticketId, token } = body;
      let targetTicketId = ticketId as string | undefined;
      if (!targetTicketId && token) {
        const found = await db.select({ id: dmcaTickets.id }).from(dmcaTickets).where(eq(dmcaTickets.token, token.trim().toUpperCase())).limit(1);
        targetTicketId = found[0]?.id;
      }
      if (!targetTicketId) {
        return NextResponse.json({ error: 'ticketId or token is required.' }, { status: 400 });
      }

      await db.delete(dmcaTickets).where(eq(dmcaTickets.id, targetTicketId));
      await db.insert(moderationLogs).values({
        id: crypto.randomUUID(),
        entityId: targetTicketId,
        entityType: 'album',
        moderatorId: currentUser.userId,
        action: 'delete',
        reason: `DMCA ticket permanently deleted by admin (${token || targetTicketId}).`,
        createdAt: now,
      });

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

      const { ticketId, token, status: rawStatus, resolutionReason, restrictAlbum, blockFingerprints = true } = body;
      const normalizedStatus = getNormalizedDmcaStatus(rawStatus);

      if (typeof resolutionReason !== 'string' || !resolutionReason.trim()) {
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

      const targetAlbumIds = await resolveAlbumIdsFromUrls(ticket.infringingUrls, ticket.targetAlbumId);
      if (targetAlbumIds.length > 0 && (normalizedStatus === 'completed' || restrictAlbum)) {
        const targetAlbums = await db
          .select({ id: albums.id, visibility: albums.visibility, pinHash: albums.pinHash })
          .from(albums)
          .where(inArray(albums.id, targetAlbumIds));
        const hasPrivateTarget = targetAlbums.some((a) => a.visibility !== 'public' || Boolean(a.pinHash));
        if (hasPrivateTarget && !isAdmin(currentUser)) {
          return NextResponse.json(
            { error: 'Only administrators can enforce DMCA actions on private or PIN-protected albums.' },
            { status: 403 }
          );
        }
        if (normalizedStatus === 'completed' && !isAdmin(currentUser)) {
          return NextResponse.json(
            { error: 'Only administrators can execute permanent DMCA takedown purges. Moderators may quarantine/restrict pending admin purge.' },
            { status: 403 }
          );
        }
      }

      // Update ticket status, resolution reason, handledBy, and backfill targetAlbumId if resolved
      await db
        .update(dmcaTickets)
        .set({
          status: normalizedStatus as 'pending' | 'completed' | 'rejected',
          resolutionReason: resolutionReason.trim(),
          handledBy: currentUser.userId,
          ...( !ticket.targetAlbumId && targetAlbumIds[0] ? { targetAlbumId: targetAlbumIds[0] } : {} ),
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
      // - If marked 'completed': Takedown enforced -> capture 90d hashes, purge physical files & remove album, retain statutory DMCA report.
      // - If restrict requested without completing: Quarantine in DB as 'restricted' & capture 90d hashes.
      if (normalizedStatus === 'completed' && targetAlbumIds.length > 0) {
        try {
          for (const targetId of targetAlbumIds) {
            const items = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, targetId));
            const postIds = items.map((i) => i.postId);

            if (blockFingerprints !== false) {
              await captureAlbumFingerprints90d(
                targetId,
                postIds,
                `DMCA Takedown (${ticket.token})`,
                ticket.id,
                currentUser.userId
              );
            }

            const paths = await collectAlbumFiles(targetId);

            await db
              .update(albums)
              .set({ status: 'restricted', deletedAt: now, deletedBy: currentUser.userId, updatedAt: now })
              .where(eq(albums.id, targetId));
            if (postIds.length > 0) {
              await db.update(posts).set({ status: 'restricted', updatedAt: now }).where(inArray(posts.id, postIds));
            }

            let pathsToPurge = paths;
            if (paths.length > 0) {
              const lookupCandidates = new Set<string>();
              for (const p of paths) {
                lookupCandidates.add(p);
                if (!p.startsWith('http://') && !p.startsWith('https://')) {
                  lookupCandidates.add(`/uploads/${path.basename(p)}`);
                }
              }
              const candidates = Array.from(lookupCandidates);
              const activeRefs = new Set<string>();

              const otherActiveAlbumAssets = await db
                .select({ filePath: mediaAssets.filePath, posterPath: mediaAssets.posterPath })
                .from(mediaAssets)
                .innerJoin(albums, eq(mediaAssets.albumId, albums.id))
                .where(
                  and(
                    notInArray(albums.id, targetAlbumIds),
                    isNull(albums.deletedAt),
                    or(inArray(mediaAssets.filePath, candidates), inArray(mediaAssets.posterPath, candidates))
                  )
                );
              for (const row of otherActiveAlbumAssets) {
                if (row.filePath) activeRefs.add(row.filePath);
                if (row.posterPath) activeRefs.add(row.posterPath);
              }

              const avatarRefs = await db
                .select({ avatarUrl: users.avatarUrl })
                .from(users)
                .where(inArray(users.avatarUrl, candidates));
              for (const row of avatarRefs) {
                if (row.avatarUrl) activeRefs.add(row.avatarUrl);
              }

              const announcements = await db
                .select({ imageUrls: siteAnnouncements.imageUrls })
                .from(siteAnnouncements);
              for (const row of announcements) {
                if (!row.imageUrls) continue;
                try {
                  const parsed = JSON.parse(row.imageUrls) as unknown;
                  if (Array.isArray(parsed)) {
                    for (const url of parsed) {
                      if (typeof url === 'string') activeRefs.add(url);
                    }
                  }
                } catch {
                  if (typeof row.imageUrls === 'string') activeRefs.add(row.imageUrls);
                }
              }

              pathsToPurge = paths.filter((p) => {
                if (activeRefs.has(p)) return false;
                if (!p.startsWith('http://') && !p.startsWith('https://')) {
                  const canonical = `/uploads/${path.basename(p)}`;
                  if (activeRefs.has(canonical)) return false;
                }
                return true;
              });
            }

            if (pathsToPurge.length > 0) {
              await removeFiles(pathsToPurge, { skipRefCheck: true });
            }

            await db.insert(moderationLogs).values({
              id: crypto.randomUUID(),
              entityId: targetId,
              entityType: 'album',
              moderatorId: currentUser.userId,
              action: 'delete',
              reason: `DMCA Takedown Enforcement (${ticket.token}): Files purged & album taken down. Statutory DMCA report retained.`,
              createdAt: now,
            });
          }
          invalidateCachePrefix('albums:');
          invalidateCachePrefix('reels:');
          invalidateCachePrefix('uploads-acl:');
          invalidateCachePrefix('recommended:');
          invalidateCachePrefix('connected:');
        } catch (purgeErr) {
          console.error('Failed to purge album during DMCA completion:', purgeErr);
        }
      } else if (restrictAlbum && targetAlbumIds.length > 0) {
        for (const targetId of targetAlbumIds) {
          const items = await db.select({ postId: albumItems.postId }).from(albumItems).where(eq(albumItems.albumId, targetId));
          const postIds = items.map((i) => i.postId);

          if (blockFingerprints !== false) {
            await captureAlbumFingerprints90d(
              targetId,
              postIds,
              `DMCA Quarantine (${ticket.token})`,
              ticket.id,
              currentUser.userId
            );
          }

          await db
            .update(albums)
            .set({ status: 'restricted', updatedAt: now })
            .where(eq(albums.id, targetId));
          if (postIds.length > 0) {
            await db.update(posts).set({ status: 'restricted', updatedAt: now }).where(inArray(posts.id, postIds));
          }

          await db.insert(moderationLogs).values({
            id: crypto.randomUUID(),
            entityId: targetId,
            entityType: 'album',
            moderatorId: currentUser.userId,
            action: 'restrict',
            reason: `DMCA Quarantine (${ticket.token}): Album restricted in DB pending review.`,
            createdAt: now,
          });
        }
        invalidateCachePrefix('albums:');
        invalidateCachePrefix('reels:');
        invalidateCachePrefix('uploads-acl:');
        invalidateCachePrefix('recommended:');
        invalidateCachePrefix('connected:');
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

    // Automatically detect targetAlbumId from ALL targetUrls (supports UUID, slug, and slug-shortId)
    const urlString = typeof targetUrls === 'string' ? targetUrls : JSON.stringify(targetUrls);
    const resolvedIds = await resolveAlbumIdsFromUrls(urlString);
    const targetAlbumId: string | null = resolvedIds[0] ?? null;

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
    const rateCheck = await checkRateLimitAsync(request, 'dmca');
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

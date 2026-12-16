import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { and, count, eq, gte, lte, type AnyColumn, type SQL } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import {
  blockedMediaFingerprints,
  chatMessages,
  comments,
  dmcaTickets,
  moderationLogs,
  reports,
} from '@/db/schema';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { invalidateCachePrefix } from '@/lib/cache';
import { DMCA_HASH_DIR } from '@/lib/fingerprint';

export const dynamic = 'force-dynamic';

export type PruneCategory =
  | 'community_chat'
  | 'mod_chat'
  | 'contact_msgs'
  | 'reports'
  | 'dmca'
  | 'hashes'
  | 'mod_logs'
  | 'comments';

type PruneTimeline = '1m' | '3m' | 'custom';

const VALID_CATEGORIES = new Set<PruneCategory>([
  'community_chat',
  'mod_chat',
  'contact_msgs',
  'reports',
  'dmca',
  'hashes',
  'mod_logs',
  'comments',
]);

interface DateWindow {
  start: Date | null;
  end: Date;
}

function resolveDateWindow(
  timeline: PruneTimeline,
  startDate?: string,
  endDate?: string
): { window?: DateWindow; error?: string } {
  const now = new Date();
  if (timeline === '1m') {
    return { window: { start: null, end: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } };
  }
  if (timeline === '3m') {
    return { window: { start: null, end: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) } };
  }

  if (!startDate || !endDate) {
    return { error: 'Both start date and end date are required for a custom timeline.' };
  }
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T23:59:59.999Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { error: 'Invalid custom start or end date.' };
  }
  if (start > end) {
    return { error: 'Start date cannot be after end date.' };
  }
  return { window: { start, end } };
}

function buildDateCondition(
  createdAtCol: AnyColumn,
  window: DateWindow
): SQL {
  return window.start
    ? and(gte(createdAtCol, window.start), lte(createdAtCol, window.end))!
    : lte(createdAtCol, window.end);
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const rawCategories: unknown[] = Array.isArray(body.categories) ? body.categories : [];
    const categories = Array.from(
      new Set(
        rawCategories.filter(
          (c): c is PruneCategory => typeof c === 'string' && VALID_CATEGORIES.has(c as PruneCategory)
        )
      )
    );

    if (categories.length === 0) {
      return NextResponse.json({ error: 'Select at least one category to prune.' }, { status: 400 });
    }

    const timeline: PruneTimeline =
      body.timeline === '1m' || body.timeline === '3m' || body.timeline === 'custom'
        ? body.timeline
        : '1m';
    const dryRun = body.dryRun === true;

    const { window, error: dateError } = resolveDateWindow(
      timeline,
      typeof body.startDate === 'string' ? body.startDate : undefined,
      typeof body.endDate === 'string' ? body.endDate : undefined
    );
    if (dateError || !window) {
      return NextResponse.json({ error: dateError || 'Invalid timeline.' }, { status: 400 });
    }

    const counts: Partial<Record<PruneCategory, number>> = {};
    let total = 0;

    const processTable = async (
      category: PruneCategory,
      table:
        | typeof chatMessages
        | typeof reports
        | typeof dmcaTickets
        | typeof blockedMediaFingerprints
        | typeof moderationLogs
        | typeof comments,
      whereCond: SQL
    ): Promise<number> => {
      if (dryRun) {
        const [row] = await db.select({ val: count() }).from(table).where(whereCond);
        return Number(row?.val || 0);
      }
      const deleted = await db
        .delete(table)
        .where(whereCond)
        .returning({ id: table.id });
      if (category === 'hashes' && deleted.length > 0) {
        for (const item of deleted) {
          await fs.promises
            .unlink(path.join(DMCA_HASH_DIR, `${path.basename(item.id)}.json`))
            .catch(() => {});
        }
      }
      return deleted.length;
    };

    for (const cat of categories) {
      let affected = 0;
      switch (cat) {
        case 'community_chat':
          affected = await processTable(
            cat,
            chatMessages,
            and(eq(chatMessages.channel, 'community'), buildDateCondition(chatMessages.createdAt, window))!
          );
          break;
        case 'mod_chat':
          affected = await processTable(
            cat,
            chatMessages,
            and(eq(chatMessages.channel, 'mod_staff'), buildDateCondition(chatMessages.createdAt, window))!
          );
          break;
        case 'contact_msgs':
          affected = await processTable(
            cat,
            chatMessages,
            and(eq(chatMessages.channel, 'support'), buildDateCondition(chatMessages.createdAt, window))!
          );
          break;
        case 'reports':
          affected = await processTable(cat, reports, buildDateCondition(reports.createdAt, window));
          break;
        case 'dmca':
          affected = await processTable(cat, dmcaTickets, buildDateCondition(dmcaTickets.createdAt, window));
          break;
        case 'hashes':
          affected = await processTable(
            cat,
            blockedMediaFingerprints,
            buildDateCondition(blockedMediaFingerprints.createdAt, window)
          );
          break;
        case 'mod_logs':
          affected = await processTable(
            cat,
            moderationLogs,
            buildDateCondition(moderationLogs.createdAt, window)
          );
          break;
        case 'comments':
          affected = await processTable(cat, comments, buildDateCondition(comments.createdAt, window));
          break;
      }
      counts[cat] = affected;
      total += affected;
    }

    if (!dryRun && (counts.comments || 0) > 0) {
      invalidateCachePrefix('albums:');
    }

    return NextResponse.json({
      success: true,
      dryRun,
      counts,
      total,
    });
  } catch (error) {
    console.error('Admin prune error:', error);
    return NextResponse.json({ error: 'Failed to execute pruning routine.' }, { status: 500 });
  }
}

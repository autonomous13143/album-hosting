import { NextResponse } from 'next/server';
import { db, ensureDbInitialized } from '@/db';
import { moderationLogs, users } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { getCurrentUser, canModerate } from '@/lib/auth';

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();

    if (!user || !canModerate(user)) {
      return NextResponse.json({ error: 'Staff credentials required to export compliance logs.' }, { status: 403 });
    }

    const logs = await db
      .select({
        id: moderationLogs.id,
        entityId: moderationLogs.entityId,
        entityType: moderationLogs.entityType,
        action: moderationLogs.action,
        reason: moderationLogs.reason,
        createdAt: moderationLogs.createdAt,
        moderatorUsername: users.username,
        moderatorRole: users.role,
      })
      .from(moderationLogs)
      .leftJoin(users, eq(moderationLogs.moderatorId, users.id))
      .orderBy(desc(moderationLogs.createdAt));

    // Generate statutory 18 U.S.C. § 2257 compliance CSV
    const headers = [
      'Log_ID',
      'Timestamp_ISO',
      'Moderator_Username',
      'Staff_Role',
      'Action',
      'Entity_Type',
      'Entity_ID',
      'Reason_or_Citation',
    ];

    const escapeCsv = (val: unknown) => {
      if (val === null || val === undefined) return '""';
      let str = String(val);
      // Defend against CSV formula injection (CWE-1236) in Excel / Sheets
      if (/^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      return `"${str.replace(/"/g, '""')}"`;
    };

    const csvRows = [headers.join(',')];

    for (const log of logs) {
      csvRows.push(
        [
          escapeCsv(log.id),
          escapeCsv(new Date(log.createdAt).toISOString()),
          escapeCsv(log.moderatorUsername || 'System'),
          escapeCsv(log.moderatorRole || 'staff'),
          escapeCsv(log.action.toUpperCase()),
          escapeCsv(log.entityType),
          escapeCsv(log.entityId),
          escapeCsv(log.reason || 'Routine compliance review'),
        ].join(',')
      );
    }

    const csvContent = csvRows.join('\r\n');
    const timestamp = new Date().toISOString().slice(0, 10);
    const filename = `albumhosting-compliance-audit-2257-${timestamp}.csv`;

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error('Export moderation logs error:', error);
    return NextResponse.json({ error: 'Failed to export moderation logs.' }, { status: 500 });
  }
}

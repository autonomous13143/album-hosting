import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { db, ensureDbInitialized } from '@/db';
import { blockedMediaFingerprints } from '@/db/schema';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import {
  deactivateDmcaTicketFingerprints,
  deactivateFingerprintById,
  DMCA_HASH_DIR,
  purgeExpiredFingerprints,
} from '@/lib/fingerprint';

export async function GET() {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    // Automatically purge expired (>90 days) or deactivated entries on view
    await purgeExpiredFingerprints();

    const rows = await db
      .select()
      .from(blockedMediaFingerprints)
      .where(eq(blockedMediaFingerprints.isActive, 1))
      .orderBy(desc(blockedMediaFingerprints.createdAt))
      .limit(500);

    return NextResponse.json({
      hashDir: DMCA_HASH_DIR,
      fingerprints: rows,
    });
  } catch (error) {
    console.error('Admin fingerprints GET error:', error);
    return NextResponse.json({ error: 'Failed to load fingerprints.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDbInitialized();
    const user = await getCurrentUser();
    if (!user || !isAdmin(user)) {
      return NextResponse.json({ error: 'Administrative authority required.' }, { status: 403 });
    }

    const body = await request.json();
    const { action, id, ticketId } = body;

    if (action === 'unblock' && typeof id === 'string') {
      await deactivateFingerprintById(id);
      return NextResponse.json({ success: true, message: 'Fingerprint unblocked. Genuine users can now re-upload.' });
    }

    if (action === 'unblockTicket' && typeof ticketId === 'string') {
      await deactivateDmcaTicketFingerprints(ticketId);
      return NextResponse.json({ success: true, message: 'All fingerprints for this ticket have been unblocked.' });
    }

    if (action === 'purgeExpired') {
      const removed = await purgeExpiredFingerprints();
      return NextResponse.json({ success: true, removed, message: `Purged ${removed} expired/inactive hashes.` });
    }

    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  } catch (error) {
    console.error('Admin fingerprints POST error:', error);
    return NextResponse.json({ error: 'Failed to process fingerprint action.' }, { status: 500 });
  }
}

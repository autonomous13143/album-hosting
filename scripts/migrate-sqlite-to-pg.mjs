import { createClient } from '@libsql/client';
import { Pool } from 'pg';
import path from 'path';

const sqliteUrl = process.env.SQLITE_URL || `file:${path.join(process.cwd(), 'local.db')}`;
const pgUrl =
  process.env.POSTGRES_URL ||
  (process.env.DATABASE_URL?.startsWith('postgres') ? process.env.DATABASE_URL : '') ||
  'postgresql://app:changeme_strong_password@127.0.0.1:5432/album_hosting';

const TIMESTAMP_COLS = new Set([
  'last_active_at',
  'banned_at',
  'ban_expires_at',
  'shadowbanned_at',
  'created_at',
  'updated_at',
  'staging_release_at',
  'auto_delete_at',
  'deleted_at',
  'sla_due_at',
  'expires_at',
  'consumed_at',
]);

// site_settings.updated_at is an integer in both SQLite and Postgres
const INTEGER_UPDATED_AT_TABLES = new Set(['site_settings']);

const TABLES = [
  'users',
  'posts',
  'albums',
  'album_items',
  'media_assets',
  'tags',
  'post_tags',
  'reports',
  'moderation_logs',
  'dmca_tickets',
  'dmca_messages',
  'views',
  'likes',
  'saved_albums',
  'comments',
  'chat_messages',
  'email_otps',
  'site_announcements',
  'site_settings',
  'blocked_media_fingerprints',
  'user_strikes',
];

function toPgValue(table, col, val) {
  if (val === null || val === undefined) return null;
  if (INTEGER_UPDATED_AT_TABLES.has(table) && col === 'updated_at') {
    const num = Number(val);
    if (!Number.isFinite(num)) return Math.floor(Date.now() / 1000);
    return num > 2_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
  }
  if (TIMESTAMP_COLS.has(col) && !INTEGER_UPDATED_AT_TABLES.has(table)) {
    const num = Number(val);
    if (!Number.isFinite(num)) return null;
    // Drizzle SQLite stores seconds; handle ms if > 1e12
    const ms = num > 1e12 ? num : num * 1000;
    return new Date(ms);
  }
  return val;
}

async function main() {
  const sqlite = createClient({ url: sqliteUrl });
  const pg = new Pool({ connectionString: pgUrl });

  try {
    for (const table of TABLES) {
      let rows = [];
      let columns = [];
      try {
        const res = await sqlite.execute(`SELECT * FROM ${table}`);
        rows = res.rows || [];
        columns = res.columns || [];
      } catch {
        console.log(`[skip] ${table}: not in SQLite`);
        continue;
      }

      if (rows.length === 0) {
        console.log(`[empty] ${table}: 0 rows`);
        continue;
      }

      // Intersect with actual Postgres columns so legacy SQLite columns don't break INSERT
      const pgColRes = await pg.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [table]
      );
      const pgColSet = new Set(pgColRes.rows.map((r) => r.column_name));
      const validCols = columns.filter((c) => pgColSet.has(c));
      if (validCols.length === 0) continue;

      const colSql = validCols.map((c) => `"${c}"`).join(', ');
      const paramSql = validCols.map((_, idx) => `$${idx + 1}`).join(', ');
      const insertSql = `INSERT INTO "${table}" (${colSql}) VALUES (${paramSql}) ON CONFLICT DO NOTHING`;

      let inserted = 0;
      for (const row of rows) {
        const values = validCols.map((c) => toPgValue(table, c, row[c]));
        const r = await pg.query(insertSql, values).catch((err) => {
          console.warn(`[warn] ${table} row skipped:`, err.message);
          return null;
        });
        if (r && r.rowCount > 0) inserted++;
      }
      console.log(`[migrated] ${table}: ${inserted}/${rows.length} rows inserted`);
    }
  } finally {
    await pg.end();
    sqlite.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

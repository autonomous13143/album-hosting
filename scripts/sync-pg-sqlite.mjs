import { createClient } from '@libsql/client';
import { Pool } from 'pg';
import path from 'path';

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const PUSH_SQLITE_NEW = args.has('--push-sqlite-new');

const sqliteUrl =
  process.env.SQLITE_URL ||
  (process.env.DATABASE_URL?.startsWith('file:') ? process.env.DATABASE_URL : '') ||
  `file:${path.join(process.cwd(), 'local.db')}`;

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
  'locked_until',
]);

const INTEGER_UPDATED_AT_TABLES = new Set(['site_settings']);

const UNIQUE_KEY_SETS = {
  users: [['email'], ['username']],
  tags: [['name'], ['slug']],
  dmca_tickets: [['token']],
  saved_albums: [['album_id', 'user_id']],
  pin_lockouts: [['album_id', 'actor_key']],
};

const CHILD_FK_REFS = {
  users: [
    ['posts', 'user_id'],
    ['albums', 'user_id'],
    ['media_assets', 'uploader_id'],
    ['moderation_logs', 'moderator_id'],
    ['likes', 'user_id'],
    ['saved_albums', 'user_id'],
    ['comments', 'user_id'],
    ['chat_messages', 'sender_id'],
    ['blocked_media_fingerprints', 'blocked_by'],
    ['user_strikes', 'user_id'],
  ],
  tags: [['post_tags', 'tag_id']],
};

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
  'pin_lockouts',
];

function pkColFor(table) {
  return table === 'site_settings' ? 'key' : 'id';
}

function toSqliteValue(table, col, val) {
  if (val === null || val === undefined) return null;
  if (INTEGER_UPDATED_AT_TABLES.has(table) && col === 'updated_at') {
    const num = Number(val);
    if (!Number.isFinite(num)) return Math.floor(Date.now() / 1000);
    return num > 2_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
  }
  if (TIMESTAMP_COLS.has(col)) {
    if (val instanceof Date) {
      return Math.floor(val.getTime() / 1000);
    }
    const num = Number(val);
    if (Number.isFinite(num)) {
      return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
    }
    const parsed = Date.parse(String(val));
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
  }
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'bigint') return Number(val);
  return val;
}

function toPgValue(table, col, val) {
  if (val === null || val === undefined) return null;
  if (INTEGER_UPDATED_AT_TABLES.has(table) && col === 'updated_at') {
    const num = Number(val);
    if (!Number.isFinite(num)) return Math.floor(Date.now() / 1000);
    return num > 2_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
  }
  if (TIMESTAMP_COLS.has(col)) {
    if (val instanceof Date) return val;
    const num = Number(val);
    if (!Number.isFinite(num)) return null;
    const ms = num > 1e12 ? num : num * 1000;
    return new Date(ms);
  }
  return val;
}

function valuesEqual(a, b) {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a) === String(b);
}

async function getPgColumns(pg, table) {
  const res = await pg.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table]
  );
  return res.rows.map((r) => r.column_name);
}

async function getSqliteColumns(sqlite, table) {
  try {
    const res = await sqlite.execute(`PRAGMA table_info(${table})`);
    return (res.rows || []).map((r) => String(r.name));
  } catch {
    return [];
  }
}

async function main() {
  const sqlite = createClient({ url: sqliteUrl });
  const pg = new Pool({ connectionString: pgUrl });

  const stats = {
    dryRun: DRY_RUN,
    pushSqliteNew: PUSH_SQLITE_NEW,
    insertedIntoSqlite: 0,
    updatedInSqlite: 0,
    deletedFromSqlite: 0,
    pushedToPg: 0,
    skippedDeletedTombstones: 0,
  };

  const pendingSqliteDeletes = new Map(); // table -> string[] (PKs)

  try {
    console.log(`[sync] mode=${DRY_RUN ? 'DRY-RUN' : 'LIVE'} pushSqliteNew=${PUSH_SQLITE_NEW}`);
    console.log(`[sync] sqlite=${sqliteUrl}`);

    // Load authoritative PG deletion logs to prevent resurrecting deleted entities
    const deletedEntityIds = {
      album: new Set(),
      post: new Set(),
      media: new Set(),
    };
    try {
      const modRes = await pg.query(
        `SELECT entity_id, entity_type FROM moderation_logs WHERE action = 'delete'`
      );
      for (const r of modRes.rows) {
        if (r.entity_type === 'album') deletedEntityIds.album.add(r.entity_id);
        else if (r.entity_type === 'post') deletedEntityIds.post.add(r.entity_id);
        else if (r.entity_type === 'media') deletedEntityIds.media.add(r.entity_id);
      }
    } catch {
      // moderation_logs may be empty or absent on fresh DB
    }

    const pgExistingIds = {
      users: new Set(),
      posts: new Set(),
      albums: new Set(),
      tags: new Set(),
      dmca_tickets: new Set(),
      blocked_media_fingerprints: new Set(),
    };

    for (const table of TABLES) {
      const pgCols = await getPgColumns(pg, table);
      const sqliteCols = await getSqliteColumns(sqlite, table);
      if (pgCols.length === 0 || sqliteCols.length === 0) {
        console.log(`[skip] ${table}: missing in ${pgCols.length === 0 ? 'PG' : 'SQLite'}`);
        continue;
      }

      const sqliteColSet = new Set(sqliteCols);
      const commonCols = pgCols.filter((c) => sqliteColSet.has(c));
      const pkCol = pkColFor(table);
      if (!commonCols.includes(pkCol)) {
        console.log(`[skip] ${table}: primary key ${pkCol} missing`);
        continue;
      }

      const pgRes = await pg.query(`SELECT ${commonCols.map((c) => `"${c}"`).join(', ')} FROM "${table}"`);
      const sqliteRes = await sqlite.execute(`SELECT ${commonCols.join(', ')} FROM ${table}`);

      const pgMap = new Map();
      for (const row of pgRes.rows) {
        pgMap.set(String(row[pkCol]), row);
        if (pgExistingIds[table]) {
          pgExistingIds[table].add(String(row[pkCol]));
        }
      }

      const sqliteMap = new Map();
      for (const row of sqliteRes.rows || []) {
        sqliteMap.set(String(row[pkCol]), row);
      }

      let tableInserted = 0;
      let tableUpdated = 0;
      let tablePushed = 0;
      const toDeleteFromSqlite = [];

      // 1. Sync PG -> SQLite (PG is authoritative for inserts, updates, and tombstones)
      for (const [pk, pgRow] of pgMap.entries()) {
        const sqliteRow = sqliteMap.get(pk);
        const normalizedPg = {};
        for (const col of commonCols) {
          normalizedPg[col] = toSqliteValue(table, col, pgRow[col]);
        }

        if (!sqliteRow) {
          const uniqueSets = UNIQUE_KEY_SETS[table] || [];
          let conflictOldPk = null;
          for (const cols of uniqueSets) {
            if (cols.some((c) => !commonCols.includes(c) || normalizedPg[c] === null || normalizedPg[c] === undefined)) {
              continue;
            }
            const whereClause = cols.map((c) => `${c} = ?`).join(' AND ');
            const conflictRes = await sqlite.execute({
              sql: `SELECT ${pkCol} FROM ${table} WHERE ${whereClause} AND ${pkCol} != ? LIMIT 1`,
              args: [...cols.map((c) => normalizedPg[c]), normalizedPg[pkCol]],
            });
            if (conflictRes.rows && conflictRes.rows.length > 0) {
              conflictOldPk = String(conflictRes.rows[0][pkCol]);
              break;
            }
          }

          if (conflictOldPk !== null) {
            if (!DRY_RUN) {
              const fkRefs = CHILD_FK_REFS[table] || [];
              for (const [childTable, fkCol] of fkRefs) {
                await sqlite
                  .execute({
                    sql: `UPDATE ${childTable} SET ${fkCol} = ? WHERE ${fkCol} = ?`,
                    args: [normalizedPg[pkCol], conflictOldPk],
                  })
                  .catch(() => {});
              }
              const setClause = commonCols.map((c) => `${c} = ?`).join(', ');
              await sqlite.execute({
                sql: `UPDATE ${table} SET ${setClause} WHERE ${pkCol} = ?`,
                args: [...commonCols.map((c) => normalizedPg[c]), conflictOldPk],
              });
            }
            sqliteMap.delete(conflictOldPk);
            sqliteMap.set(pk, normalizedPg);
            tableUpdated++;
            stats.updatedInSqlite++;
          } else {
            if (!DRY_RUN) {
              const placeholders = commonCols.map(() => '?').join(', ');
              const nonPkCols = commonCols.filter((c) => c !== pkCol);
              const conflictClause =
                nonPkCols.length > 0
                  ? `ON CONFLICT(${pkCol}) DO UPDATE SET ${nonPkCols.map((c) => `${c} = excluded.${c}`).join(', ')}`
                  : `ON CONFLICT(${pkCol}) DO NOTHING`;
              await sqlite.execute({
                sql: `INSERT INTO ${table} (${commonCols.join(', ')}) VALUES (${placeholders}) ${conflictClause}`,
                args: commonCols.map((c) => normalizedPg[c]),
              });
            }
            tableInserted++;
            stats.insertedIntoSqlite++;
          }
        } else {
          const changedCols = [];
          for (const col of commonCols) {
            if (col === pkCol) continue;
            const sqVal = toSqliteValue(table, col, sqliteRow[col]);
            if (!valuesEqual(normalizedPg[col], sqVal)) {
              changedCols.push(col);
            }
          }
          if (changedCols.length > 0) {
            if (!DRY_RUN) {
              const setClause = changedCols.map((c) => `${c} = ?`).join(', ');
              await sqlite.execute({
                sql: `UPDATE ${table} SET ${setClause} WHERE ${pkCol} = ?`,
                args: [...changedCols.map((c) => normalizedPg[c]), normalizedPg[pkCol]],
              });
            }
            tableUpdated++;
            stats.updatedInSqlite++;
          }
        }
      }

      // 2. Handle rows present in SQLite but missing from PG
      for (const [pk, sqliteRow] of sqliteMap.entries()) {
        if (pgMap.has(pk)) continue;

        let canPushToPg = false;
        if (PUSH_SQLITE_NEW) {
          canPushToPg = true;
          if (table === 'albums' && (deletedEntityIds.album.has(pk) || sqliteRow.deleted_at != null)) {
            canPushToPg = false;
          } else if (table === 'posts' && deletedEntityIds.post.has(pk)) {
            canPushToPg = false;
          } else if (
            table === 'media_assets' &&
            (deletedEntityIds.media.has(pk) ||
              (sqliteRow.album_id && deletedEntityIds.album.has(String(sqliteRow.album_id))) ||
              (sqliteRow.post_id && deletedEntityIds.post.has(String(sqliteRow.post_id))))
          ) {
            canPushToPg = false;
          } else if (
            (table === 'album_items' || table === 'views' || table === 'likes' || table === 'saved_albums' || table === 'comments' || table === 'pin_lockouts') &&
            (!pgExistingIds.albums.has(String(sqliteRow.album_id)) || deletedEntityIds.album.has(String(sqliteRow.album_id)))
          ) {
            canPushToPg = false;
          } else if (table === 'albums' && !pgExistingIds.users.has(String(sqliteRow.user_id))) {
            canPushToPg = false;
          } else if (table === 'posts' && !pgExistingIds.users.has(String(sqliteRow.user_id))) {
            canPushToPg = false;
          }
        }

        if (canPushToPg) {
          if (!DRY_RUN) {
            const colSql = commonCols.map((c) => `"${c}"`).join(', ');
            const paramSql = commonCols.map((_, idx) => `$${idx + 1}`).join(', ');
            const values = commonCols.map((c) => toPgValue(table, c, sqliteRow[c]));
            const res = await pg
              .query(`INSERT INTO "${table}" (${colSql}) VALUES (${paramSql}) ON CONFLICT DO NOTHING`, values)
              .catch((err) => {
                console.warn(`[warn] push ${table} (${pk}) skipped:`, err.message);
                return null;
              });
            if (res && res.rowCount > 0) {
              tablePushed++;
              stats.pushedToPg++;
              if (pgExistingIds[table]) pgExistingIds[table].add(pk);
            }
          } else {
            tablePushed++;
            stats.pushedToPg++;
            if (pgExistingIds[table]) pgExistingIds[table].add(pk);
          }
        } else {
          if (table === 'albums' && deletedEntityIds.album.has(pk)) {
            stats.skippedDeletedTombstones++;
          }
          toDeleteFromSqlite.push(pk);
        }
      }

      if (toDeleteFromSqlite.length > 0) {
        pendingSqliteDeletes.set(table, toDeleteFromSqlite);
      }

      console.log(
        `[table] ${table}: pg=${pgMap.size} sqlite=${sqliteMap.size} | +sqlite=${tableInserted} ~sqlite=${tableUpdated} -sqlite=${toDeleteFromSqlite.length} +pg=${tablePushed}`
      );
    }

    // 3. Delete SQLite rows absent from PG in reverse dependency order
    for (const table of [...TABLES].reverse()) {
      const ids = pendingSqliteDeletes.get(table);
      if (!ids || ids.length === 0) continue;
      const pkCol = pkColFor(table);
      for (const pk of ids) {
        if (!DRY_RUN) {
          await sqlite.execute({
            sql: `DELETE FROM ${table} WHERE ${pkCol} = ?`,
            args: [pk],
          });
        }
        stats.deletedFromSqlite++;
      }
    }

    console.log('[sync] summary:', JSON.stringify(stats));
  } finally {
    await pg.end();
    sqlite.close();
  }
}

main().catch((err) => {
  console.error('Sync failed:', err);
  process.exit(1);
});

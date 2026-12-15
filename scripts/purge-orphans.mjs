// Lists unreferenced files, abandoned unattached uploads, and stale chunk staging dirs.
// Defaults to a dry run:
//   node scripts/purge-orphans.mjs            -> dry run (24h abandoned-upload cutoff)
//   node scripts/purge-orphans.mjs --delete   -> delete stale rows, stale .chunks, and orphan files
import { createClient } from '@libsql/client';
import pg from 'pg';
import fs from 'fs';
import path from 'path';

const dbUrl = process.env.DATABASE_URL || `file:${path.join(process.cwd(), 'local.db')}`;
const isPg = dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));
const doDelete = process.argv.includes('--delete');
const staleHoursArg = process.argv.find((arg) => arg.startsWith('--stale-hours='));
const staleHours = Math.max(1, Number(staleHoursArg?.split('=')[1]) || 12);
const staleMs = staleHours * 60 * 60 * 1000;
const staleCutoffDate = new Date(Date.now() - staleMs);
const staleCutoffSec = Math.floor(staleCutoffDate.getTime() / 1000);

const pgPool = isPg ? new pg.Pool({ connectionString: dbUrl }) : null;
const libsql = isPg ? null : createClient({ url: dbUrl });

async function queryAll(sqlStr, args = []) {
  if (pgPool) {
    let idx = 0;
    const pgSql = sqlStr.replace(/\?/g, () => `$${++idx}`);
    const res = await pgPool.query(pgSql, args);
    return res.rows;
  }
  const res = await libsql.execute({ sql: sqlStr, args });
  return res.rows;
}

async function execSql(sqlStr, args = []) {
  if (pgPool) {
    let idx = 0;
    const pgSql = sqlStr.replace(/\?/g, () => `$${++idx}`);
    await pgPool.query(pgSql, args);
    return;
  }
  await libsql.execute({ sql: sqlStr, args });
}

async function loadReferencedBasenames() {
  const referenced = new Set();
  const addRef = (val) => {
    if (!val) return;
    const str = String(val).trim();
    if (!str || str.startsWith('http://') || str.startsWith('https://')) return;
    referenced.add(path.basename(str));
  };

  const mediaRows = await queryAll('SELECT file_path, poster_path FROM media_assets');
  for (const r of mediaRows) {
    addRef(r.file_path);
    addRef(r.poster_path);
  }

  const avatarRows = await queryAll('SELECT avatar_url FROM users WHERE avatar_url IS NOT NULL');
  for (const r of avatarRows) {
    addRef(r.avatar_url);
  }

  const announcementRows = await queryAll('SELECT image_urls FROM site_announcements WHERE image_urls IS NOT NULL');
  for (const r of announcementRows) {
    if (!r.image_urls) continue;
    try {
      const parsed = JSON.parse(String(r.image_urls));
      if (Array.isArray(parsed)) {
        for (const u of parsed) addRef(u);
      }
    } catch {
      addRef(r.image_urls);
    }
  }

  return referenced;
}

try {
  const cutoffParam = isPg ? staleCutoffDate : staleCutoffSec;
  const staleRows = await queryAll(
    'SELECT id, file_path, poster_path FROM media_assets WHERE album_id IS NULL AND post_id IS NULL AND created_at < ?',
    [cutoffParam]
  );

  const staleCandidateBasenames = new Set();
  for (const row of staleRows) {
    for (const value of [row.file_path, row.poster_path]) {
      if (value) staleCandidateBasenames.add(path.basename(String(value)));
    }
    console.log(`${doDelete ? 'DELETE stale upload' : 'stale upload'}  ${String(row.id)}`);
    if (doDelete) {
      await execSql(
        'DELETE FROM media_assets WHERE id = ? AND album_id IS NULL AND post_id IS NULL AND created_at < ?',
        [row.id, cutoffParam]
      );
    }
  }

  const referencedAfterStale = await loadReferencedBasenames();

  if (doDelete) {
    for (const name of staleCandidateBasenames) {
      if (!referencedAfterStale.has(name)) {
        fs.rmSync(path.join(uploadDir, name), { force: true });
      }
    }
  }

  let orphans = 0;
  let bytes = 0;
  for (const name of fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : []) {
    if (name === '.chunks') continue;
    const full = path.join(uploadDir, name);
    const stat = fs.statSync(full);
    if (!stat.isFile() || referencedAfterStale.has(name) || (!doDelete && staleCandidateBasenames.has(name))) continue;
    orphans++;
    bytes += stat.size;
    console.log(`${doDelete ? 'DELETE' : 'orphan'}  ${name}  ${(stat.size / 1048576).toFixed(1)} MB`);
    if (doDelete) fs.unlinkSync(full);
  }

  const chunksDir = path.join(uploadDir, '.chunks');
  let staleChunks = 0;
  if (fs.existsSync(chunksDir)) {
    const cutoffMs = Date.now() - staleMs;
    for (const entry of fs.readdirSync(chunksDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(chunksDir, entry.name);
      const metaPath = path.join(dirPath, 'meta.json');
      let lastActive = 0;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        lastActive = Number(meta.updatedAt || meta.createdAt || 0);
      } catch {
        lastActive = fs.statSync(dirPath).mtimeMs;
      }
      if (lastActive < cutoffMs) {
        staleChunks++;
        console.log(`${doDelete ? 'DELETE stale chunk dir' : 'stale chunk dir'}  .chunks/${entry.name}`);
        if (doDelete) fs.rmSync(dirPath, { recursive: true, force: true });
      }
    }
  }

  console.log(
    `\n${staleRows.length} abandoned upload record(s) older than ${staleHours}h; ${staleChunks} stale .chunks dir(s); ${orphans} unreferenced file(s), ${(bytes / 1048576).toFixed(1)} MB ${doDelete ? 'deleted' : '(dry run, nothing deleted; re-run with --delete)'}`
  );
} finally {
  if (pgPool) await pgPool.end();
  if (libsql) libsql.close();
}

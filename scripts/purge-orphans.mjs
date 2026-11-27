// Lists unreferenced files and abandoned, unattached uploads. Defaults to a dry run.
//   node scripts/purge-orphans.mjs            -> dry run (24h abandoned-upload cutoff)
//   node scripts/purge-orphans.mjs --delete   -> delete stale rows and files
import { createClient } from '@libsql/client';
import fs from 'fs';
import path from 'path';

const dbUrl = process.env.DATABASE_URL || `file:${path.join(process.cwd(), 'local.db')}`;
const uploadDir = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
const doDelete = process.argv.includes('--delete');
const staleHoursArg = process.argv.find((arg) => arg.startsWith('--stale-hours='));
const staleHours = Math.max(1, Number(staleHoursArg?.split('=')[1]) || 24);
const staleBefore = Date.now() - staleHours * 60 * 60 * 1000;

const client = createClient({ url: dbUrl });
const staleResult = await client.execute({
  sql: 'SELECT id, file_path, poster_path FROM media_assets WHERE album_id IS NULL AND post_id IS NULL AND created_at < ?',
  args: [staleBefore],
});
const staleRows = staleResult.rows;
const staleFiles = new Set();
for (const row of staleRows) {
  for (const value of [row.file_path, row.poster_path]) if (value) staleFiles.add(path.basename(String(value)));
  console.log(`${doDelete ? 'DELETE stale upload' : 'stale upload'}  ${String(row.id)}`);
  if (doDelete) {
    await client.execute({
      sql: 'DELETE FROM media_assets WHERE id = ? AND album_id IS NULL AND post_id IS NULL AND created_at < ?',
      args: [row.id, staleBefore],
    });
    for (const value of [row.file_path, row.poster_path]) {
      if (value) fs.rmSync(path.join(uploadDir, path.basename(String(value))), { force: true });
    }
  }
}

const { rows } = await client.execute('SELECT file_path, poster_path FROM media_assets');
const referenced = new Set();
for (const r of rows) {
  for (const v of [r.file_path, r.poster_path]) if (v) referenced.add(path.basename(String(v)));
}

let orphans = 0, bytes = 0;
for (const name of (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : [])) {
  const full = path.join(uploadDir, name);
  if (!fs.statSync(full).isFile() || referenced.has(name) || staleFiles.has(name)) continue;
  const size = fs.statSync(full).size;
  orphans++; bytes += size;
  console.log(`${doDelete ? 'DELETE' : 'orphan'}  ${name}  ${(size / 1048576).toFixed(1)} MB`);
  if (doDelete) fs.unlinkSync(full);
}
console.log(`\n${staleRows.length} abandoned upload record(s) older than ${staleHours}h; ${orphans} unreferenced file(s), ${(bytes / 1048576).toFixed(1)} MB ${doDelete ? 'deleted' : '(dry run, nothing deleted; re-run with --delete)'}`);
client.close();

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll } from 'vitest';

const tmpRoot = path.resolve(os.tmpdir());
const workerRoot = path.join(tmpRoot, `site-personal-vitest-${process.pid}`);
const isolatedUploadDir = path.join(workerRoot, 'uploads');
const isolatedDmcaDir = path.join(workerRoot, 'dmca-hashes');

if (!process.env.UPLOAD_DIR || !path.resolve(process.env.UPLOAD_DIR).startsWith(tmpRoot + path.sep)) {
  process.env.UPLOAD_DIR = isolatedUploadDir;
}
if (!process.env.DMCA_HASH_DIR || !path.resolve(process.env.DMCA_HASH_DIR).startsWith(tmpRoot + path.sep)) {
  process.env.DMCA_HASH_DIR = isolatedDmcaDir;
}

fs.mkdirSync(process.env.UPLOAD_DIR, { recursive: true });
fs.mkdirSync(process.env.DMCA_HASH_DIR, { recursive: true });

function cleanupTempRoot() {
  const resolved = path.resolve(workerRoot);
  if (!resolved.startsWith(tmpRoot + path.sep)) return;
  try {
    fs.rmSync(resolved, { recursive: true, force: true });
  } catch {
    // Ignore transient Windows file lock cleanup failures on exit
  }
}

afterAll(() => {
  cleanupTempRoot();
});

process.once('exit', cleanupTempRoot);

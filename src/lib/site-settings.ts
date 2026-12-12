import { client, ensureDbInitialized } from '@/db';

export interface SiteSettings {
  disableDownloads: boolean;
  blockCapture: boolean;
  blockPublicUploads: boolean;
  showAds: boolean;
}

let tableReady = false;

async function ensureSettingsTable() {
  if (tableReady) return;
  await ensureDbInitialized();
  await client.execute(`
    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  tableReady = true;
}

export async function getSiteSettings(): Promise<SiteSettings> {
  await ensureSettingsTable();
  const res = await client.execute('SELECT key, value FROM site_settings');
  const map = new Map<string, string>();
  for (const row of res.rows) {
    map.set(String(row.key), String(row.value));
  }
  return {
    disableDownloads: map.get('disable_downloads') === 'true',
    blockCapture: map.get('block_capture') === 'true',
    blockPublicUploads: map.get('block_public_uploads') === 'true',
    showAds: map.get('show_ads') === 'true',
  };
}

export async function updateSiteSettings(partial: Partial<SiteSettings>): Promise<SiteSettings> {
  await ensureSettingsTable();
  const now = Date.now();
  if (typeof partial.disableDownloads === 'boolean') {
    await client.execute({
      sql: `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: ['disable_downloads', partial.disableDownloads ? 'true' : 'false', now],
    });
  }
  if (typeof partial.blockCapture === 'boolean') {
    await client.execute({
      sql: `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: ['block_capture', partial.blockCapture ? 'true' : 'false', now],
    });
  }
  if (typeof partial.blockPublicUploads === 'boolean') {
    await client.execute({
      sql: `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: ['block_public_uploads', partial.blockPublicUploads ? 'true' : 'false', now],
    });
  }
  if (typeof partial.showAds === 'boolean') {
    await client.execute({
      sql: `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: ['show_ads', partial.showAds ? 'true' : 'false', now],
    });
  }
  return getSiteSettings();
}

import { db, ensureDbInitialized } from '@/db';
import { siteSettings } from '@/db/schema';
import { getCached, invalidateCachePrefix, setCached } from '@/lib/cache';

export interface SiteSettings {
  disableDownloads: boolean;
  blockCapture: boolean;
  blockPublicUploads: boolean;
  showAds: boolean;
}

const SETTINGS_CACHE_KEY = 'site:settings:v1';
const SETTINGS_TTL_MS = 60_000;

export async function getSiteSettings(): Promise<SiteSettings> {
  const cached = getCached<SiteSettings>(SETTINGS_CACHE_KEY);
  if (cached) return cached;

  await ensureDbInitialized();
  const rows = await db.select().from(siteSettings);
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }
  const result: SiteSettings = {
    disableDownloads: map.get('disable_downloads') === 'true',
    blockCapture: map.get('block_capture') === 'true',
    blockPublicUploads: map.get('block_public_uploads') === 'true',
    showAds: map.get('show_ads') === 'true',
  };
  setCached(SETTINGS_CACHE_KEY, result, SETTINGS_TTL_MS);
  return result;
}

export async function updateSiteSettings(partial: Partial<SiteSettings>): Promise<SiteSettings> {
  await ensureDbInitialized();
  const nowSec = Math.floor(Date.now() / 1000);

  const entries: Array<[string, boolean | undefined]> = [
    ['disable_downloads', partial.disableDownloads],
    ['block_capture', partial.blockCapture],
    ['block_public_uploads', partial.blockPublicUploads],
    ['show_ads', partial.showAds],
  ];

  for (const [key, val] of entries) {
    if (typeof val === 'boolean') {
      const valueStr = val ? 'true' : 'false';
      await db
        .insert(siteSettings)
        .values({ key, value: valueStr, updatedAt: nowSec })
        .onConflictDoUpdate({
          target: siteSettings.key,
          set: { value: valueStr, updatedAt: nowSec },
        });
    }
  }

  invalidateCachePrefix('site:settings');
  return getSiteSettings();
}

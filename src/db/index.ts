import { createClient, type Client } from '@libsql/client';
import { drizzle as drizzleLibsql } from 'drizzle-orm/libsql';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import * as pgSchema from './schema.pg';
import path from 'path';

const dbUrl = process.env.DATABASE_URL || `file:${path.join(process.cwd(), 'local.db')}`;
export const isPostgresDb = dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');

export const pgPool: Pool | null = isPostgresDb
  ? new Pool({
      connectionString: dbUrl,
      max: Math.max(1, Number(process.env.PG_POOL_MAX) || 25),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    })
  : null;

if (pgPool) {
  pgPool.on('error', (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Postgres Pool] unexpected idle client error:', err.message);
    }
  });
}

export const client: Client = isPostgresDb
  ? (null as unknown as Client)
  : createClient({
      url: dbUrl,
      ...(process.env.TURSO_AUTH_TOKEN ? { authToken: process.env.TURSO_AUTH_TOKEN } : {}),
    });

export const db = (isPostgresDb && pgPool
  ? drizzlePg(pgPool, { schema: pgSchema })
  : drizzleLibsql(client, { schema })) as ReturnType<typeof drizzleLibsql<typeof schema>>;

/**
 * Ensures all required database tables and columns exist.
 * Safe to call on application bootstrap or during test setups.
 */
let initializationPromise: Promise<void> | null = null;

async function initializeDb() {
  // These settings apply only to a local SQLite file. Hosted libSQL/Turso
  // manages connection and journal settings itself.
  if (dbUrl.startsWith('file:')) {
    await client.execute(`PRAGMA journal_mode = WAL;`);
    await client.execute(`PRAGMA synchronous = NORMAL;`);
    await client.execute(`PRAGMA temp_store = MEMORY;`);
    await client.execute(`PRAGMA cache_size = -16000;`);
    await client.execute(`PRAGMA busy_timeout = 5000;`);
  }

  await client.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      badges TEXT,
      reviews_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      link_url TEXT,
      post_type TEXT NOT NULL DEFAULT 'standalone',
      media_type TEXT NOT NULL DEFAULT 'pic',
      rating TEXT NOT NULL DEFAULT 'sfw',
      status TEXT NOT NULL DEFAULT 'approved',
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      guest_session_token TEXT,
      rejection_reason TEXT,
      restriction_notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      type TEXT NOT NULL DEFAULT 'combined',
      rating TEXT NOT NULL DEFAULT 'sfw',
      status TEXT NOT NULL DEFAULT 'approved',
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      guest_session_token TEXT,
      is_public INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS album_items (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      display_order INTEGER NOT NULL DEFAULT 0
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
      album_id TEXT REFERENCES albums(id) ON DELETE CASCADE,
      media_type TEXT NOT NULL,
      file_path TEXT NOT NULL,
      original_name TEXT NOT NULL,
      formatted_name TEXT,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      duration INTEGER,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS post_tags (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      reporter_ip TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS moderation_logs (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      moderator_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      reason TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS dmca_tickets (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      work_description TEXT NOT NULL,
      original_work_url TEXT NOT NULL,
      infringing_urls TEXT NOT NULL,
      target_album_id TEXT REFERENCES albums(id) ON DELETE SET NULL,
      sworn_perjury_affirmed INTEGER NOT NULL DEFAULT 1,
      signature TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'received',
      sla_due_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS dmca_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES dmca_tickets(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS views (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      session_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS likes (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS saved_albums (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL DEFAULT 'community',
      sender_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      sender_username TEXT NOT NULL,
      sender_role TEXT NOT NULL DEFAULT 'user',
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // Safely ensure columns exist in existing SQLite local database

  const ensureColumn = async (table: string, colDef: string) => {
    // Do not swallow every ALTER TABLE error: that can leave a stale schema in
    // place and make the first real upload fail much later with an opaque
    // INSERT error. Check the live table first, then let genuine migration
    // failures stop initialization with their original error.
    const columns = await client.execute(`PRAGMA table_info(${table})`);
    const columnName = colDef.trim().split(/\s+/, 1)[0];
    if (columns.rows.some((column) => column.name === columnName)) return;

    try {
      await client.execute(`ALTER TABLE ${table} ADD COLUMN ${colDef}`);
    } catch (error) {
      // Two app instances may inspect the same old schema during startup. If
      // the other instance added this column first, the migration is complete.
      const afterRace = await client.execute(`PRAGMA table_info(${table})`);
      if (afterRace.rows.some((column) => column.name === columnName)) return;
      throw error;
    }
    const updatedColumns = await client.execute(`PRAGMA table_info(${table})`);
    if (!updatedColumns.rows.some((column) => column.name === columnName)) {
      throw new Error(`Database migration did not add ${table}.${columnName}`);
    }
  };

  await ensureColumn('posts', 'rating TEXT NOT NULL DEFAULT "sfw"');
  await ensureColumn('posts', 'is_anonymous INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('posts', 'guest_session_token TEXT');
  await ensureColumn('albums', 'rating TEXT NOT NULL DEFAULT "sfw"');
  await ensureColumn('albums', 'is_anonymous INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('albums', 'guest_session_token TEXT');
  await ensureColumn('albums', 'slug TEXT NOT NULL DEFAULT ""');
  await ensureColumn('albums', 'staging_release_at INTEGER');
  await ensureColumn('albums', 'visibility TEXT NOT NULL DEFAULT "public"');
  await ensureColumn('albums', 'pin_hash TEXT');
  await ensureColumn('albums', 'cover_media_id TEXT');
  await ensureColumn('albums', 'auto_delete_at INTEGER');
  await ensureColumn('albums', 'tags TEXT');
  await ensureColumn('albums', 'connected_album_ids TEXT');
  await ensureColumn('albums', 'view_count INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('albums', 'deleted_at INTEGER');
  await ensureColumn('albums', 'deleted_by TEXT');
  await ensureColumn('reports', 'handled_by TEXT');
  await ensureColumn('dmca_tickets', 'handled_by TEXT');

  await client.execute(`
    CREATE TABLE IF NOT EXISTS email_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER,
      created_at INTEGER NOT NULL
    );
  `);
  await client.execute(`CREATE INDEX IF NOT EXISTS idx_email_otps_email_created ON email_otps(email, created_at DESC)`);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS site_announcements (
      id TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      album_id TEXT REFERENCES albums(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at INTEGER NOT NULL
    );
  `);

  // Performance indexes for feed, reels, comments, and likes queries
  await client.execute(`CREATE INDEX IF NOT EXISTS idx_albums_feed ON albums(status, visibility, deleted_at, created_at);`);
  await client.execute(`CREATE INDEX IF NOT EXISTS idx_media_album_type ON media_assets(album_id, media_type);`);
  await client.execute(`CREATE INDEX IF NOT EXISTS idx_album_items_album ON album_items(album_id, display_order);`);
  await client.execute(`CREATE INDEX IF NOT EXISTS idx_comments_album ON comments(album_id, created_at);`);
  await client.execute(`CREATE INDEX IF NOT EXISTS idx_likes_album ON likes(album_id);`);
  await ensureColumn('albums', 'like_count INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('albums', 'ip_address TEXT');
  await ensureColumn('media_assets', 'formatted_name TEXT');
  await ensureColumn('media_assets', 'poster_path TEXT');
  await ensureColumn('media_assets', 'exif_stripped INTEGER NOT NULL DEFAULT 1');
  await ensureColumn('media_assets', 'uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL');
  await ensureColumn('media_assets', 'upload_session_hash TEXT');
  await ensureColumn('users', 'display_name TEXT');
  await ensureColumn('users', 'bio TEXT');
  await ensureColumn('users', 'avatar_url TEXT');
  await ensureColumn('site_announcements', 'image_urls TEXT');
  await ensureColumn('users', 'ip_address TEXT');
  await ensureColumn('users', 'last_active_at INTEGER');
  await ensureColumn('users', 'banned_at INTEGER');
  await ensureColumn('users', 'ban_reason TEXT');
  await ensureColumn('users', 'ban_expires_at INTEGER');
  await ensureColumn('users', 'is_mod_highlighted INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('users', 'shadowbanned_at INTEGER');
  await ensureColumn('users', 'badges TEXT');
  await ensureColumn('users', 'reviews_count INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('dmca_tickets', 'resolution_reason TEXT');
  await ensureColumn('reports', 'category TEXT NOT NULL DEFAULT "other"');
  await ensureColumn('reports', 'reporter_id TEXT');
  await ensureColumn('media_assets', 'file_hash TEXT');
  await ensureColumn('media_assets', 'source_type TEXT NOT NULL DEFAULT "upload"');
  await ensureColumn('media_assets', 'external_host TEXT');

  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_public_created ON albums(status, visibility, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_public_views ON albums(status, visibility, view_count DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_public_likes ON albums(status, visibility, like_count DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_owner_created ON albums(user_id, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_dmca_tickets_status_created ON dmca_tickets(status, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_view_count ON albums(view_count DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_like_count ON albums(like_count DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_album ON media_assets(album_id, created_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_post ON media_assets(post_id)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_file_path ON media_assets(file_path)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_poster_path ON media_assets(poster_path)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_file_hash ON media_assets(file_hash)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_unattached ON media_assets(created_at) WHERE album_id IS NULL AND post_id IS NULL');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_upload_session_unattached ON media_assets(upload_session_hash, created_at) WHERE album_id IS NULL AND post_id IS NULL');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_album_items_album_order ON album_items(album_id, display_order)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_album_items_post ON album_items(post_id)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_posts_status_created ON posts(status, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_views_album_session_created ON views(album_id, session_hash, created_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_reports_status_created ON reports(status, created_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_likes_album_user ON likes(album_id, user_id)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_likes_album_session ON likes(album_id, session_hash)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_saved_albums_user_created ON saved_albums(user_id, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_comments_album_created ON comments(album_id, created_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_dmca_messages_ticket_created ON dmca_messages(ticket_id, created_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_albums_slug ON albums(slug)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_chat_channel_created ON chat_messages(channel, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_modlogs_entity_created ON moderation_logs(entity_id, entity_type, action, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_media_reels_created ON media_assets(media_type, source_type, created_at DESC)');
  await client.execute(`
    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  await client.execute(`
    CREATE TABLE IF NOT EXISTS blocked_media_fingerprints (
      id TEXT PRIMARY KEY,
      sha256 TEXT,
      perceptual_hash TEXT,
      external_url_hash TEXT,
      media_type TEXT NOT NULL,
      category TEXT NOT NULL,
      reason TEXT,
      source_ticket_id TEXT,
      source_report_id TEXT,
      blocked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    )
  `);
  await ensureColumn('blocked_media_fingerprints', 'expires_at INTEGER');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_blocked_fp_sha256 ON blocked_media_fingerprints(sha256)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_blocked_fp_url ON blocked_media_fingerprints(external_url_hash)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_blocked_fp_active ON blocked_media_fingerprints(is_active, media_type)');
  await client.execute(`
    CREATE TABLE IF NOT EXISTS user_strikes (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      fingerprint_id TEXT REFERENCES blocked_media_fingerprints(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  await client.execute('CREATE INDEX IF NOT EXISTS idx_user_strikes_user ON user_strikes(user_id, created_at DESC)');
  await client.execute(`
    CREATE TABLE IF NOT EXISTS pin_lockouts (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      actor_key TEXT NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      updated_at INTEGER NOT NULL
    )
  `);
  await client.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_pin_lockouts_album_actor ON pin_lockouts(album_id, actor_key)');
}

async function initializePgDb() {
  if (!pgPool) return;
  const statements: string[] = [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      display_name TEXT,
      bio TEXT,
      avatar_url TEXT,
      ip_address TEXT,
      last_active_at TIMESTAMPTZ,
      banned_at TIMESTAMPTZ,
      ban_reason TEXT,
      ban_expires_at TIMESTAMPTZ,
      is_mod_highlighted INTEGER NOT NULL DEFAULT 0,
      shadowbanned_at TIMESTAMPTZ,
      badges TEXT,
      reviews_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      link_url TEXT,
      post_type TEXT NOT NULL DEFAULT 'standalone',
      media_type TEXT NOT NULL DEFAULT 'pic',
      rating TEXT NOT NULL DEFAULT 'sfw',
      status TEXT NOT NULL DEFAULT 'approved',
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      guest_session_token TEXT,
      rejection_reason TEXT,
      restriction_notes TEXT,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      slug TEXT NOT NULL DEFAULT '',
      description TEXT,
      type TEXT NOT NULL DEFAULT 'combined',
      rating TEXT NOT NULL DEFAULT 'sfw',
      status TEXT NOT NULL DEFAULT 'approved',
      staging_release_at TIMESTAMPTZ,
      visibility TEXT NOT NULL DEFAULT 'public',
      pin_hash TEXT,
      cover_media_id TEXT,
      auto_delete_at TIMESTAMPTZ,
      view_count INTEGER NOT NULL DEFAULT 0,
      like_count INTEGER NOT NULL DEFAULT 0,
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      guest_session_token TEXT,
      ip_address TEXT,
      tags TEXT,
      connected_album_ids TEXT,
      is_public INTEGER NOT NULL DEFAULT 1,
      deleted_at TIMESTAMPTZ,
      deleted_by TEXT,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS album_items (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      display_order INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
      album_id TEXT REFERENCES albums(id) ON DELETE CASCADE,
      uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      upload_session_hash TEXT,
      media_type TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'upload',
      external_host TEXT,
      file_path TEXT NOT NULL,
      original_name TEXT NOT NULL,
      formatted_name TEXT,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      file_hash TEXT,
      width INTEGER,
      height INTEGER,
      duration INTEGER,
      poster_path TEXT,
      exif_stripped INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS post_tags (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other',
      reason TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      reporter_id TEXT,
      reporter_ip TEXT,
      handled_by TEXT,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS moderation_logs (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      moderator_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS dmca_tickets (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      work_description TEXT NOT NULL,
      original_work_url TEXT NOT NULL,
      infringing_urls TEXT NOT NULL,
      target_album_id TEXT REFERENCES albums(id) ON DELETE SET NULL,
      sworn_perjury_affirmed INTEGER NOT NULL DEFAULT 1,
      signature TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      resolution_reason TEXT,
      handled_by TEXT,
      sla_due_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS dmca_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES dmca_tickets(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS views (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      session_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS likes (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS saved_albums (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL DEFAULT 'community',
      sender_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      sender_username TEXT NOT NULL,
      sender_role TEXT NOT NULL DEFAULT 'user',
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS email_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS site_announcements (
      id TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      album_id TEXT REFERENCES albums(id) ON DELETE SET NULL,
      image_urls TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS blocked_media_fingerprints (
      id TEXT PRIMARY KEY,
      sha256 TEXT,
      perceptual_hash TEXT,
      external_url_hash TEXT,
      media_type TEXT NOT NULL,
      category TEXT NOT NULL,
      reason TEXT,
      source_ticket_id TEXT,
      source_report_id TEXT,
      blocked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_strikes (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      fingerprint_id TEXT REFERENCES blocked_media_fingerprints(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS pin_lockouts (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      actor_key TEXT NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0,
      locked_until TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL
    )`,
    // Idempotent column additions for pre-existing PG schemas
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS ip_address TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_reason TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_expires_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_mod_highlighted INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS shadowbanned_at TIMESTAMPTZ`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS slug TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS staging_release_at TIMESTAMPTZ`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public'`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS pin_hash TEXT`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS cover_media_id TEXT`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS auto_delete_at TIMESTAMPTZ`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS like_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS ip_address TEXT`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS tags TEXT`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS connected_album_ids TEXT`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS deleted_by TEXT`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS upload_session_hash TEXT`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'upload'`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS external_host TEXT`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS formatted_name TEXT`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS file_hash TEXT`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS poster_path TEXT`,
    `ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS exif_stripped INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE reports ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other'`,
    `ALTER TABLE reports ADD COLUMN IF NOT EXISTS reporter_id TEXT`,
    `ALTER TABLE reports ADD COLUMN IF NOT EXISTS handled_by TEXT`,
    `ALTER TABLE dmca_tickets ADD COLUMN IF NOT EXISTS resolution_reason TEXT`,
    `ALTER TABLE dmca_tickets ADD COLUMN IF NOT EXISTS handled_by TEXT`,
    `ALTER TABLE site_announcements ADD COLUMN IF NOT EXISTS image_urls TEXT`,
    `ALTER TABLE blocked_media_fingerprints ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`,
    // Indexes
    `CREATE INDEX IF NOT EXISTS idx_posts_status_created ON posts(status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_posts_user_created ON posts(user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_slug ON albums(slug)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_feed ON albums(status, visibility, deleted_at, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_public_views ON albums(status, visibility, view_count)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_public_likes ON albums(status, visibility, like_count)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_owner_created ON albums(user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_auto_delete ON albums(auto_delete_at)`,
    `CREATE INDEX IF NOT EXISTS idx_albums_staging_release ON albums(status, staging_release_at)`,
    `CREATE INDEX IF NOT EXISTS idx_album_items_album_order ON album_items(album_id, display_order)`,
    `CREATE INDEX IF NOT EXISTS idx_album_items_post ON album_items(post_id)`,
    `CREATE INDEX IF NOT EXISTS idx_media_album_created ON media_assets(album_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_media_post ON media_assets(post_id)`,
    `CREATE INDEX IF NOT EXISTS idx_media_file_path ON media_assets(file_path)`,
    `CREATE INDEX IF NOT EXISTS idx_media_poster_path ON media_assets(poster_path)`,
    `CREATE INDEX IF NOT EXISTS idx_media_file_hash ON media_assets(file_hash)`,
    `CREATE INDEX IF NOT EXISTS idx_media_reels_created ON media_assets(media_type, source_type, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_reports_status_created ON reports(status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_modlogs_entity_created ON moderation_logs(entity_id, entity_type, action, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_dmca_tickets_status_created ON dmca_tickets(status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_dmca_messages_ticket_created ON dmca_messages(ticket_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_views_album_session_created ON views(album_id, session_hash, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_likes_album_user ON likes(album_id, user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_likes_album_session ON likes(album_id, session_hash)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS uniq_saved_album_user ON saved_albums(album_id, user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_saved_albums_user_created ON saved_albums(user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_comments_album_created ON comments(album_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_chat_channel_created ON chat_messages(channel, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_email_otps_email_created ON email_otps(email, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_blocked_fp_sha256 ON blocked_media_fingerprints(sha256)`,
    `CREATE INDEX IF NOT EXISTS idx_blocked_fp_url ON blocked_media_fingerprints(external_url_hash)`,
    `CREATE INDEX IF NOT EXISTS idx_blocked_fp_active ON blocked_media_fingerprints(is_active, media_type)`,
    `CREATE INDEX IF NOT EXISTS idx_user_strikes_user ON user_strikes(user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_user_strikes_ip ON user_strikes(ip_address, created_at)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_pin_lockouts_album_actor ON pin_lockouts(album_id, actor_key)`,
  ];

  const client = await pgPool.connect();
  try {
    for (const stmt of statements) {
      await client.query(stmt);
    }
  } finally {
    client.release();
  }
}

export function ensureDbInitialized() {
  if (!initializationPromise) {
    initializationPromise = (isPostgresDb ? initializePgDb() : initializeDb()).catch((error) => {
      initializationPromise = null;
      throw error;
    });
  }
  return initializationPromise;
}


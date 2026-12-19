import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import { createClient } from '@libsql/client';

const DEMO_DB_PATH = path.resolve(process.env.DEMO_DB_PATH || path.join(process.cwd(), 'demo.db'));
const DEMO_UPLOAD_DIR = path.resolve(process.env.DEMO_UPLOAD_DIR || path.join(process.cwd(), 'demo-uploads'));
const ALBUM_COUNT = Math.max(1, Number(process.env.DEMO_ALBUM_COUNT) || 700);

// Deterministic PRNG for reproducible demo datasets
let seed = 20261219;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
}
function pick(arr) {
  return arr[Math.floor(rand() * arr.length)];
}
function randInt(min, max) {
  return min + Math.floor(rand() * (max - min + 1));
}
function slugify(text) {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'album'
  );
}
function toUnixSec(dateMs) {
  return Math.floor(dateMs / 1000);
}

const PALETTES = [
  ['#1e1b4b', '#ec4899', '#f59e0b'],
  ['#0f172a', '#06b6d4', '#3b82f6'],
  ['#14532d', '#10b981', '#a3e635'],
  ['#450a0a', '#ef4444', '#fb923c'],
  ['#2e1065', '#8b5cf6', '#c084fc'],
  ['#1c1917', '#78716c', '#d6d3d1'],
  ['#164e63', '#22d3ee', '#e0f2fe'],
  ['#3b0764', '#f43f5e', '#fbbf24'],
  ['#0c4a6e', '#38bdf8', '#818cf8'],
  ['#365314', '#84cc16', '#fde047'],
  ['#4c1d95', '#6366f1', '#2dd4bf'],
  ['#1f2937', '#f472b6', '#60a5fa'],
];

const SERIES_TITLES = [
  'Golden Hour Tokyo',
  'Minimal Architecture',
  'Rainy Night Streets',
  'Coastal Cliffs Study',
  'Mountain Pass Fog',
  'Nordic Interior Light',
  'Vintage Film Frames',
  'Coffee Shop Corners',
  'Botanical Greenhouse',
  'Urban Concrete Lines',
  'Desert Dunes Horizon',
  'Autumn Forest Trail',
  'Subway Station Echo',
  'Ceramic Studio Craft',
  'Harbor Morning Mist',
  'Alpine Lake Mirror',
  'Rooftop Sunset Views',
  'Library Quiet Stacks',
  'Artisan Bakery Table',
  'Skyline Blue Hour',
  'Botanic Macro Petals',
  'Brutalist Courtyard',
  'Old Town Cobblestone',
  'Canal Reflections',
  'Neon Market Alley',
];

const SUBTITLES = [
  'Set',
  'Collection',
  'Archive',
  'Series',
  'Draft',
  'Volume',
  'Study',
  'Edition',
  'Chapter',
  'Part',
];

const TAG_POOL = [
  'photography',
  'travel',
  'architecture',
  'nature',
  'street',
  'landscape',
  'minimalist',
  'night',
  'urban',
  'vintage',
  'film',
  'coastal',
  'mountains',
  'studio',
  'coffee',
  'art',
  'macro',
  'sunset',
  'monochrome',
  'design',
  'cityscape',
  'autumn',
  'interior',
  'editorial',
];

const COMMENTS_POOL = [
  'Love the lighting and color grading in this set.',
  'Composition on the third frame is super clean.',
  'Great series — please post the next part soon!',
  'Saved this one for design reference.',
  'The shadows in these shots work really well.',
  'Solid framing throughout the whole album.',
  'Really calm mood across this collection.',
  'Awesome textures and tones.',
  'Reminds me of my trip last autumn.',
  'Sharp detail even in low light.',
];

async function generateDemoImages() {
  fs.mkdirSync(DEMO_UPLOAD_DIR, { recursive: true });
  const generated = [];

  for (let i = 0; i < PALETTES.length; i++) {
    const [bg, c1, c2] = PALETTES[i];
    const fileName = `demo_art_${String(i + 1).padStart(2, '0')}.jpg`;
    const thumbName = `demo_art_${String(i + 1).padStart(2, '0')}_thumb.jpg`;
    const filePath = path.join(DEMO_UPLOAD_DIR, fileName);
    const thumbPath = path.join(DEMO_UPLOAD_DIR, thumbName);

    const cx1 = 180 + (i * 37) % 280;
    const cy1 = 220 + (i * 53) % 340;
    const cx2 = 120 + (i * 71) % 360;
    const cy2 = 420 + (i * 41) % 300;
    const svg = `
      <svg width="640" height="853" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="g${i}" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${bg}"/>
            <stop offset="60%" stop-color="${c1}" stop-opacity="0.72"/>
            <stop offset="100%" stop-color="${c2}" stop-opacity="0.85"/>
          </linearGradient>
        </defs>
        <rect width="640" height="853" fill="url(#g${i})"/>
        <circle cx="${cx1}" cy="${cy1}" r="170" fill="${c2}" fill-opacity="0.22"/>
        <circle cx="${cx2}" cy="${cy2}" r="220" fill="${c1}" fill-opacity="0.18"/>
        <rect x="44" y="44" width="552" height="765" rx="28" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>
        <text x="72" y="758" font-family="sans-serif" font-size="28" font-weight="700" fill="#ffffff" fill-opacity="0.85">DEMO SET ${String(i + 1).padStart(2, '0')}</text>
      </svg>
    `;
    const buf = await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
    await fs.promises.writeFile(filePath, buf);
    await fs.promises.writeFile(thumbPath, buf);
    generated.push({
      filePath: `/uploads/${fileName}`,
      posterPath: `/uploads/${thumbName}`,
      size: buf.length,
    });
  }
  return generated;
}

async function createSchema(client) {
  await client.execute('PRAGMA journal_mode = WAL;');
  await client.execute('PRAGMA synchronous = NORMAL;');
  await client.execute('PRAGMA busy_timeout = 5000;');

  const statements = [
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
      last_active_at INTEGER,
      banned_at INTEGER,
      ban_reason TEXT,
      ban_expires_at INTEGER,
      is_mod_highlighted INTEGER NOT NULL DEFAULT 0,
      shadowbanned_at INTEGER,
      badges TEXT,
      reviews_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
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
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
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
      staging_release_at INTEGER,
      visibility TEXT NOT NULL DEFAULT 'public',
      pin_hash TEXT,
      cover_media_id TEXT,
      auto_delete_at INTEGER,
      view_count INTEGER NOT NULL DEFAULT 0,
      like_count INTEGER NOT NULL DEFAULT 0,
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      guest_session_token TEXT,
      ip_address TEXT,
      tags TEXT,
      connected_album_ids TEXT,
      is_public INTEGER NOT NULL DEFAULT 1,
      deleted_at INTEGER,
      deleted_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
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
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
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
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS moderation_logs (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      moderator_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      reason TEXT,
      created_at INTEGER NOT NULL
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
      sla_due_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS dmca_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES dmca_tickets(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS views (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      session_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS likes (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS saved_albums (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL DEFAULT 'community',
      sender_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      sender_username TEXT NOT NULL,
      sender_role TEXT NOT NULL DEFAULT 'user',
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS email_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS site_announcements (
      id TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      album_id TEXT REFERENCES albums(id) ON DELETE SET NULL,
      image_urls TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at INTEGER NOT NULL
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
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_strikes (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      fingerprint_id TEXT REFERENCES blocked_media_fingerprints(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS pin_lockouts (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
      actor_key TEXT NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      updated_at INTEGER NOT NULL
    )`,
  ];

  for (const stmt of statements) {
    await client.execute(stmt);
  }
}

async function main() {
  if (fs.existsSync(DEMO_DB_PATH)) {
    fs.unlinkSync(DEMO_DB_PATH);
  }
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(DEMO_DB_PATH + suffix)) fs.unlinkSync(DEMO_DB_PATH + suffix);
  }

  console.log(`Generating 12 SFW abstract demo images in ${DEMO_UPLOAD_DIR}...`);
  const demoImages = await generateDemoImages();

  console.log(`Creating isolated demo SQLite database at ${DEMO_DB_PATH}...`);
  const client = createClient({ url: `file:${DEMO_DB_PATH}` });
  await createSchema(client);

  const nowMs = Date.now();
  const demoPassHash = await bcrypt.hash('DemoPass123!', 10);
  const pinHash1234 = await bcrypt.hash('1234', 10);

  const demoUsers = [
    { id: 'anonymous-system-user', username: 'anonymous', email: 'anonymous@demo.local', role: 'anonymous', displayName: 'Anonymous', highlighted: 0 },
    { id: 'demo-admin', username: 'demo_admin', email: 'admin@demo.local', role: 'admin', displayName: 'Demo Admin', highlighted: 1 },
    { id: 'demo-mod', username: 'demo_mod', email: 'mod@demo.local', role: 'moderator', displayName: 'Demo Moderator', highlighted: 1 },
    { id: 'demo-alice', username: 'alice_frames', email: 'alice@demo.local', role: 'user', displayName: 'Alice Frames', highlighted: 0 },
    { id: 'demo-bob', username: 'bob_lens', email: 'bob@demo.local', role: 'user', displayName: 'Bob Lens', highlighted: 0 },
    { id: 'demo-maya', username: 'maya_studio', email: 'maya@demo.local', role: 'user', displayName: 'Maya Studio', highlighted: 0 },
    { id: 'demo-kai', username: 'kai_street', email: 'kai@demo.local', role: 'user', displayName: 'Kai Street', highlighted: 0 },
    { id: 'demo-ravi', username: 'ravi_arch', email: 'ravi@demo.local', role: 'user', displayName: 'Ravi Arch', highlighted: 0 },
    { id: 'demo-sara', username: 'sara_film', email: 'sara@demo.local', role: 'user', displayName: 'Sara Film', highlighted: 0 },
  ];

  await client.batch(
    demoUsers.map((u) => ({
      sql: `INSERT INTO users (id, email, username, password_hash, role, status, display_name, bio, is_mod_highlighted, last_active_at, created_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      args: [
        u.id,
        u.email,
        u.username,
        demoPassHash,
        u.role,
        u.displayName,
        `SFW demo profile for ${u.displayName}.`,
        u.highlighted,
        toUnixSec(nowMs - randInt(0, 86400_000 * 3)),
        toUnixSec(nowMs - randInt(86400_000 * 30, 86400_000 * 120)),
      ],
    })),
    'write'
  );

  // Tags table
  await client.batch(
    TAG_POOL.map((t) => ({
      sql: `INSERT INTO tags (id, name, slug, created_at) VALUES (?, ?, ?, ?)`,
      args: [crypto.randomUUID(), t, t, toUnixSec(nowMs - 86400_000 * 60)],
    })),
    'write'
  );

  const creatorIds = demoUsers.filter((u) => u.role === 'user').map((u) => u.id);
  const albumRecords = [];
  const bySeries = new Map();

  for (let i = 0; i < ALBUM_COUNT; i++) {
    const series = SERIES_TITLES[i % SERIES_TITLES.length];
    const partNum = Math.floor(i / SERIES_TITLES.length) + 1;
    const sub = SUBTITLES[(i + partNum) % SUBTITLES.length];
    // Deliberately create similar/overlapping titles across series for search & connected testing
    const title = `${series} ${sub} ${String(partNum).padStart(2, '0')}`;
    const slug = slugify(title);
    const id = crypto.randomUUID();
    const userId = creatorIds[i % creatorIds.length];

    // Varied statuses
    let status = 'approved';
    if (i >= 620 && i < 645) status = 'staging';
    else if (i >= 645 && i < 670) status = 'pending_review';
    else if (i >= 670 && i < 685) status = 'restricted';
    else if (i >= 685) status = 'rejected';

    // Varied types
    const typeRoll = i % 10;
    const type = typeRoll < 5 ? 'pics_only' : typeRoll < 8 ? 'combined' : 'vids_only';

    // Varied visibility & PIN
    const isUnlisted = i % 18 === 5;
    const isPinProtected = i % 28 === 7;
    const visibility = isUnlisted ? 'unlisted' : 'public';
    const pinHash = isPinProtected ? pinHash1234 : null;

    // 2 to 5 tags per album
    const tagCount = randInt(2, 5);
    const albumTags = [];
    for (let t = 0; t < tagCount; t++) {
      const candidate = pick(TAG_POOL);
      if (!albumTags.includes(candidate)) albumTags.push(candidate);
    }

    // Spread created_at over last 45 days (heavier in last 7d & 24h for discovery tabs)
    let ageMs;
    if (i < 40) ageMs = randInt(60_000 * 5, 86400_000 - 60_000);
    else if (i < 160) ageMs = randInt(86400_000, 86400_000 * 7);
    else ageMs = randInt(86400_000 * 7, 86400_000 * 45);
    const createdAtSec = toUnixSec(nowMs - ageMs);
    const stagingReleaseAt = status === 'staging' ? toUnixSec(nowMs + randInt(600_000, 7200_000)) : null;

    const viewCount = i < 40 ? randInt(400, 12000) : i < 160 ? randInt(120, 6000) : randInt(5, 3500);
    const likeCount = Math.floor(viewCount * (0.04 + rand() * 0.12));

    const rec = {
      id,
      series,
      title,
      slug,
      userId,
      type,
      status,
      visibility,
      pinHash,
      tags: albumTags,
      viewCount,
      likeCount,
      createdAtSec,
      stagingReleaseAt,
      mediaCount: randInt(2, 5),
      connectedIds: [],
    };
    albumRecords.push(rec);
    const list = bySeries.get(series) || [];
    list.push(id);
    bySeries.set(series, list);
  }

  // Wire connected/attached albums inside the same series
  for (const rec of albumRecords) {
    if (rec.status === 'approved' && rec.visibility === 'public' && !rec.pinHash && rand() < 0.4) {
      const siblings = (bySeries.get(rec.series) || []).filter((sid) => sid !== rec.id);
      if (siblings.length > 0) {
        const count = Math.min(3, siblings.length);
        const picks = new Set();
        while (picks.size < count) picks.add(pick(siblings));
        rec.connectedIds = [...picks];
      }
    }
  }

  // Insert albums, posts, album_items, media_assets in batches
  console.log(`Inserting ${ALBUM_COUNT} SFW demo albums + media assets...`);
  const CHUNK = 50;
  for (let start = 0; start < albumRecords.length; start += CHUNK) {
    const slice = albumRecords.slice(start, start + CHUNK);
    const stmts = [];

    for (const rec of slice) {
      const coverAssetId = crypto.randomUUID();
      stmts.push({
        sql: `INSERT INTO albums (
          id, user_id, title, slug, description, type, rating, status, staging_release_at,
          visibility, pin_hash, cover_media_id, view_count, like_count, is_anonymous,
          tags, connected_album_ids, is_public, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'sfw', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
        args: [
          rec.id,
          rec.userId,
          rec.title,
          rec.slug,
          `SFW demo album in the ${rec.series} series. Tagged: ${rec.tags.join(', ')}.`,
          rec.type,
          rec.status,
          rec.stagingReleaseAt,
          rec.visibility,
          rec.pinHash,
          coverAssetId,
          rec.viewCount,
          rec.likeCount,
          JSON.stringify(rec.tags),
          rec.connectedIds.length > 0 ? JSON.stringify(rec.connectedIds) : null,
          rec.visibility === 'public' ? 1 : 0,
          rec.createdAtSec,
          rec.createdAtSec,
        ],
      });

      for (let m = 0; m < rec.mediaCount; m++) {
        const postId = crypto.randomUUID();
        const itemId = crypto.randomUUID();
        const assetId = m === 0 ? coverAssetId : crypto.randomUUID();
        const img = demoImages[(start + m + rec.series.length) % demoImages.length];

        stmts.push({
          sql: `INSERT INTO posts (id, user_id, title, description, post_type, media_type, rating, status, is_anonymous, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'album_entry', 'pic', 'sfw', ?, 0, ?, ?)`,
          args: [
            postId,
            rec.userId,
            `${rec.title} — Frame ${m + 1}`,
            'SFW placeholder frame',
            rec.status === 'restricted' ? 'restricted' : rec.status === 'rejected' ? 'rejected' : 'approved',
            rec.createdAtSec,
            rec.createdAtSec,
          ],
        });

        stmts.push({
          sql: `INSERT INTO album_items (id, album_id, post_id, display_order) VALUES (?, ?, ?, ?)`,
          args: [itemId, rec.id, postId, m],
        });

        stmts.push({
          sql: `INSERT INTO media_assets (
            id, post_id, album_id, uploader_id, media_type, source_type,
            file_path, original_name, formatted_name, mime_type, file_size,
            width, height, poster_path, exif_stripped, created_at
          ) VALUES (?, ?, ?, ?, 'image', 'upload', ?, ?, ?, 'image/jpeg', ?, 640, 853, ?, 1, ?)`,
          args: [
            assetId,
            postId,
            rec.id,
            rec.userId,
            img.filePath,
            `${rec.slug}_${String(m + 1).padStart(2, '0')}.jpg`,
            `${rec.slug}_${String(m + 1).padStart(2, '0')}.jpg`,
            img.size,
            img.posterPath,
            rec.createdAtSec,
          ],
        });
      }
    }

    await client.batch(stmts, 'write');
  }

  // Sample comments (~120)
  const commentStmts = [];
  for (let i = 0; i < 120; i++) {
    const rec = albumRecords[i % Math.min(200, albumRecords.length)];
    const u = pick(demoUsers.filter((d) => d.role === 'user'));
    commentStmts.push({
      sql: `INSERT INTO comments (id, album_id, user_id, author_name, content, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [crypto.randomUUID(), rec.id, u.id, u.username, pick(COMMENTS_POOL), toUnixSec(nowMs - randInt(60_000, 86400_000 * 14))],
    });
  }
  await client.batch(commentStmts, 'write');

  // Sample moderation reports (12) + DMCA tickets (5)
  const reportStmts = [];
  for (let i = 0; i < 12; i++) {
    const rec = albumRecords[645 + (i % 25)];
    reportStmts.push({
      sql: `INSERT INTO reports (id, entity_id, entity_type, category, reason, severity, status, reporter_id, reporter_ip, created_at)
            VALUES (?, ?, 'album', ?, ?, ?, ?, 'demo-alice', '127.0.0.1', ?)`,
      args: [
        crypto.randomUUID(),
        rec.id,
        i % 3 === 0 ? 'spam' : 'other',
        `Demo moderation report #${i + 1} for UI testing.`,
        i % 4 === 0 ? 'high' : 'medium',
        i < 8 ? 'pending' : 'resolved',
        toUnixSec(nowMs - randInt(3600_000, 86400_000 * 5)),
      ],
    });
  }
  await client.batch(reportStmts, 'write');

  const dmcaStmts = [];
  for (let i = 0; i < 5; i++) {
    const rec = albumRecords[670 + i];
    dmcaStmts.push({
      sql: `INSERT INTO dmca_tickets (id, token, full_name, email, work_description, original_work_url, infringing_urls, target_album_id, sworn_perjury_affirmed, signature, status, sla_due_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      args: [
        crypto.randomUUID(),
        `DMCA-2026-DEMO000${i + 1}`,
        `Demo Claimant ${i + 1}`,
        `claimant${i + 1}@demo.local`,
        'Demo copyright notice for testing moderation queue.',
        'https://example.com/original-demo-work',
        `http://localhost:3000/albums/${rec.id}`,
        rec.id,
        `Demo Claimant ${i + 1}`,
        i < 3 ? 'pending' : 'completed',
        toUnixSec(nowMs + 86400_000),
        toUnixSec(nowMs - randInt(3600_000, 86400_000 * 3)),
        toUnixSec(nowMs - randInt(600_000, 3600_000 * 12)),
      ],
    });
  }
  await client.batch(dmcaStmts, 'write');

  // Verify counts
  const [albumsC, postsC, mediaC, usersC, commentsC, reportsC, dmcaC] = await Promise.all([
    client.execute('SELECT COUNT(*) AS c FROM albums'),
    client.execute('SELECT COUNT(*) AS c FROM posts'),
    client.execute('SELECT COUNT(*) AS c FROM media_assets'),
    client.execute('SELECT COUNT(*) AS c FROM users'),
    client.execute('SELECT COUNT(*) AS c FROM comments'),
    client.execute('SELECT COUNT(*) AS c FROM reports'),
    client.execute('SELECT COUNT(*) AS c FROM dmca_tickets'),
  ]);

  console.log('\nDemo seed complete (isolated from local.db and uploads/):');
  console.log(`  DB:       ${DEMO_DB_PATH}`);
  console.log(`  Uploads:  ${DEMO_UPLOAD_DIR} (${demoImages.length} images + thumbs)`);
  console.log(`  Users:    ${usersC.rows[0].c}`);
  console.log(`  Albums:   ${albumsC.rows[0].c}`);
  console.log(`  Posts:    ${postsC.rows[0].c}`);
  console.log(`  Media:    ${mediaC.rows[0].c}`);
  console.log(`  Comments: ${commentsC.rows[0].c}`);
  console.log(`  Reports:  ${reportsC.rows[0].c}`);
  console.log(`  DMCA:     ${dmcaC.rows[0].c}`);
  console.log('\nDemo login accounts (password: DemoPass123! | PIN: 1234):');
  console.log('  admin@demo.local / demo_admin');
  console.log('  mod@demo.local   / demo_mod');
  console.log('  alice@demo.local / alice_frames');
}

main().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});

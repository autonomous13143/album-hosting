import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createClient } from '@libsql/client';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads');
const client = createClient({ url: process.env.DATABASE_URL || `file:${path.join(process.cwd(), 'local.db')}` });

const SAMPLE_IMAGES = [
  'sample-aurora.jpg',
  'sample-sunset.jpg',
  'sample-ocean.jpg',
  'sample-forest.jpg',
  'sample-neon.jpg',
  'sample-prism.jpg',
];

const SAMPLE_VIDEOS = [
  { file: 'sample-clip-1.mp4', poster: 'sample-clip-1_thumb.jpg', duration: 4 },
  { file: 'sample-clip-2.mp4', poster: 'sample-clip-2_thumb.jpg', duration: 4 },
  { file: 'sample-clip-3.mp4', poster: 'sample-clip-3_thumb.jpg', duration: 4 },
];

const ALBUM_DEFS = [
  // 10 pics_only
  { title: 'Northern Aurora Gradient Study', type: 'pics_only', tags: ['aurora', 'sky', 'gradient'], views: 9420, likes: 612, hoursAgo: 3 },
  { title: 'Warm Sunset Horizon Frames', type: 'pics_only', tags: ['sunset', 'warm', 'landscape'], views: 7810, likes: 495, hoursAgo: 8 },
  { title: 'Deep Ocean Blue Textures', type: 'pics_only', tags: ['ocean', 'blue', 'abstract'], views: 6340, likes: 410, hoursAgo: 14 },
  { title: 'Emerald Forest Canopy Shots', type: 'pics_only', tags: ['forest', 'nature', 'green'], views: 5120, likes: 320, hoursAgo: 28 },
  { title: 'Neon Grid Color Calibration', type: 'pics_only', tags: ['neon', 'cyberpunk', 'studio'], views: 11200, likes: 740, hoursAgo: 40 },
  { title: 'Prism Spectrum Light Set', type: 'pics_only', tags: ['prism', 'color', 'design'], views: 4410, likes: 280, hoursAgo: 72 },
  { title: 'Minimalist Wallpaper Pack Vol 1', type: 'pics_only', tags: ['wallpaper', 'minimal', '4k'], views: 3890, likes: 245, hoursAgo: 110 },
  { title: 'Pacific Coast Dusk Colors', type: 'pics_only', tags: ['coast', 'dusk', 'travel'], views: 2740, likes: 189, hoursAgo: 160 },
  { title: 'Alpine Pine Morning Mist', type: 'pics_only', tags: ['alpine', 'nature', 'mist'], views: 1950, likes: 132, hoursAgo: 240 },
  { title: 'Studio Color Palette Archive', type: 'pics_only', tags: ['studio', 'palette', 'art'], views: 1480, likes: 98, hoursAgo: 360 },

  // 10 vids_only
  { title: 'Cyberpunk Motion Loop Reel', type: 'vids_only', tags: ['motion', 'cyberpunk', 'loop'], views: 12400, likes: 890, hoursAgo: 2 },
  { title: 'Fractal Mandelbrot Zoom Clip', type: 'vids_only', tags: ['fractal', 'math', 'animation'], views: 10850, likes: 760, hoursAgo: 6 },
  { title: 'Broadcast Color Bars Motion', type: 'vids_only', tags: ['broadcast', 'retro', 'video'], views: 8320, likes: 540, hoursAgo: 12 },
  { title: '4K Test Pattern Timelapse', type: 'vids_only', tags: ['timelapse', '4k', 'demo'], views: 6900, likes: 430, hoursAgo: 22 },
  { title: 'Infinite Zoom Visual Demo', type: 'vids_only', tags: ['visuals', 'zoom', 'abstract'], views: 5430, likes: 355, hoursAgo: 52 },
  { title: 'Retro TV Signal Animation', type: 'vids_only', tags: ['retro', 'signal', 'loop'], views: 4120, likes: 275, hoursAgo: 96 },
  { title: 'Generative Art Motion Study', type: 'vids_only', tags: ['generative', 'art', 'motion'], views: 3250, likes: 210, hoursAgo: 140 },
  { title: 'Smooth 24fps Stream Sample', type: 'vids_only', tags: ['stream', 'sample', 'hd'], views: 2610, likes: 170, hoursAgo: 200 },
  { title: 'Dynamic Color Shift Clip', type: 'vids_only', tags: ['color', 'dynamic', 'clip'], views: 1840, likes: 124, hoursAgo: 300 },
  { title: 'Short Reel Showcase Pack', type: 'vids_only', tags: ['reels', 'showcase', 'video'], views: 1290, likes: 88, hoursAgo: 420 },

  // 10 combined
  { title: 'Complete Creative Media Bundle', type: 'combined', tags: ['bundle', 'creative', 'mixed'], views: 11800, likes: 815, hoursAgo: 1 },
  { title: 'Night Lights Photos & Clips', type: 'combined', tags: ['night', 'lights', 'mixed'], views: 9650, likes: 645, hoursAgo: 5 },
  { title: 'Ocean & Fractal Visual Pack', type: 'combined', tags: ['ocean', 'fractal', 'pack'], views: 7420, likes: 510, hoursAgo: 18 },
  { title: 'Nature Stills & Motion Clips', type: 'combined', tags: ['nature', 'stills', 'motion'], views: 6180, likes: 398, hoursAgo: 32 },
  { title: 'Digital Art Gallery & Reels', type: 'combined', tags: ['digital', 'art', 'gallery'], views: 4920, likes: 312, hoursAgo: 64 },
  { title: 'Travel Visuals Mixed Collection', type: 'combined', tags: ['travel', 'visuals', 'collection'], views: 3740, likes: 238, hoursAgo: 120 },
  { title: 'Sunset Frames + Loop Video', type: 'combined', tags: ['sunset', 'loop', 'frames'], views: 2890, likes: 192, hoursAgo: 180 },
  { title: 'Abstract Textures & Motion', type: 'combined', tags: ['abstract', 'textures', 'motion'], views: 2150, likes: 145, hoursAgo: 260 },
  { title: 'Studio Reference Pack Vol 2', type: 'combined', tags: ['studio', 'reference', 'pack'], views: 1620, likes: 108, hoursAgo: 340 },
  { title: 'Weekend Highlights Mixed Album', type: 'combined', tags: ['highlights', 'mixed', 'weekend'], views: 980, likes: 64, hoursAgo: 480 },
];

function slugify(str) {
  return str.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'album';
}

function fileSize(name) {
  try {
    return fs.statSync(path.join(UPLOAD_DIR, name)).size;
  } catch {
    return 50000;
  }
}

async function run() {
  await client.execute('PRAGMA foreign_keys = OFF;');
  for (const table of [
    'comments',
    'likes',
    'saved_albums',
    'reports',
    'moderation_logs',
    'album_items',
    'media_assets',
    'posts',
    'albums',
    'post_tags',
    'tags',
    'site_announcements',
  ]) {
    await client.execute(`DELETE FROM ${table};`).catch(() => {});
  }
  await client.execute('PRAGMA foreign_keys = ON;');

  const nowSec = Math.floor(Date.now() / 1000);
  const creators = [
    { id: 'sample-user-1', email: 'alex@example.com', username: 'alex_photo' },
    { id: 'sample-user-2', email: 'maya@example.com', username: 'maya_motion' },
    { id: 'sample-user-3', email: 'studio@example.com', username: 'studio_demo' },
  ];

  for (const u of creators) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO users (id, email, username, password_hash, role, status, display_name, created_at)
            VALUES (?, ?, ?, ?, 'user', 'active', ?, ?)`,
      args: [u.id, u.email, u.username, '$2b$10$samplehashnotforlogin000000000000000000000000000', u.username, nowSec - 86400 * 30],
    });
  }

  for (let i = 0; i < ALBUM_DEFS.length; i++) {
    const def = ALBUM_DEFS[i];
    const albumId = crypto.randomUUID();
    const slug = slugify(def.title);
    const createdAt = nowSec - def.hoursAgo * 3600;
    const creator = creators[i % creators.length];

    const mediaEntries = [];
    if (def.type === 'pics_only') {
      const count = 3 + (i % 3); // 3..5 images
      for (let k = 0; k < count; k++) {
        const img = SAMPLE_IMAGES[(i + k) % SAMPLE_IMAGES.length];
        mediaEntries.push({
          mediaType: 'image',
          filePath: `/uploads/${img}`,
          posterPath: null,
          originalName: img,
          formattedName: `${slug}_${String(k + 1).padStart(2, '0')}.jpg`,
          mimeType: 'image/jpeg',
          fileSize: fileSize(img),
          width: 960,
          height: 1280,
          duration: null,
        });
      }
    } else if (def.type === 'vids_only') {
      const count = 1 + (i % 2); // 1..2 videos
      for (let k = 0; k < count; k++) {
        const vid = SAMPLE_VIDEOS[(i + k) % SAMPLE_VIDEOS.length];
        mediaEntries.push({
          mediaType: 'video',
          filePath: `/uploads/${vid.file}`,
          posterPath: `/uploads/${vid.poster}`,
          originalName: vid.file,
          formattedName: `${slug}_${String(k + 1).padStart(2, '0')}.mp4`,
          mimeType: 'video/mp4',
          fileSize: fileSize(vid.file),
          width: 720,
          height: 960,
          duration: vid.duration,
        });
      }
    } else {
      // combined: 2..3 images + 1 video
      const imgCount = 2 + (i % 2);
      for (let k = 0; k < imgCount; k++) {
        const img = SAMPLE_IMAGES[(i + k) % SAMPLE_IMAGES.length];
        mediaEntries.push({
          mediaType: 'image',
          filePath: `/uploads/${img}`,
          posterPath: null,
          originalName: img,
          formattedName: `${slug}_${String(k + 1).padStart(2, '0')}.jpg`,
          mimeType: 'image/jpeg',
          fileSize: fileSize(img),
          width: 960,
          height: 1280,
          duration: null,
        });
      }
      const vid = SAMPLE_VIDEOS[i % SAMPLE_VIDEOS.length];
      mediaEntries.push({
        mediaType: 'video',
        filePath: `/uploads/${vid.file}`,
        posterPath: `/uploads/${vid.poster}`,
        originalName: vid.file,
        formattedName: `${slug}_${String(imgCount + 1).padStart(2, '0')}.mp4`,
        mimeType: 'video/mp4',
        fileSize: fileSize(vid.file),
        width: 720,
        height: 960,
        duration: vid.duration,
      });
    }

    const firstMediaId = crypto.randomUUID();
    await client.execute({
      sql: `INSERT INTO albums (
              id, user_id, title, slug, description, type, rating, status, visibility,
              cover_media_id, view_count, like_count, is_anonymous, tags, is_public, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'sfw', 'approved', 'public', ?, ?, ?, 0, ?, 1, ?, ?)`,
      args: [
        albumId,
        creator.id,
        def.title,
        slug,
        `SFW sample ${def.type.replace('_', ' ')} collection: ${def.title}.`,
        def.type,
        firstMediaId,
        def.views,
        def.likes,
        JSON.stringify(def.tags),
        createdAt,
        createdAt,
      ],
    });

    for (const tag of def.tags) {
      await client.execute({
        sql: `INSERT OR IGNORE INTO tags (id, name, slug, created_at) VALUES (?, ?, ?, ?)`,
        args: [crypto.randomUUID(), tag, slugify(tag), createdAt],
      });
    }

    for (let idx = 0; idx < mediaEntries.length; idx++) {
      const m = mediaEntries[idx];
      const postId = crypto.randomUUID();
      const mediaId = idx === 0 ? firstMediaId : crypto.randomUUID();

      await client.execute({
        sql: `INSERT INTO posts (id, user_id, title, post_type, media_type, rating, status, is_anonymous, created_at, updated_at)
              VALUES (?, ?, ?, 'album_entry', ?, 'sfw', 'approved', 0, ?, ?)`,
        args: [postId, creator.id, `${def.title} - Part ${idx + 1}`, m.mediaType === 'image' ? 'pic' : 'vid', createdAt, createdAt],
      });

      await client.execute({
        sql: `INSERT INTO album_items (id, album_id, post_id, display_order) VALUES (?, ?, ?, ?)`,
        args: [crypto.randomUUID(), albumId, postId, idx],
      });

      await client.execute({
        sql: `INSERT INTO media_assets (
                id, post_id, album_id, uploader_id, media_type, file_path, original_name,
                formatted_name, mime_type, file_size, width, height, duration, poster_path, exif_stripped, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        args: [
          mediaId,
          postId,
          albumId,
          creator.id,
          m.mediaType,
          m.filePath,
          m.originalName,
          m.formattedName,
          m.mimeType,
          m.fileSize,
          m.width,
          m.height,
          m.duration,
          m.posterPath,
          createdAt,
        ],
      });
    }
  }

  const summary = await client.execute(`SELECT type, count(*) as cnt FROM albums GROUP BY type ORDER BY type;`);
  console.log('Seeded 30 SFW albums:', summary.rows);
  client.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

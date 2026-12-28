import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import * as pgSchema from './schema.pg';

const _users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['anonymous', 'user', 'moderator', 'admin'] }).notNull().default('user'),
  status: text('status', { enum: ['active', 'suspended', 'banned'] }).notNull().default('active'),
  displayName: text('display_name'),
  bio: text('bio'),
  avatarUrl: text('avatar_url'),
  ipAddress: text('ip_address'), // Internal security audit tracking for admins only (never displayed publicly)
  lastActiveAt: integer('last_active_at', { mode: 'timestamp' }),
  bannedAt: integer('banned_at', { mode: 'timestamp' }),
  banReason: text('ban_reason'),
  banExpiresAt: integer('ban_expires_at', { mode: 'timestamp' }), // Null for permanent, timestamp for temporary
  isModHighlighted: integer('is_mod_highlighted').notNull().default(0), // Blue Tick & [✓ MOD]
  shadowbannedAt: integer('shadowbanned_at', { mode: 'timestamp' }),
  badges: text('badges'), // JSON array of earned badge strings (Queue Crusher, Eagle Eye, etc.)
  reviewsCount: integer('reviews_count').notNull().default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => _users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description'),
  linkUrl: text('link_url'),
  postType: text('post_type', { enum: ['standalone', 'album_entry'] }).notNull().default('standalone'),
  mediaType: text('media_type', { enum: ['pic', 'vid', 'combined', 'text', 'link'] }).notNull().default('pic'),
  rating: text('rating', { enum: ['sfw', 'nsfw'] }).notNull().default('sfw'),
  status: text('status', { enum: ['draft', 'staging', 'pending_review', 'approved', 'restricted', 'rejected'] }).notNull().default('approved'),
  isAnonymous: integer('is_anonymous').notNull().default(0),
  guestSessionToken: text('guest_session_token'),
  rejectionReason: text('rejection_reason'),
  restrictionNotes: text('restriction_notes'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});

const _albums = sqliteTable('albums', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => _users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  slug: text('slug').notNull().default(''),
  description: text('description'),
  type: text('type', { enum: ['pics_only', 'vids_only', 'combined'] }).notNull().default('combined'),
  rating: text('rating', { enum: ['sfw', 'nsfw'] }).notNull().default('sfw'),
  status: text('status', { enum: ['draft', 'staging', 'pending_review', 'approved', 'restricted', 'rejected'] }).notNull().default('approved'),
  stagingReleaseAt: integer('staging_release_at', { mode: 'timestamp' }), // 2-3 min staging timer
  visibility: text('visibility', { enum: ['public', 'unlisted'] }).notNull().default('public'),
  pinHash: text('pin_hash'), // 4-digit PIN hash for private albums
  coverMediaId: text('cover_media_id'), // Selected image or video poster used as album thumbnail
  autoDeleteAt: integer('auto_delete_at', { mode: 'timestamp' }), // 24h self-destruct
  viewCount: integer('view_count').notNull().default(0),
  likeCount: integer('like_count').notNull().default(0),
  isAnonymous: integer('is_anonymous').notNull().default(0),
  guestSessionToken: text('guest_session_token'),
  ipAddress: text('ip_address'), // Internal security audit tracking for admins only (never displayed publicly)
  tags: text('tags'), // JSON array of tag strings
  connectedAlbumIds: text('connected_album_ids'), // JSON array of connected album IDs strictly from our platform
  isPublic: integer('is_public').notNull().default(1),
  deletedAt: integer('deleted_at', { mode: 'timestamp' }),
  deletedBy: text('deleted_by'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});


const _albumItems = sqliteTable('album_items', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => _albums.id, { onDelete: 'cascade' }),
  postId: text('post_id').notNull().references(() => _posts.id, { onDelete: 'cascade' }),
  displayOrder: integer('display_order').notNull().default(0),
});

const _mediaAssets = sqliteTable('media_assets', {
  id: text('id').primaryKey(),
  postId: text('post_id').references(() => _posts.id, { onDelete: 'cascade' }),
  albumId: text('album_id').references(() => _albums.id, { onDelete: 'cascade' }),
  uploaderId: text('uploader_id').references(() => _users.id, { onDelete: 'set null' }),
  uploadSessionHash: text('upload_session_hash'),
  mediaType: text('media_type', { enum: ['image', 'video'] }).notNull(),
  sourceType: text('source_type', { enum: ['upload', 'embed', 'external_image'] }).notNull().default('upload'),
  externalHost: text('external_host'),
  filePath: text('file_path').notNull(),
  originalName: text('original_name').notNull(),
  formattedName: text('formatted_name'), // e.g. sunset-beach_01.jpg
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  fileHash: text('file_hash'),
  width: integer('width'),
  height: integer('height'),
  duration: integer('duration'), // seconds for video
  posterPath: text('poster_path'), // video thumbnail frame
  exifStripped: integer('exif_stripped').notNull().default(1), // GPS/metadata cleaned
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _postTags = sqliteTable('post_tags', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull().references(() => _posts.id, { onDelete: 'cascade' }),
  tagId: text('tag_id').notNull().references(() => _tags.id, { onDelete: 'cascade' }),
});

const _reports = sqliteTable('reports', {
  id: text('id').primaryKey(),
  entityId: text('entity_id').notNull(),
  entityType: text('entity_type', { enum: ['post', 'album'] }).notNull(),
  category: text('category').notNull().default('other'),
  reason: text('reason').notNull(),
  severity: text('severity', { enum: ['low', 'medium', 'high', 'critical'] }).notNull().default('medium'),
  status: text('status', { enum: ['pending', 'resolved', 'dismissed'] }).notNull().default('pending'),
  reporterId: text('reporter_id'),
  reporterIp: text('reporter_ip'),
  handledBy: text('handled_by'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _moderationLogs = sqliteTable('moderation_logs', {
  id: text('id').primaryKey(),
  entityId: text('entity_id').notNull(),
  entityType: text('entity_type', { enum: ['post', 'album', 'media', 'user'] }).notNull(),
  moderatorId: text('moderator_id').notNull().references(() => _users.id),
  action: text('action', { enum: ['approve', 'reject', 'restrict', 'restore', 'delete'] }).notNull(),
  reason: text('reason'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

// DMCA Takedown & Ticket Engine
const _dmcaTickets = sqliteTable('dmca_tickets', {
  id: text('id').primaryKey(),
  token: text('token').notNull().unique(), // e.g. DMCA-2026-X8K9M
  fullName: text('full_name').notNull(),
  email: text('email').notNull(),
  workDescription: text('work_description').notNull(),
  originalWorkUrl: text('original_work_url').notNull(),
  infringingUrls: text('infringing_urls').notNull(), // JSON array of target urls
  targetAlbumId: text('target_album_id').references(() => _albums.id, { onDelete: 'set null' }),
  swornPerjuryAffirmed: integer('sworn_perjury_affirmed').notNull().default(1),
  signature: text('signature').notNull(),
  status: text('status', {
    enum: [
      'pending',
      'completed',
      'rejected',
      'received',
      'frozen',
      'in_review',
      'takedown_complete',
      'counter_notice_pending',
      'closed',
    ],
  }).notNull().default('pending'),
  resolutionReason: text('resolution_reason'),
  handledBy: text('handled_by'),
  slaDueAt: integer('sla_due_at', { mode: 'timestamp' }).notNull(), // 24h SLA
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});

const _dmcaMessages = sqliteTable('dmca_messages', {
  id: text('id').primaryKey(),
  ticketId: text('ticket_id').notNull().references(() => _dmcaTickets.id, { onDelete: 'cascade' }),
  senderType: text('sender_type', { enum: ['complainant', 'staff'] }).notNull(),
  senderName: text('sender_name').notNull(),
  message: text('message').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

// Session/IP Debounced Engagement Trackers
const _views = sqliteTable('views', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => _albums.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash').notNull(), // salted SHA-256 for 30m debounce
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _likes = sqliteTable('likes', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => _albums.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => _users.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash'), // for guest upvotes
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _savedAlbums = sqliteTable('saved_albums', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => _albums.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => _users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

// Community Album Comments
const _comments = sqliteTable('comments', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => _albums.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => _users.id, { onDelete: 'set null' }),
  authorName: text('author_name').notNull(),
  content: text('content').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

// Real-Time Community & Staff Moderation Chat
const _chatMessages = sqliteTable('chat_messages', {
  id: text('id').primaryKey(),
  channel: text('channel', { enum: ['community', 'mod_staff', 'support'] }).notNull().default('community'),
  senderId: text('sender_id').references(() => _users.id, { onDelete: 'set null' }),
  senderUsername: text('sender_username').notNull(),
  senderRole: text('sender_role').notNull().default('user'),
  message: text('message').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _emailOtps = sqliteTable('email_otps', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  purpose: text('purpose', { enum: ['login', 'register'] }).notNull().default('login'),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  consumedAt: integer('consumed_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _siteAnnouncements = sqliteTable('site_announcements', {
  id: text('id').primaryKey(),
  message: text('message').notNull(),
  albumId: text('album_id').references(() => _albums.id, { onDelete: 'set null' }),
  imageUrls: text('image_urls'),
  isActive: integer('is_active').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});

const _siteSettings = sqliteTable('site_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

const _blockedMediaFingerprints = sqliteTable('blocked_media_fingerprints', {
  id: text('id').primaryKey(),
  sha256: text('sha256'),
  perceptualHash: text('perceptual_hash'), // 64-bit hex dHash/pHash for images or pipe-separated keyframe hashes for video
  externalUrlHash: text('external_url_hash'),
  mediaType: text('media_type', { enum: ['image', 'video', 'external'] }).notNull(),
  category: text('category', { enum: ['dmca', 'non_consensual', 'csam_illegal', 'other'] }).notNull(),
  reason: text('reason'),
  sourceTicketId: text('source_ticket_id'),
  sourceReportId: text('source_report_id'),
  blockedBy: text('blocked_by').references(() => _users.id, { onDelete: 'set null' }),
  isActive: integer('is_active').notNull().default(1),
  expiresAt: integer('expires_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _userStrikes = sqliteTable('user_strikes', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => _users.id, { onDelete: 'cascade' }),
  ipAddress: text('ip_address'),
  fingerprintId: text('fingerprint_id').references(() => _blockedMediaFingerprints.id, { onDelete: 'set null' }),
  category: text('category').notNull(),
  actionTaken: text('action_taken').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

const _pinLockouts = sqliteTable('pin_lockouts', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => _albums.id, { onDelete: 'cascade' }),
  actorKey: text('actor_key').notNull(),
  failures: integer('failures').notNull().default(0),
  lockedUntil: integer('locked_until', { mode: 'timestamp' }),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});

const _dbUrl = process.env.DATABASE_URL || '';
const _isPg = _dbUrl.startsWith('postgres://') || _dbUrl.startsWith('postgresql://');

export const users = (_isPg ? pgSchema.users : _users) as typeof _users;
export const posts = (_isPg ? pgSchema.posts : _posts) as typeof _posts;
export const albums = (_isPg ? pgSchema.albums : _albums) as typeof _albums;
export const albumItems = (_isPg ? pgSchema.albumItems : _albumItems) as typeof _albumItems;
export const mediaAssets = (_isPg ? pgSchema.mediaAssets : _mediaAssets) as typeof _mediaAssets;
export const tags = (_isPg ? pgSchema.tags : _tags) as typeof _tags;
export const postTags = (_isPg ? pgSchema.postTags : _postTags) as typeof _postTags;
export const reports = (_isPg ? pgSchema.reports : _reports) as typeof _reports;
export const moderationLogs = (_isPg ? pgSchema.moderationLogs : _moderationLogs) as typeof _moderationLogs;
export const dmcaTickets = (_isPg ? pgSchema.dmcaTickets : _dmcaTickets) as typeof _dmcaTickets;
export const dmcaMessages = (_isPg ? pgSchema.dmcaMessages : _dmcaMessages) as typeof _dmcaMessages;
export const views = (_isPg ? pgSchema.views : _views) as typeof _views;
export const likes = (_isPg ? pgSchema.likes : _likes) as typeof _likes;
export const savedAlbums = (_isPg ? pgSchema.savedAlbums : _savedAlbums) as typeof _savedAlbums;
export const comments = (_isPg ? pgSchema.comments : _comments) as typeof _comments;
export const chatMessages = (_isPg ? pgSchema.chatMessages : _chatMessages) as typeof _chatMessages;
export const emailOtps = (_isPg ? pgSchema.emailOtps : _emailOtps) as typeof _emailOtps;
export const siteAnnouncements = (_isPg ? pgSchema.siteAnnouncements : _siteAnnouncements) as typeof _siteAnnouncements;
export const siteSettings = (_isPg ? pgSchema.siteSettings : _siteSettings) as typeof _siteSettings;
export const blockedMediaFingerprints = (_isPg ? pgSchema.blockedMediaFingerprints : _blockedMediaFingerprints) as typeof _blockedMediaFingerprints;
export const userStrikes = (_isPg ? pgSchema.userStrikes : _userStrikes) as typeof _userStrikes;
export const pinLockouts = (_isPg ? pgSchema.pinLockouts : _pinLockouts) as typeof _pinLockouts;

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type Album = typeof albums.$inferSelect;
export type NewAlbum = typeof albums.$inferInsert;
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type NewMediaAsset = typeof mediaAssets.$inferInsert;
export type Tag = typeof tags.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type ModerationLog = typeof moderationLogs.$inferSelect;
export type DmcaTicket = typeof dmcaTickets.$inferSelect;
export type NewDmcaTicket = typeof dmcaTickets.$inferInsert;
export type DmcaMessage = typeof dmcaMessages.$inferSelect;
export type NewDmcaMessage = typeof dmcaMessages.$inferInsert;
export type View = typeof views.$inferSelect;
export type Like = typeof likes.$inferSelect;
export type Comment = typeof comments.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type PinLockout = typeof pinLockouts.$inferSelect;



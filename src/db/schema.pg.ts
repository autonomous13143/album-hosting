import { pgTable, text, integer, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['anonymous', 'user', 'moderator', 'admin'] }).notNull().default('user'),
  status: text('status', { enum: ['active', 'suspended', 'banned'] }).notNull().default('active'),
  displayName: text('display_name'),
  bio: text('bio'),
  avatarUrl: text('avatar_url'),
  ipAddress: text('ip_address'),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
  bannedAt: timestamp('banned_at', { withTimezone: true }),
  banReason: text('ban_reason'),
  banExpiresAt: timestamp('ban_expires_at', { withTimezone: true }),
  isModHighlighted: integer('is_mod_highlighted').notNull().default(0),
  shadowbannedAt: timestamp('shadowbanned_at', { withTimezone: true }),
  badges: text('badges'),
  reviewsCount: integer('reviews_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const posts = pgTable('posts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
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
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_posts_status_created').on(t.status, t.createdAt),
  index('idx_posts_user_created').on(t.userId, t.createdAt),
]);

export const albums = pgTable('albums', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  slug: text('slug').notNull().default(''),
  description: text('description'),
  type: text('type', { enum: ['pics_only', 'vids_only', 'combined'] }).notNull().default('combined'),
  rating: text('rating', { enum: ['sfw', 'nsfw'] }).notNull().default('sfw'),
  status: text('status', { enum: ['draft', 'staging', 'pending_review', 'approved', 'restricted', 'rejected'] }).notNull().default('approved'),
  stagingReleaseAt: timestamp('staging_release_at', { withTimezone: true }),
  visibility: text('visibility', { enum: ['public', 'unlisted'] }).notNull().default('public'),
  pinHash: text('pin_hash'),
  coverMediaId: text('cover_media_id'),
  autoDeleteAt: timestamp('auto_delete_at', { withTimezone: true }),
  viewCount: integer('view_count').notNull().default(0),
  likeCount: integer('like_count').notNull().default(0),
  isAnonymous: integer('is_anonymous').notNull().default(0),
  guestSessionToken: text('guest_session_token'),
  ipAddress: text('ip_address'),
  tags: text('tags'),
  connectedAlbumIds: text('connected_album_ids'),
  isPublic: integer('is_public').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: text('deleted_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_albums_slug').on(t.slug),
  index('idx_albums_feed').on(t.status, t.visibility, t.deletedAt, t.createdAt),
  index('idx_albums_public_views').on(t.status, t.visibility, t.viewCount),
  index('idx_albums_public_likes').on(t.status, t.visibility, t.likeCount),
  index('idx_albums_owner_created').on(t.userId, t.createdAt),
  index('idx_albums_auto_delete').on(t.autoDeleteAt),
  index('idx_albums_staging_release').on(t.status, t.stagingReleaseAt),
]);

export const albumItems = pgTable('album_items', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => albums.id, { onDelete: 'cascade' }),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  displayOrder: integer('display_order').notNull().default(0),
}, (t) => [
  index('idx_album_items_album_order').on(t.albumId, t.displayOrder),
  index('idx_album_items_post').on(t.postId),
]);

export const mediaAssets = pgTable('media_assets', {
  id: text('id').primaryKey(),
  postId: text('post_id').references(() => posts.id, { onDelete: 'cascade' }),
  albumId: text('album_id').references(() => albums.id, { onDelete: 'cascade' }),
  uploaderId: text('uploader_id').references(() => users.id, { onDelete: 'set null' }),
  uploadSessionHash: text('upload_session_hash'),
  mediaType: text('media_type', { enum: ['image', 'video'] }).notNull(),
  sourceType: text('source_type', { enum: ['upload', 'embed', 'external_image'] }).notNull().default('upload'),
  externalHost: text('external_host'),
  filePath: text('file_path').notNull(),
  originalName: text('original_name').notNull(),
  formattedName: text('formatted_name'),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  fileHash: text('file_hash'),
  width: integer('width'),
  height: integer('height'),
  duration: integer('duration'),
  posterPath: text('poster_path'),
  exifStripped: integer('exif_stripped').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_media_album_created').on(t.albumId, t.createdAt),
  index('idx_media_post').on(t.postId),
  index('idx_media_file_path').on(t.filePath),
  index('idx_media_poster_path').on(t.posterPath),
  index('idx_media_file_hash').on(t.fileHash),
  index('idx_media_reels_created').on(t.mediaType, t.sourceType, t.createdAt),
]);

export const tags = pgTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const postTags = pgTable('post_tags', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  tagId: text('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
});

export const reports = pgTable('reports', {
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
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_reports_status_created').on(t.status, t.createdAt),
]);

export const moderationLogs = pgTable('moderation_logs', {
  id: text('id').primaryKey(),
  entityId: text('entity_id').notNull(),
  entityType: text('entity_type', { enum: ['post', 'album', 'media', 'user'] }).notNull(),
  moderatorId: text('moderator_id').notNull().references(() => users.id),
  action: text('action', { enum: ['approve', 'reject', 'restrict', 'restore', 'delete'] }).notNull(),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_modlogs_entity_created').on(t.entityId, t.entityType, t.action, t.createdAt),
]);

export const dmcaTickets = pgTable('dmca_tickets', {
  id: text('id').primaryKey(),
  token: text('token').notNull().unique(),
  fullName: text('full_name').notNull(),
  email: text('email').notNull(),
  workDescription: text('work_description').notNull(),
  originalWorkUrl: text('original_work_url').notNull(),
  infringingUrls: text('infringing_urls').notNull(),
  targetAlbumId: text('target_album_id').references(() => albums.id, { onDelete: 'set null' }),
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
  slaDueAt: timestamp('sla_due_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_dmca_tickets_status_created').on(t.status, t.createdAt),
]);

export const dmcaMessages = pgTable('dmca_messages', {
  id: text('id').primaryKey(),
  ticketId: text('ticket_id').notNull().references(() => dmcaTickets.id, { onDelete: 'cascade' }),
  senderType: text('sender_type', { enum: ['complainant', 'staff'] }).notNull(),
  senderName: text('sender_name').notNull(),
  message: text('message').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_dmca_messages_ticket_created').on(t.ticketId, t.createdAt),
]);

export const views = pgTable('views', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => albums.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_views_album_session_created').on(t.albumId, t.sessionHash, t.createdAt),
]);

export const likes = pgTable('likes', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => albums.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_likes_album_user').on(t.albumId, t.userId),
  index('idx_likes_album_session').on(t.albumId, t.sessionHash),
]);

export const savedAlbums = pgTable('saved_albums', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => albums.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex('uniq_saved_album_user').on(t.albumId, t.userId),
  index('idx_saved_albums_user_created').on(t.userId, t.createdAt),
]);

export const comments = pgTable('comments', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => albums.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  authorName: text('author_name').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_comments_album_created').on(t.albumId, t.createdAt),
]);

export const chatMessages = pgTable('chat_messages', {
  id: text('id').primaryKey(),
  channel: text('channel', { enum: ['community', 'mod_staff', 'support'] }).notNull().default('community'),
  senderId: text('sender_id').references(() => users.id, { onDelete: 'set null' }),
  senderUsername: text('sender_username').notNull(),
  senderRole: text('sender_role').notNull().default('user'),
  message: text('message').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_chat_channel_created').on(t.channel, t.createdAt),
]);

export const emailOtps = pgTable('email_otps', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  purpose: text('purpose', { enum: ['login', 'register'] }).notNull().default('login'),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_email_otps_email_created').on(t.email, t.createdAt),
]);

export const siteAnnouncements = pgTable('site_announcements', {
  id: text('id').primaryKey(),
  message: text('message').notNull(),
  albumId: text('album_id').references(() => albums.id, { onDelete: 'set null' }),
  imageUrls: text('image_urls'),
  isActive: integer('is_active').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const siteSettings = pgTable('site_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const blockedMediaFingerprints = pgTable('blocked_media_fingerprints', {
  id: text('id').primaryKey(),
  sha256: text('sha256'),
  perceptualHash: text('perceptual_hash'),
  externalUrlHash: text('external_url_hash'),
  mediaType: text('media_type', { enum: ['image', 'video', 'external'] }).notNull(),
  category: text('category', { enum: ['dmca', 'non_consensual', 'csam_illegal', 'other'] }).notNull(),
  reason: text('reason'),
  sourceTicketId: text('source_ticket_id'),
  sourceReportId: text('source_report_id'),
  blockedBy: text('blocked_by').references(() => users.id, { onDelete: 'set null' }),
  isActive: integer('is_active').notNull().default(1),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_blocked_fp_sha256').on(t.sha256),
  index('idx_blocked_fp_url').on(t.externalUrlHash),
  index('idx_blocked_fp_active').on(t.isActive, t.mediaType),
]);

export const userStrikes = pgTable('user_strikes', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  ipAddress: text('ip_address'),
  fingerprintId: text('fingerprint_id').references(() => blockedMediaFingerprints.id, { onDelete: 'set null' }),
  category: text('category').notNull(),
  actionTaken: text('action_taken').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  index('idx_user_strikes_user').on(t.userId, t.createdAt),
  index('idx_user_strikes_ip').on(t.ipAddress, t.createdAt),
]);

export const pinLockouts = pgTable('pin_lockouts', {
  id: text('id').primaryKey(),
  albumId: text('album_id').notNull().references(() => albums.id, { onDelete: 'cascade' }),
  actorKey: text('actor_key').notNull(),
  failures: integer('failures').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex('idx_pin_lockouts_album_actor').on(t.albumId, t.actorKey),
]);

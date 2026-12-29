'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  Eye,
  Layers,
  User,
  Lock,
  Clock,
  Bookmark,
  Heart,
  Play,
  Calendar,
} from 'lucide-react';
import { recordInterestTags } from '@/lib/interests';
import { buildAlbumPath } from '@/lib/seo';
import { useAppDialog } from '@/components/AppDialogProvider';

export interface AlbumCardData {
  id: string;
  slug?: string | null;
  title: string;
  description?: string | null;
  type: 'pics_only' | 'vids_only' | 'combined';
  status?: string;
  visibility?: 'public' | 'unlisted';
  isProtected?: boolean;
  autoDeleteAt?: string | Date | null;
  viewCount: number;
  likeCount: number;
  createdAt: string | Date;
  author: {
    id: string;
    username: string;
    role?: string;
    isModHighlighted?: boolean;
  };
  coverMedia?: {
    id: string;
    filePath: string;
    posterPath?: string | null;
    mediaType: 'image' | 'video';
  } | null;
  previewThumbs?: string[];
  mediaCount?: number;
  isLiked?: boolean;
  isSaved?: boolean;
  hasVideo?: boolean;
  hasImage?: boolean;
  tags?: string[];
}

interface AlbumCardProps {
  album: AlbumCardData;
  discreetMode?: boolean;
}

function formatViews(views: number): string {
  if (views >= 1000000) return `${(views / 1000000).toFixed(1)}M`;
  if (views >= 1000) return `${(views / 1000).toFixed(1)}k`;
  return `${views}`;
}

function formatShortDate(dateInput?: string | Date | number | null): string {
  if (!dateInput) return '—';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}-${mm}-${yy}`;
}

function formatAutoDeleteRemaining(autoDeleteAt: string | Date, nowMs: number): string {
  const targetMs = (autoDeleteAt instanceof Date ? autoDeleteAt : new Date(autoDeleteAt)).getTime();
  if (!Number.isFinite(targetMs)) return 'Timed';
  const diffMins = Math.max(1, Math.ceil((targetMs - nowMs) / 60_000));
  if (diffMins < 60) return `${diffMins}m`;
  const hrs = Math.round(diffMins / 60);
  return `${Math.min(24, hrs)}h`;
}

export default function AlbumCard({ album, discreetMode = false }: AlbumCardProps) {
  const { alertDialog } = useAppDialog();
  const [isHovered, setIsHovered] = useState(false);
  const [peekIndex, setPeekIndex] = useState(0);
  const [coverFailed, setCoverFailed] = useState(false);
  const [saved, setSaved] = useState(Boolean(album.isSaved));
  const [saving, setSaving] = useState(false);
  const [liked, setLiked] = useState(Boolean(album.isLiked));
  const [likesCount, setLikesCount] = useState(album.likeCount || 0);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    queueMicrotask(() => setNowMs(Date.now()));
  }, []);

  const previewThumbs = album.previewThumbs && album.previewThumbs.length >= 2 ? album.previewThumbs : [];

  useEffect(() => {
    if (!isHovered || previewThumbs.length < 2) {
      queueMicrotask(() => setPeekIndex(0));
      return;
    }
    const timer = setInterval(() => {
      setPeekIndex((prev) => (prev + 1) % previewThumbs.length);
    }, 950);
    return () => clearInterval(timer);
  }, [isHovered, previewThumbs.length]);

  const handleToggleSave = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/albums/${album.id}/save`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setSaved(data.saved);
        if (data.saved) recordInterestTags(album.tags, 2);
      } else {
        await alertDialog({ title: 'Bookmark', message: data.error || 'Please sign in to save and bookmark albums.', tone: 'info' });
      }
    } catch {
      await alertDialog({ title: 'Bookmark Failed', message: 'Failed to bookmark album.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleLike = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const res = await fetch(`/api/albums/${album.id}/like`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setLiked(data.liked);
        setLikesCount(data.likeCount);
        if (data.liked) recordInterestTags(album.tags, 2);
      }
    } catch (err) {
      console.error('Like error:', err);
    }
  };

  const isAnonymous = album.author.username === 'anonymous' || !album.author.username;

  const isVideoCover = album.coverMedia?.mediaType === 'video';
  const baseCoverUrl = album.coverMedia?.posterPath || (isVideoCover ? undefined : album.coverMedia?.filePath);
  const coverUrl =
    isHovered && previewThumbs.length >= 2 ? previewThumbs[peekIndex % previewThumbs.length] || baseCoverUrl : baseCoverUrl;
  const hasVideo = album.hasVideo || isVideoCover;
  const albumHref = buildAlbumPath({ id: album.id, slug: album.slug });

  return (
    <div
      data-overlay="true"
      className="glass-hover group relative flex flex-col rounded-2xl bg-[#121216] border border-zinc-800/80 hover:border-pink-500/70 transition-all duration-200 overflow-hidden shadow-sm"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Top: Clean 3:4 Thumbnail */}
      <Link
        href={albumHref}
        className="relative w-full aspect-[3/4] block cursor-pointer select-none overflow-hidden bg-black"
      >
        {coverUrl && !coverFailed ? (
          coverUrl.startsWith('http://') || coverUrl.startsWith('https://') ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={coverUrl}
              alt={album.title}
              loading="lazy"
              draggable={false}
              referrerPolicy="no-referrer"
              onError={() => setCoverFailed(true)}
              className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-105 pointer-events-auto ${
                discreetMode && !isHovered ? 'blur-xl scale-110' : ''
              }`}
            />
          ) : (
            <Image
              src={coverUrl}
              alt={album.title}
              fill
              draggable={false}
              unoptimized={album.visibility === 'unlisted' || album.status !== 'approved'}
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 15vw"
              onError={() => setCoverFailed(true)}
              className={`object-cover transition-all duration-300 group-hover:scale-105 pointer-events-auto ${
                discreetMode && !isHovered ? 'blur-xl scale-110' : ''
              }`}
            />
          )
        ) : isVideoCover && album.coverMedia?.filePath && album.coverMedia.filePath.startsWith('/uploads/') ? (
          <video
            src={`${album.coverMedia.filePath}#t=0.5`}
            preload="metadata"
            muted
            playsInline
            className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-105 pointer-events-none ${
              discreetMode && !isHovered ? 'blur-xl scale-110' : ''
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-[#121216] text-zinc-500 group-hover:text-pink-400 transition-colors">
            <Layers className="w-10 h-10 opacity-70 text-pink-400" />
            <span className="text-[10px] uppercase font-bold tracking-wider mt-1 text-zinc-400">Album</span>
          </div>
        )}

        {/* Discreet Mode Overlay */}
        {discreetMode && !isHovered && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 pointer-events-none z-10">
            <span className="px-2 py-0.5 rounded-md bg-black/90 border border-zinc-700 text-[10px] font-bold text-zinc-200">
              Hover to Peek
            </span>
          </div>
        )}

        {/* Center Play Icon */}
        {hasVideo && !(discreetMode && !isHovered) && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <div className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-sm border border-white/25 flex items-center justify-center text-white shadow-md group-hover:scale-105 transition-transform">
              <Play className="w-4 h-4 fill-white text-white ml-0.5" />
            </div>
          </div>
        )}

        {/* Quick-Peek Dot Indicators (when album has 2+ image/poster previews) */}
        {previewThumbs.length >= 2 && isHovered && (
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md z-20 pointer-events-none">
            {previewThumbs.map((_, idx) => (
              <span
                key={idx}
                className={`h-1 rounded-full transition-all duration-200 ${
                  idx === peekIndex % previewThumbs.length ? 'w-3.5 bg-violet-300' : 'w-1.5 bg-white/40'
                }`}
              />
            ))}
          </div>
        )}

        {/* Top-Left Translucent Like, Save & Views Pills */}
        <div className="absolute top-1.5 sm:top-2 left-1.5 sm:left-2 flex items-center gap-0.5 sm:gap-1 max-w-[calc(100%-52px)] z-20 pointer-events-auto">
          <button
            type="button"
            onClick={handleToggleLike}
            className="inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-white/90 hover:text-pink-300 text-[10px] sm:text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
            title={`Like (${likesCount})`}
          >
            <Heart className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${liked ? 'fill-pink-500 text-pink-500' : 'text-white/90'}`} />
            {likesCount > 0 && <span>{likesCount}</span>}
          </button>

          <button
            type="button"
            onClick={handleToggleSave}
            disabled={saving}
            className="p-1 sm:p-1.5 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-white/90 hover:text-pink-300 transition-colors cursor-pointer shrink-0"
            title={saved ? 'Saved' : 'Save'}
          >
            <Bookmark className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${saved ? 'fill-pink-500 text-pink-500' : 'text-white/90'}`} />
          </button>

          <div className="inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-white/90 text-[10px] sm:text-[11px] font-semibold shrink-0">
            <Eye className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white/80" />
            <span>{formatViews(album.viewCount || 0)}</span>
          </div>
        </div>

        {/* Top-Right Status Badges (Timed Auto-Delete / Lock only if present) */}
        {(() => {
          const autoDeleteMs = album.autoDeleteAt
            ? (album.autoDeleteAt instanceof Date ? album.autoDeleteAt : new Date(album.autoDeleteAt)).getTime()
            : NaN;
          const showAutoDelete =
            Boolean(album.autoDeleteAt) &&
            Number.isFinite(autoDeleteMs) &&
            (nowMs === null || autoDeleteMs > nowMs);
          if (!showAutoDelete && !album.isProtected) return null;
          const timerLabel =
            showAutoDelete && album.autoDeleteAt && nowMs !== null
              ? formatAutoDeleteRemaining(album.autoDeleteAt, nowMs)
              : 'Timed';
          return (
            <div className="absolute top-2 right-2 flex items-center gap-1 z-20">
              {showAutoDelete && (
                <div
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-500/90 text-black font-extrabold text-[10px]"
                  title="Timed Auto-Delete"
                >
                  <Clock className="w-2.5 h-2.5" />
                  <span>{timerLabel}</span>
                </div>
              )}
              {album.isProtected && (
                <div className="p-1.5 rounded-full bg-black/45 backdrop-blur-md text-pink-400 border border-white/10" title="PIN Protected">
                  <Lock className="w-3 h-3" />
                </div>
              )}
            </div>
          );
        })()}

        {/* Bottom-Right Red Media Count Pill */}
        {typeof album.mediaCount === 'number' && album.mediaCount > 0 && (
          <div className="absolute bottom-2 right-2 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#ec4899] text-white font-bold text-[11px] shadow-md">
            <Layers className="w-3 h-3" />
            <span>{album.mediaCount}</span>
          </div>
        )}
      </Link>

      {/* Bottom: Info Footer Below Thumbnail */}
      <div className="p-2.5 sm:p-3 flex flex-col gap-1.5 bg-[#121216]">
        <Link href={albumHref} className="block">
          <h3
            className="font-bold text-xs sm:text-sm text-white truncate group-hover:text-pink-300 transition-colors"
            title={album.title}
          >
            {album.title}
          </h3>
        </Link>

        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 min-w-0">
          {isAnonymous ? (
            <span className="inline-flex items-center gap-1 truncate">
              <User className="w-3 h-3 shrink-0" />
              <span className="truncate">Anonymous</span>
            </span>
          ) : (
            <Link
              href={`/users/${encodeURIComponent(album.author.username)}`}
              className="inline-flex items-center gap-1 hover:text-pink-300 transition-colors truncate font-medium"
            >
              <User className="w-3 h-3 shrink-0" />
              <span className="truncate">{album.author.username}</span>
            </Link>
          )}
          <span className="text-zinc-600">•</span>
          <span className="inline-flex items-center gap-1 shrink-0 text-zinc-400">
            <Calendar className="w-3 h-3 shrink-0" />
            <span>{formatShortDate(album.createdAt)}</span>
          </span>
        </div>

        {album.tags && album.tags.length > 0 && (
          <div className="flex items-center gap-1 overflow-hidden pt-0.5">
            {album.tags.slice(0, 2).map((t) => (
              <span
                key={t}
                className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-[10px] font-medium text-zinc-300 truncate max-w-[96px]"
              >
                #{t}
              </span>
            ))}
            {album.tags.length > 2 && (
              <span className="px-1.5 py-0.5 rounded-full bg-pink-500/10 border border-pink-500/40 text-[10px] font-bold text-pink-400 shrink-0">
                +{album.tags.length - 2}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

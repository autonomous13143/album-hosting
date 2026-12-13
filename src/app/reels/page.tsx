'use client';

import React, { Suspense, useEffect, useState, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Heart,
  MessageCircle,
  Share2,
  User,
  Volume2,
  VolumeX,
  Check,
  X,
  ExternalLink,
  Film,
  Send,
  RefreshCw,
  ArrowLeft,
  Maximize2,
  Minimize2,
  Play,
} from 'lucide-react';
import { MentionText } from '@/components/MentionText';
import { MentionTextarea } from '@/components/MentionTextarea';

interface ReelItem {
  mediaId: string;
  filePath: string;
  posterPath?: string | null;
  originalName: string;
  formattedName?: string | null;
  albumId: string;
  albumTitle: string;
  albumSlug: string;
  likeCount: number;
  isLiked: boolean;
  commentCount: number;
  author: {
    id: string;
    username: string;
    displayName: string | null;
    role: string;
    isModHighlighted: number;
  };
}

interface ReelComment {
  id: string;
  albumId: string;
  content: string;
  authorName: string;
  createdAt: string;
  user?: {
    id: string;
    username: string;
    role: string;
  } | null;
}

function ReelsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const albumIdFilter = searchParams.get('albumId');

  const [reels, setReels] = useState<ReelItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [muted, setMuted] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pausedMap, setPausedMap] = useState<Record<number, boolean>>({});
  const [progressMap, setProgressMap] = useState<Record<number, number>>({});
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Comments drawer state (tied to the reel's albumId)
  const [commentAlbumId, setCommentAlbumId] = useState<string | null>(null);
  const [comments, setComments] = useState<ReelComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRefs = useRef<Record<number, HTMLVideoElement | null>>({});

  const fetchReels = useCallback(async () => {
    setLoading(true);
    try {
      const url = albumIdFilter
        ? `/api/reels?albumId=${encodeURIComponent(albumIdFilter)}`
        : '/api/reels?limit=40';
      const res = await fetch(url);
      const data = await res.json();
      if (res.ok) {
        setReels(data.reels || []);
        setActiveIndex(0);
        setProgressMap({});
        setPausedMap({});
        if (containerRef.current) {
          containerRef.current.scrollTop = 0;
        }
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [albumIdFilter]);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchReels();
    });
  }, [fetchReels]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore unsupported fullscreen
    }
  };

  const handleBack = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push(albumIdFilter ? `/albums/${albumIdFilter}` : '/albums');
    }
  };

  // Auto-play active video on scroll snap
  useEffect(() => {
    const root = containerRef.current;
    if (!root || reels.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.index);
            if (!Number.isNaN(idx)) {
              setActiveIndex(idx);
            }
          }
        }
      },
      { root, threshold: 0.65 }
    );

    const slides = root.querySelectorAll('[data-reel-slide="true"]');
    slides.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, [reels]);

  useEffect(() => {
    Object.entries(videoRefs.current).forEach(([idxStr, vid]) => {
      if (!vid) return;
      const idx = Number(idxStr);
      if (idx === activeIndex && !pausedMap[idx]) {
        void vid.play().catch(() => {});
      } else {
        vid.pause();
      }
    });
  }, [activeIndex, reels, pausedMap]);

  const handleToggleLike = async (albumId: string) => {
    try {
      const res = await fetch(`/api/albums/${albumId}/like`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setReels((prev) =>
          prev.map((r) =>
            r.albumId === albumId ? { ...r, isLiked: data.liked, likeCount: data.likeCount } : r
          )
        );
      }
    } catch {
      // ignore
    }
  };

  const handleShare = (albumId: string) => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(`${window.location.origin}/albums/${albumId}`);
      setCopiedId(albumId);
      setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const openComments = async (albumId: string) => {
    setCommentAlbumId(albumId);
    setCommentError(null);
    setLoadingComments(true);
    try {
      const res = await fetch(`/api/comments?albumId=${albumId}`);
      const data = await res.json();
      if (res.ok) {
        setComments(data.comments || []);
      }
    } catch {
      setComments([]);
    } finally {
      setLoadingComments(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentAlbumId || !commentText.trim() || submittingComment) return;
    setSubmittingComment(true);
    setCommentError(null);

    try {
      const res = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          albumId: commentAlbumId,
          content: commentText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCommentError(data.error || 'Failed to post comment.');
        return;
      }
      setComments((prev) => [data.comment, ...prev]);
      setReels((prev) =>
        prev.map((r) =>
          r.albumId === commentAlbumId ? { ...r, commentCount: r.commentCount + 1 } : r
        )
      );
      setCommentText('');
    } catch {
      setCommentError('Network error posting comment.');
    } finally {
      setSubmittingComment(false);
    }
  };

  if (loading) {
    return (
      <div className="h-[100dvh] w-full flex items-center justify-center bg-black">
        <div className="w-8 h-8 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
      </div>
    );
  }

  if (reels.length === 0) {
    return (
      <div className="h-[100dvh] w-full flex flex-col items-center justify-center gap-3 text-center px-4 bg-black">
        <button
          type="button"
          onClick={handleBack}
          className="fixed top-4 left-4 p-2.5 rounded-full bg-zinc-900/80 border border-white/15 text-white cursor-pointer"
          title="Back"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <Film className="w-10 h-10 text-pink-400" />
        <h1 className="text-lg font-bold text-white">No Videos Found</h1>
        <p className="text-xs text-zinc-400">
          {albumIdFilter ? 'This album has no public videos.' : 'Upload a video to any public album to see it here.'}
        </p>
        <Link
          href={albumIdFilter ? `/albums/${albumIdFilter}` : '/albums'}
          className="px-4 py-2 rounded-xl bg-[#ec4899] text-white text-xs font-bold"
        >
          Go Back
        </Link>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative h-[100dvh] w-full bg-black overflow-hidden select-none">
      {/* Top-Left Back Arrow */}
      <div className="fixed top-3 left-3 z-30 flex items-center">
        <button
          type="button"
          onClick={handleBack}
          className="w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer"
          title="Go Back"
          aria-label="Go Back"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
      </div>

      {/* Top-Right Controls: Shuffle (if global), Mute, Fullscreen */}
      <div className="fixed top-3 right-3 z-30 flex items-center gap-2">
        {!albumIdFilter && (
          <button
            type="button"
            onClick={() => void fetchReels()}
            className="w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white backdrop-blur-md flex items-center justify-center cursor-pointer"
            title="Shuffle Reels"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className="w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white backdrop-blur-md flex items-center justify-center cursor-pointer"
          title={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          className="w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white backdrop-blur-md flex items-center justify-center cursor-pointer"
          title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Vertical Snap-Scrolling Container (Full 100dvh, zero navbar/taskbar overlap) */}
      <div
        ref={containerRef}
        className="h-[100dvh] w-full overflow-y-scroll snap-y snap-mandatory scroll-smooth"
      >
        {reels.map((reel, idx) => {
          const pct = progressMap[idx] ?? 0;
          const isPaused = Boolean(pausedMap[idx]);
          return (
            <section
              key={`${reel.mediaId}-${idx}`}
              data-reel-slide="true"
              data-index={idx}
              className="relative h-[100dvh] w-full snap-start flex items-center justify-center bg-black overflow-hidden"
            >
              <div className="relative w-full max-w-[480px] h-full flex items-center justify-center bg-black">
                <video
                  ref={(el) => {
                    videoRefs.current[idx] = el;
                  }}
                  src={Math.abs(idx - activeIndex) <= 2 ? reel.filePath : undefined}
                  poster={reel.posterPath || undefined}
                  loop
                  muted={muted}
                  playsInline
                  preload={Math.abs(idx - activeIndex) <= 1 ? 'auto' : 'none'}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    if (v.duration > 0) {
                      setProgressMap((prev) => ({
                        ...prev,
                        [idx]: (v.currentTime / v.duration) * 100,
                      }));
                    }
                  }}
                  onClick={(e) => {
                    const v = e.currentTarget;
                    if (v.paused) {
                      setPausedMap((prev) => ({ ...prev, [idx]: false }));
                      void v.play().catch(() => {});
                    } else {
                      setPausedMap((prev) => ({ ...prev, [idx]: true }));
                      v.pause();
                    }
                  }}
                  className="w-full h-full object-contain cursor-pointer"
                />

                {isPaused && (
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                    <div className="w-14 h-14 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center text-white">
                      <Play className="w-6 h-6 fill-white ml-0.5" />
                    </div>
                  </div>
                )}

                {/* Bottom-Left Info Overlay */}
                <div className="absolute bottom-5 left-3 right-16 z-20 space-y-1 pointer-events-auto">
                  <Link
                    href={`/users/${encodeURIComponent(reel.author.username)}`}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-white hover:text-pink-300 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
                  >
                    <span>@{reel.author.username}</span>
                  </Link>
                  <Link
                    href={`/albums/${reel.albumId}`}
                    className="flex items-center gap-1.5 text-xs text-zinc-200 hover:text-white font-medium drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
                  >
                    <span className="truncate">{reel.albumTitle}</span>
                    <ExternalLink className="w-3 h-3 shrink-0 text-pink-400" />
                  </Link>
                </div>

                {/* Right-Side Small Instagram-style Action Buttons */}
                <div className="absolute bottom-5 right-3 z-20 flex flex-col items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => void handleToggleLike(reel.albumId)}
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                    title="Like"
                  >
                    <div className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/15 flex items-center justify-center hover:bg-zinc-900 transition-colors">
                      <Heart className={`w-4 h-4 ${reel.isLiked ? 'fill-pink-500 text-pink-500' : 'text-white'}`} />
                    </div>
                    <span className="text-[10px] font-bold drop-shadow">{reel.likeCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void openComments(reel.albumId)}
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                    title="Comments"
                  >
                    <div className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/15 flex items-center justify-center hover:bg-zinc-900 transition-colors">
                      <MessageCircle className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-bold drop-shadow">{reel.commentCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShare(reel.albumId)}
                    className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
                    title="Share Album Link"
                  >
                    <div className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/15 flex items-center justify-center hover:bg-zinc-900 transition-colors">
                      {copiedId === reel.albumId ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Share2 className="w-4 h-4" />
                      )}
                    </div>
                    <span className="text-[10px] font-bold drop-shadow">
                      {copiedId === reel.albumId ? 'Copied' : 'Share'}
                    </span>
                  </button>

                  <Link
                    href={`/users/${encodeURIComponent(reel.author.username)}`}
                    className="flex flex-col items-center gap-0.5 text-white"
                    title={`@${reel.author.username}`}
                  >
                    <div className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/15 flex items-center justify-center hover:bg-zinc-900 transition-colors">
                      <User className="w-4 h-4 text-pink-400" />
                    </div>
                    <span className="text-[10px] font-bold drop-shadow">Profile</span>
                  </Link>
                </div>

                {/* Adjustable / Scrubbable Progress Bar at Bottom Edge */}
                <div
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const vid = videoRefs.current[idx];
                    if (!vid || !vid.duration) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                    vid.currentTime = ratio * vid.duration;
                    setProgressMap((prev) => ({ ...prev, [idx]: ratio * 100 }));
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons === 0 && e.pointerType === 'mouse') return;
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const vid = videoRefs.current[idx];
                    if (!vid || !vid.duration) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                    vid.currentTime = ratio * vid.duration;
                    setProgressMap((prev) => ({ ...prev, [idx]: ratio * 100 }));
                  }}
                  className="group/bar absolute bottom-0 inset-x-0 z-30 pt-4 pb-0 cursor-pointer touch-none"
                  title="Drag or tap to seek"
                >
                  <div className="h-[3px] group-hover/bar:h-[5px] w-full bg-white/25 transition-all">
                    <div
                      className="h-full bg-[#ec4899] relative transition-[width] duration-75"
                      style={{ width: `${pct}%` }}
                    >
                      <span className="absolute right-0 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white shadow opacity-0 group-hover/bar:opacity-100 transition-opacity" />
                    </div>
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Comments Drawer (Synced directly with the respective Album's comments) */}
      {commentAlbumId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md max-h-[80vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#121216] border border-zinc-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
              <h2 className="text-sm font-bold text-white">Album Comments</h2>
              <button
                type="button"
                onClick={() => setCommentAlbumId(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {loadingComments ? (
                <div className="py-8 flex justify-center">
                  <div className="w-6 h-6 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
                </div>
              ) : comments.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-8">
                  No comments yet. Add one below (it will also appear on the album).
                </p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="p-3 rounded-xl bg-zinc-950 border border-zinc-800/80 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-white">{c.authorName}</span>
                      <span className="text-zinc-500">{new Date(c.createdAt).toLocaleDateString()}</span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed break-words">
                      <MentionText text={c.content} />
                    </p>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSubmitComment} className="p-3 border-t border-zinc-800 bg-zinc-950 space-y-2">
              {commentError && <p className="text-[11px] text-pink-400">{commentError}</p>}
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <MentionTextarea
                    rows={2}
                    maxLength={300}
                    required
                    placeholder="Add a comment... Use @username to tag"
                    value={commentText}
                    onChange={setCommentText}
                    className="w-full p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-pink-500 resize-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submittingComment || !commentText.trim()}
                  className="p-2.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 disabled:opacity-40 text-white cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReelsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-[100dvh] w-full flex items-center justify-center bg-black">
          <div className="w-8 h-8 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
        </div>
      }
    >
      <ReelsContent />
    </Suspense>
  );
}

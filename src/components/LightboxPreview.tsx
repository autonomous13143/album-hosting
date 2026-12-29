'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Link2,
  Lock,
  Unlock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

import { buildAlbumPath } from '@/lib/seo';

export interface LightboxUpNextAlbum {
  id: string;
  slug?: string | null;
  title: string;
  coverUrl?: string | null;
  matchReason?: string;
  mediaCount?: number;
}

export interface LightboxMediaItem {
  id: string;
  mediaType: 'image' | 'video' | string;
  sourceType?: 'upload' | 'embed' | 'external_image' | string;
  filePath: string;
  posterPath?: string | null;
  originalName: string;
  formattedName?: string | null;
  isRestricted?: boolean;
}

interface LightboxPreviewProps {
  albumId: string;
  mediaList: LightboxMediaItem[];
  index: number;
  onChangeIndex: React.Dispatch<React.SetStateAction<number | null>>;
  onClose: () => void;
  downloadsDisabled?: boolean;
  pinParam?: string;
  slideshowActive: boolean;
  onToggleSlideshow: () => void;
  canModerate?: boolean;
  onRestrictMedia?: (mediaId: string, currentlyRestricted?: boolean) => void;
  upNextAlbum?: LightboxUpNextAlbum | null;
}

const AUTO_HIDE_MS = 4500;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const emptySubscribe = () => () => {};

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '0:00';
  const mins = Math.floor(secs / 60);
  const rem = Math.floor(secs % 60);
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export default function LightboxPreview({
  albumId,
  mediaList,
  index,
  onChangeIndex,
  onClose,
  downloadsDisabled = false,
  pinParam = '',
  slideshowActive,
  onToggleSlideshow,
  canModerate = false,
  onRestrictMedia,
  upNextAlbum = null,
}: LightboxPreviewProps) {
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const current = mediaList[index];
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mediaViewportRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const touchStartX = useRef<number | null>(null);
  const pinchDistance = useRef<number | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const didDragRef = useRef(false);
  const lastTapRef = useRef<number>(0);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [copiedMediaLink, setCopiedMediaLink] = useState(false);

  // Custom video player state
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seeking, setSeeking] = useState(false);

  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
      setMobileActionsOpen(false);
    }, AUTO_HIDE_MS);
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  const handleMediaAreaClick = useCallback(() => {
    setMobileActionsOpen(false);
    setControlsVisible((prev) => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (prev) return false;
      hideTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, AUTO_HIDE_MS);
      return true;
    });
  }, []);

  // Show controls for 4.5s whenever opened or switching index
  useEffect(() => {
    queueMicrotask(() => setControlsVisible(true));
    scheduleHide();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [index, scheduleHide]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    // Keep browser/page zoom gestures inside the lightbox from scaling the whole page.
    // Wheel over the media itself zooms that media; Ctrl+wheel over the viewer is
    // always consumed so it cannot change the browser zoom level.
    const onWheel = (event: WheelEvent) => {
      const overMedia = event.target instanceof Element && Boolean(event.target.closest('[data-lightbox-media-viewport]'));
      if (!overMedia && !event.ctrlKey) return;
      event.preventDefault();
      if (overMedia && current?.sourceType !== 'embed' && event.deltaY !== 0) {
        setZoomLevel((level) => {
          const next = clampZoom(level + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
        revealControls();
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        const dx = event.touches[0].clientX - event.touches[1].clientX;
        const dy = event.touches[0].clientY - event.touches[1].clientY;
        pinchDistance.current = Math.hypot(dx, dy);
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || pinchDistance.current === null || current?.sourceType === 'embed') return;
      event.preventDefault();
      const dx = event.touches[0].clientX - event.touches[1].clientX;
      const dy = event.touches[0].clientY - event.touches[1].clientY;
      const distance = Math.hypot(dx, dy);
      const previousDistance = pinchDistance.current;
      pinchDistance.current = distance;
      if (previousDistance > 0) {
        setZoomLevel((level) => {
          const next = clampZoom(level * (distance / previousDistance));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
      revealControls();
    };
    const onTouchEnd = () => {
      pinchDistance.current = null;
    };

    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('touchend', onTouchEnd, { passive: true });
    root.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('touchend', onTouchEnd);
      root.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [current?.id, current?.sourceType, revealControls]);

  useEffect(() => {
    if (current?.sourceType === 'embed') return;
    const onZoomShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (!['+', '=', '-', '0'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === '0') {
        setZoomLevel(1);
        setPan({ x: 0, y: 0 });
      } else {
        setZoomLevel((level) => {
          const next = clampZoom(level + (event.key === '-' ? -ZOOM_STEP : ZOOM_STEP));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
      revealControls();
    };
    window.addEventListener('keydown', onZoomShortcut);
    return () => window.removeEventListener('keydown', onZoomShortcut);
  }, [current?.sourceType, revealControls]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      setZoomLevel(1);
      setPan({ x: 0, y: 0 });
      setIsDragging(false);
      dragStartRef.current = null;
      setMobileActionsOpen(false);
    });
  }, [current?.id, current?.filePath]);

  const clampPan = useCallback((nx: number, ny: number, zoom: number) => {
    if (zoom <= 1) return { x: 0, y: 0 };
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const maxX = ((zoom - 1) * vw) / 2;
    const maxY = ((zoom - 1) * vh) / 2;
    return {
      x: Math.min(maxX, Math.max(-maxX, nx)),
      y: Math.min(maxY, Math.max(-maxY, ny)),
    };
  }, []);

  const toggleDoubleTapZoom = useCallback(() => {
    if (current?.sourceType === 'embed') return;
    setZoomLevel((level) => {
      if (level > 1.1) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      return 2.5;
    });
    revealControls();
  }, [current?.sourceType, revealControls]);

  const toggleFullscreen = async () => {
    revealControls();
    if (isFullscreen) {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
      } catch {
        // ignore exit error and fall back to CSS state reset
      }
      setIsFullscreen(false);
      return;
    }

    try {
      if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
        setIsFullscreen(true);
        return;
      }
    } catch {
      // Fallback to CSS viewport fullscreen when native Fullscreen API is unavailable/rejected
    }
    setIsFullscreen(true);
  };

  const goPrev = () => {
    revealControls();
    onChangeIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : mediaList.length - 1));
  };

  const goNext = () => {
    revealControls();
    onChangeIndex((prev) => (prev !== null && prev < mediaList.length - 1 ? prev + 1 : 0));
  };

  const toggleVideoPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    revealControls();
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    revealControls();
    const v = videoRef.current;
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (v && Number.isFinite(nextTime)) {
      v.currentTime = nextTime;
    }
  };

  if (!current || !isClient) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const downloadHref = `/api/albums/${albumId}/download?mediaId=${current.id}${pinParam ? `&pin=${encodeURIComponent(pinParam)}` : ''}`;

  return createPortal(
    <div
      ref={rootRef}
      data-lightbox="true"
      data-lightbox-chrome="true"
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      className={`fixed inset-0 z-[200] flex items-center justify-center select-none overflow-hidden overscroll-none touch-none ${
        isFullscreen
          ? 'w-full h-full p-0 bg-black'
          : `h-[100dvh] w-screen bg-black sm:bg-black/85 sm:backdrop-blur-2xl animate-fade-in ${
              zoomLevel > 1 ? 'p-0' : 'p-0 sm:p-6'
            }`
      }`}
      onContextMenu={(e) => e.preventDefault()}
      onClick={handleMediaAreaClick}
      onTouchStart={(e) => {
        if (zoomLevel > 1) {
          touchStartX.current = null;
          return;
        }
        touchStartX.current = e.touches.length === 1 ? (e.touches[0]?.clientX ?? null) : null;
      }}
      onTouchEnd={(e) => {
        if (zoomLevel > 1) {
          touchStartX.current = null;
          return;
        }
        if (touchStartX.current === null || mediaList.length <= 1) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const diff = touchStartX.current - endX;
        touchStartX.current = null;
        if (Math.abs(diff) < 45) return;
        if (diff > 0) goNext();
        else goPrev();
      }}
    >
      {/* Full desktop toolbar */}
      <div
        className={`hidden sm:block absolute top-3 right-3 sm:top-5 sm:right-5 z-30 transition-all duration-200 ${
          controlsVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2 pointer-events-none'
        }`}
        onClick={(e) => {
          e.stopPropagation();
          revealControls();
        }}
      >
        <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/10 backdrop-blur-2xl border border-white/15 shadow-2xl">
          <span className="px-2 text-xs font-mono font-bold text-zinc-100">
            {index + 1} / {mediaList.length}
          </span>
          {mediaList.length > 1 && (
            <button
              type="button"
              onClick={onToggleSlideshow}
              className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                slideshowActive
                  ? 'bg-[#ec4899] text-white'
                  : 'hover:bg-white/10 text-zinc-200 hover:text-white'
              }`}
              title={slideshowActive ? 'Pause Slideshow' : 'Start Slideshow'}
            >
              {slideshowActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
          )}
          {current.sourceType === 'embed' && (
            <a
              href={current.filePath}
              target="_blank"
              rel="noopener noreferrer nofollow"
              onClick={(e) => e.stopPropagation()}
              className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors"
              title="Open external player in new tab"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          {!downloadsDisabled && current.sourceType !== 'embed' && (
            <a
              href={downloadHref}
              download
              className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors"
              title="Download"
            >
              <Download className="w-4 h-4" />
            </a>
          )}
          {canModerate && onRestrictMedia && (
            <button
              type="button"
              onClick={() => onRestrictMedia(current.id, current.isRestricted)}
              className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                current.isRestricted
                  ? 'bg-emerald-500/80 hover:bg-emerald-500 text-white'
                  : 'hover:bg-amber-500/25 text-amber-300 hover:text-amber-200'
              }`}
              title={current.isRestricted ? 'Unrestrict this item' : 'Restrict this image/video'}
              aria-label={current.isRestricted ? 'Unrestrict this item' : 'Restrict this item'}
            >
              {current.isRestricted ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors cursor-pointer"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Simple mobile header: counter on the left, fullscreen and close on the right */}
      <div
        className={`sm:hidden absolute top-3 inset-x-3 z-30 flex items-center justify-between transition-all duration-200 ${
          controlsVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2 pointer-events-none'
        }`}
        onClick={(e) => {
          e.stopPropagation();
          revealControls();
        }}
      >
        <span className="min-h-11 inline-flex items-center px-4 rounded-full bg-zinc-900/85 backdrop-blur-xl border border-white/15 text-sm font-mono font-bold text-white shadow-xl">
          {index + 1} / {mediaList.length}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleFullscreen}
            className="w-11 h-11 rounded-full bg-zinc-900/85 backdrop-blur-xl border border-white/15 text-white flex items-center justify-center shadow-xl"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 rounded-full bg-zinc-900/85 backdrop-blur-xl border border-white/15 text-white flex items-center justify-center shadow-xl"
            aria-label="Close viewer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Mobile grouped secondary actions */}
      <div
        className={`sm:hidden absolute bottom-3 inset-x-3 z-30 flex items-center justify-end transition-all duration-200 ${
          controlsVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
        onClick={(e) => {
          e.stopPropagation();
          revealControls();
        }}
      >
        <button
          type="button"
          onClick={() => setMobileActionsOpen((open) => !open)}
          className="w-12 h-12 rounded-full bg-zinc-900/90 backdrop-blur-xl border border-white/15 text-white flex items-center justify-center shadow-xl"
          aria-label={mobileActionsOpen ? 'Close media actions' : 'More media actions'}
          aria-haspopup="menu"
          aria-expanded={mobileActionsOpen}
        >
          <MoreHorizontal className="w-6 h-6" />
        </button>
      </div>

      {mobileActionsOpen && (
        <div
          className="sm:hidden absolute bottom-[7.25rem] right-3 z-40 w-56 rounded-2xl bg-zinc-900/95 backdrop-blur-xl border border-white/15 p-2 shadow-2xl"
          onClick={(e) => {
            e.stopPropagation();
            revealControls();
          }}
        >
          {mediaList.length > 1 && (
            <button
              type="button"
              onClick={() => {
                onToggleSlideshow();
                setMobileActionsOpen(false);
              }}
              className="w-full min-h-11 px-3 rounded-xl flex items-center gap-3 text-sm text-white hover:bg-white/10"
            >
              {slideshowActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {slideshowActive ? 'Pause slideshow' : 'Start slideshow'}
            </button>
          )}
          {current.sourceType === 'embed' && (
            <a
              href={current.filePath}
              target="_blank"
              rel="noopener noreferrer nofollow"
              onClick={() => setMobileActionsOpen(false)}
              className="w-full min-h-11 px-3 rounded-xl flex items-center gap-3 text-sm text-white hover:bg-white/10"
            >
              <ExternalLink className="w-4 h-4" /> Open external player
            </a>
          )}
          {!downloadsDisabled && current.sourceType !== 'embed' && (
            <a
              href={downloadHref}
              download
              onClick={() => setMobileActionsOpen(false)}
              className="w-full min-h-11 px-3 rounded-xl flex items-center gap-3 text-sm text-white hover:bg-white/10"
            >
              <Download className="w-4 h-4" /> Download media
            </a>
          )}
          {canModerate && onRestrictMedia && (
            <button
              type="button"
              onClick={() => {
                onRestrictMedia(current.id, current.isRestricted);
                setMobileActionsOpen(false);
              }}
              className="w-full min-h-11 px-3 rounded-xl flex items-center gap-3 text-sm text-white hover:bg-white/10"
            >
              {current.isRestricted ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              {current.isRestricted ? 'Unrestrict media' : 'Restrict media'}
            </button>
          )}
        </div>
      )}

      {/* Left Circular Glass Arrow */}
      {mediaList.length > 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            goPrev();
          }}
          className={`hidden sm:flex absolute left-2.5 sm:left-5 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full bg-zinc-900/75 hover:bg-zinc-800/90 text-white backdrop-blur-xl border border-white/15 items-center justify-center shadow-xl transition-all cursor-pointer ${
            controlsVisible ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none'
          }`}
          title="Previous (Left Arrow)"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}

      {/* Edge-to-edge in fullscreen & zoom, centered card on desktop */}
      <div
        ref={mediaViewportRef}
        data-lightbox-media-viewport="true"
        className={`relative flex items-center justify-center ${
          isFullscreen
            ? `w-full h-full max-w-none max-h-none rounded-none border-0 shadow-none bg-black overflow-hidden ${
                zoomLevel > 1 ? 'touch-none cursor-grab active:cursor-grabbing' : ''
              }`
            : zoomLevel > 1
            ? 'w-screen h-[100dvh] max-w-none max-h-none rounded-none bg-black border-0 shadow-none overflow-hidden touch-none cursor-grab active:cursor-grabbing'
            : 'w-screen h-[100dvh] sm:w-auto sm:h-auto max-w-none max-h-none sm:max-w-[92vw] sm:max-h-[86dvh] rounded-none sm:rounded-2xl overflow-hidden bg-black sm:bg-black/90 border-0 sm:border sm:border-white/10 sm:shadow-[0_24px_80px_rgba(0,0,0,0.85)] animate-scale-in'
        }`}
        onPointerDown={(e) => {
          if (zoomLevel <= 1 || current.sourceType === 'embed') return;
          if ((e.target as HTMLElement)?.closest('button, input, a')) return;
          e.stopPropagation();
          didDragRef.current = false;
          setIsDragging(true);
          dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!isDragging || !dragStartRef.current || zoomLevel <= 1) return;
          const dx = e.clientX - dragStartRef.current.x;
          const dy = e.clientY - dragStartRef.current.y;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) didDragRef.current = true;
          setPan(clampPan(dragStartRef.current.panX + dx, dragStartRef.current.panY + dy, zoomLevel));
        }}
        onPointerUp={(e) => {
          if (isDragging) {
            setIsDragging(false);
            dragStartRef.current = null;
            (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          setIsDragging(false);
          dragStartRef.current = null;
        }}
        onDoubleClick={(e) => {
          if (current.sourceType !== 'embed') {
            e.stopPropagation();
            toggleDoubleTapZoom();
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (didDragRef.current) {
            didDragRef.current = false;
            return;
          }
          if (current.sourceType !== 'embed') {
            const now = Date.now();
            if (now - lastTapRef.current < 280) {
              lastTapRef.current = 0;
              toggleDoubleTapZoom();
              return;
            }
            lastTapRef.current = now;
          }
          if (current.mediaType === 'video' && current.sourceType === 'embed') {
            return;
          }
          if (current.mediaType === 'video') {
            if (!controlsVisible) {
              revealControls();
            } else {
              toggleVideoPlay(e);
            }
          } else {
            handleMediaAreaClick();
          }
        }}
      >
        {current.mediaType === 'image' ? (
          failedSrc === (current.posterPath || current.filePath) ? (
            <div className="p-8 text-center space-y-3 max-w-sm">
              <p className="text-sm font-bold text-white">External image could not be loaded</p>
              <p className="text-xs text-zinc-400">
                The external host timed out or blocked direct hotlinking from your network.
              </p>
              {current.filePath.startsWith('https://') && (
                <a
                  href={current.filePath}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Original Image</span>
                </a>
              )}
            </div>
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              key={current.id || current.filePath}
              src={current.sourceType === 'external_image' && current.posterPath ? current.posterPath : current.filePath}
              alt={current.formattedName || current.originalName}
              draggable={false}
              referrerPolicy="no-referrer"
              onError={() => setFailedSrc(current.posterPath || current.filePath)}
              className={`${
                isFullscreen
                  ? 'w-full h-full max-w-none max-h-none'
                  : zoomLevel > 1
                  ? 'w-screen h-[100dvh] max-w-[100vw] max-h-[100dvh]'
                  : 'w-screen h-[100dvh] sm:w-auto sm:h-auto max-w-[100vw] max-h-[100dvh] sm:max-w-[92vw] sm:max-h-[86dvh]'
              } object-contain block origin-center ${isDragging ? 'transition-none' : 'transition-transform duration-150'}`}
              style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomLevel})`, transformOrigin: '50% 50%' }}
            />
          )
        ) : current.sourceType === 'embed' ? (
          <iframe
            key={current.id || current.filePath}
            src={current.filePath}
            title={current.formattedName || current.originalName}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className={`${
              isFullscreen
                ? 'w-full h-full max-w-none max-h-none'
                : 'w-[90vw] sm:w-[88vw] max-w-5xl h-[52vw] min-h-[220px] sm:min-h-[300px] max-h-[62dvh] sm:max-h-[78dvh]'
            } border-0 bg-black block transition-transform duration-150 origin-center`}
            style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomLevel})`, transformOrigin: '50% 50%' }}
          />
        ) : (
          <div className="relative flex items-center justify-center w-full h-full">
            <video
              ref={videoRef}
              key={current.id || current.filePath}
              src={current.filePath}
              poster={current.posterPath || undefined}
              preload="metadata"
              autoPlay
              muted={isMuted}
              loop={!slideshowActive}
              playsInline
              controlsList="nodownload"
              disablePictureInPicture
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || 0);
                setCurrentTime(e.currentTarget.currentTime || 0);
              }}
              onTimeUpdate={(e) => {
                if (!seeking) setCurrentTime(e.currentTarget.currentTime || 0);
              }}
              onEnded={() => {
                if (slideshowActive && mediaList.length > 1) {
                  goNext();
                }
              }}
              className={`${
                isFullscreen
                  ? 'w-full h-full max-w-none max-h-none'
                  : zoomLevel > 1
                  ? 'w-screen h-[100dvh] max-w-[100vw] max-h-[100dvh]'
                  : 'w-screen h-[100dvh] sm:w-auto sm:h-auto max-w-[100vw] max-h-[100dvh] sm:max-w-[92vw] sm:max-h-[86dvh]'
              } object-contain block bg-black origin-center ${isDragging ? 'transition-none' : 'transition-transform duration-150'}`}
              style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomLevel})`, transformOrigin: '50% 50%' }}
            />

            {/* Centered Play Button overlay when paused */}
            {!isPlaying && (
              <button
                type="button"
                onClick={toggleVideoPlay}
                aria-label="Play video"
                className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-black/55 hover:bg-[#ec4899]/90 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shadow-2xl transition-all cursor-pointer"
              >
                <Play className="w-6 h-6 fill-white ml-0.5" />
              </button>
            )}

            {/* Custom Video Control Bar */}
            <div
              onClick={(e) => {
                e.stopPropagation();
                revealControls();
              }}
              className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3.5 pb-2.5 pt-8 flex items-center gap-2.5 transition-opacity duration-200 ${
                controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <button
                type="button"
                onClick={toggleVideoPlay}
                className="p-1 text-white/90 hover:text-white cursor-pointer shrink-0"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
              </button>

              <span className="text-[11px] font-mono font-semibold text-white/90 tabular-nums shrink-0">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>

              <div className="relative flex-1 flex items-center h-5 group/seek">
                <div className="w-full h-1 rounded-full bg-white/25 overflow-hidden">
                  <div
                    className="h-full bg-[#ec4899] rounded-full"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.05}
                  value={currentTime}
                  onMouseDown={() => setSeeking(true)}
                  onMouseUp={() => setSeeking(false)}
                  onTouchStart={() => setSeeking(true)}
                  onTouchEnd={() => setSeeking(false)}
                  onChange={handleSeek}
                  aria-label="Seek video"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
                <span
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow-md transition-transform group-hover/seek:scale-125"
                  style={{ left: `${progressPct}%` }}
                />
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  revealControls();
                  setIsMuted((m) => !m);
                }}
                className="p-1 text-white/90 hover:text-white cursor-pointer shrink-0"
                aria-label={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleFullscreen();
                }}
                className="p-1 text-white/90 hover:text-white cursor-pointer shrink-0"
                aria-label="Fullscreen"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Circular Glass Arrow */}
      {mediaList.length > 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            goNext();
          }}
          className={`hidden sm:flex absolute right-2.5 sm:right-5 top-1/2 -translate-y-1/2 z-30 w-10 h-10 rounded-full bg-zinc-900/75 hover:bg-zinc-800/90 text-white backdrop-blur-xl border border-white/15 items-center justify-center shadow-xl transition-all cursor-pointer ${
            controlsVisible ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none'
          }`}
          title="Next (Right Arrow)"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      )}

      {/* Bottom-Center Filename + External Link + Copy Direct Link Pill */}
      <div
        className={`absolute bottom-[4.25rem] sm:bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 max-w-[92vw] transition-all duration-200 ${
          controlsVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <a
          href={current.filePath}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-w-0 max-w-[66vw] sm:max-w-md px-3.5 py-1.5 rounded-full bg-zinc-900/80 hover:bg-zinc-800/90 backdrop-blur-xl border border-white/15 text-xs text-zinc-200 font-mono shadow-xl transition-colors"
          title="Open original media in new tab"
        >
          <ExternalLink className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="truncate">{current.formattedName || current.originalName}</span>
        </a>
        <button
          type="button"
          onClick={() => {
            if (typeof window === 'undefined') return;
            const shareUrl = current.id
              ? `${window.location.origin}${window.location.pathname}?media=${encodeURIComponent(current.id)}`
              : window.location.href;
            navigator.clipboard?.writeText(shareUrl).catch(() => {});
            setCopiedMediaLink(true);
            setTimeout(() => setCopiedMediaLink(false), 1800);
          }}
          className="inline-flex items-center gap-1 shrink-0 px-3 py-1.5 rounded-full bg-zinc-900/80 hover:bg-pink-500/20 backdrop-blur-xl border border-white/15 hover:border-pink-400/50 text-xs font-semibold text-zinc-200 hover:text-white shadow-xl transition-colors cursor-pointer"
          title="Copy direct link to this item"
        >
          {copiedMediaLink ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Link2 className="w-3.5 h-3.5 text-pink-400" />
              <span>Copy Link</span>
            </>
          )}
        </button>
      </div>
      {/* "Up Next" Auto-Queue Card on the last item */}
      {upNextAlbum && !upNextDismissed && index === mediaList.length - 1 && (
        <div
          className="fixed bottom-20 sm:bottom-16 right-4 z-[120] w-64 max-w-[82vw] rounded-2xl bg-zinc-950/90 backdrop-blur-xl border border-violet-500/40 shadow-2xl p-2.5 animate-scale-in"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-violet-300">
              Up Next
            </span>
            <button
              type="button"
              onClick={() => setUpNextDismissed(true)}
              className="p-0.5 rounded-full text-zinc-400 hover:text-white cursor-pointer"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <a
            href={buildAlbumPath({ id: upNextAlbum.id, slug: upNextAlbum.slug })}
            className="flex items-center gap-2.5 group rounded-xl p-1 hover:bg-white/5 transition-colors"
          >
            {upNextAlbum.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={upNextAlbum.coverUrl}
                alt={upNextAlbum.title}
                className="w-12 h-14 rounded-lg object-cover shrink-0 border border-white/10"
              />
            ) : (
              <div className="w-12 h-14 rounded-lg bg-zinc-900 border border-white/10 shrink-0" />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs font-bold text-white truncate group-hover:text-violet-200 transition-colors">
                {upNextAlbum.title}
              </p>
              <div className="flex items-center gap-1.5 text-[10px]">
                {upNextAlbum.matchReason && (
                  <span className="px-1.5 py-0.5 rounded-full bg-violet-500/20 text-violet-200 font-semibold truncate">
                    {upNextAlbum.matchReason}
                  </span>
                )}
                {typeof upNextAlbum.mediaCount === 'number' && upNextAlbum.mediaCount > 0 && (
                  <span className="text-zinc-400 font-mono shrink-0">
                    {upNextAlbum.mediaCount} items
                  </span>
                )}
              </div>
            </div>
          </a>
        </div>
      )}
    </div>,
    document.body
  );
}

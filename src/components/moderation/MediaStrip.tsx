'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';

export interface MediaStripItem {
  id: string;
  mediaType: string;
  filePath: string;
  posterPath?: string | null;
}

interface MediaStripProps {
  albumId: string;
  media: MediaStripItem[];
}

interface HoveredState {
  item: MediaStripItem;
  centerX: number;
  centerY: number;
}

export function MediaStrip({ albumId, media }: MediaStripProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<HoveredState | null>(null);

  useEffect(() => {
    if (!hovered) return;
    const clear = () => setHovered(null);
    window.addEventListener('scroll', clear, true);
    return () => window.removeEventListener('scroll', clear, true);
  }, [hovered]);

  if (!media || media.length === 0) return null;

  const scrollBy = (dir: -1 | 1) => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollBy({ left: dir * 240, behavior: 'smooth' });
  };

  const handleEnter = (item: MediaStripItem, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    setHovered({
      item,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
    });
  };

  // Clamp floating preview within viewport so it never clips off-screen
  const previewW = typeof window !== 'undefined' && window.innerWidth < 640 ? 240 : 300;
  const previewH = typeof window !== 'undefined' && window.innerWidth < 640 ? 320 : 400;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const left = hovered
    ? Math.max(12, Math.min(vw - previewW - 12, hovered.centerX - previewW / 2))
    : 0;
  const top = hovered
    ? Math.max(12, Math.min(vh - previewH - 12, hovered.centerY - previewH / 2))
    : 0;

  return (
    <div
      className="relative group/strip flex items-center gap-1.5"
      onMouseLeave={() => setHovered(null)}
    >
      <button
        type="button"
        onClick={() => scrollBy(-1)}
        aria-label="Scroll media left"
        className="shrink-0 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700/80 text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      <div
        ref={scrollRef}
        className="flex-1 flex gap-2 overflow-x-auto py-1 scroll-smooth"
        style={{ scrollbarWidth: 'thin' }}
      >
        {media.map((m) => {
          const isHovered = hovered?.item.id === m.id;
          const isVideo = m.mediaType === 'video';

          return (
            <Link
              key={m.id}
              href={`/albums/${albumId}`}
              target="_blank"
              onMouseEnter={(e) => handleEnter(m, e.currentTarget)}
              onMouseLeave={() => setHovered((cur) => (cur?.item.id === m.id ? null : cur))}
              onContextMenu={(e) => e.preventDefault()}
              className={`relative w-20 h-24 sm:w-24 sm:h-28 rounded-xl overflow-hidden bg-black border shrink-0 transition-all ${
                isHovered ? 'border-pink-500/80 ring-2 ring-pink-500/30' : 'border-zinc-800 hover:border-pink-500/70'
              }`}
            >
              {isVideo ? (
                m.posterPath ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.posterPath} alt="" className="w-full h-full object-cover" />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/30 pointer-events-none">
                      <Play className="w-4 h-4 fill-white text-white" />
                    </span>
                  </>
                ) : (
                  <>
                    <video
                      src={`${m.filePath}#t=0.5`}
                      preload="metadata"
                      muted
                      playsInline
                      controlsList="nodownload"
                      disablePictureInPicture
                      className="w-full h-full object-cover pointer-events-none"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/30 pointer-events-none">
                      <Play className="w-4 h-4 fill-white text-white" />
                    </span>
                  </>
                )
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={m.posterPath || m.filePath}
                  alt=""
                  className="w-full h-full object-cover"
                />
              )}
            </Link>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => scrollBy(1)}
        aria-label="Scroll media right"
        className="shrink-0 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700/80 text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
      >
        <ChevronRight className="w-4 h-4" />
      </button>

      {/* Expanded floating preview on hover (images show original, videos expand & auto-play) */}
      {hovered && (
        <div
          className="fixed z-50 pointer-events-none rounded-2xl overflow-hidden bg-zinc-950 border border-zinc-700/80 shadow-[0_20px_60px_rgba(0,0,0,0.85)]"
          style={{
            left: `${left}px`,
            top: `${top}px`,
            width: `${previewW}px`,
            height: `${previewH}px`,
          }}
        >
          {/* Blurred backdrop */}
          {hovered.item.mediaType !== 'video' ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={hovered.item.filePath}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-45 scale-110"
            />
          ) : hovered.item.posterPath ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={hovered.item.posterPath}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-35 scale-110"
            />
          ) : null}

          <div className="relative w-full h-full flex items-center justify-center">
            {hovered.item.mediaType === 'video' ? (
              <video
                key={hovered.item.id}
                src={hovered.item.filePath}
                autoPlay
                muted
                loop
                playsInline
                controlsList="nodownload"
                disablePictureInPicture
                className="w-full h-full object-contain"
              />
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={hovered.item.filePath}
                alt=""
                className="w-full h-full object-contain"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

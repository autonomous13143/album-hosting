'use client';

import React, { useState, useRef } from 'react';
import Image from 'next/image';
import { ChevronLeft, ChevronRight, Play, Layers, RotateCcw } from 'lucide-react';

export interface MediaItem {
  id: string;
  mediaType: 'image' | 'video';
  sourceType?: 'upload' | 'embed' | 'external_image';
  filePath: string;
  posterPath?: string | null;
  originalName: string;
  fileSize?: number;
}

interface MediaViewerProps {
  media: MediaItem[];
  title: string;
  compact?: boolean;
}

export default function MediaViewer({ media, title, compact = false }: MediaViewerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [videoEndedId, setVideoEndedId] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  if (!media || media.length === 0) {
    return (
      <div className="w-full aspect-video bg-zinc-900 border border-zinc-800 rounded-2xl flex flex-col items-center justify-center text-zinc-500 text-sm">
        <span>No media asset attached</span>
      </div>
    );
  }

  const currentItem = media[currentIndex] || media[0];
  const hasMultiple = media.length > 1;

  const nextSlide = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentIndex((prev) => (prev + 1) % media.length);
  };

  const prevSlide = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentIndex((prev) => (prev - 1 + media.length) % media.length);
  };

  return (
    <div className={`relative w-full rounded-2xl overflow-hidden bg-zinc-950 border border-zinc-800 group select-none ${
      compact ? 'aspect-[4/3] sm:aspect-video' : 'min-h-[300px] max-h-[700px] flex items-center justify-center'
    }`}>
      {/* Media Element */}
      {currentItem.mediaType === 'image' ? (
        <Image
          src={compact ? (currentItem.posterPath || currentItem.filePath) : currentItem.filePath}
          alt={title}
          fill
          unoptimized
          loading={compact ? 'lazy' : 'eager'}
          className="w-full h-full object-contain max-h-[700px] transition-transform duration-300"
        />
      ) : currentItem.sourceType === 'embed' ? (
        compact && currentItem.posterPath ? (
          <Image
            src={currentItem.posterPath}
            alt={title}
            fill
            unoptimized
            loading="lazy"
            className="w-full h-full object-contain max-h-[700px] transition-transform duration-300"
          />
        ) : (
          <iframe
            key={currentItem.id || currentItem.filePath}
            src={currentItem.filePath}
            title={title}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            className="w-full aspect-video min-h-[300px] max-h-[700px] border-0 bg-black block"
          />
        )
      ) : (
        <div className="relative w-full h-full flex items-center justify-center">
          <video
            ref={videoRef}
            key={currentItem.id || currentItem.filePath}
            src={currentItem.filePath}
            poster={currentItem.posterPath || undefined}
            controls={!compact}
            preload={compact ? 'none' : 'metadata'}
            playsInline
            onEnded={() => setVideoEndedId(currentItem.id)}
            onPlay={() => setVideoEndedId(null)}
            className="w-full h-full object-contain max-h-[700px]"
          />
          {!compact && videoEndedId === currentItem.id && (
            <button
              type="button"
              onClick={() => {
                setVideoEndedId(null);
                if (videoRef.current) {
                  videoRef.current.currentTime = 0;
                  void videoRef.current.play();
                }
              }}
              className="absolute inset-0 m-auto w-fit h-fit flex items-center gap-2 px-4 py-2.5 rounded-full bg-pink-600/95 hover:bg-pink-500 text-white text-xs font-bold shadow-xl backdrop-blur-md transition-all cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Replay Video</span>
            </button>
          )}
        </div>
      )}

      {/* Multi-item Badge indicator */}
      {hasMultiple && (
        <div className="absolute top-3 right-3 bg-zinc-900/90 px-2.5 py-1 rounded-md text-xs font-semibold text-zinc-200 border border-zinc-700/60 flex items-center gap-1.5 shadow-md">
          <Layers className="w-3.5 h-3.5 text-pink-400" />
          <span>
            {currentIndex + 1} / {media.length}
          </span>
        </div>
      )}

      {/* Video Indicator in compact card mode */}
      {compact && currentItem.mediaType === 'video' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 pointer-events-none group-hover:bg-black/10 transition-colors">
          <div className="w-12 h-12 rounded-lg bg-zinc-950/80 border border-zinc-700/60 flex items-center justify-center text-white shadow-xl group-hover:scale-105 transition-transform">
            <Play className="w-5 h-5 ml-0.5 fill-white text-white" />
          </div>
        </div>
      )}

      {/* Navigation Arrows for Albums / Multi-media */}
      {hasMultiple && (
        <>
          <button
            onClick={prevSlide}
            aria-label="Previous item"
            className="absolute left-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg bg-zinc-900/90 border border-zinc-700 text-zinc-100 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-zinc-800 active:scale-95 shadow-md"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            onClick={nextSlide}
            aria-label="Next item"
            className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg bg-zinc-900/90 border border-zinc-700 text-zinc-100 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-zinc-800 active:scale-95 shadow-md"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          {/* Dots Indicator */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-950/80 border border-zinc-800">
            {media.map((_, idx) => (
              <button
                key={idx}
                onClick={(e) => {
                  e.stopPropagation();
                  setCurrentIndex(idx);
                }}
                className={`h-1.5 rounded-sm transition-all ${
                  currentIndex === idx ? 'w-4 bg-violet-500' : 'w-1.5 bg-zinc-600 hover:bg-zinc-400'
                }`}
                aria-label={`Jump to item ${idx + 1}`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

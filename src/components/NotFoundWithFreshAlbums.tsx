'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { FolderArchive, Home, SearchX, ShieldAlert, Sparkles, ArrowRight } from 'lucide-react';
import AlbumCard, { AlbumCardData } from '@/components/AlbumCard';
import type { AlbumUnavailableReason } from '@/lib/album-server';

interface NotFoundWithFreshAlbumsProps {
  reason?: AlbumUnavailableReason;
  customMessage?: string | null;
  freshAlbums?: AlbumCardData[];
}

export default function NotFoundWithFreshAlbums({
  reason = 'not_found',
  customMessage = null,
  freshAlbums = [],
}: NotFoundWithFreshAlbumsProps) {
  const [fetchedAlbums, setFetchedAlbums] = useState<AlbumCardData[]>([]);
  const albums = freshAlbums.length > 0 ? freshAlbums : fetchedAlbums;

  useEffect(() => {
    if (freshAlbums.length > 0) return;
    let active = true;
    fetch('/api/albums?limit=12&section=new')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.albums) && data.albums.length > 0) {
          setFetchedAlbums(data.albums);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [freshAlbums]);

  const isCopyrightRemoved = reason === 'copyright_removed';
  const isDeleted = reason === 'deleted';

  const heading = isCopyrightRemoved
    ? 'Album Removed (Copyright / DMCA)'
    : isDeleted
      ? 'Album Deleted or Unavailable'
      : 'Page Not Found';

  const description =
    customMessage ||
    (isCopyrightRemoved
      ? 'This album was removed due to a copyright / DMCA takedown request and is no longer available.'
      : isDeleted
        ? 'This album has been deleted, expired, or is no longer available.'
        : 'This link is broken or the page no longer exists.');

  return (
    <div className="min-h-screen bg-[#08090d] text-white">
      <main className="max-w-7xl mx-auto px-3.5 sm:px-6 pt-8 pb-24 sm:pb-12 space-y-8">
        {/* Compact Top 404 / Takedown Status Card */}
        <section className="max-w-2xl mx-auto rounded-3xl bg-[#121216] border border-zinc-800/90 p-6 sm:p-7 text-center shadow-2xl space-y-4">
          <div
            className={`mx-auto w-13 h-13 rounded-2xl flex items-center justify-center border shadow-lg ${
              isCopyrightRemoved
                ? 'bg-amber-500/15 border-amber-500/35 text-amber-300 shadow-amber-500/10'
                : 'bg-pink-500/15 border-pink-500/35 text-pink-400 shadow-pink-500/10'
            }`}
          >
            {isCopyrightRemoved ? <ShieldAlert className="w-6 h-6" /> : <SearchX className="w-6 h-6" />}
          </div>

          <div className="space-y-1.5">
            <span
              className={`inline-block px-2.5 py-0.5 rounded-full border text-[10px] font-mono font-bold uppercase tracking-widest ${
                isCopyrightRemoved
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  : 'bg-pink-500/10 border-pink-500/30 text-pink-400'
              }`}
            >
              Error 404
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">{heading}</h1>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-lg mx-auto">
              {description}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Link
              href="/albums"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold transition-all active:scale-95"
            >
              <FolderArchive className="w-3.5 h-3.5" />
              <span>Browse Albums</span>
            </Link>
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold transition-all active:scale-95"
            >
              <Home className="w-3.5 h-3.5 text-zinc-400" />
              <span>Home</span>
            </Link>
          </div>
        </section>

        {/* Bottom Freshly Uploaded Albums Discovery Grid */}
        {albums.length > 0 && (
          <section className="space-y-3.5 pt-2 border-t border-zinc-800/70">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-pink-400" />
                <h2 className="text-sm sm:text-base font-black tracking-tight text-white">
                  Freshly Uploaded Albums
                </h2>
              </div>
              <Link
                href="/albums"
                className="inline-flex items-center gap-1 text-xs font-bold text-pink-400 hover:text-pink-300 transition-colors"
              >
                <span>View All</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {albums.map((album) => (
                <AlbumCard key={album.id} album={album} />
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

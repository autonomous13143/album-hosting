'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import AlbumCard, { AlbumCardData } from '@/components/AlbumCard';
import { Calendar, ArrowLeft, RefreshCw, Eye, EyeOff } from 'lucide-react';

export default function BestMonthPage() {
  const [albums, setAlbums] = useState<AlbumCardData[]>([]);
  const [daysRange, setDaysRange] = useState<30 | 60>(30);
  const [loading, setLoading] = useState(true);
  const [discreetMode, setDiscreetMode] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem('albumhosting_discreet_mode');
    if (saved !== null) {
      queueMicrotask(() => setDiscreetMode(saved === 'true'));
    }
  }, []);

  const toggleDiscreetMode = () => {
    setDiscreetMode((prev) => {
      const next = !prev;
      localStorage.setItem('albumhosting_discreet_mode', String(next));
      return next;
    });
  };

  const fetchBestMonth = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/albums?section=best_month&limit=32`);
      const data = await res.json();
      setAlbums(data.albums || []);
    } catch (err) {
      console.error('Failed to load best of month albums:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const res = await fetch(`/api/albums?section=best_month&limit=32`);
        const data = await res.json();
        if (!ignore) {
          setAlbums(data.albums || []);
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load best of month albums:', err);
        if (!ignore) setLoading(false);
      }
    }
    load();
    return () => {
      ignore = true;
    };
  }, [daysRange]);

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-zinc-800">
        <div>
          <Link
            href="/albums"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-violet-400 font-semibold mb-2 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Albums Explorer</span>
          </Link>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
              <Calendar className="w-4 h-4 text-amber-400" />
            </div>
            <h1 className="text-2xl font-black text-white">Best of the Month</h1>
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Sustained top hits from the past 1 to 2 months max.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Days selector */}
          <div className="flex items-center bg-zinc-900 rounded-xl p-1 border border-zinc-800">
            <button
              onClick={() => setDaysRange(30)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                daysRange === 30 ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Past 30 Days
            </button>
            <button
              onClick={() => setDaysRange(60)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                daysRange === 60 ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Past 60 Days Max
            </button>
          </div>

          <button
            onClick={toggleDiscreetMode}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
              discreetMode
                ? 'bg-violet-500/20 text-violet-300 border-violet-500/40'
                : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            {discreetMode ? <EyeOff className="w-3.5 h-3.5 text-violet-400" /> : <Eye className="w-3.5 h-3.5" />}
            <span>Discreet</span>
          </button>

          <button
            onClick={fetchBestMonth}
            className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3 sm:gap-4">
          {[...Array(16)].map((_, i) => (
            <div key={i} className="aspect-[4/3] rounded-2xl bg-zinc-900/50 animate-pulse border border-zinc-800/40" />
          ))}
        </div>
      ) : albums.length === 0 ? (
        <div className="py-16 text-center border border-dashed border-zinc-800 rounded-3xl text-zinc-500 text-xs">
          No monthly leaderboard content found yet.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3 sm:gap-4">
          {albums.map((album) => (
            <AlbumCard key={album.id} album={album} discreetMode={discreetMode} />
          ))}
        </div>
      )}
    </div>
  );
}

'use client';

import React, { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AlbumCard, { AlbumCardData } from '@/components/AlbumCard';
import {
  Flame,
  Clock,
  TrendingUp,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  User,
  CheckCircle2,
  X,
} from 'lucide-react';

interface MatchingUser {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
  isModHighlighted: number;
  bio: string | null;
}

function AlbumsPageContent() {
  const searchParams = useSearchParams();
  const searchQuery = searchParams.get('q') || '';
  const sortParam = searchParams.get('sort');
  const typeParam = searchParams.get('type');
  const activeType =
    typeParam === 'pics_only' || typeParam === 'vids_only' || typeParam === 'combined'
      ? typeParam
      : 'all';

  const [top24h, setTop24h] = useState<AlbumCardData[]>([]);
  const [topWeek, setTopWeek] = useState<AlbumCardData[]>([]);
  const [newLeaks, setNewLeaks] = useState<AlbumCardData[]>([]);
  const [searchResults, setSearchResults] = useState<AlbumCardData[]>([]);
  const [matchingUsers, setMatchingUsers] = useState<MatchingUser[]>([]);
  const isSearching = Boolean(searchQuery.trim());

  const [discreetMode, setDiscreetMode] = useState(false);
  const [loading, setLoading] = useState(true);

  // Pagination states for Newly Uploaded Leaks (18 items = 3 rows of 6 on PC)
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Horizontal scroll container references
  const row24hRef = useRef<HTMLDivElement>(null);
  const rowWeekRef = useRef<HTMLDivElement>(null);
  const newSectionRef = useRef<HTMLElement>(null);

  // Reset page when search or type changes
  useEffect(() => {
    queueMicrotask(() => setCurrentPage(1));
  }, [typeParam, searchQuery]);

  // Initialize discreet mode from localStorage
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

  const scrollRow = (ref: React.RefObject<HTMLDivElement | null>, direction: 'left' | 'right') => {
    if (ref.current) {
      const scrollAmount = ref.current.clientWidth * 0.8;
      ref.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: 'smooth',
      });
    }
  };

  useEffect(() => {
    let ignore = false;
    async function loadData() {
      try {
        setLoading(true);
        const tParam = activeType !== 'all' ? `&type=${activeType}` : '';
        const qTrim = searchQuery.trim();
        const qParam = qTrim ? `&q=${encodeURIComponent(qTrim)}` : '';

        if (qTrim) {
          // Search mode: 2 parallel fetches (matching results newest-first + newly added albums below)
          const [resSearch, resNew] = await Promise.all([
            fetch(`/api/albums?section=new&limit=18&page=${currentPage}${tParam}${qParam}`),
            fetch(`/api/albums?section=new&limit=12&page=1${tParam}`),
          ]);
          const [dataSearch, dataNew] = await Promise.all([resSearch.json(), resNew.json()]);
          if (!ignore) {
            setSearchResults(dataSearch.albums || []);
            setMatchingUsers(dataSearch.matchingUsers || []);
            setNewLeaks(dataNew.albums || []);
            setTotalPages(dataSearch.pagination?.totalPages || 1);
            setLoading(false);
          }
          return;
        }

        // Discovery mode: Top 24h, Top Week, Newly Uploaded
        const [res24h, resWeek, resNew] = await Promise.all([
          fetch(`/api/albums?section=top_24h&limit=8${tParam}`),
          fetch(`/api/albums?section=top_week&limit=8${tParam}`),
          fetch(`/api/albums?section=new&limit=12&page=${currentPage}${tParam}`),
        ]);

        const [data24h, dataWeek, dataNew] = await Promise.all([
          res24h.json(),
          resWeek.json(),
          resNew.json(),
        ]);

        if (!ignore) {
          setTop24h(data24h.albums || []);
          setTopWeek(dataWeek.albums || []);
          setNewLeaks(dataNew.albums || []);
          setSearchResults([]);
          setMatchingUsers([]);
          if (dataNew.pagination) {
            setTotalPages(dataNew.pagination.totalPages || 1);
          }
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load albums feed:', err);
        if (!ignore) setLoading(false);
      }
    }
    loadData();
    return () => {
      ignore = true;
    };
  }, [activeType, searchQuery, currentPage, sortParam]);

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages && newPage !== currentPage) {
      setCurrentPage(newPage);
      if (newSectionRef.current) {
        newSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  // Helper for generating pagination page numbers (1, 2 ... n-1, n)
  const renderPaginationButtons = () => {
    const pages: (number | string)[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentPage > 3) pages.push('...');
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      for (let i = start; i <= end; i++) {
        if (!pages.includes(i)) pages.push(i);
      }
      if (currentPage < totalPages - 2) pages.push('...');
      if (!pages.includes(totalPages)) pages.push(totalPages);
    }

    return (
      <div className="flex items-center justify-center gap-1.5 pt-6 pb-2">
        <button
          onClick={() => handlePageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-zinc-900 border border-zinc-800 text-xs font-bold text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          Previous
        </button>

        {pages.map((p, idx) =>
          typeof p === 'number' ? (
            <button
              key={idx}
              onClick={() => handlePageChange(p)}
              className={`min-w-9 h-8 px-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
                currentPage === p
                  ? 'bg-violet-600 text-white border border-violet-500/40'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-white hover:text-violet-300 border border-zinc-800'
              }`}
            >
              {p}
            </button>
          ) : (
            <span key={idx} className="px-1 text-xs text-white/50 font-bold">
              ...
            </span>
          )
        )}

        <button
          onClick={() => handlePageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-zinc-900 border border-zinc-800 text-xs font-bold text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          Next
        </button>
      </div>
    );
  };

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-7 text-white">
      {/* Search Query Status Banner & Matching Creators */}
      {searchQuery && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-4 py-2.5 bg-zinc-900/80 border border-zinc-800 rounded-xl text-xs">
            <div className="flex items-center gap-2">
              <span className="text-zinc-400">Search results for:</span>
              <span className="text-white font-bold">&quot;{searchQuery}&quot;</span>
              {typeParam && (
                <span className="px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 font-semibold uppercase text-[10px]">
                  {typeParam === 'pics_only' ? 'Photos Only' : typeParam === 'vids_only' ? 'Videos Only' : typeParam}
                </span>
              )}
            </div>
            <Link
              href="/albums"
              className="flex items-center gap-1 text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </Link>
          </div>

          {matchingUsers.length > 0 && (
            <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-2xl space-y-2">
              <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5 px-1">
                <User className="w-3.5 h-3.5 text-violet-400" />
                <span>Matching Creators ({matchingUsers.length})</span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                {matchingUsers.map((u) => (
                  <Link
                    key={u.id}
                    href={`/users/${encodeURIComponent(u.username)}`}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-zinc-900/90 hover:bg-zinc-850 border border-zinc-800 hover:border-violet-500/40 transition-all shrink-0 cursor-pointer"
                  >
                    <div className="w-7 h-7 rounded-lg bg-violet-600/20 border border-violet-500/30 text-violet-300 flex items-center justify-center text-xs font-black">
                      {u.username[0]?.toUpperCase() || 'U'}
                    </div>
                    <div className="flex flex-col text-left">
                      <span className="text-xs font-bold text-white flex items-center gap-1">
                        @{u.username}
                        {u.isModHighlighted === 1 && (
                          <CheckCircle2 className="w-3 h-3 text-sky-400 fill-sky-400/20" />
                        )}
                      </span>
                      {u.displayName && (
                        <span className="text-[10px] text-zinc-400 max-w-[120px] truncate">
                          {u.displayName}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Section 1 in Search Mode: Matching Albums (Recently uploaded on top) */}
          <section className="space-y-3 pt-1">
            {loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-4">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className="aspect-[3/4] rounded-2xl bg-zinc-900/50 animate-pulse border border-zinc-800/40" />
                ))}
              </div>
            ) : searchResults.length === 0 ? (
              <div className="py-10 text-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 text-zinc-400 text-xs space-y-1">
                <p className="font-bold text-white text-sm">No results found</p>
                <p>No albums matched &ldquo;{searchQuery}&rdquo;. Browse newly added albums below.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-4">
                {searchResults.map((album) => (
                  <AlbumCard key={album.id} album={album} discreetMode={discreetMode} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ROW 1 & 2: TOP CONTENT (Hidden in Search Mode)                            */}
      {/* ========================================================================= */}
      {!isSearching && (
      <>
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-pink-500/10 border border-pink-500/30 flex items-center justify-center shrink-0">
              <Flame className="w-4 h-4 text-pink-500" />
            </div>
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              Viral Content in 24 Hours
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={toggleDiscreetMode}
              className={`px-2.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                discreetMode
                  ? 'bg-pink-500/15 text-pink-300 border-pink-500/40'
                  : 'bg-[#121216] text-zinc-400 border-zinc-800 hover:text-zinc-200'
              }`}
              title="Blur thumbnails until hovered"
            >
              {discreetMode ? (
                <>
                  <EyeOff className="w-3.5 h-3.5 text-pink-400" />
                  <span className="hidden sm:inline">Discreet: ON</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5 text-zinc-400" />
                  <span className="hidden sm:inline">Discreet: OFF</span>
                </>
              )}
            </button>

            {/* Smooth Horizontal Scroll Navigation Arrows */}
            <div className="flex items-center gap-1 pl-1 border-l border-zinc-800">
              <button
                onClick={() => scrollRow(row24hRef, 'left')}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors cursor-pointer"
                title="Scroll left"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => scrollRow(row24hRef, 'right')}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors cursor-pointer"
                title="Scroll right"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="flex gap-3 sm:gap-4 overflow-hidden">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="w-[calc(50%-6px)] sm:w-[calc(33.333%-11px)] md:w-[calc(25%-12px)] lg:w-[calc(16.666%-14px)] shrink-0 aspect-[4/3] rounded-lg bg-zinc-900/50 animate-pulse border border-zinc-800/40"
              />
            ))}
          </div>
        ) : top24h.length === 0 ? (
          <div className="py-8 text-center rounded-lg border border-dashed border-zinc-800 bg-zinc-900/20 text-zinc-500 text-xs">
            No viral leaks posted in the last 24 hours. Be the first to upload!
          </div>
        ) : (
          <div
            ref={row24hRef}
            className="flex gap-3 sm:gap-4 overflow-x-auto scroll-smooth pb-1 pt-0.5 scrollbar-none"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {top24h.map((album) => (
              <div
                key={album.id}
                className="w-[calc(50%-6px)] sm:w-[calc(33.333%-11px)] md:w-[calc(25%-12px)] lg:w-[calc(16.666%-14px)] shrink-0"
              >
                <AlbumCard album={album} discreetMode={discreetMode} />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ========================================================================= */}
      {/* ROW 2: TOP CONTENT IN WEEK - 6 on PC + Horizontal Scroll                  */}
      {/* ========================================================================= */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-violet-500/10 border border-violet-500/30 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4 text-violet-400" />
            </div>
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              Weekly Best
            </h2>
          </div>

          {/* Smooth Horizontal Scroll Navigation Arrows */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => scrollRow(rowWeekRef, 'left')}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors cursor-pointer"
              title="Scroll left"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => scrollRow(rowWeekRef, 'right')}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors cursor-pointer"
              title="Scroll right"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex gap-3 sm:gap-4 overflow-hidden">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="w-[calc(50%-6px)] sm:w-[calc(33.333%-11px)] md:w-[calc(25%-12px)] lg:w-[calc(16.666%-14px)] shrink-0 aspect-[4/3] rounded-lg bg-zinc-900/50 animate-pulse border border-zinc-800/40"
              />
            ))}
          </div>
        ) : topWeek.length === 0 ? (
          <div className="py-8 text-center rounded-lg border border-dashed border-zinc-800 bg-zinc-900/20 text-zinc-500 text-xs">
            No top performing albums for the past week.
          </div>
        ) : (
          <div
            ref={rowWeekRef}
            className="flex gap-3 sm:gap-4 overflow-x-auto scroll-smooth pb-1 pt-0.5 scrollbar-none"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {topWeek.map((album) => (
              <div
                key={album.id}
                className="w-[calc(50%-6px)] sm:w-[calc(33.333%-11px)] md:w-[calc(25%-12px)] lg:w-[calc(16.666%-14px)] shrink-0"
              >
                <AlbumCard album={album} discreetMode={discreetMode} />
              </div>
            ))}
          </div>
        )}
      </section>
      </>
      )}

      {/* ========================================================================= */}
      {/* ROW 3: NEWLY UPLOADED LEAKS - 6 on PC + Numbered Pagination (1, 2... n)   */}
      {/* ========================================================================= */}
      <section ref={newSectionRef} className="space-y-4 pt-2">
        <div className="flex items-center justify-between pb-2 border-b border-zinc-850">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
              <Clock className="w-4 h-4 text-emerald-400" />
            </div>
            <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <span>Newly Uploaded Leaks</span>
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-400 text-[10px] font-black uppercase">
                Fresh
              </span>
            </h2>
          </div>

          <div className="text-xs text-zinc-400 font-medium">
            Page <span className="text-violet-400 font-bold">{currentPage}</span> of {totalPages}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
              <div key={n} className="aspect-[4/3] rounded-lg bg-zinc-900/50 animate-pulse border border-zinc-800/40" />
            ))}
          </div>
        ) : newLeaks.length === 0 ? (
          <div className="py-12 text-center rounded-lg border border-dashed border-zinc-800 bg-zinc-900/20 text-zinc-400 text-xs">
            No new uploads found for this page.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {newLeaks.map((album) => (
              <AlbumCard key={album.id} album={album} discreetMode={discreetMode} />
            ))}
          </div>
        )}

        {/* Numbered Pagination: 1, 2 ... n-1, n */}
        {!loading && totalPages > 1 && renderPaginationButtons()}
      </section>
    </div>
  );
}

export default function AlbumsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
          <div className="h-10 w-48 rounded-xl bg-zinc-900 animate-pulse" />
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="aspect-[4/3] rounded-lg bg-zinc-900/50 animate-pulse border border-zinc-800/40" />
            ))}
          </div>
        </div>
      }
    >
      <AlbumsPageContent />
    </React.Suspense>
  );
}

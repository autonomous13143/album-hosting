'use client';

import React, { useEffect, useState, useRef } from 'react';
import {
  clearRecentlyViewed,
  getRecentlyViewed,
  type RecentlyViewedAlbum,
} from '@/lib/recently-viewed';
import { buildAlbumPath } from '@/lib/seo';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import AlbumCard, { AlbumCardData } from '@/components/AlbumCard';
import AdSlot from '@/components/AdSlot';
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

function AlbumsPageContent({
  initialTop24h = [],
  initialTopWeek = [],
  initialNewAlbums = [],
  initialTotalPages = 1,
}: {
  initialTop24h?: AlbumCardData[];
  initialTopWeek?: AlbumCardData[];
  initialNewAlbums?: AlbumCardData[];
  initialTotalPages?: number;
}) {
  const searchParams = useSearchParams();
  const searchQuery = searchParams.get('q') || '';
  const sortParam = searchParams.get('sort');

  const [top24h, setTop24h] = useState<AlbumCardData[]>(initialTop24h);
  const [topWeek, setTopWeek] = useState<AlbumCardData[]>(initialTopWeek);
  const [newLeaks, setNewLeaks] = useState<AlbumCardData[]>(initialNewAlbums);
  const [searchResults, setSearchResults] = useState<AlbumCardData[]>([]);
  const [matchingUsers, setMatchingUsers] = useState<MatchingUser[]>([]);
  const isSearching = Boolean(searchQuery.trim());

  const [discreetMode, setDiscreetMode] = useState(false);
  const [recentAlbums, setRecentAlbums] = useState<RecentlyViewedAlbum[]>([]);

  useEffect(() => {
    queueMicrotask(() => setRecentAlbums(getRecentlyViewed()));
  }, []);
  const [loading, setLoading] = useState(initialNewAlbums.length === 0);
  const [isMobileViewport, setIsMobileViewport] = useState(false);

  // Pagination states: Page 1 = 4x6 (24) desktop / 5x2 (10) mobile; Page 2+ = 8x6 (48) desktop / 9x2 (18) mobile
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(initialTotalPages);
  const [pageJumpInput, setPageJumpInput] = useState('');
  const hasSsrInitialData = useRef(initialNewAlbums.length > 0);
  const didSkipInitialFetch = useRef(false);

  // Horizontal scroll container references
  const row24hRef = useRef<HTMLDivElement>(null);
  const rowWeekRef = useRef<HTMLDivElement>(null);
  const newSectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const syncViewport = () => setIsMobileViewport(mq.matches);
    syncViewport();
    mq.addEventListener('change', syncViewport);
    return () => mq.removeEventListener('change', syncViewport);
  }, []);

  // Reset page when search changes
  useEffect(() => {
    queueMicrotask(() => setCurrentPage(1));
  }, [searchQuery]);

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
    // Skip redundant client fetch on initial desktop Page-1 render when SSR already hydrated all 3 sections
    if (
      !didSkipInitialFetch.current &&
      hasSsrInitialData.current &&
      currentPage === 1 &&
      !searchQuery.trim() &&
      !sortParam &&
      !isMobileViewport
    ) {
      didSkipInitialFetch.current = true;
      return;
    }
    didSkipInitialFetch.current = true;

    let ignore = false;
    async function loadData() {
      try {
        setLoading(true);
        const qTrim = searchQuery.trim();
        const qParam = qTrim ? `&q=${encodeURIComponent(qTrim)}` : '';

        const page1Limit = isMobileViewport ? 10 : 24;
        const pageNextLimit = isMobileViewport ? 18 : 48;

        if (qTrim) {
          // Search mode: 2 parallel fetches (matching results newest-first + newly added albums below)
          const [resSearch, resNew] = await Promise.all([
            fetch(`/api/albums?section=new&limit=${pageNextLimit}&page=${currentPage}${qParam}`),
            fetch(`/api/albums?section=new&limit=${page1Limit}&page=1`),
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

        if (currentPage > 1) {
          // Page 2+: ONLY Newly Uploaded (8x6 = 48 desktop, 9x2 = 18 mobile)
          const resNew = await fetch(
            `/api/albums?section=new&limit=${pageNextLimit}&firstPageLimit=${page1Limit}&page=${currentPage}`
          );
          const dataNew = await resNew.json();
          if (!ignore) {
            setTop24h([]);
            setTopWeek([]);
            setNewLeaks(dataNew.albums || []);
            setSearchResults([]);
            setMatchingUsers([]);
            if (dataNew.pagination) {
              setTotalPages(dataNew.pagination.totalPages || 1);
            }
            setLoading(false);
          }
          return;
        }

        // Page 1 Discovery mode: Viral (24h), Weekly, and Newly Uploaded
        const [res24h, resWeek, resNew] = await Promise.all([
          fetch('/api/albums?section=top_24h&limit=8'),
          fetch('/api/albums?section=top_week&limit=8'),
          fetch(`/api/albums?section=new&limit=${page1Limit}&nextPageLimit=${pageNextLimit}&page=1`),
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
  }, [searchQuery, currentPage, sortParam, isMobileViewport]);

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages && newPage !== currentPage) {
      setCurrentPage(newPage);
      if (newSectionRef.current) {
        newSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const handlePageJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseInt(pageJumpInput.trim(), 10);
    if (!Number.isFinite(target)) return;
    const clamped = Math.min(Math.max(1, target), totalPages);
    setPageJumpInput('');
    handlePageChange(clamped);
  };

  // Pagination: backward arrow + 1, 2 ... last (no forward arrow) + direct page jump search
  const renderPaginationButtons = () => {
    const pages: (number | string)[] = [];
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1, 2);
      if (currentPage > 3) pages.push('...');
      if (currentPage > 2 && currentPage < totalPages) {
        pages.push(currentPage);
      }
      if (currentPage < totalPages - 1) pages.push('...');
      if (!pages.includes(totalPages)) pages.push(totalPages);
    }

    return (
      <div className="flex flex-wrap items-center justify-center gap-2 pt-5 pb-2">
        <button
          type="button"
          onClick={() => handlePageChange(currentPage - 1)}
          disabled={currentPage === 1}
          aria-label="Previous page"
          className="h-8 px-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-zinc-900 border border-zinc-800 text-xs font-bold text-white inline-flex items-center gap-1 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="hidden sm:inline">Back</span>
        </button>

        <div className="flex items-center gap-1.5">
          {pages.map((p, idx) =>
            typeof p === 'number' ? (
              <button
                type="button"
                key={idx}
                onClick={() => handlePageChange(p)}
                className={`min-w-9 h-8 px-2.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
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
        </div>

        <form onSubmit={handlePageJumpSubmit} className="flex items-center gap-1 pl-1 border-l border-zinc-800">
          <input
            type="number"
            min={1}
            max={totalPages}
            value={pageJumpInput}
            onChange={(e) => setPageJumpInput(e.target.value)}
            placeholder="Page #"
            aria-label="Jump to page number"
            className="w-20 h-8 px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 focus:border-pink-500 text-xs text-white placeholder:text-zinc-500 outline-none"
          />
          <button
            type="submit"
            className="h-8 px-2.5 rounded-lg bg-pink-600 hover:bg-pink-500 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Go
          </button>
        </form>
      </div>
    );
  };

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-7 text-white">
      {/* Ad Slot 1: Discovery Top Banner */}
      <AdSlot slotId="home-top-banner" variant="banner" label="Discovery Header Banner (728×90)" />

      {/* Search Query Status Banner & Matching Creators */}
      {searchQuery && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-4 py-2.5 bg-zinc-900/80 border border-zinc-800 rounded-xl text-xs">
            <div className="flex items-center gap-2">
              <span className="text-zinc-400">Search results for:</span>
              <span className="text-white font-bold">&quot;{searchQuery}&quot;</span>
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
      {/* ROW 1 & 2: TOP CONTENT (Page 1 only, hidden in Search Mode & Page 2+)     */}
      {/* ========================================================================= */}
      {!isSearching && currentPage === 1 && (
      <>
      {recentAlbums.length > 0 && (
        <section className="space-y-2 pb-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-zinc-300">
              Recently Viewed
            </h2>
            <button
              type="button"
              onClick={() => {
                clearRecentlyViewed();
                setRecentAlbums([]);
              }}
              className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              Clear
            </button>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-none" style={{ scrollbarWidth: 'none' }}>
            {recentAlbums.slice(0, 12).map((r) => (
              <Link
                key={r.id}
                href={buildAlbumPath({ id: r.id, slug: r.slug })}
                className="glass-hover shrink-0 w-40 rounded-xl bg-[#121216] border border-zinc-800/80 p-1.5 flex items-center gap-2 group"
              >
                {r.coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={r.coverUrl}
                    alt={r.title}
                    loading="lazy"
                    className="w-10 h-12 rounded-lg object-cover shrink-0 border border-white/10"
                  />
                ) : (
                  <div className="w-10 h-12 rounded-lg bg-zinc-900 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold text-white truncate group-hover:text-violet-200 transition-colors">
                    {r.title}
                  </p>
                  <p className="text-[10px] text-zinc-500 truncate">
                    {r.mediaCount} items
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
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
                className="w-[calc(50%-6px)] sm:w-[calc(33.333%-11px)] md:w-[calc(25%-12px)] lg:w-[calc(16.666%-14px)] shrink-0 aspect-[3/4] rounded-2xl skeleton-shimmer border border-zinc-800/40"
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
                className="w-[calc(50%-6px)] sm:w-[calc(33.333%-11px)] md:w-[calc(25%-12px)] lg:w-[calc(16.666%-14px)] shrink-0 aspect-[3/4] rounded-2xl skeleton-shimmer border border-zinc-800/40"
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
              <div key={n} className="aspect-[3/4] rounded-2xl skeleton-shimmer border border-zinc-800/40" />
            ))}
          </div>
        ) : newLeaks.length === 0 ? (
          <div className="py-12 text-center rounded-lg border border-dashed border-zinc-800 bg-zinc-900/20 text-zinc-400 text-xs">
            No new uploads found for this page.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {(isMobileViewport && currentPage === 1 && !isSearching ? newLeaks.slice(0, 10) : newLeaks).map((album) => (
              <AlbumCard key={album.id} album={album} discreetMode={discreetMode} />
            ))}
          </div>
        )}

        {/* Numbered Pagination: 1, 2 ... n-1, n */}
        {!loading && totalPages > 1 && renderPaginationButtons()}
      </section>

      {/* Ad Slot 3: Discovery Bottom Banner */}
      <AdSlot slotId="home-bottom-banner" variant="banner" label="Discovery Footer Banner (728×90)" />
    </div>
  );
}

export default function AlbumsExplorerClient({
  initialTop24h = [],
  initialTopWeek = [],
  initialNewAlbums = [],
  initialTotalPages = 1,
}: {
  initialTop24h?: AlbumCardData[];
  initialTopWeek?: AlbumCardData[];
  initialNewAlbums?: AlbumCardData[];
  initialTotalPages?: number;
}) {
  return (
    <React.Suspense
      fallback={
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
          <div className="h-10 w-48 rounded-xl bg-zinc-900 animate-pulse" />
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="aspect-[3/4] rounded-2xl skeleton-shimmer border border-zinc-800/40" />
            ))}
          </div>
        </div>
      }
    >
      <AlbumsPageContent
        initialTop24h={initialTop24h}
        initialTopWeek={initialTopWeek}
        initialNewAlbums={initialNewAlbums}
        initialTotalPages={initialTotalPages}
      />
    </React.Suspense>
  );
}

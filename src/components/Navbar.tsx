'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, usePathname } from 'next/navigation';
import {
  UploadCloud,
  FolderArchive,
  Shuffle,
  Film,
  Search,
  ScanSearch,
  ShieldCheck,
  ShieldAlert,
  User,
  X,
  Sun,
  Moon,
  Eye,
  Sparkles,
} from 'lucide-react';
import { fetchJsonCached, invalidateClientCache } from '@/lib/client-cache';

interface AuthUser {
  id: string;
  username: string;
  email: string;
  avatarUrl?: string | null;
  role: 'anonymous' | 'user' | 'moderator' | 'admin';
  isModHighlighted?: boolean;
}

export default function Navbar() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [siteActive, setSiteActive] = useState(1);
  const [showBottomBar, setShowBottomBar] = useState(true);
  const [theme, setTheme] = useState<'dark' | 'light' | 'midnight'>('dark');
  const [mounted, setMounted] = useState(false);

  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    queueMicrotask(() => {
      setMounted(true);
      setShowBottomBar(true);
    });
  }, [pathname]);

  useEffect(() => {
    queueMicrotask(() => {
      if (typeof document !== 'undefined') {
        const cl = document.documentElement.classList;
        if (cl.contains('light')) setTheme('light');
        else if (cl.contains('midnight')) setTheme('midnight');
        else setTheme('dark');
      }
    });
  }, []);

  const toggleTheme = () => {
    if (typeof document === 'undefined') return;
    const order: Array<'dark' | 'light' | 'midnight'> = ['dark', 'light', 'midnight'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    document.documentElement.classList.remove('dark', 'light', 'midnight');
    document.documentElement.classList.add(next);
    localStorage.setItem('theme', next);
    setTheme(next);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push(`/albums?q=${encodeURIComponent(searchQuery.trim())}`);
      setSearchOpen(false);
      setMobileSearchOpen(false);
    }
  };

  const handleOpenRandom = async () => {
    try {
      const res = await fetch('/api/albums/random');
      const data = await res.json();
      if (res.ok && data.id) {
        router.push(`/albums/${data.id}`);
      }
    } catch {
      // ignore network error
    }
  };

  useEffect(() => {
    const syncAuth = (bypassCache = false) => {
      if (bypassCache) invalidateClientCache('/api/auth/me');
      fetchJsonCached<{ user: AuthUser | null }>('/api/auth/me', bypassCache ? 0 : 8_000)
        .then((data) => {
          setCurrentUser(data.user);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    };
    syncAuth(false);
    const onAuthChanged = () => syncAuth(true);
    window.addEventListener('auth-state-changed', onAuthChanged);
    return () => window.removeEventListener('auth-state-changed', onAuthChanged);
  }, [pathname]);

  // Floating mobile taskbar auto-hide on scroll down, auto-show on scroll up
  useEffect(() => {
    let lastY = typeof window !== 'undefined' ? window.scrollY : 0;
    const handleScroll = () => {
      const currentY = window.scrollY;
      if (currentY > lastY + 15 && currentY > 120) {
        setShowBottomBar(false);
      } else if (currentY < lastY - 5 || currentY <= 120) {
        setShowBottomBar(true);
      }
      lastY = currentY;
    };

    const handleResize = () => {
      setShowBottomBar(true);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  useEffect(() => {
    let sid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('site_presence_id') : null;
    if (!sid) {
      sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('site_presence_id', sid);
    }
    const isAlbumDetail = pathname?.startsWith('/albums/') && pathname.split('/').length === 3;
    const syncPresence = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const req = isAlbumDetail
        ? fetch('/api/presence')
        : fetch('/api/presence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: sid, albumId: null }),
          });
      req
        .then((r) => r.json())
        .then((d) => {
          if (typeof d.siteActive === 'number') setSiteActive(Math.max(1, d.siteActive));
        })
        .catch(() => {});
    };
    syncPresence();
    const interval = setInterval(syncPresence, 60_000);
    const onVisibility = () => {
      if (!document.hidden) syncPresence();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pathname]);

  const isStaff = currentUser?.role === 'moderator' || currentUser?.role === 'admin';

  if (pathname === '/reels') {
    return null;
  }

  return (
    <>
      <header
        className={`sticky top-0 z-40 backdrop-blur-2xl bg-[#0a0a0d]/70 border-b border-white/10 text-white transition-all duration-300 ease-out shadow-lg shadow-black/20 ${
          showBottomBar ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-3 min-w-0 overflow-hidden">
          {/* Left: Logo & Brand Name */}
          <Link href="/albums" className="flex items-center gap-1.5 sm:gap-2.5 group shrink-0 min-w-0">
            <div className="relative shrink-0">
              <Image
                src="/logo.jpg"
                alt="Album Hosting logo"
                width={36}
                height={36}
                className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl border border-zinc-700/80 object-cover aspect-square"
              />
            </div>

            <div className="flex flex-col min-w-0">
              <span className="font-black text-sm sm:text-xl tracking-tight text-white group-hover:text-pink-300 transition-colors whitespace-nowrap">
                Album<span className="text-[#ec4899]">Hosting</span>
              </span>
            </div>
          </Link>

          {/* Desktop Navigation: Translucent Glass Pill Bar with Sliding Active Indicator */}
          <div className="hidden md:flex items-center gap-2 min-w-0 shrink">
            <nav className="relative flex items-center gap-1 rounded-full bg-white/[0.06] backdrop-blur-2xl border border-white/15 px-1.5 py-1 shadow-[0_8px_32px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.12)]">
              {(pathname === '/upload' || pathname === '/albums' || pathname === '/' || pathname === '/reels') && (
                <span
                  aria-hidden="true"
                  className="taskbar-slide-pill pointer-events-none absolute top-1 bottom-1 left-1.5 rounded-full bg-gradient-to-r from-pink-500/25 via-violet-500/20 to-pink-500/25 border border-white/20 shadow-[0_0_18px_rgba(236,72,153,0.28)]"
                  style={{
                    width: '84px',
                    transform:
                      pathname === '/upload'
                        ? 'translateX(0px)'
                        : pathname === '/reels'
                        ? 'translateX(264px)'
                        : 'translateX(88px)',
                  }}
                />
              )}
              {/* 1. Upload */}
              <Link
                href="/upload"
                className={`relative z-10 glass-hover w-[84px] justify-center flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                  pathname === '/upload'
                    ? 'text-white'
                    : 'text-zinc-300 hover:text-white hover:bg-white/10'
                }`}
                title="Upload Media"
              >
                <UploadCloud className={`w-3.5 h-3.5 ${pathname === '/upload' ? 'text-[#ec4899]' : 'text-zinc-400'}`} />
                <span>Upload</span>
              </Link>

              {/* 2. Albums */}
              <Link
                href="/albums"
                className={`relative z-10 glass-hover w-[84px] justify-center flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                  (pathname === '/albums' || pathname === '/') && mounted
                    ? 'text-white'
                    : 'text-zinc-300 hover:text-white hover:bg-white/10'
                }`}
                title="All Albums"
              >
                <FolderArchive className={`w-3.5 h-3.5 ${(pathname === '/albums' || pathname === '/') && mounted ? 'text-[#ec4899]' : 'text-zinc-400'}`} />
                <span>Albums</span>
              </Link>

              {/* 3. Random */}
              <button
                type="button"
                onClick={handleOpenRandom}
                className="relative z-10 glass-hover w-[84px] justify-center flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
                title="Open Random Album"
              >
                <Shuffle className="w-3.5 h-3.5 text-zinc-400" />
                <span>Random</span>
              </button>

              {/* 4. Reels */}
              <Link
                href="/reels"
                className={`relative z-10 glass-hover w-[84px] justify-center flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                  pathname === '/reels'
                    ? 'text-white'
                    : 'text-zinc-300 hover:text-white hover:bg-white/10'
                }`}
                title="Reels Video Feed"
              >
                <Film className={`w-3.5 h-3.5 ${pathname === '/reels' ? 'text-[#ec4899]' : 'text-zinc-400'}`} />
                <span>Reels</span>
              </Link>

              {/* 5. Search Bar with Visual Image Search Icon */}
              {searchOpen ? (
                <form onSubmit={handleSearchSubmit} className="relative flex items-center mx-1">
                  <input
                    type="text"
                    autoFocus
                    placeholder="Search albums, tags..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-56 lg:w-72 pl-8 pr-14 py-1.5 rounded-full bg-zinc-900 border border-pink-500/60 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-pink-500 transition-all font-medium"
                  />
                  <Search className="w-3.5 h-3.5 text-pink-400 absolute left-2.5 pointer-events-none" />
                  <Link
                    href="/search"
                    onClick={() => setSearchOpen(false)}
                    className="absolute right-7 p-1 rounded-full text-zinc-400 hover:text-pink-400 hover:bg-white/10 transition-colors"
                    title="Search by image"
                    aria-label="Search by image"
                  >
                    <ScanSearch className="w-3.5 h-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    className="absolute right-2 text-white/70 hover:text-white text-xs cursor-pointer"
                    aria-label="Close search"
                  >
                    ✕
                  </button>
                </form>
              ) : (
                <div className="flex items-center rounded-full bg-white/[0.04] border border-white/10 pl-3 pr-1 py-0.5 ml-0.5">
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    className="flex items-center gap-1.5 pr-2.5 py-1 text-xs font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer"
                    title="Search albums and tags"
                  >
                    <Search className="w-3.5 h-3.5 text-zinc-400" />
                    <span className="lg:pr-6">Search...</span>
                  </button>
                  <Link
                    href="/search"
                    className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                      pathname === '/search'
                        ? 'bg-pink-500/20 text-pink-400'
                        : 'text-zinc-400 hover:text-pink-400 hover:bg-white/10'
                    }`}
                    title="Search by image"
                    aria-label="Search by image"
                  >
                    <ScanSearch className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
            </nav>

            {/* Right Circular Action Buttons */}
            <div className="flex items-center gap-2">
              {isStaff && (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#121216] border border-zinc-800 text-[11px] font-bold text-zinc-200"
                  title="Active users on site (Staff only)"
                >
                  <Eye className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{siteActive}</span>
                </span>
              )}

              {/* Mod (Staff only) */}
              {isStaff && (
                <Link
                  href="/moderation"
                  className={`w-9 h-9 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                    pathname.startsWith('/moderation')
                      ? 'bg-pink-500/15 border-pink-500/60 text-pink-400'
                      : 'bg-[#121216] border-zinc-800 text-zinc-400 hover:text-pink-400 hover:border-pink-500/40'
                  }`}
                  title="Moderation Portal"
                >
                  <ShieldCheck className="w-4 h-4" />
                </Link>
              )}

              {/* Admin (Admin only) */}
              {currentUser?.role === 'admin' && (
                <Link
                  href="/admin"
                  className={`w-9 h-9 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                    pathname.startsWith('/admin')
                      ? 'bg-[#ec4899] border-pink-500 text-white'
                      : 'bg-[#121216] border-zinc-800 text-zinc-400 hover:text-pink-400 hover:border-pink-500/40'
                  }`}
                  title="Administrator Console"
                >
                  <ShieldAlert className="w-4 h-4" />
                </Link>
              )}

              {/* 3-Theme Switcher */}
              <button
                type="button"
                onClick={toggleTheme}
                className="w-9 h-9 rounded-full bg-[#121216] border border-zinc-800 flex items-center justify-center text-zinc-400 hover:text-white hover:border-pink-500/40 transition-colors cursor-pointer"
                title={`Theme: ${theme} (click to switch)`}
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" />
                ) : theme === 'light' ? (
                  <Sparkles className="w-4 h-4 text-sky-400" />
                ) : (
                  <Moon className="w-4 h-4 text-violet-400" />
                )}
              </button>

              {/* Profile */}
              <Link
                href="/profile"
                className="relative w-9 h-9 rounded-full cursor-pointer group"
                title={loading ? 'Profile' : currentUser ? `@${currentUser.username}` : 'Profile'}
              >
                <div
                  className={`w-full h-full rounded-full flex items-center justify-center border transition-all overflow-hidden ${
                    pathname === '/profile'
                      ? 'bg-pink-500/15 border-pink-500/60 text-white'
                      : 'bg-[#121216] border-zinc-800 text-zinc-300 group-hover:text-white group-hover:border-pink-500/50'
                  }`}
                >
                  {currentUser?.avatarUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={currentUser.avatarUrl} alt={currentUser.username} className="w-full h-full object-cover" />
                  ) : (
                    <User className="w-4 h-4" />
                  )}
                </div>
                {currentUser && (
                  <span className="absolute -top-0.5 -right-0.5 z-10 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-[#0a0a0d]" />
                )}
              </Link>
            </div>
          </div>

          {/* Mobile Top Right: Live (Staff only), Mod, Admin, Theme, Profile */}
          <div className="flex md:hidden items-center gap-1 shrink-0">
            {isStaff && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#121216] border border-zinc-800 text-[10px] font-bold text-zinc-200 shrink-0 whitespace-nowrap"
                title="Active users on site (Staff only)"
              >
                <Eye className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>{siteActive}</span>
              </span>
            )}
            {isStaff && (
              <Link
                href="/moderation"
                className={`w-7 h-7 aspect-square shrink-0 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  pathname.startsWith('/moderation')
                    ? 'bg-pink-500/15 border-pink-500/60 text-pink-400'
                    : 'bg-[#121216] border-zinc-800 text-zinc-400 hover:text-pink-400 hover:border-pink-500/40'
                }`}
                title="Moderation Portal"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
              </Link>
            )}

            {currentUser?.role === 'admin' && (
              <Link
                href="/admin"
                className={`w-7 h-7 aspect-square shrink-0 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  pathname.startsWith('/admin')
                    ? 'bg-[#ec4899] border-pink-500 text-white'
                    : 'bg-[#121216] border-zinc-800 text-zinc-400 hover:text-pink-400 hover:border-pink-500/40'
                }`}
                title="Administrator Console"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
              </Link>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="glass-hover w-7 h-7 aspect-square shrink-0 rounded-full bg-[#121216] border border-zinc-800 flex items-center justify-center text-white cursor-pointer"
              title={`Theme: ${theme} (click to switch)`}
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : theme === 'light' ? (
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-violet-400" />
              )}
            </button>

            <Link
              href="/profile"
              className="relative w-7 h-7 aspect-square shrink-0 rounded-full cursor-pointer group"
              title={loading ? 'Profile' : currentUser ? `@${currentUser.username}` : 'Profile'}
            >
              <div
                className={`w-full h-full rounded-full flex items-center justify-center border transition-all overflow-hidden ${
                  pathname === '/profile'
                    ? 'bg-pink-500/15 border-pink-500/60 text-white'
                    : 'bg-[#121216] border-zinc-800 text-zinc-300 group-hover:text-white group-hover:border-pink-500/50'
                }`}
              >
                {currentUser?.avatarUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={currentUser.avatarUrl} alt={currentUser.username} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-3.5 h-3.5" />
                )}
              </div>
              {currentUser && (
                <span className="absolute -top-0.5 -right-0.5 z-10 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-[#0a0a0d]" />
              )}
            </Link>
          </div>
        </div>

        {/* Mobile Dropdown Search Input */}
        {mobileSearchOpen && (
          <div className="md:hidden px-4 pb-3 pt-1 border-t border-zinc-800/80 bg-[#0a0a0d]/95 animate-fade-in">
            <form onSubmit={handleSearchSubmit} className="relative flex items-center">
              <input
                type="text"
                autoFocus
                placeholder="Search albums, tags..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-16 py-2.5 rounded-xl bg-[#121216] border border-pink-500/50 text-xs text-white placeholder:text-zinc-500 outline-none focus:ring-1 focus:ring-pink-500 font-medium"
              />
              <Search className="w-4 h-4 text-pink-400 absolute left-3 pointer-events-none" />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-10 text-white/60 hover:text-white text-xs cursor-pointer"
                  aria-label="Clear search"
                >
                  ✕
                </button>
              )}
              <Link
                href="/search"
                onClick={() => setMobileSearchOpen(false)}
                className="absolute right-2.5 p-1 rounded-lg text-zinc-400 hover:text-pink-400 hover:bg-white/10 transition-colors"
                title="Search by image"
                aria-label="Search by image"
              >
                <ScanSearch className="w-4 h-4" />
              </Link>
            </form>
          </div>
        )}
      </header>

      {/* FLOATING MOBILE TASKBAR (Translucent Glass + Sliding Active/Hover + Auto-hide) */}
      <div
        className={`md:hidden fixed bottom-3 left-3 right-3 z-50 transition-all duration-300 ease-out transform ${
          showBottomBar ? 'translate-y-0 opacity-100 pointer-events-auto' : 'translate-y-24 opacity-0 pointer-events-none'
        }`}
      >
        <nav
          aria-label="Mobile Navigation"
          className="relative bg-[#101015]/75 backdrop-blur-2xl border border-white/15 rounded-2xl px-1.5 py-1 grid grid-cols-5 items-center gap-1 shadow-[0_16px_40px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.14)] ring-1 ring-white/10 animate-frost-drop"
        >
          {(() => {
            const mobileActiveIdx = mobileSearchOpen
              ? 4
              : pathname === '/upload'
              ? 2
              : pathname === '/reels'
              ? 3
              : pathname === '/albums' || pathname === '/'
              ? 0
              : -1;
            return mobileActiveIdx >= 0 ? (
              <span
                aria-hidden="true"
                className="taskbar-slide-pill pointer-events-none absolute top-1 bottom-1 left-1.5 rounded-xl bg-gradient-to-r from-pink-500/25 via-violet-500/20 to-pink-500/25 border border-white/25 shadow-[0_0_16px_rgba(236,72,153,0.3)]"
                style={{
                  width: 'calc((100% - 12px) / 5)',
                  transform: `translateX(${mobileActiveIdx * 100}%)`,
                }}
              />
            ) : null;
          })()}
          {/* 1. Albums */}
          <Link
            href="/albums"
            className={`relative z-10 glass-hover flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl font-bold ${
              (pathname === '/albums' || pathname === '/') && !mobileSearchOpen
                ? 'text-pink-300'
                : 'text-zinc-300 hover:text-pink-300 hover:bg-white/10'
            }`}
          >
            <FolderArchive className="w-[15px] h-[15px]" />
            <span className="text-[10px] leading-none font-bold">Albums</span>
          </Link>

          {/* 2. Random */}
          <button
            type="button"
            onClick={handleOpenRandom}
            className="relative z-10 glass-hover flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl text-zinc-300 hover:text-pink-300 hover:bg-white/10 font-bold cursor-pointer"
          >
            <Shuffle className="w-[15px] h-[15px]" />
            <span className="text-[10px] leading-none font-bold">Random</span>
          </button>

          {/* 3. Centered Upload */}
          <Link
            href="/upload"
            className={`relative z-10 glass-hover flex flex-col items-center justify-center gap-0.5 py-1.5 mx-0.5 rounded-xl font-extrabold border shadow-md ${
              pathname === '/upload'
                ? 'bg-pink-500 text-white border-pink-300/60 shadow-pink-950/60 scale-[1.03]'
                : 'bg-[#ec4899]/90 hover:bg-pink-400 text-white border-pink-400/40 shadow-pink-950/50'
            }`}
          >
            <UploadCloud className="w-[15px] h-[15px]" />
            <span className="text-[10px] leading-none font-extrabold">Upload</span>
          </Link>

          {/* 4. Reels */}
          <Link
            href="/reels"
            className={`relative z-10 glass-hover flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl font-bold ${
              pathname === '/reels' && !mobileSearchOpen
                ? 'text-pink-300'
                : 'text-zinc-300 hover:text-pink-300 hover:bg-white/10'
            }`}
          >
            <Film className="w-[15px] h-[15px]" />
            <span className="text-[10px] leading-none font-bold">Reels</span>
          </Link>

          {/* 5. Search */}
          <button
            type="button"
            onClick={() => {
              setMobileSearchOpen((prev) => {
                const next = !prev;
                if (next && typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
                return next;
              });
            }}
            className={`relative z-10 glass-hover flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl font-bold cursor-pointer ${
              mobileSearchOpen
                ? 'text-pink-300'
                : 'text-zinc-300 hover:text-pink-300 hover:bg-white/10'
            }`}
          >
            {mobileSearchOpen ? <X className="w-[15px] h-[15px]" /> : <Search className="w-[15px] h-[15px]" />}
            <span className="text-[10px] leading-none font-bold">Search</span>
          </button>
        </nav>
      </div>
    </>
  );
}

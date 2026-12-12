'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('App error boundary:', error);
  }, [error]);

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16 animate-scale-in">
      <div className="max-w-md w-full rounded-3xl bg-[#121216] border border-zinc-800/90 p-8 text-center shadow-2xl space-y-6 relative overflow-hidden">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-pink-500/10 border border-pink-500/30 flex items-center justify-center text-pink-400">
          <AlertTriangle className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-mono font-bold uppercase tracking-widest text-pink-400">
            Something Went Wrong
          </p>
          <h1 className="text-2xl font-black tracking-tight text-white">
            Unexpected Error
          </h1>
          <p className="text-xs text-zinc-400 leading-relaxed">
            A client or network error interrupted loading this view. You can retry cleanly below.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => reset()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Try Again</span>
          </button>
          <Link
            href="/albums"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold transition-colors"
          >
            <Home className="w-4 h-4 text-zinc-400" />
            <span>Back to Albums</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

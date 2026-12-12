'use client';

import React, { useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { fetchJsonCached } from '@/lib/client-cache';

interface AdSlotProps {
  slotId: string;
  variant?: 'banner' | 'native-card' | 'inline-box';
  label?: string;
  className?: string;
}

/**
 * Fixed-dimension ad container placeholder to prevent layout shift (CLS)
 * and reserve exact ad-network / direct-sponsor placements across pages.
 */
export default function AdSlot({
  slotId,
  variant = 'banner',
  label,
  className = '',
}: AdSlotProps) {
  const [adsEnabled, setAdsEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    fetchJsonCached<{ showAds?: boolean }>('/api/settings', 20_000)
      .then((d) => {
        if (active) setAdsEnabled(Boolean(d.showAds));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!adsEnabled) return null;

  if (variant === 'native-card') {
    return (
      <aside
        data-ad-slot={slotId}
        aria-label="Sponsored advertisement slot"
        className={`flex flex-col rounded-2xl bg-[#121216] border border-dashed border-pink-500/35 overflow-hidden shadow-sm ${className}`}
      >
        <div className="relative w-full aspect-[3/4] bg-gradient-to-br from-zinc-900/90 via-[#14111c] to-black flex flex-col items-center justify-center p-4 text-center gap-2">
          <div className="w-10 h-10 rounded-xl bg-pink-500/15 border border-pink-500/30 flex items-center justify-center text-pink-400">
            <Megaphone className="w-5 h-5" />
          </div>
          <span className="px-2 py-0.5 rounded-full bg-pink-500/15 border border-pink-500/30 text-[10px] font-black uppercase tracking-wider text-pink-300">
            Ad / Sponsor Slot
          </span>
          <p className="text-[11px] font-semibold text-zinc-200">
            {label || 'Native Grid Ad (3:4)'}
          </p>
          <span className="text-[10px] font-mono text-zinc-500">{slotId}</span>
        </div>
        <div className="p-2.5 sm:p-3 flex flex-col gap-1 bg-[#121216] border-t border-zinc-800/70">
          <span className="text-xs font-bold text-zinc-300 truncate">Sponsored Placement</span>
          <span className="text-[10px] text-zinc-500 truncate">Native card · Zero CLS</span>
        </div>
      </aside>
    );
  }

  if (variant === 'inline-box') {
    return (
      <aside
        data-ad-slot={slotId}
        aria-label="Advertisement slot"
        className={`w-full max-w-[336px] min-h-[250px] mx-auto rounded-2xl bg-[#121216] border border-dashed border-zinc-700/80 flex flex-col items-center justify-center p-4 text-center gap-2 ${className}`}
      >
        <Megaphone className="w-5 h-5 text-pink-400" />
        <span className="text-[10px] font-black uppercase tracking-widest text-pink-300">
          Ad Space · 300×250
        </span>
        <span className="text-[11px] text-zinc-400">{label || 'Inline Display / Sponsor'}</span>
        <span className="text-[10px] font-mono text-zinc-500">{slotId}</span>
      </aside>
    );
  }

  return (
    <aside
      data-ad-slot={slotId}
      aria-label="Advertisement banner slot"
      className={`w-full max-w-[970px] mx-auto min-h-[68px] sm:min-h-[90px] rounded-2xl bg-[#111116] border border-dashed border-zinc-700/80 flex items-center justify-between gap-3 px-4 py-2.5 ${className}`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-xl bg-pink-500/15 border border-pink-500/30 flex items-center justify-center text-pink-400 shrink-0">
          <Megaphone className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-pink-500/15 text-pink-300 border border-pink-500/30">
              Ad Slot
            </span>
            <span className="text-xs font-semibold text-zinc-200 truncate">
              {label || 'Leaderboard Banner (728×90 / 320×50)'}
            </span>
          </div>
          <p className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">
            slot={slotId} · fixed height for zero layout shift
          </p>
        </div>
      </div>
      <span className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[10px] font-mono text-zinc-400 shrink-0">
        728×90
      </span>
    </aside>
  );
}

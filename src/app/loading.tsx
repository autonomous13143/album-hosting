import React from 'react';

export default function GlobalLoading() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 animate-fade-in">
      <div className="flex items-center justify-between gap-4">
        <div className="h-7 w-48 rounded-xl skeleton-shimmer" />
        <div className="h-8 w-28 rounded-full skeleton-shimmer" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-zinc-800/70 bg-[#121216] overflow-hidden">
            <div className="aspect-[3/4] w-full skeleton-shimmer" />
            <div className="p-2.5 space-y-2">
              <div className="h-3.5 w-4/5 rounded skeleton-shimmer" />
              <div className="h-2.5 w-1/2 rounded skeleton-shimmer" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

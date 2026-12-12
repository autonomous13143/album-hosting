import React from 'react';

export default function AlbumDetailLoading() {
  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-4 pb-16 space-y-4 animate-fade-in">
      <div className="flex items-center justify-between">
        <div className="h-5 w-32 rounded-lg skeleton-shimmer" />
        <div className="flex gap-2">
          <div className="h-8 w-16 rounded-lg skeleton-shimmer" />
          <div className="h-8 w-20 rounded-lg skeleton-shimmer" />
        </div>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl bg-[#121216] border border-zinc-800/80 space-y-3">
        <div className="h-7 w-2/3 sm:w-1/3 rounded-xl skeleton-shimmer" />
        <div className="h-4 w-48 rounded-lg skeleton-shimmer" />
        <div className="flex flex-wrap gap-2 pt-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-8 w-20 rounded-full skeleton-shimmer" />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="aspect-[3/4] rounded-2xl border border-zinc-800/70 skeleton-shimmer" />
        ))}
      </div>
    </div>
  );
}

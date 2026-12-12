import React from 'react';

export default function AlbumsLoading() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-7 animate-fade-in">
      {[0, 1].map((row) => (
        <section key={row} className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="h-6 w-52 rounded-xl skeleton-shimmer" />
            <div className="h-7 w-24 rounded-full skeleton-shimmer" />
          </div>
          <div className="flex gap-3 sm:gap-4 overflow-hidden">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="w-[155px] sm:w-[190px] shrink-0 rounded-2xl border border-zinc-800/70 bg-[#121216] overflow-hidden"
              >
                <div className="aspect-[3/4] w-full skeleton-shimmer" />
                <div className="p-2.5 space-y-2">
                  <div className="h-3.5 w-3/4 rounded skeleton-shimmer" />
                  <div className="h-2.5 w-1/2 rounded skeleton-shimmer" />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Megaphone, X, ExternalLink } from 'lucide-react';
import LinkifiedText from '@/components/LinkifiedText';
import { fetchJsonCached } from '@/lib/client-cache';

interface AnnouncementData {
  id: string;
  message: string;
  albumId: string | null;
  albumTitle: string | null;
  albumThumbnail?: string | null;
  imageUrls?: string[];
  updatedAt: string;
}

export default function AnnouncementBanner() {
  const pathname = usePathname();
  const [announcement, setAnnouncement] = useState<AnnouncementData | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    fetchJsonCached<{ announcement?: AnnouncementData | null }>('/api/announcement', 20_000)
      .then((data) => {
        if (data.announcement) {
          const dismissedKey = `announcement_dismissed_${data.announcement.updatedAt}`;
          if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(dismissedKey) === '1') {
            return;
          }
          setAnnouncement(data.announcement);
        }
      })
      .catch(() => {});
  }, []);

  if (pathname === '/reels' || !announcement || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(`announcement_dismissed_${announcement.updatedAt}`, '1');
    }
    setDismissed(true);
  };

  const attachedImages = announcement.imageUrls || [];

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-2">
      <div className="relative flex flex-col gap-2 px-3 py-2 rounded-2xl bg-pink-500/10 backdrop-blur-xl border border-pink-500/30 text-xs shadow-md">
        <div className="flex items-start sm:items-center justify-between gap-2">
          <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
            <span className="p-1.5 rounded-lg bg-[#ec4899]/20 text-pink-400 shrink-0 mt-0.5 sm:mt-0">
              <Megaphone className="w-3.5 h-3.5" />
            </span>
            <p className="text-zinc-100 font-semibold leading-snug break-words min-w-0">
              <LinkifiedText text={announcement.message} />
            </p>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {(announcement.albumId || attachedImages.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 pl-7 sm:pl-8">
            {announcement.albumId && (
              <Link
                href={`/albums/${announcement.albumId}`}
                className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full bg-[#ec4899] hover:bg-pink-500 text-white text-[11px] font-bold transition-colors max-w-full"
              >
                {announcement.albumThumbnail && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={announcement.albumThumbnail}
                    alt={announcement.albumTitle || 'Album'}
                    className="w-5 h-5 rounded-full object-cover border border-white/30 shrink-0"
                  />
                )}
                <span className="truncate max-w-[160px] sm:max-w-[220px]">{announcement.albumTitle || 'Open Album'}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </Link>
            )}

            {attachedImages.map((imgUrl, idx) => (
              <a
                key={`${imgUrl}-${idx}`}
                href={imgUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden border border-pink-500/35 bg-black shrink-0 hover:border-pink-400 transition-colors"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imgUrl} alt={`Announcement attachment ${idx + 1}`} className="w-full h-full object-cover" />
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

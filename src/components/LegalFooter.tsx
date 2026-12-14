'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ShieldCheck, Scale, FileText, Mail, Eye, EyeOff } from 'lucide-react';

interface LegalFooterProps {
  discreetMode?: boolean;
  onToggleDiscreetMode?: () => void;
}

export default function LegalFooter({ discreetMode, onToggleDiscreetMode }: LegalFooterProps) {
  return (
    <footer className="mt-auto border-t border-zinc-800/80 bg-[#0a0a0d] text-zinc-300 pt-6 pb-24 md:pb-6 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
          <div className="col-span-2 space-y-2.5">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <Image
                src="/logo.jpg"
                alt="Album Hosting logo"
                width={32}
                height={32}
                className="rounded-lg ring-1 ring-pink-500/40 object-cover"
              />
              <span className="font-black text-lg tracking-tight text-white">
                Album<span className="text-[#ec4899]">Hosting</span>
              </span>
            </Link>

            <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
              18+ user-uploaded media host. Best-effort metadata removal runs on JPG, JPEG, PNG, WebP, AVIF images and MP4, MKV, MOV, WebM videos.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-pink-500/10 border border-pink-500/30 text-pink-400 text-[11px] font-bold flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                18+ Policy
              </span>
              {onToggleDiscreetMode && (
                <button
                  type="button"
                  onClick={onToggleDiscreetMode}
                  className="px-2.5 py-0.5 rounded-md bg-[#121216] hover:bg-zinc-800 border border-zinc-800 hover:border-pink-500/40 text-[11px] font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Toggle Discreet Blur on thumbnails"
                >
                  {discreetMode ? (
                    <>
                      <EyeOff className="w-3 h-3 text-pink-400" />
                      <span>Discreet: <strong className="text-pink-400">ON</strong></span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3 h-3 text-white" />
                      <span>Discreet: <strong>OFF</strong></span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">Explorer</h4>
            <ul className="space-y-1.5 text-xs font-medium text-zinc-300">
              <li><Link href="/albums" className="hover:text-violet-400 transition-colors">Albums</Link></li>
              <li><Link href="/albums/most-viewed" className="hover:text-violet-400 transition-colors">Most Viewed</Link></li>
              <li><Link href="/albums/most-liked" className="hover:text-violet-400 transition-colors">Most Liked</Link></li>
              <li><Link href="/albums/best-month" className="hover:text-violet-400 transition-colors">Best of Month</Link></li>
              <li><Link href="/upload" className="hover:text-violet-400 transition-colors">Upload</Link></li>
            </ul>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">Legal</h4>
            <ul className="space-y-1.5 text-xs font-medium text-zinc-300">
              <li>
                <Link href="/dmca" className="hover:text-violet-400 inline-flex items-center gap-1.5 transition-colors">
                  <Scale className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span>DMCA &amp; Ticket Status</span>
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="hover:text-violet-400 inline-flex items-center gap-1.5 transition-colors">
                  <FileText className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span>Privacy Policy</span>
                </Link>
              </li>
              <li>
                <Link href="/privacy#2257" className="hover:text-violet-400 transition-colors text-zinc-400">
                  18 U.S.C. § 2257 Notice
                </Link>
              </li>
              <li>
                <Link href="/contact" className="hover:text-violet-400 inline-flex items-center gap-1.5 transition-colors">
                  <Mail className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span>Contact &amp; Abuse</span>
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="px-4 py-3 rounded-xl bg-zinc-900/80 border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <p className="text-zinc-300">
            <strong className="text-white">Notice:</strong> Non-consensual, underage, deepfake, or copyrighted material is removed upon review. Report violations anytime.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <Link href="/dmca" className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-bold text-[11px] transition-colors">
              DMCA Notice
            </Link>
            <Link href="/contact" className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-[11px] border border-zinc-700 transition-colors">
              Report / Contact
            </Link>
          </div>
        </div>

        <div className="pt-3 border-t border-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-zinc-400">
          <p>© {new Date().getFullYear()} <strong className="text-white">Album Hosting</strong> · 18+ platform</p>
          <p>JPG, JPEG, PNG, WebP, AVIF, MP4, MKV, MOV, WebM metadata stripping (best-effort)</p>
        </div>
      </div>
    </footer>
  );
}

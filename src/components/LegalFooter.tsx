'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ShieldCheck, Scale, FileText, Mail, Eye, EyeOff, AlertTriangle } from 'lucide-react';

interface LegalFooterProps {
  discreetMode?: boolean;
  onToggleDiscreetMode?: () => void;
}

export default function LegalFooter({ discreetMode, onToggleDiscreetMode }: LegalFooterProps) {
  return (
    <footer className="mt-auto border-t border-zinc-800/80 bg-[#0a0a0d] text-zinc-300 pt-12 pb-24 md:pb-10 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Top Grid: Brand & Navigation */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-8">
          {/* Brand & Platform statement */}
          <div className="col-span-2 space-y-3.5">
            <Link href="/" className="inline-flex items-center gap-3">
              <Image
                src="/logo.jpg"
                alt="Album Hosting logo"
                width={40}
                height={40}
                className="rounded-xl ring-2 ring-pink-500/40 shadow-md shadow-pink-500/20 object-cover"
              />
              <span className="font-black text-2xl tracking-tight text-white">
                Album<span className="text-[#ec4899]">Hosting</span>
              </span>
            </Link>

            <p className="text-sm text-white max-w-lg leading-relaxed">
              Adult media publishing and discovery. Selected metadata is removed from JPEG and PNG images; other supported formats may retain metadata. Anonymous uploads enter moderation before public discovery.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <span className="px-2.5 py-1 rounded-md bg-pink-500/10 border border-pink-500/30 text-pink-400 text-xs font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                18+ Content Policy
              </span>
              {onToggleDiscreetMode && (
                <button
                  onClick={onToggleDiscreetMode}
                  className="px-3 py-1 rounded-md bg-[#121216] hover:bg-zinc-800 border border-zinc-800 hover:border-pink-500/40 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Toggle Discreet Blur on thumbnails"
                >
                  {discreetMode ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-pink-400" />
                      <span>Discreet Mode: <strong className="text-pink-400">ON</strong></span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5 text-white" />
                      <span>Discreet Mode: <strong>OFF</strong></span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Platform Discovery (Pure White text) */}
          <div className="space-y-3">
            <h4 className="text-sm font-black uppercase tracking-wider text-white">
              Explorer
            </h4>
            <ul className="space-y-2.5 text-sm font-semibold text-white">
              <li>
                <Link href="/albums" className="hover:text-violet-400 transition-colors">
                  Albums Explorer
                </Link>
              </li>
              <li>
                <Link href="/albums/most-viewed" className="hover:text-violet-400 transition-colors">
                  Most Viewed Leaks
                </Link>
              </li>
              <li>
                <Link href="/albums/most-liked" className="hover:text-violet-400 transition-colors">
                  Most Liked Albums
                </Link>
              </li>
              <li>
                <Link href="/albums/best-month" className="hover:text-violet-400 transition-colors">
                  Best of the Month
                </Link>
              </li>
              <li>
                <Link href="/upload" className="hover:text-violet-400 transition-colors">
                  Upload Studio & Auto-Delete
                </Link>
              </li>
            </ul>
          </div>

          {/* Legal Compliance & Safety (Pure White text) */}
          <div className="space-y-3">
            <h4 className="text-sm font-black uppercase tracking-wider text-white">
              Legal & Compliance
            </h4>
            <ul className="space-y-2.5 text-sm font-semibold text-white">
              <li>
                <Link href="/dmca" className="hover:text-violet-400 flex items-center gap-2 transition-colors">
                  <Scale className="w-4 h-4 text-violet-500 shrink-0" />
                  <span className="font-bold text-white hover:text-violet-400">DMCA Notice</span>
                </Link>
              </li>
              <li>
                <Link href="/dmca" className="hover:text-violet-400 text-xs text-white/80 pl-6 block transition-colors">
                  Track Ticket Status by Token
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="hover:text-violet-400 flex items-center gap-2 transition-colors">
                  <FileText className="w-4 h-4 text-violet-500 shrink-0" />
                  <span className="font-bold text-white hover:text-violet-400">Privacy Policy & Metadata</span>
                </Link>
              </li>
              <li>
                <Link href="/privacy#2257" className="hover:text-violet-400 text-xs text-white/80 pl-6 block transition-colors">
                  18 U.S.C. § 2257 Record-Keeping Notice
                </Link>
              </li>
              <li>
                <Link href="/contact" className="hover:text-violet-400 flex items-center gap-2 transition-colors">
                  <Mail className="w-4 h-4 text-violet-500 shrink-0" />
                  <span className="font-bold text-white hover:text-violet-400">Contact Us & Abuse Hotline</span>
                </Link>
              </li>
            </ul>
          </div>
        </div>

        {/* STATUTORY COMPLIANCE & ZERO TOLERANCE PANEL (Theme-Aware Contrast) */}
        <div className="p-6 rounded-xl bg-zinc-900 border border-zinc-800 text-white shadow-md">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="space-y-1 text-center md:text-left">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/20 text-violet-400 text-xs font-bold mb-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Zero Tolerance Policy</span>
              </div>
              <h3 className="text-base sm:text-lg font-black tracking-tight text-white">
                18+ Content Policy & DMCA Notices
              </h3>
              <p className="text-xs sm:text-sm text-zinc-300 font-medium max-w-2xl leading-relaxed">
                All models are confirmed 18 years or older. Non-consensual imagery, minors, and AI deepfake morphs are strictly prohibited and immediately purged upon receipt of an abuse notice.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Link
                href="/dmca"
                className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs transition-colors"
              >
                File DMCA Notice
              </Link>
              <Link
                href="/contact"
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs border border-zinc-700 transition-colors"
              >
                Urgent Abuse Hotline
              </Link>
            </div>
          </div>
        </div>

        {/* Bottom copyright without duplicate links */}
        <div className="pt-6 border-t border-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-white">
          <p>© {new Date().getFullYear()} <strong className="text-white font-bold">Album Hosting</strong>. Strictly 18+ adult platform. All rights reserved.</p>
          <p className="text-xs text-white/80 font-medium">Selected JPEG and PNG metadata removal • 18+ content policy</p>
        </div>
      </div>
    </footer>
  );
}


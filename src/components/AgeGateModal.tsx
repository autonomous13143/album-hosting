'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { ShieldAlert, AlertTriangle, ExternalLink } from 'lucide-react';

export default function AgeGateModal() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const verified = localStorage.getItem('albumhosting_18_verified');
    if (!verified) {
      queueMicrotask(() => setIsOpen(true));
    }
  }, []);

  const handleAgree = () => {
    localStorage.setItem('albumhosting_18_verified', 'true');
    setIsOpen(false);
  };

  const handleExit = () => {
    window.location.href = 'https://www.google.com';
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-2xl animate-fade-in">
      <div className="w-full max-w-lg rounded-2xl bg-[#0d0f17] border border-zinc-800 p-6 sm:p-8 text-center relative overflow-hidden shadow-2xl animate-scale-in">
        {/* Logo & 18+ Badge */}
        <div className="flex flex-col items-center gap-3 relative z-10">
          <div className="relative">
            <Image
              src="/logo.jpg"
              alt="Album Hosting logo"
              width={64}
              height={64}
              className="rounded-xl border border-zinc-700 object-cover"
            />
            <span className="absolute -bottom-2 -right-2 px-1.5 py-0.5 rounded-md bg-pink-600 text-white font-black text-[10px] tracking-wider border border-white/20">
              18+
            </span>
          </div>

          <div className="flex items-center gap-1.5 mt-2">
            <span className="text-2xl font-black tracking-tight text-white">
              Album<span className="text-[#ec4899]">Hosting</span>
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-pink-500/10 border border-pink-500/30 text-pink-400 text-xs font-semibold">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Strictly 18+ Adult Content</span>
          </div>
        </div>

        {/* Warning text */}
        <div className="mt-5 text-sm text-zinc-300 space-y-3 relative z-10 leading-relaxed text-left sm:text-center">
          <p>
            This website is an adult entertainment platform containing sexually explicit media. It is intended strictly for consenting adults of legal age.
          </p>
          <p className="text-xs text-zinc-400">
            By clicking <strong className="text-pink-400">Enter Album Hosting</strong>, you certify that you are at least 18 years old (or the age of majority in your jurisdiction), consent to viewing adult media, and agree to our Terms of Service and 18 U.S.C. § 2257 compliance statement.
          </p>
        </div>

        {/* Actions */}
        <div className="mt-7 flex flex-col sm:flex-row items-center gap-3 relative z-10">
          <button
            onClick={handleAgree}
            className="w-full py-3 px-6 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-white font-bold text-sm transition-all active:scale-95 shadow-lg shadow-pink-500/20 cursor-pointer"
          >
            I Am 18 or Older (Enter Site)
          </button>
          <button
            onClick={handleExit}
            className="w-full sm:w-auto py-3 px-5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-800 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <span>Exit Site</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-5 pt-4 border-t border-zinc-800/60 flex items-center justify-center gap-2 text-[11px] text-zinc-500">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          <span>Non-consensual content and AI morphs are strictly prohibited.</span>
        </div>
      </div>
    </div>
  );
}

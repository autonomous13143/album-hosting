'use client';

import React, { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { fetchJsonCached } from '@/lib/client-cache';

export default function CaptureGuard() {
  const [enabled, setEnabled] = useState(false);
  const [shielded, setShielded] = useState(false);

  useEffect(() => {
    let active = true;
    const loadSettings = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchJsonCached<{ blockCapture?: boolean }>('/api/settings', 60_000)
        .then((d) => {
          if (active) setEnabled(Boolean(d.blockCapture));
        })
        .catch(() => {});
    };
    loadSettings();
    const interval = setInterval(loadSettings, 120_000);
    const onVisibility = () => {
      if (!document.hidden) loadSettings();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const triggerTemporaryShield = () => {
      setShielded(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.hasFocus() && !document.hidden) {
          setShielded(false);
        }
      }, 2500);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen';
      const isPrintOrSave = (e.ctrlKey || e.metaKey) && (key === 'p' || key === 's');
      const isMacShot = e.metaKey && e.shiftKey && (key === '3' || key === '4' || key === '5');
      if (isPrintScreen || isPrintOrSave || isMacShot) {
        e.preventDefault();
        triggerTemporaryShield();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen') {
        try {
          navigator.clipboard?.writeText('');
        } catch {
          // ignore
        }
        triggerTemporaryShield();
      }
    };

    const onBlur = () => {
      // Clicking into an embedded video <iframe> blurs the parent window; do not blank the screen.
      setTimeout(() => {
        if (document.activeElement?.tagName === 'IFRAME') return;
        if (!document.hasFocus() || document.hidden) {
          setShielded(true);
        }
      }, 60);
    };
    const onFocus = () => setShielded(false);
    const onVisibility = () => {
      setShielded(document.hidden || !document.hasFocus());
    };
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'IMG' || target.tagName === 'VIDEO')) {
        e.preventDefault();
      }
    };
    const onDragStart = (e: DragEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'IMG' || target.tagName === 'VIDEO')) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('dragstart', onDragStart);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('dragstart', onDragStart);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <style jsx global>{`
        @media print {
          body {
            display: none !important;
          }
        }
        img,
        video {
          -webkit-user-select: none;
          user-select: none;
          -webkit-touch-callout: none;
        }
      `}</style>
      {enabled && shielded && (
        <div className="fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center p-6 text-center select-none">
          <ShieldAlert className="w-12 h-12 text-pink-500 mb-3" />
          <h2 className="text-lg font-black text-white">No Screenshots Taken for This Page</h2>
          <p className="text-xs text-zinc-400 max-w-sm mt-1.5">
            Screen capture and printing are restricted by the site administrator. Return focus to this window to continue viewing.
          </p>
        </div>
      )}
    </>
  );
}

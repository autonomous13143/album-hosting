'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
}

export interface AlertDialogOptions {
  title?: string;
  message: string;
  tone?: 'error' | 'info' | 'success';
  buttonLabel?: string;
}

interface ActiveConfirm extends ConfirmDialogOptions {
  kind: 'confirm';
  resolve: (value: boolean) => void;
}

interface ActiveAlert extends AlertDialogOptions {
  kind: 'alert';
  resolve: () => void;
}

type ActiveDialog = ActiveConfirm | ActiveAlert;

interface AppDialogContextValue {
  confirmDialog: (options: ConfirmDialogOptions) => Promise<boolean>;
  alertDialog: (options: AlertDialogOptions) => Promise<void>;
}

const AppDialogContext = createContext<AppDialogContextValue | null>(null);

export function useAppDialog(): AppDialogContextValue {
  const ctx = useContext(AppDialogContext);
  if (!ctx) {
    throw new Error('useAppDialog must be used inside <AppDialogProvider>');
  }
  return ctx;
}

export default function AppDialogProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<ActiveDialog | null>(null);
  const queueRef = useRef<ActiveDialog[]>([]);

  const showNext = useCallback(() => {
    const next = queueRef.current.shift() || null;
    setActive(next);
  }, []);

  const enqueueDialog = useCallback((dialog: ActiveDialog) => {
    setActive((current) => {
      if (!current) return dialog;
      queueRef.current.push(dialog);
      return current;
    });
  }, []);

  const confirmDialog = useCallback(
    (options: ConfirmDialogOptions) =>
      new Promise<boolean>((resolve) => {
        enqueueDialog({ kind: 'confirm', ...options, resolve });
      }),
    [enqueueDialog]
  );

  const alertDialog = useCallback(
    (options: AlertDialogOptions) =>
      new Promise<void>((resolve) => {
        enqueueDialog({ kind: 'alert', ...options, resolve });
      }),
    [enqueueDialog]
  );

  const handleClose = useCallback(
    (result: boolean) => {
      if (!active) return;
      if (active.kind === 'confirm') {
        active.resolve(result);
      } else {
        active.resolve();
      }
      showNext();
    },
    [active, showNext]
  );

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, handleClose]);

  const isDanger =
    active?.kind === 'confirm'
      ? active.tone !== 'primary'
      : active?.tone === 'error';

  const isSuccess = active?.kind === 'alert' && active.tone === 'success';

  return (
    <AppDialogContext.Provider value={{ confirmDialog, alertDialog }}>
      {children}
      {active && (
        <div
          role="dialog"
          aria-modal="true"
          data-app-dialog="true"
          onClick={() => handleClose(false)}
          className="fixed inset-0 z-[300] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#121216]/95 border border-white/15 shadow-2xl p-5 space-y-4 text-zinc-100"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                    isDanger
                      ? 'bg-pink-500/15 border-pink-500/40 text-pink-400'
                      : isSuccess
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                      : 'bg-violet-500/15 border-violet-500/40 text-violet-300'
                  }`}
                >
                  {isDanger ? (
                    active.kind === 'confirm' ? (
                      <ShieldAlert className="w-4 h-4" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )
                  ) : isSuccess ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <Info className="w-4 h-4" />
                  )}
                </div>
                <h3 className="text-sm font-black text-white leading-snug truncate">
                  {active.title || (active.kind === 'confirm' ? 'Confirm Action' : 'Notice')}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => handleClose(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                aria-label="Close dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
              {active.message}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              {active.kind === 'confirm' ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleClose(false)}
                    className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200 transition-colors cursor-pointer"
                  >
                    {active.cancelLabel || 'Cancel'}
                  </button>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => handleClose(true)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors cursor-pointer ${
                      isDanger
                        ? 'bg-[#ec4899] hover:bg-pink-500'
                        : 'bg-violet-600 hover:bg-violet-500'
                    }`}
                  >
                    {active.confirmLabel || 'Confirm'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  autoFocus
                  onClick={() => handleClose(true)}
                  className="px-4 py-2 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  {active.buttonLabel || 'OK'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </AppDialogContext.Provider>
  );
}

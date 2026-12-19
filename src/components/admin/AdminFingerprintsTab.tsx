'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

interface FingerprintEntry {
  id: string;
  sha256: string | null;
  perceptualHash: string | null;
  externalUrlHash: string | null;
  mediaType: string;
  category: string;
  reason: string | null;
  sourceTicketId: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface AdminFingerprintsTabProps {
  onNotice?: (message: string) => void;
}

export default function AdminFingerprintsTab({ onNotice }: AdminFingerprintsTabProps) {
  const [fingerprintsList, setFingerprintsList] = useState<FingerprintEntry[]>([]);
  const [fingerprintHashDir, setFingerprintHashDir] = useState('');
  const [fingerprintFetchedAt, setFingerprintFetchedAt] = useState<number>(0);
  const [loading, setLoading] = useState(false);

  const fetchFingerprints = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/fingerprints');
      const data = await res.json();
      if (res.ok) {
        setFingerprintsList(data.fingerprints || []);
        setFingerprintHashDir(data.hashDir || '');
        setFingerprintFetchedAt(Date.now());
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void fetchFingerprints();
    });
    return () => {
      active = false;
    };
  }, [fetchFingerprints]);

  const handlePurgeExpired = async () => {
    const res = await fetch('/api/admin/fingerprints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'purgeExpired' }),
    });
    const data = await res.json();
    if (res.ok) {
      onNotice?.(data.message);
      void fetchFingerprints();
    }
  };

  const handleUnblock = async (id: string) => {
    const res = await fetch('/api/admin/fingerprints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unblock', id }),
    });
    const data = await res.json();
    if (res.ok) {
      onNotice?.(data.message);
      void fetchFingerprints();
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white">90-Day Takedown Content Hashes</h2>
          <p className="text-[11px] text-zinc-400">
            All takedown hashes (DMCA &amp; Policy) expire automatically after 90 days. Folder:{' '}
            <code className="text-pink-300">{fingerprintHashDir || 'dmca-hashes/'}</code>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchFingerprints()}
            className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-xs font-semibold text-zinc-300 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void handlePurgeExpired()}
            className="px-3 py-2 rounded-xl bg-pink-600 hover:bg-pink-500 text-white text-xs font-bold cursor-pointer"
          >
            Purge Expired (&gt;90d)
          </button>
        </div>
      </div>

      {fingerprintsList.length === 0 ? (
        <div className="p-10 rounded-2xl border border-zinc-800 bg-zinc-950/60 text-center text-xs text-zinc-500">
          No active 90-day takedown hashes.
        </div>
      ) : (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-900/50 text-zinc-400">
                  <th className="py-3 px-4 font-bold">Category</th>
                  <th className="py-3 px-4 font-bold">Reason / Case</th>
                  <th className="py-3 px-4 font-bold">Hash (SHA-256 / dHash)</th>
                  <th className="py-3 px-4 font-bold">Expires</th>
                  <th className="py-3 px-4 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {fingerprintsList.map((fp) => {
                  const daysLeft =
                    fp.expiresAt && fingerprintFetchedAt > 0
                      ? Math.max(0, Math.ceil((new Date(fp.expiresAt).getTime() - fingerprintFetchedAt) / (1000 * 60 * 60 * 24)))
                      : 90;
                  return (
                    <tr key={fp.id} className="hover:bg-zinc-900/40">
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded bg-pink-500/15 text-pink-300 border border-pink-500/30 font-mono text-[10px] uppercase">
                          {fp.category}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-zinc-300">{fp.reason || fp.sourceTicketId || '—'}</td>
                      <td className="py-3 px-4 font-mono text-[10px] text-zinc-400">
                        {fp.sha256 ? `sha256:${fp.sha256.slice(0, 14)}…` : fp.perceptualHash ? `dhash:${fp.perceptualHash.slice(0, 16)}` : 'url-hash'}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-amber-300">{daysLeft}d left</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleUnblock(fp.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer"
                        >
                          Unblock
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

'use client';

import React, { useState } from 'react';
import {
  Trash2,
  Clock,
  Calendar,
  Eye,
  MessageSquare,
  ShieldAlert,
  Inbox,
  Flag,
  FileText,
  History,
  MessagesSquare,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useAppDialog } from '@/components/AppDialogProvider';

type PruneCategory =
  | 'community_chat'
  | 'mod_chat'
  | 'contact_msgs'
  | 'reports'
  | 'dmca'
  | 'hashes'
  | 'mod_logs'
  | 'comments';

type PruneTimeline = '1m' | '3m' | 'custom';

interface CategoryDef {
  id: PruneCategory;
  label: string;
  hint: string;
  icon: React.ReactNode;
}

const PRUNE_CATEGORIES: CategoryDef[] = [
  {
    id: 'community_chat',
    label: 'Community Chat',
    hint: 'Public user chat messages',
    icon: <MessagesSquare className="w-3.5 h-3.5 text-sky-400" />,
  },
  {
    id: 'mod_chat',
    label: 'Moderation Chat',
    hint: 'Staff intercom messages',
    icon: <MessageSquare className="w-3.5 h-3.5 text-violet-400" />,
  },
  {
    id: 'contact_msgs',
    label: 'Contact / Support',
    hint: '/contact inbox submissions',
    icon: <Inbox className="w-3.5 h-3.5 text-pink-400" />,
  },
  {
    id: 'reports',
    label: 'Content Reports',
    hint: 'User abuse & flag reports',
    icon: <Flag className="w-3.5 h-3.5 text-amber-400" />,
  },
  {
    id: 'dmca',
    label: 'DMCA Notices',
    hint: 'Tickets & claimant threads',
    icon: <FileText className="w-3.5 h-3.5 text-red-400" />,
  },
  {
    id: 'hashes',
    label: '90d Takedown Hashes',
    hint: 'Fingerprints & JSON manifests',
    icon: <ShieldAlert className="w-3.5 h-3.5 text-orange-400" />,
  },
  {
    id: 'mod_logs',
    label: 'Moderation Logs',
    hint: 'Staff action audit entries',
    icon: <History className="w-3.5 h-3.5 text-emerald-400" />,
  },
  {
    id: 'comments',
    label: 'Album Comments',
    hint: 'Comments posted on albums',
    icon: <MessageSquare className="w-3.5 h-3.5 text-zinc-400" />,
  },
];

export default function AdminPruningPanel({ onPruned }: { onPruned?: () => void }) {
  const { confirmDialog, alertDialog } = useAppDialog();
  const [selected, setSelected] = useState<PruneCategory[]>([
    'community_chat',
    'mod_chat',
    'reports',
  ]);
  const [timeline, setTimeline] = useState<PruneTimeline>('1m');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [previewCounts, setPreviewCounts] = useState<Partial<Record<PruneCategory, number>> | null>(
    null
  );
  const [previewTotal, setPreviewTotal] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [pruning, setPruning] = useState(false);

  const toggleCategory = (cat: PruneCategory) => {
    setPreviewCounts(null);
    setPreviewTotal(null);
    setSelected((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const selectAll = () => {
    setPreviewCounts(null);
    setPreviewTotal(null);
    if (selected.length === PRUNE_CATEGORIES.length) {
      setSelected([]);
    } else {
      setSelected(PRUNE_CATEGORIES.map((c) => c.id));
    }
  };

  const validateBeforeRequest = async (): Promise<boolean> => {
    if (selected.length === 0) {
      await alertDialog({
        title: 'No Categories Selected',
        message: 'Select at least one report or message category to prune.',
        tone: 'error',
      });
      return false;
    }
    if (timeline === 'custom') {
      if (!startDate || !endDate) {
        await alertDialog({
          title: 'Custom Dates Required',
          message: 'Choose both a Start Date and End Date for a custom pruning range.',
          tone: 'error',
        });
        return false;
      }
      if (startDate > endDate) {
        await alertDialog({
          title: 'Invalid Date Range',
          message: 'Start Date cannot be later than End Date.',
          tone: 'error',
        });
        return false;
      }
    }
    return true;
  };

  const handlePreview = async () => {
    if (!(await validateBeforeRequest())) return;
    setPreviewing(true);
    try {
      const res = await fetch('/api/admin/prune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categories: selected,
          timeline,
          startDate: timeline === 'custom' ? startDate : undefined,
          endDate: timeline === 'custom' ? endDate : undefined,
          dryRun: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        await alertDialog({
          title: 'Preview Failed',
          message: data.error || 'Could not compute pruning preview.',
          tone: 'error',
        });
        return;
      }
      setPreviewCounts(data.counts || {});
      setPreviewTotal(typeof data.total === 'number' ? data.total : 0);
    } finally {
      setPreviewing(false);
    }
  };

  const handlePrune = async () => {
    if (!(await validateBeforeRequest())) return;

    const timelineLabel =
      timeline === '1m'
        ? 'older than 1 month (30 days)'
        : timeline === '3m'
          ? 'older than 3 months (90 days)'
          : `from ${startDate} to ${endDate}`;

    const previewNote =
      previewTotal !== null ? ` (${previewTotal} matching record${previewTotal === 1 ? '' : 's'})` : '';

    const confirmed = await confirmDialog({
      title: 'Confirm Data Pruning',
      message: `Permanently delete ${selected.length} selected categor${selected.length === 1 ? 'y' : 'ies'} ${timelineLabel}${previewNote}? This action cannot be undone.`,
      confirmLabel: 'Prune Permanently',
      tone: 'danger',
    });
    if (!confirmed) return;

    setPruning(true);
    try {
      const res = await fetch('/api/admin/prune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categories: selected,
          timeline,
          startDate: timeline === 'custom' ? startDate : undefined,
          endDate: timeline === 'custom' ? endDate : undefined,
          dryRun: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        await alertDialog({
          title: 'Pruning Failed',
          message: data.error || 'Could not execute pruning.',
          tone: 'error',
        });
        return;
      }
      setPreviewCounts(null);
      setPreviewTotal(null);
      onPruned?.();
      await alertDialog({
        title: 'Pruning Complete',
        message: `Successfully pruned ${data.total ?? 0} record(s) across ${selected.length} categor${selected.length === 1 ? 'y' : 'ies'}.`,
        tone: 'success',
      });
    } finally {
      setPruning(false);
    }
  };

  const allSelected = selected.length === PRUNE_CATEGORIES.length;

  return (
    <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-800 pb-3">
        <div>
          <h3 className="font-bold text-sm text-white flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-pink-400" />
            <span>Reports &amp; Messages Pruning</span>
          </h3>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            Select specific chat channels, reports, DMCA notices, hashes, or logs and prune by timeline.
          </p>
        </div>

        <button
          type="button"
          onClick={selectAll}
          className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-bold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
        >
          {allSelected ? (
            <>
              <CheckSquare className="w-3.5 h-3.5 text-pink-400" />
              <span>Deselect All</span>
            </>
          ) : (
            <>
              <Square className="w-3.5 h-3.5 text-zinc-400" />
              <span>Select All ({PRUNE_CATEGORIES.length})</span>
            </>
          )}
        </button>
      </div>

      {/* Category Checkboxes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {PRUNE_CATEGORIES.map((cat) => {
          const isChecked = selected.includes(cat.id);
          const countVal = previewCounts?.[cat.id];
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => toggleCategory(cat.id)}
              className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-start justify-between gap-2 ${
                isChecked
                  ? 'bg-pink-500/10 border-pink-500/50 text-white'
                  : 'bg-zinc-900/50 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  {cat.icon}
                  <span className="truncate">{cat.label}</span>
                </div>
                <p className="text-[10px] text-zinc-500 truncate">{cat.hint}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {typeof countVal === 'number' && (
                  <span className="px-1.5 py-0.5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-pink-300">
                    {countVal}
                  </span>
                )}
                <span
                  className={`w-4 h-4 rounded flex items-center justify-center border text-[10px] font-black ${
                    isChecked
                      ? 'bg-[#ec4899] border-[#ec4899] text-white'
                      : 'border-zinc-700 bg-zinc-950'
                  }`}
                >
                  {isChecked ? '✓' : ''}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Timeline Selector */}
      <div className="p-4 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span>Pruning Timeline</span>
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: '1m', label: 'Older than 1 Month' },
                { id: '3m', label: 'Older than 3 Months' },
                { id: 'custom', label: 'Custom Range' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setTimeline(opt.id);
                  setPreviewCounts(null);
                  setPreviewTotal(null);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  timeline === opt.id
                    ? 'bg-[#ec4899] text-white border-[#ec4899]'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {timeline === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <Calendar className="w-3 h-3 text-pink-400" />
                Start Date
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPreviewCounts(null);
                  setPreviewTotal(null);
                }}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white font-mono outline-none focus:border-pink-500"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <Calendar className="w-3 h-3 text-pink-400" />
                End Date
              </span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPreviewCounts(null);
                  setPreviewTotal(null);
                }}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white font-mono outline-none focus:border-pink-500"
              />
            </label>
          </div>
        )}
      </div>

      {/* Preview & Execute Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-zinc-400">
          {previewTotal !== null ? (
            <span>
              Preview match:{' '}
              <strong className="text-white font-mono">{previewTotal}</strong> record
              {previewTotal === 1 ? '' : 's'} ready to prune.
            </span>
          ) : (
            <span>Run Preview Counts to inspect matching records before deleting.</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={previewing || pruning || selected.length === 0}
            onClick={() => void handlePreview()}
            className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Eye className="w-3.5 h-3.5 text-sky-400" />
            <span>{previewing ? 'Counting...' : 'Preview Counts'}</span>
          </button>

          <button
            type="button"
            disabled={pruning || previewing || selected.length === 0}
            onClick={() => void handlePrune()}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-md shadow-red-600/20"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{pruning ? 'Pruning...' : 'Prune Selected'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

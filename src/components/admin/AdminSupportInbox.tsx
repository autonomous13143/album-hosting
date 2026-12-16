'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Inbox,
  RefreshCw,
  Search,
  Mail,
  Copy,
  Check,
  Trash2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ShieldAlert,
  MessageSquare,
} from 'lucide-react';
import LinkifiedText from '@/components/LinkifiedText';
import { useAppDialog } from '@/components/AppDialogProvider';

type SupportTopic = 'general' | 'urgent_abuse' | 'moderation';
type TopicFilter = 'all' | SupportTopic;

interface SupportTicket {
  id: string;
  topic: SupportTopic;
  email: string;
  subject: string;
  message: string;
  senderUsername: string;
  senderRole: string;
  createdAt: string;
}

interface SupportCounts {
  all: number;
  general: number;
  urgent_abuse: number;
  moderation: number;
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function AdminSupportInbox() {
  const { confirmDialog, alertDialog } = useAppDialog();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [counts, setCounts] = useState<SupportCounts>({
    all: 0,
    general: 0,
    urgent_abuse: 0,
    moderation: 0,
  });
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<TopicFilter>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadTickets = useCallback(async (withSpinner = true) => {
    if (withSpinner) setLoading(true);
    try {
      const res = await fetch('/api/admin/support');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setTickets(Array.isArray(data.tickets) ? data.tickets : []);
        if (data.counts) setCounts(data.counts);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/support')
      .then((res) => (res.ok ? res.json().catch(() => ({})) : Promise.resolve({})))
      .then((data: { tickets?: SupportTicket[]; counts?: SupportCounts }) => {
        if (!active) return;
        setTickets(Array.isArray(data.tickets) ? data.tickets : []);
        if (data.counts) setCounts(data.counts);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCopyEmail = (id: string, email: string) => {
    if (!email) return;
    navigator.clipboard?.writeText(email).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleDeleteTicket = async (ticket: SupportTicket) => {
    const confirmed = await confirmDialog({
      title: 'Delete Support Message',
      message: `Permanently delete "${ticket.subject}" from ${ticket.email || ticket.senderUsername}?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!confirmed) return;

    setDeletingId(ticket.id);
    try {
      const res = await fetch('/api/admin/support', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ticket.id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        await alertDialog({
          title: 'Delete Failed',
          message: data.error || 'Could not delete support message.',
          tone: 'error',
        });
        return;
      }
      setTickets((prev) => prev.filter((t) => t.id !== ticket.id));
      setCounts((prev) => ({
        ...prev,
        all: Math.max(0, prev.all - 1),
        [ticket.topic]: Math.max(0, prev[ticket.topic] - 1),
      }));
    } finally {
      setDeletingId(null);
    }
  };

  const normalizedQuery = search.trim().toLowerCase();
  const visibleTickets = tickets.filter((t) => {
    if (filter !== 'all' && t.topic !== filter) return false;
    if (!normalizedQuery) return true;
    return (
      t.subject.toLowerCase().includes(normalizedQuery) ||
      t.email.toLowerCase().includes(normalizedQuery) ||
      t.message.toLowerCase().includes(normalizedQuery) ||
      t.senderUsername.toLowerCase().includes(normalizedQuery)
    );
  });

  const filterTabs: Array<{ id: TopicFilter; label: string; count: number; activeClass: string }> = [
    {
      id: 'all',
      label: 'All',
      count: counts.all,
      activeClass: 'bg-white text-black border-white',
    },
    {
      id: 'urgent_abuse',
      label: 'Urgent Abuse',
      count: counts.urgent_abuse,
      activeClass: 'bg-[#ec4899] text-white border-[#ec4899]',
    },
    {
      id: 'moderation',
      label: 'Moderation Appeal',
      count: counts.moderation,
      activeClass: 'bg-sky-600 text-white border-sky-600',
    },
    {
      id: 'general',
      label: 'General',
      count: counts.general,
      activeClass: 'bg-zinc-200 text-zinc-950 border-zinc-200',
    },
  ];

  const getTopicBadge = (topic: SupportTopic) => {
    if (topic === 'urgent_abuse') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pink-500/15 border border-pink-500/40 text-pink-300 text-[10px] font-bold uppercase">
          <AlertTriangle className="w-3 h-3" />
          Urgent Abuse
        </span>
      );
    }
    if (topic === 'moderation') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-sky-300 text-[10px] font-bold uppercase">
          <ShieldAlert className="w-3 h-3" />
          Mod Appeal
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 text-[10px] font-bold uppercase">
        <MessageSquare className="w-3 h-3" />
        General
      </span>
    );
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-white flex items-center gap-2">
            <Inbox className="w-4 h-4 text-pink-400" />
            <span>Admin Support Inbox</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Contact form inquiries submitted from /contact — strictly visible to Administrators.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTickets()}
          disabled={loading}
          className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Category Filter Pills & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? tab.activeClass
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
              }`}
            >
              <span>{tab.label}</span>
              <span className="px-1.5 py-0.2 rounded-full bg-black/25 text-[10px] font-mono">
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject, email, text..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-pink-500"
          />
        </div>
      </div>

      {/* Inbox List */}
      {loading ? (
        <div className="py-16 flex justify-center">
          <div className="w-7 h-7 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
        </div>
      ) : visibleTickets.length === 0 ? (
        <div className="p-10 rounded-2xl bg-zinc-950 border border-zinc-800 text-center space-y-2">
          <Inbox className="w-7 h-7 text-zinc-600 mx-auto" />
          <p className="text-sm font-bold text-zinc-300">No support messages found</p>
          <p className="text-xs text-zinc-500">
            {normalizedQuery || filter !== 'all'
              ? 'Try clearing your search or switching category filters.'
              : 'New inquiries from /contact will appear here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleTickets.map((ticket) => {
            const isExpanded = expandedId === ticket.id;
            return (
              <div
                key={ticket.id}
                className="rounded-2xl bg-zinc-950 border border-zinc-800/90 hover:border-zinc-700 transition-colors overflow-hidden"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpandedId(isExpanded ? null : ticket.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setExpandedId(isExpanded ? null : ticket.id);
                    }
                  }}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {getTopicBadge(ticket.topic)}
                      <span className="text-sm font-bold text-white truncate">{ticket.subject}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                      <span className="font-mono text-pink-300">{ticket.email || 'no-email'}</span>
                      <span>·</span>
                      <span>
                        @{ticket.senderUsername} ({ticket.senderRole})
                      </span>
                      <span>·</span>
                      <span>{formatRelativeTime(ticket.createdAt)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    {ticket.email && (
                      <>
                        <a
                          href={`mailto:${ticket.email}?subject=${encodeURIComponent(`Re: ${ticket.subject}`)}`}
                          onClick={(e) => e.stopPropagation()}
                          className="px-2.5 py-1.5 rounded-lg bg-[#ec4899]/15 hover:bg-[#ec4899]/25 border border-pink-500/35 text-pink-300 text-[11px] font-bold inline-flex items-center gap-1"
                          title="Reply via email"
                        >
                          <Mail className="w-3 h-3" />
                          <span>Reply</span>
                        </a>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopyEmail(ticket.id, ticket.email);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          title="Copy sender email"
                        >
                          {copiedId === ticket.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy Email</span>
                            </>
                          )}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={deletingId === ticket.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteTicket(ticket);
                      }}
                      className="p-1.5 rounded-lg bg-zinc-900 hover:bg-red-500/20 border border-zinc-800 hover:border-red-500/40 text-zinc-400 hover:text-red-300 cursor-pointer disabled:opacity-50"
                      title="Delete ticket"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <span className="p-1 text-zinc-500">
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </span>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 pt-2 border-t border-zinc-800/70 bg-black/30">
                    <div className="text-xs text-zinc-200 whitespace-pre-wrap break-words leading-relaxed">
                      <LinkifiedText text={ticket.message} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

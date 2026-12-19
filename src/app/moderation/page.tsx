'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  ShieldAlert,
  ShieldCheck,
  Check,
  CheckCircle2,
  X,
  Trash2,
  Eye,
  Clock,
  Lock,
  Scale,
  FileText,
  Download,
  Flag,
  Image as ImageIcon,
  Film,
  Search,
  Activity,
  PauseCircle,
  MessageSquare,
  Send,
} from 'lucide-react';
import {
  isCompletedDmcaStatus,
  isRejectedDmcaStatus,
  isPendingDmcaStatus,
  getNormalizedDmcaStatus,
} from '@/lib/dmca';
import { MediaStrip, type MediaStripItem } from '@/components/moderation/MediaStrip';
import LinkifiedText from '@/components/LinkifiedText';
import { useAppDialog } from '@/components/AppDialogProvider';

interface ModUser {
  id: string;
  username: string;
  role: 'user' | 'moderator' | 'admin';
}

interface PendingAlbum {
  id: string;
  title: string;
  slug: string;
  description?: string;
  type: 'pics_only' | 'vids_only' | 'combined';
  status: string;
  visibility: string;
  createdAt: string;
  mediaCount: number;
  picCount?: number;
  vidCount?: number;
  totalSizeMB: string;
  author: { id: string; username: string };
  media: MediaStripItem[];
  restrictionReason?: string | null;
  restrictedBy?: string | null;
  restrictedAt?: string | null;
}

interface TicketAlbumPreview {
  id: string;
  title: string;
  slug: string;
  type: string;
  status: string;
  viewCount: number;
  authorUsername: string;
  mediaCount: number;
  media: MediaStripItem[];
}

interface DmcaTicketItem {
  id: string;
  token: string;
  fullName: string;
  email: string;
  workDescription: string;
  originalWorkUrl?: string;
  infringingUrls: string;
  targetAlbumId?: string;
  targetAlbum?: TicketAlbumPreview | null;
  status: string;
  resolutionReason?: string | null;
  slaDueAt: number;
  createdAt: string;
}

interface DmcaMessageItem {
  id: string;
  ticketId: string;
  senderType: 'complainant' | 'staff';
  senderName: string;
  message: string;
  createdAt: string;
}

interface ModLog {
  id: string;
  entityId: string;
  entityType: string;
  albumId?: string | null;
  isAdminFollowUp?: boolean;
  action: string;
  reason?: string;
  createdAt: string;
  moderator: { id: string; username: string; role?: string };
}

interface ModStats {
  totalActions: number;
  albumsRestricted: number;
  albumsUnrestricted: number;
  thisMonthActions: number;
  monthlyApprove?: number;
  monthlyRestrict?: number;
  monthlyDmca?: number;
  monthlySeries?: Array<{ key: string; label: string; year: number; count: number }>;
  yearRangeLabel?: string;
}

interface RestrictedMediaItem {
  id: string;
  albumId: string;
  albumTitle: string;
  albumVisibility: string;
  postId: string;
  mediaType: 'image' | 'video';
  filePath: string;
  posterPath?: string | null;
  originalName: string;
  formattedName?: string | null;
  restrictionNotes?: string | null;
  authorUsername: string;
  createdAt: string;
}

interface CommunityReportItem {
  id: string;
  entityId: string;
  entityType: 'album' | 'post';
  category: 'underage' | 'non_consensual' | 'spam' | 'marketing' | 'other';
  reason: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'pending' | 'resolved' | 'dismissed';
  reportCount?: number;
  createdAt: string;
  album?: {
    id: string;
    title: string;
    slug: string;
    type?: string;
    status: string;
    userId: string;
    viewCount?: number;
    authorUsername?: string;
    mediaCount?: number;
    media?: MediaStripItem[];
  } | null;
}

function formatModTimeAgo(dateInput: string | number | Date): string {
  const ts = typeof dateInput === 'number' ? dateInput : new Date(dateInput).getTime();
  const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hours ago`;
  return `${Math.floor(diffHr / 24)} days ago`;
}

const RESTRICT_PRESET_REASONS = [
  'Underage',
  'Non-consensual / Copyright',
  'Spam / Misleading',
  'Other',
] as const;

const REJECT_PRESET_REASONS = [
  'No underage',
  'Resolved issue',
  'Other',
] as const;

export default function ModerationPortalPage() {
  const { confirmDialog, alertDialog } = useAppDialog();
  const [currentUser, setCurrentUser] = useState<ModUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [activeTab, setActiveTab] = useState<'dashboard' | 'pending' | 'reports' | 'dmca' | 'chat' | 'restricted'>('dashboard');
  const [staffMessages, setStaffMessages] = useState<Array<{ id: string; senderName: string; senderRole?: string | null; message: string; createdAt: string }>>([]);
  const [staffChatInput, setStaffChatInput] = useState('');
  const [sendingStaffChat, setSendingStaffChat] = useState(false);
  const [albums, setAlbums] = useState<PendingAlbum[]>([]);
  const [restrictedMedia, setRestrictedMedia] = useState<RestrictedMediaItem[]>([]);
  const [pendingSearch, setPendingSearch] = useState('');
  const [loadingQueue, setLoadingQueue] = useState(false);

  const [dmcaTickets, setDmcaTickets] = useState<DmcaTicketItem[]>([]);
  const [dmcaStatusFilter, setDmcaStatusFilter] = useState<'pending' | 'all' | 'completed' | 'rejected'>('pending');

  const [communityReports, setCommunityReports] = useState<CommunityReportItem[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [reportSearch, setReportSearch] = useState('');
  const [reportStatusFilter, setReportStatusFilter] = useState<'pending' | 'resolved' | 'dismissed' | 'all'>('pending');
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({});

  const [logs, setLogs] = useState<ModLog[]>([]);
  const [logRoleFilter, setLogRoleFilter] = useState<'all' | 'admin' | 'moderator'>('all');
  const [auditPage, setAuditPage] = useState(1);
  const [stats, setStats] = useState<ModStats | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [nowTs, setNowTs] = useState(0);

  // Unified Restrict / Reject Reason Dialog
  const [albumActionModal, setAlbumActionModal] = useState<{
    entityId: string;
    title: string;
    action: 'restrict' | 'reject';
    reportId?: string;
    dmcaTicket?: DmcaTicketItem;
  } | null>(null);
  const [actionReasonPreset, setActionReasonPreset] = useState<string>(RESTRICT_PRESET_REASONS[0]);
  const [actionReasonDetails, setActionReasonDetails] = useState('');
  const [submittingActionModal, setSubmittingActionModal] = useState(false);

  // DMCA Dossier Modal
  const [selectedTicket, setSelectedTicket] = useState<DmcaTicketItem | null>(null);
  const [ticketMessages, setTicketMessages] = useState<DmcaMessageItem[]>([]);
  const [loadingTicketMessages, setLoadingTicketMessages] = useState(false);
  const [ticketReplyText, setTicketReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [targetTicketStatus, setTargetTicketStatus] = useState<'pending' | 'completed' | 'rejected'>('pending');
  const [resolutionReasonInput, setResolutionReasonInput] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState('');

  // Lock background scroll when modal is open
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (albumActionModal || selectedTicket) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [albumActionModal, selectedTicket]);

  const fetchStaffChat = useCallback(async () => {
    try {
      const res = await fetch('/api/chat?channel=mod_staff');
      const data = await res.json();
      if (res.ok) setStaffMessages(data.messages || []);
    } catch {
      // ignore
    }
  }, []);

  const handleSendStaffChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffChatInput.trim()) return;
    setSendingStaffChat(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'mod_staff', message: staffChatInput.trim() }),
      });
      if (res.ok) {
        setStaffChatInput('');
        void fetchStaffChat();
      }
    } finally {
      setSendingStaffChat(false);
    }
  };

  const fetchQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const res = await fetch('/api/moderation');
      const data = await res.json();
      if (res.ok) {
        setAlbums(data.albums || []);
        setRestrictedMedia(data.restrictedMedia || []);
        setDmcaTickets(data.dmca || []);
        setLogs(data.logs || []);
        setStats(data.stats || null);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  const fetchCommunityReports = useCallback(async () => {
    setLoadingReports(true);
    try {
      const res = await fetch('/api/reports');
      const data = await res.json();
      if (res.ok && data.reports) {
        setCommunityReports(data.reports);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingReports(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => setNowTs(Date.now()));
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.user && (data.user.role === 'moderator' || data.user.role === 'admin')) {
          setCurrentUser(data.user);
          queueMicrotask(() => {
            void fetchQueue();
            void fetchCommunityReports();
          });
        }
        setCheckingAuth(false);
      })
      .catch(() => setCheckingAuth(false));
  }, [fetchQueue, fetchCommunityReports]);

  const openActionReasonModal = (target: {
    entityId: string;
    title: string;
    action: 'restrict' | 'reject';
    reportId?: string;
    dmcaTicket?: DmcaTicketItem;
  }) => {
    setAlbumActionModal(target);
    setActionReasonPreset(
      target.action === 'restrict' ? RESTRICT_PRESET_REASONS[0] : REJECT_PRESET_REASONS[0]
    );
    setActionReasonDetails('');
  };

  const handleAlbumAction = async (
    entityId: string,
    action: 'approve' | 'reject' | 'restrict' | 'restore' | 'delete',
    reason?: string
  ) => {
    try {
      const res = await fetch('/api/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityId, entityType: 'album', action, reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        await alertDialog({ title: 'Action Failed', message: data.error || 'Action failed.', tone: 'error' });
        return;
      }
      setActionMessage(data.message);
      setTimeout(() => setActionMessage(null), 4000);
      setAlbumActionModal(null);
      void fetchQueue();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error.', tone: 'error' });
    }
  };

  const handleRestrictedMediaAction = async (
    mediaId: string,
    action: 'restore' | 'delete'
  ) => {
    try {
      const res = await fetch('/api/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'media', mediaIds: [mediaId], action }),
      });
      const data = await res.json();
      if (!res.ok) {
        await alertDialog({ title: 'Action Failed', message: data.error || 'Action failed.', tone: 'error' });
        return;
      }
      setActionMessage(data.message);
      setTimeout(() => setActionMessage(null), 4000);
      void fetchQueue();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error.', tone: 'error' });
    }
  };

  const handleUpdateReport = async (
    reportId: string,
    status: 'pending' | 'resolved' | 'dismissed',
    restrictAlbum = false,
    actionNotes?: string
  ) => {
    try {
      const res = await fetch('/api/reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportId, status, restrictAlbum, actionNotes }),
      });
      const data = await res.json();
      if (!res.ok) {
        await alertDialog({ title: 'Report Update Failed', message: data.error || 'Failed to update report.', tone: 'error' });
        return;
      }
      setActionMessage(restrictAlbum ? 'Album restricted & report resolved.' : data.message);
      setTimeout(() => setActionMessage(null), 4000);
      setAlbumActionModal(null);
      void fetchCommunityReports();
      void fetchQueue();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error.', tone: 'error' });
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    const confirmed = await confirmDialog({
      title: 'Delete Report Record',
      message: 'Permanently delete this report record?',
      confirmLabel: 'Delete Report',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/reports?id=${encodeURIComponent(reportId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        await alertDialog({ title: 'Delete Failed', message: data.error || 'Failed to delete report.', tone: 'error' });
        return;
      }
      setActionMessage('Report deleted.');
      void fetchCommunityReports();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error.', tone: 'error' });
    }
  };

  const handleOpenTicket = async (ticket: DmcaTicketItem) => {
    setSelectedTicket(ticket);
    setTargetTicketStatus(getNormalizedDmcaStatus(ticket.status));
    setResolutionReasonInput(ticket.resolutionReason || '');
    setStatusFeedback('');
    setTicketReplyText('');
    setLoadingTicketMessages(true);
    try {
      const res = await fetch('/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'lookup', token: ticket.token }),
      });
      const data = await res.json();
      setTicketMessages(res.ok && data.messages ? data.messages : []);
    } catch {
      setTicketMessages([]);
    } finally {
      setLoadingTicketMessages(false);
    }
  };

  const handleDmcaQuickAction = async (
    ticket: DmcaTicketItem,
    mode: 'hold' | 'restrict' | 'reject',
    customReason?: string
  ) => {
    const status = mode === 'reject' ? 'rejected' : 'pending';
    const restrictAlbum = mode === 'restrict';
    const resolutionReason =
      customReason?.trim() ||
      (mode === 'hold'
        ? 'Held for user reply / clarification.'
        : mode === 'restrict'
        ? 'Album restricted pending DMCA review.'
        : 'DMCA notice rejected.');

    try {
      const res = await fetch('/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_status',
          ticketId: ticket.id,
          status,
          resolutionReason,
          restrictAlbum,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        await alertDialog({ title: 'DMCA Update Failed', message: data.error || 'Failed to update DMCA ticket.', tone: 'error' });
        return;
      }
      setActionMessage(
        mode === 'hold'
          ? `DMCA ${ticket.token} held for user reply.`
          : mode === 'restrict'
          ? `Target album restricted for ${ticket.token}.`
          : `DMCA ${ticket.token} rejected.`
      );
      setTimeout(() => setActionMessage(null), 4000);
      setAlbumActionModal(null);
      void fetchQueue();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error.', tone: 'error' });
    }
  };

  const handleConfirmActionReasonModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!albumActionModal) return;
    if (actionReasonPreset === 'Other' && !actionReasonDetails.trim()) {
      await alertDialog({
        title: 'Reason Required',
        message: 'Please describe the reason in the text box when choosing Other.',
        tone: 'info',
      });
      return;
    }
    const finalReason = actionReasonDetails.trim()
      ? `${actionReasonPreset}: ${actionReasonDetails.trim()}`
      : actionReasonPreset;

    setSubmittingActionModal(true);
    try {
      if (albumActionModal.dmcaTicket) {
        await handleDmcaQuickAction(
          albumActionModal.dmcaTicket,
          albumActionModal.action === 'restrict' ? 'restrict' : 'reject',
          finalReason
        );
      } else if (albumActionModal.reportId) {
        if (albumActionModal.action === 'restrict') {
          await handleUpdateReport(albumActionModal.reportId, 'resolved', true, finalReason);
        } else {
          await handleUpdateReport(albumActionModal.reportId, 'dismissed', false, finalReason);
        }
      } else {
        await handleAlbumAction(albumActionModal.entityId, albumActionModal.action, finalReason);
      }
    } finally {
      setSubmittingActionModal(false);
    }
  };

  const handleUpdateTicketStatus = async (e: React.FormEvent, restrictAlbum = false) => {
    e.preventDefault();
    if (!selectedTicket || !resolutionReasonInput.trim()) return;
    setUpdatingStatus(true);
    setStatusFeedback('');
    try {
      const res = await fetch('/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_status',
          ticketId: selectedTicket.id,
          status: targetTicketStatus,
          resolutionReason: resolutionReasonInput.trim(),
          restrictAlbum,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusFeedback(data.error || 'Update failed.');
        return;
      }
      setSelectedTicket(data.ticket);
      setTicketMessages(data.messages || []);
      setStatusFeedback('Ticket updated.');
      void fetchQueue();
    } catch {
      setStatusFeedback('Network error.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSendTicketReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !ticketReplyText.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      const res = await fetch('/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reply',
          ticketId: selectedTicket.id,
          message: ticketReplyText.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.messages) {
        setTicketMessages(data.messages);
        setTicketReplyText('');
      }
    } finally {
      setSendingReply(false);
    }
  };

  const isAdmin = currentUser?.role === 'admin';
  const pendingQueue = useMemo(() => albums.filter((a) => a.status === 'pending_review'), [albums]);
  const restrictedAlbums = useMemo(() => albums.filter((a) => a.status === 'restricted'), [albums]);
  const restrictedReports = useMemo(() => {
    const visibleRestrictedIds = new Set(restrictedAlbums.map((a) => a.id));
    return communityReports.filter(
      (r) =>
        r.album?.status === 'restricted' &&
        !visibleRestrictedIds.has(r.entityId) &&
        !(r.album?.id && visibleRestrictedIds.has(r.album.id))
    );
  }, [communityReports, restrictedAlbums]);

  const filteredPending = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    if (!q) return pendingQueue;
    return pendingQueue.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.author.username.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q)
    );
  }, [pendingQueue, pendingSearch]);

  const filteredReports = useMemo(() => {
    return communityReports
      .filter((rep) => {
        const matchStatus = !isAdmin
          ? rep.status === 'pending'
          : reportStatusFilter === 'all' || rep.status === reportStatusFilter;
        const q = reportSearch.trim().toLowerCase();
        const matchQ =
          !q ||
          rep.reason.toLowerCase().includes(q) ||
          (rep.album?.title || '').toLowerCase().includes(q) ||
          rep.entityId.toLowerCase().includes(q);
        return matchStatus && matchQ;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [communityReports, reportStatusFilter, reportSearch, isAdmin]);

  const filteredDmca = useMemo(() => {
    if (dmcaStatusFilter === 'all') return dmcaTickets;
    return dmcaTickets.filter((t) => getNormalizedDmcaStatus(t.status) === dmcaStatusFilter);
  }, [dmcaTickets, dmcaStatusFilter]);

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#08090d]">
        <div className="w-8 h-8 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center space-y-4">
        <ShieldAlert className="w-12 h-12 text-pink-500" />
        <h1 className="text-xl font-black text-white">Staff Access Required</h1>
        <p className="text-xs text-zinc-400 max-w-sm">
          This portal is restricted to verified moderators and administrators.
        </p>
        <Link href="/albums" className="px-4 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-bold text-white">
          Return to Albums
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#08090d] text-zinc-100 pb-24 md:pb-12">
      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 animate-fade-in">
        {/* Compact Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-pink-500/15 border border-pink-500/30 text-pink-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <span>Moderation</span>
                <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-bold uppercase text-zinc-300">
                  {currentUser.role}
                </span>
              </h1>
              <p className="text-[11px] text-zinc-400">Dashboard, Approve Albums, Reports &amp; DMCA</p>
            </div>
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2">
              <a
                href="/api/moderation/export"
                download
                className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/10 text-[11px] font-bold text-zinc-200 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">CSV</span>
              </a>
              <Link
                href="/admin"
                className="px-2.5 py-1.5 rounded-xl bg-pink-600 hover:bg-pink-500 text-[11px] font-bold text-white"
              >
                Admin
              </Link>
            </div>
          )}
        </div>

        {/* Exact 4 Tabs for Moderator (+ Restricted tab for Admin) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 whitespace-nowrap">
          <button
            onClick={() => setActiveTab('dashboard')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'dashboard' ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-300'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Dashboard</span>
          </button>

          <button
            onClick={() => setActiveTab('pending')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'pending' ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-300'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Approve Albums ({pendingQueue.length})</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('reports');
              void fetchCommunityReports();
            }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'reports' ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-300'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
            <span>Reports ({communityReports.filter((r) => r.status === 'pending').length})</span>
          </button>

          <button
            onClick={() => setActiveTab('dmca')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'dmca' ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-300'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            <span>DMCA ({dmcaTickets.filter((t) => isPendingDmcaStatus(t.status)).length})</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('chat');
              void fetchStaffChat();
            }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'chat' ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-300'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat</span>
          </button>

          {isAdmin && (
            <button
              onClick={() => setActiveTab('restricted')}
              className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'restricted' ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-300'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Restricted ({restrictedAlbums.length})</span>
            </button>
          )}
        </div>

        {actionMessage && (
          <div className="px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center justify-between">
            <span>{actionMessage}</span>
            <button onClick={() => setActionMessage(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* TAB 1: DASHBOARD (Restricted Albums + Paginated Audit Logs + 5-Month Bar Graph at bottom) */}
        {activeTab === 'dashboard' && (
          <section className="space-y-4">
            {/* Restricted Albums (not deleted by admin) */}
            <div className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Restricted Albums ({restrictedAlbums.length})
              </h2>
              {restrictedAlbums.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-500">
                  No restricted albums visible.
                </div>
              ) : (
                <div className="space-y-3">
                  {restrictedAlbums.map((album) => {
                    const pics = album.picCount ?? album.media.filter((m) => m.mediaType === 'image').length;
                    const vids = album.vidCount ?? album.media.filter((m) => m.mediaType === 'video').length;
                    return (
                      <div key={album.id} className="p-3.5 sm:p-4 rounded-2xl bg-[#121216] border border-zinc-800/90 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-pink-500/15 border border-pink-500/40 text-pink-300 text-[10px] font-black uppercase">
                            RESTRICTED
                          </span>
                          <Link href={`/albums/${album.id}`} target="_blank" className="text-sm font-bold text-white hover:text-pink-400">
                            {album.title}
                          </Link>
                          <div className="ml-auto flex items-center gap-1.5 text-[11px] text-zinc-300 shrink-0">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-bold">
                              <ImageIcon className="w-3 h-3 text-emerald-400" />
                              <span>{pics}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-bold">
                              <Film className="w-3 h-3 text-sky-400" />
                              <span>{vids}</span>
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                          <span className="font-mono text-zinc-500">#{album.id.slice(0, 10)}</span>
                          <span>·</span>
                          <span className="font-semibold text-zinc-300">
                            {album.author.username === 'anonymous' ? 'Anonymous' : `@${album.author.username}`}
                          </span>
                          <span>·</span>
                          <span>{formatModTimeAgo(album.createdAt)}</span>
                        </div>

                        {(album.restrictionReason || album.restrictedBy) && (
                          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 font-bold text-amber-300">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>
                                Restricted by {album.restrictedBy ? `@${album.restrictedBy}` : 'Moderation'}
                              </span>
                              {album.restrictedAt && (
                                <span className="text-[10px] font-normal text-amber-200/70">
                                  · {formatModTimeAgo(album.restrictedAt)}
                                </span>
                              )}
                            </div>
                            {album.restrictionReason && (
                              <p className="text-zinc-200 whitespace-pre-wrap break-words">
                                {album.restrictionReason}
                              </p>
                            )}
                          </div>
                        )}

                        <MediaStrip albumId={album.id} media={album.media} />

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            onClick={() => void handleAlbumAction(album.id, 'restore')}
                            className="px-3 py-1.5 rounded-full bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Unrestrict</span>
                          </button>
                          {isAdmin && (
                            <button
                              onClick={async () => {
                                const confirmed = await confirmDialog({
                                  title: 'Move Album to Recycle Bin',
                                  message: `Move "${album.title}" to Recycle Bin?`,
                                  confirmLabel: 'Move to Bin',
                                  tone: 'danger',
                                });
                                if (confirmed) {
                                  void handleAlbumAction(album.id, 'delete');
                                }
                              }}
                              className="px-3 py-1.5 rounded-full bg-pink-600/15 hover:bg-pink-600/30 border border-pink-500/40 text-pink-400 text-xs font-bold inline-flex items-center gap-1 cursor-pointer ml-auto"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Individually Restricted Pics & Videos (Visible to Admin / Restricting Mod) */}
            {restrictedMedia.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Restricted Pics &amp; Videos ({restrictedMedia.length})
                </h2>
                <div className="space-y-2.5">
                  {restrictedMedia.map((item) => (
                    <div key={item.id} className="p-3 rounded-2xl bg-[#121216] border border-zinc-800/90 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Link
                          href={`/albums/${item.albumId}`}
                          target="_blank"
                          className="w-12 h-14 rounded-xl overflow-hidden bg-black border border-zinc-800 shrink-0 flex items-center justify-center"
                        >
                          {item.posterPath || item.mediaType === 'image' ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={item.posterPath || item.filePath} alt={item.originalName} className="w-full h-full object-cover" />
                          ) : (
                            <Film className="w-5 h-5 text-sky-400" />
                          )}
                        </Link>
                        <div className="min-w-0 space-y-0.5 text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-black uppercase">
                              {item.mediaType}
                            </span>
                            <Link href={`/albums/${item.albumId}`} target="_blank" className="font-bold text-white hover:text-pink-400 truncate">
                              {item.albumTitle}
                            </Link>
                          </div>
                          <p className="text-[11px] font-mono text-zinc-400 truncate">
                            {item.formattedName || item.originalName} · @{item.authorUsername}
                          </p>
                          {item.restrictionNotes && (
                            <p className="text-[11px] text-zinc-300 truncate">{item.restrictionNotes}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => void handleRestrictedMediaAction(item.id, 'restore')}
                          className="px-3 py-1.5 rounded-full bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Unrestrict</span>
                        </button>
                        {isAdmin && (
                          <button
                            onClick={async () => {
                              const confirmed = await confirmDialog({
                                title: 'Delete Restricted File',
                                message: `Permanently delete restricted file "${item.originalName}"?`,
                                confirmLabel: 'Delete File',
                                tone: 'danger',
                              });
                              if (confirmed) {
                                void handleRestrictedMediaAction(item.id, 'delete');
                              }
                            }}
                            className="px-3 py-1.5 rounded-full bg-pink-600/15 hover:bg-pink-600/30 border border-pink-500/40 text-pink-400 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Audit Logs & Work (Scoped to self for mods; Filterable All/Admins/Mods for admins) */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    {isAdmin ? 'Audit Logs & Work' : 'My Moderation Activity'}
                  </h2>
                  {!isAdmin && (
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Your actions &amp; admin responses on restricted items
                    </p>
                  )}
                </div>
                {isAdmin && (
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900 border border-zinc-800">
                    {(
                      [
                        { id: 'all', label: 'All Staff' },
                        { id: 'admin', label: 'Admins Only' },
                        { id: 'moderator', label: 'Moderators Only' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setLogRoleFilter(opt.id);
                          setAuditPage(1);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                          logRoleFilter === opt.id
                            ? 'bg-[#ec4899] text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {(() => {
                const filteredLogs = isAdmin
                  ? logs.filter((l) =>
                      logRoleFilter === 'all' ? true : l.moderator.role === logRoleFilter
                    )
                  : logs;

                if (filteredLogs.length === 0) {
                  return (
                    <div className="p-6 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-500">
                      No moderation actions logged yet.
                    </div>
                  );
                }

                const perPage = 10;
                const totalPages = Math.max(1, Math.ceil(filteredLogs.length / perPage));
                const safePage = Math.min(auditPage, totalPages);
                const pageLogs = filteredLogs.slice((safePage - 1) * perPage, safePage * perPage);
                const pageNums: (number | '...')[] = [];
                if (totalPages <= 5) {
                  for (let p = 1; p <= totalPages; p++) pageNums.push(p);
                } else {
                  pageNums.push(1);
                  if (safePage > 3) pageNums.push('...');
                  for (let p = Math.max(2, safePage - 1); p <= Math.min(totalPages - 1, safePage + 1); p++) {
                    pageNums.push(p);
                  }
                  if (safePage < totalPages - 2) pageNums.push('...');
                  pageNums.push(totalPages);
                }
                return (
                  <div className="space-y-2">
                    <div className="rounded-2xl bg-[#121216] border border-zinc-800 overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-800 bg-zinc-900/60 text-zinc-400 text-[11px]">
                              <th className="py-2.5 px-3 font-bold whitespace-nowrap">User</th>
                              <th className="py-2.5 px-3 font-bold whitespace-nowrap">Action</th>
                              <th className="py-2.5 px-3 font-bold whitespace-nowrap">Target ID</th>
                              <th className="py-2.5 px-3 font-bold">Reason</th>
                              <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">When</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-800/70">
                            {pageLogs.map((l) => {
                              const isExpanded = Boolean(expandedItems[l.id]);
                              const reasonText = l.reason || '—';
                              const isRestoreOrApprove = l.action === 'restore' || l.action === 'approve';
                              const isRecycleBinRestore =
                                l.action === 'restore' && /recycle bin/i.test(l.reason || '');
                              const isUnrestrict = l.action === 'restore' && !isRecycleBinRestore;
                              const actionBadgeClass = isRestoreOrApprove
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : l.action === 'delete'
                                  ? 'bg-red-500/15 border-red-500/40 text-red-300'
                                  : l.action === 'restrict'
                                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                    : 'bg-pink-500/15 border-pink-500/30 text-pink-300';
                              const actionLabel = isRecycleBinRestore
                                ? l.moderator.role === 'admin'
                                  ? 'Admin Restored'
                                  : 'Restored'
                                : isUnrestrict
                                  ? l.moderator.role === 'admin'
                                    ? 'Admin Unrestricted'
                                    : 'Unrestricted'
                                  : l.action === 'approve'
                                    ? l.isAdminFollowUp
                                      ? 'Admin Approved'
                                      : 'approve'
                                    : l.action === 'delete'
                                      ? l.isAdminFollowUp
                                        ? 'Admin Deleted'
                                        : 'delete'
                                      : l.action;
                              const rowHighlightClass = l.isAdminFollowUp
                                ? isRestoreOrApprove
                                  ? 'bg-emerald-500/[0.04]'
                                  : l.action === 'delete'
                                    ? 'bg-red-500/[0.04]'
                                    : ''
                                : '';
                              return (
                                <tr key={l.id} className={`hover:bg-zinc-900/40 align-top ${rowHighlightClass}`}>
                                  <td className="py-2.5 px-3 font-bold text-white whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1.5">
                                      <span>@{l.moderator.username}</span>
                                      {l.moderator.role && (
                                        <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[9px] font-black uppercase text-zinc-300">
                                          {l.moderator.role === 'admin' ? 'ADMIN' : 'MOD'}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <span className={`px-2 py-0.5 rounded border font-bold uppercase text-[10px] ${actionBadgeClass}`}>
                                      {actionLabel}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                                    {l.albumId ? (
                                      <div className="inline-flex items-center gap-1.5">
                                        <Link
                                          href={`/albums/${l.albumId}`}
                                          target="_blank"
                                          className="text-sky-400 hover:text-sky-300 hover:underline inline-flex items-center gap-1"
                                          title={`Open album ${l.albumId}`}
                                        >
                                          <span>{l.entityId.slice(0, 8)}</span>
                                        </Link>
                                        {l.entityType === 'media' && (
                                          <span className="px-1 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[9px] font-sans font-bold uppercase text-zinc-400">
                                            MEDIA
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="inline-flex items-center gap-1.5">
                                        <span className="text-zinc-400" title={l.entityId}>
                                          {l.entityId.slice(0, 8)}
                                        </span>
                                        {l.entityType === 'media' && (
                                          <span className="px-1 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[9px] font-sans font-bold uppercase text-zinc-400">
                                            MEDIA
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-zinc-300 max-w-[180px] sm:max-w-[320px]">
                                    <div
                                      onClick={() =>
                                        setExpandedItems((prev) => ({ ...prev, [l.id]: !prev[l.id] }))
                                      }
                                      className={`${isExpanded ? 'whitespace-normal break-words' : 'truncate'} cursor-pointer hover:text-white`}
                                      title={reasonText}
                                    >
                                      {reasonText}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[11px] text-zinc-500 whitespace-nowrap">
                                    {formatModTimeAgo(l.createdAt)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    {totalPages > 1 && (
                      <div className="flex items-center justify-center gap-1.5 pt-1">
                        {pageNums.map((p, idx) =>
                          p === '...' ? (
                            <span key={`dots-${idx}`} className="px-2 text-xs text-zinc-500">...</span>
                          ) : (
                            <button
                              key={p}
                              type="button"
                              onClick={() => setAuditPage(p)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                                safePage === p
                                  ? 'bg-[#ec4899] text-white'
                                  : 'bg-[#121216] border border-zinc-800 text-zinc-300 hover:border-pink-500/50'
                              }`}
                            >
                              {p}
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* 5-Month Actions Performed Bar Graph (at end of Dashboard) */}
            {(() => {
              const series = stats?.monthlySeries || [];
              const maxVal = Math.max(1, ...series.map((b) => b.count));
              const midVal = Math.round(maxVal / 2);
              return (
                <div className="p-4 rounded-2xl bg-[#121216] border border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                      Monthly Actions Performed
                    </h2>
                    <span className="text-xs font-mono font-bold text-pink-400">
                      {stats?.yearRangeLabel || new Date().getFullYear()}
                    </span>
                  </div>

                  <div className="flex items-stretch gap-2 h-40 pt-4 px-2.5 bg-zinc-950/70 rounded-xl border border-zinc-800/80 pb-3">
                    {/* Y-Axis: Number of actions */}
                    <div className="flex flex-col justify-between text-[10px] font-mono text-zinc-500 pb-5 pr-1 border-r border-zinc-800/80 select-none">
                      <span>{maxVal}</span>
                      <span>{midVal}</span>
                      <span>0</span>
                    </div>

                    {/* X-Axis: 5 Months */}
                    <div className="flex-1 grid grid-cols-5 gap-2 items-end h-full">
                      {series.map((bar) => {
                        const pct = bar.count > 0 ? Math.max(10, Math.round((bar.count / maxVal) * 100)) : 4;
                        return (
                          <div key={bar.key} className="flex flex-col items-center justify-end h-full gap-1">
                            <span className="text-[11px] font-black text-white font-mono">{bar.count}</span>
                            <div className="w-full max-w-[38px] flex-1 flex items-end">
                              <div
                                className="w-full rounded-t-lg bg-[#ec4899] transition-all duration-300"
                                style={{ height: `${pct}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-bold text-zinc-400">{bar.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {/* TAB 2: APPROVE ALBUMS */}
        {activeTab === 'pending' && (
          <section className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search pending albums..."
                value={pendingSearch}
                onChange={(e) => setPendingSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#121216] border border-zinc-800 text-xs text-white outline-none focus:border-pink-500"
              />
            </div>

            {loadingQueue ? (
              <div className="py-12 flex justify-center">
                <div className="w-7 h-7 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
              </div>
            ) : filteredPending.length === 0 ? (
              <div className="p-10 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-400">
                No pending albums to approve.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredPending.map((album) => {
                  const pics = album.picCount ?? album.media.filter((m) => m.mediaType === 'image').length;
                  const vids = album.vidCount ?? album.media.filter((m) => m.mediaType === 'video').length;
                  return (
                    <div key={album.id} className="p-3.5 sm:p-4 rounded-2xl bg-[#121216] border border-zinc-800/90 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-black uppercase">
                          PENDING
                        </span>
                        <Link href={`/albums/${album.id}`} target="_blank" className="text-sm font-bold text-white hover:text-pink-400">
                          {album.title}
                        </Link>
                        <div className="ml-auto flex items-center gap-1.5 text-[11px] text-zinc-300 shrink-0">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-bold">
                            <ImageIcon className="w-3 h-3 text-emerald-400" />
                            <span>{pics}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-bold">
                            <Film className="w-3 h-3 text-sky-400" />
                            <span>{vids}</span>
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                        <span className="font-mono text-zinc-500">#{album.id.slice(0, 10)}</span>
                        <span>·</span>
                        <span className="font-semibold text-zinc-300">
                          {album.author.username === 'anonymous' ? 'Anonymous' : `@${album.author.username}`}
                        </span>
                        <span>·</span>
                        <span>{formatModTimeAgo(album.createdAt)}</span>
                      </div>

                      <MediaStrip albumId={album.id} media={album.media} />

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          onClick={() => void handleAlbumAction(album.id, 'approve')}
                          className="px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          onClick={() =>
                            openActionReasonModal({
                              entityId: album.id,
                              title: album.title,
                              action: 'restrict',
                            })
                          }
                          className="px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>Restrict</span>
                        </button>
                        <button
                          onClick={() =>
                            openActionReasonModal({
                              entityId: album.id,
                              title: album.title,
                              action: 'reject',
                            })
                          }
                          className="px-3 py-1.5 rounded-full bg-zinc-900 hover:bg-pink-500/20 border border-zinc-700 hover:border-pink-500/40 text-zinc-200 hover:text-pink-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                        {isAdmin && (
                          <button
                            onClick={async () => {
                              const confirmed = await confirmDialog({
                                title: 'Move Album to Recycle Bin',
                                message: `Move "${album.title}" to Recycle Bin?`,
                                confirmLabel: 'Move to Bin',
                                tone: 'danger',
                              });
                              if (confirmed) {
                                void handleAlbumAction(album.id, 'delete');
                              }
                            }}
                            className="px-3 py-1.5 rounded-full bg-pink-600/20 hover:bg-pink-600/30 border border-pink-500/40 text-pink-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer ml-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 3: REPORTS */}
        {activeTab === 'reports' && (
          <section className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search reports..."
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#121216] border border-zinc-800 text-xs text-white outline-none focus:border-pink-500"
              />
            </div>

            {isAdmin && (
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {(['pending', 'resolved', 'dismissed', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setReportStatusFilter(st)}
                    className={`px-3 py-1 rounded-full text-xs font-bold capitalize cursor-pointer ${
                      reportStatusFilter === st ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            )}

            {loadingReports ? (
              <div className="py-12 flex justify-center">
                <div className="w-7 h-7 border-2 border-pink-500/30 border-t-pink-500 rounded-full animate-spin" />
              </div>
            ) : filteredReports.length === 0 ? (
              <div className="p-10 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-400">
                No {reportStatusFilter} reports found.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredReports.map((rep) => {
                  const key = `rep:${rep.id}`;
                  const isExpanded = Boolean(expandedItems[key]);
                  return (
                    <div key={rep.id} className="p-3.5 sm:p-4 rounded-2xl bg-[#121216] border border-zinc-800/90 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-black uppercase">
                          {rep.reportCount || 1} {(rep.reportCount || 1) === 1 ? 'REPORT' : 'REPORTS'}
                        </span>
                        {rep.album ? (
                          <Link href={`/albums/${rep.album.id}`} target="_blank" rel="noopener noreferrer" className="text-sm font-bold text-white hover:text-pink-400">
                            {rep.album.title}
                          </Link>
                        ) : (
                          <span className="text-xs font-bold text-zinc-400 font-mono">#{rep.entityId.slice(0, 12)}</span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                        <span className="font-mono text-zinc-500">#{rep.entityId.slice(0, 10)}</span>
                        {rep.album?.authorUsername && (
                          <>
                            <span>·</span>
                            <Link href={`/users/${encodeURIComponent(rep.album.authorUsername)}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-zinc-300 hover:text-white">
                              @{rep.album.authorUsername}
                            </Link>
                          </>
                        )}
                        <span>·</span>
                        <span>{formatModTimeAgo(rep.createdAt)}</span>
                      </div>

                      <div className="space-y-1">
                        <div className="text-xs font-bold text-pink-400 capitalize">
                          {rep.category.replace('_', ' ')}
                        </div>
                        <p className={`text-xs font-normal text-zinc-200 leading-relaxed ${isExpanded ? '' : 'line-clamp-2'}`}>
                          <LinkifiedText text={rep.reason} />
                        </p>
                        {rep.reason.length > 90 && (
                          <button
                            type="button"
                            onClick={() => setExpandedItems((prev) => ({ ...prev, [key]: !prev[key] }))}
                            className="text-[11px] font-bold text-pink-400 hover:text-pink-300 cursor-pointer"
                          >
                            {isExpanded ? 'Show less' : 'Expand full reason'}
                          </button>
                        )}
                      </div>

                      {rep.album && (
                        <div className="flex items-center gap-2 text-[11px] text-zinc-300">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800">
                            <ImageIcon className="w-3 h-3 text-zinc-400" />
                            <span>{rep.album.mediaCount ?? 0}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800">
                            <Eye className="w-3 h-3 text-zinc-400" />
                            <span>{rep.album.viewCount ?? 0}</span>
                          </span>
                        </div>
                      )}

                      {rep.album?.media && <MediaStrip albumId={rep.album.id} media={rep.album.media} />}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {rep.status === 'pending' ? (
                          <>
                            <button
                              onClick={() =>
                                openActionReasonModal({
                                  entityId: rep.entityId,
                                  title: rep.album?.title || rep.entityId,
                                  action: 'restrict',
                                  reportId: rep.id,
                                })
                              }
                              className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border transition-all ${
                                rep.album?.status === 'restricted'
                                  ? 'bg-amber-500 text-zinc-950 border-amber-300 shadow-lg shadow-amber-500/25'
                                  : 'bg-zinc-900 hover:bg-amber-500/20 border-zinc-700 hover:border-amber-500/50 text-zinc-200 hover:text-amber-300'
                              }`}
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>{rep.album?.status === 'restricted' ? 'Restricted ✓' : 'Restrict'}</span>
                            </button>
                            <button
                              onClick={() =>
                                openActionReasonModal({
                                  entityId: rep.entityId,
                                  title: rep.album?.title || rep.entityId,
                                  action: 'reject',
                                  reportId: rep.id,
                                })
                              }
                              className="px-3 py-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject / Dismiss</span>
                            </button>
                          </>
                        ) : (
                          <span
                            className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 border ${
                              rep.status === 'resolved'
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50 shadow-sm shadow-emerald-500/20'
                                : 'bg-zinc-900/90 text-zinc-500 border-zinc-800'
                            }`}
                          >
                            {rep.status === 'resolved' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                            <span>{rep.status === 'resolved' ? 'Action Taken: Resolved ✓' : 'Action Taken: Dismissed ✓'}</span>
                          </span>
                        )}
                        {isAdmin && (
                          <button
                            onClick={async () => {
                              if (rep.album) {
                                const confirmed = await confirmDialog({
                                  title: 'Move Album to Recycle Bin',
                                  message: `Move "${rep.album.title}" to Recycle Bin?`,
                                  confirmLabel: 'Move to Bin',
                                  tone: 'danger',
                                });
                                if (confirmed) {
                                  void handleAlbumAction(rep.album.id, 'delete');
                                }
                              } else {
                                void handleDeleteReport(rep.id);
                              }
                            }}
                            className="px-3 py-1.5 rounded-full bg-pink-600/15 hover:bg-pink-600/30 border border-pink-500/40 text-pink-400 text-xs font-bold inline-flex items-center gap-1 cursor-pointer ml-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: DMCA */}
        {activeTab === 'dmca' && (
          <section className="space-y-3">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(['pending', 'all', 'completed', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setDmcaStatusFilter(st)}
                  className={`px-3 py-1 rounded-full text-xs font-bold capitalize cursor-pointer ${
                    dmcaStatusFilter === st ? 'bg-[#ec4899] text-white' : 'bg-[#121216] border border-zinc-800 text-zinc-400'
                  }`}
                >
                  {st === 'completed' ? 'Resolved' : st}
                </button>
              ))}
            </div>

            {filteredDmca.length === 0 ? (
              <div className="p-10 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-400">
                No {dmcaStatusFilter === 'completed' ? 'resolved' : dmcaStatusFilter} DMCA tickets.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDmca.map((ticket) => {
                  const key = `dmca:${ticket.id}`;
                  const isExpanded = Boolean(expandedItems[key]);
                  const rawDueMs =
                    typeof ticket.slaDueAt === 'number'
                      ? ticket.slaDueAt
                      : ticket.slaDueAt
                      ? new Date(ticket.slaDueAt).getTime()
                      : NaN;
                  const dueMs = Number.isFinite(rawDueMs)
                    ? rawDueMs
                    : new Date(ticket.createdAt).getTime() + 24 * 3600000;
                  const remainingHours =
                    Number.isFinite(dueMs) && nowTs
                      ? Math.max(0, Math.floor((dueMs - nowTs) / 3600000))
                      : 24;
                  return (
                    <div key={ticket.id} className="p-3.5 sm:p-4 rounded-2xl bg-[#121216] border border-zinc-800/90 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-violet-300 font-mono text-[10px] font-bold">
                            {ticket.token}
                          </span>
                          {ticket.targetAlbum ? (
                            <Link href={`/albums/${ticket.targetAlbum.id}`} target="_blank" rel="noopener noreferrer" className="text-sm font-bold text-white hover:text-pink-400">
                              {ticket.targetAlbum.title}
                            </Link>
                          ) : (
                            <span className="text-xs font-bold text-zinc-300">{ticket.fullName}</span>
                          )}
                        </div>
                        {isPendingDmcaStatus(ticket.status) && (
                          <span className="px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-300 border border-pink-500/30 text-[10px] font-bold">
                            {remainingHours}h SLA
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-2">
                        <span>Claimant: {ticket.fullName}</span>
                        <span>·</span>
                        <span>{formatModTimeAgo(ticket.createdAt)}</span>
                      </div>

                      <div className="space-y-1">
                        <div className="text-xs font-bold text-pink-400">DMCA Takedown</div>
                        <p className={`text-xs font-normal text-zinc-200 leading-relaxed ${isExpanded ? '' : 'line-clamp-2'}`}>
                          <LinkifiedText text={ticket.workDescription} />
                        </p>
                        <div className="text-[11px] text-zinc-400 break-all">
                          <strong className="text-zinc-300">URLs:</strong>{' '}
                          <LinkifiedText text={ticket.infringingUrls} />
                        </div>
                        {ticket.workDescription.length > 90 && (
                          <button
                            type="button"
                            onClick={() => setExpandedItems((prev) => ({ ...prev, [key]: !prev[key] }))}
                            className="text-[11px] font-bold text-pink-400 hover:text-pink-300 cursor-pointer"
                          >
                            {isExpanded ? 'Show less' : 'Expand full reason'}
                          </button>
                        )}
                      </div>

                      {ticket.targetAlbum && <MediaStrip albumId={ticket.targetAlbum.id} media={ticket.targetAlbum.media} />}

                      {(() => {
                        const isCompleted = isCompletedDmcaStatus(ticket.status);
                        const isRejected = isRejectedDmcaStatus(ticket.status);
                        const isAlbumRestricted = ticket.targetAlbum?.status === 'restricted';
                        return (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              onClick={() => void handleOpenTicket(ticket)}
                              className="px-3 py-1.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>Reply / Details</span>
                            </button>
                            <button
                              disabled={isCompleted || isRejected}
                              onClick={() => void handleDmcaQuickAction(ticket, 'hold')}
                              className={`px-3 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1 transition-all ${
                                isCompleted || isRejected
                                  ? 'bg-zinc-950 border-zinc-800/70 text-zinc-600 cursor-not-allowed opacity-60'
                                  : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200 cursor-pointer'
                              }`}
                            >
                              <PauseCircle className="w-3.5 h-3.5 text-sky-400" />
                              <span>Hold for User Reply</span>
                            </button>
                            <button
                              disabled={isCompleted || isRejected || isAlbumRestricted}
                              onClick={() =>
                                openActionReasonModal({
                                  entityId: ticket.targetAlbum?.id || ticket.id,
                                  title: ticket.targetAlbum?.title || ticket.token,
                                  action: 'restrict',
                                  dmcaTicket: ticket,
                                })
                              }
                              className={`px-3 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1 transition-all ${
                                isAlbumRestricted || isCompleted
                                  ? 'bg-amber-500 text-zinc-950 border-amber-300 shadow-lg shadow-amber-500/25 cursor-default'
                                  : isRejected
                                  ? 'bg-zinc-950 border-zinc-800/70 text-zinc-600 cursor-not-allowed opacity-60'
                                  : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/40 text-amber-300 cursor-pointer'
                              }`}
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>{isCompleted ? 'Takedown Completed ✓' : isAlbumRestricted ? 'Restricted ✓' : 'Restrict'}</span>
                            </button>
                            <button
                              disabled={isCompleted || isRejected}
                              onClick={() =>
                                openActionReasonModal({
                                  entityId: ticket.targetAlbum?.id || ticket.id,
                                  title: ticket.targetAlbum?.title || ticket.token,
                                  action: 'reject',
                                  dmcaTicket: ticket,
                                })
                              }
                              className={`px-3 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1 transition-all ${
                                isRejected
                                  ? 'bg-pink-600 text-white border-pink-400 shadow-lg shadow-pink-500/25 cursor-default'
                                  : isCompleted
                                  ? 'bg-zinc-950 border-zinc-800/70 text-zinc-600 cursor-not-allowed opacity-60'
                                  : 'bg-pink-600/20 hover:bg-pink-600/30 border-pink-500/40 text-pink-300 cursor-pointer'
                              }`}
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{isRejected ? 'Rejected ✓' : 'Reject'}</span>
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 5 (ADMIN ONLY): SEPARATE RESTRICTED ITEMS (ALBUMS + REPORTS SEPARATELY) */}
        {isAdmin && activeTab === 'restricted' && (
          <section className="space-y-6">
            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Restricted Albums ({restrictedAlbums.length})
              </h2>
              {restrictedAlbums.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-500">
                  No restricted albums.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {restrictedAlbums.map((a) => {
                    const linkedReports = communityReports.filter(
                      (rep) => rep.entityId === a.id || rep.album?.id === a.id
                    );
                    return (
                    <div key={a.id} className="p-3.5 rounded-2xl bg-[#121216] border border-zinc-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <Link href={`/albums/${a.id}`} target="_blank" className="font-bold text-white hover:text-pink-400">
                            {a.title}
                          </Link>
                          <div className="text-[11px] text-zinc-400">@{a.author.username} · {formatModTimeAgo(a.createdAt)}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => void handleAlbumAction(a.id, 'restore')}
                            className="px-3 py-1 rounded-full bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-bold cursor-pointer"
                          >
                            Unrestrict
                          </button>
                          <button
                            onClick={async () => {
                              const confirmed = await confirmDialog({
                                title: 'Move Album to Recycle Bin',
                                message: `Move "${a.title}" to Recycle Bin?`,
                                confirmLabel: 'Move to Bin',
                                tone: 'danger',
                              });
                              if (confirmed) {
                                void handleAlbumAction(a.id, 'delete');
                              }
                            }}
                            className="px-3 py-1 rounded-full bg-pink-600/20 border border-pink-500/40 text-pink-300 font-bold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>

                      {(a.restrictionReason || a.restrictedBy) && (
                        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-bold text-amber-300">
                            <Lock className="w-3 h-3 shrink-0" />
                            <span>
                              Restricted by {a.restrictedBy ? `@${a.restrictedBy}` : 'Moderation'}
                            </span>
                            {a.restrictedAt && (
                              <span className="text-[10px] font-normal text-amber-200/70">
                                · {formatModTimeAgo(a.restrictedAt)}
                              </span>
                            )}
                          </div>
                          {a.restrictionReason && (
                            <p className="text-zinc-200 whitespace-pre-wrap break-words">
                              {a.restrictionReason}
                            </p>
                          )}
                        </div>
                      )}

                      {linkedReports.length > 0 && (
                        <div className="space-y-1.5">
                          {linkedReports.map((rep) => (
                            <div
                              key={rep.id}
                              className="p-2.5 rounded-xl bg-pink-500/10 border border-pink-500/30 flex flex-wrap items-start justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-1.5 font-bold text-pink-300">
                                  <Flag className="w-3 h-3 shrink-0" />
                                  <span className="capitalize">Report: {rep.category.replace('_', ' ')}</span>
                                </div>
                                <p className="text-zinc-200 break-words">
                                  <LinkifiedText text={rep.reason} />
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDeleteReport(rep.id)}
                                className="px-2.5 py-1 rounded-full bg-pink-600/20 hover:bg-pink-600/30 border border-pink-500/40 text-pink-300 text-[10px] font-bold cursor-pointer shrink-0"
                              >
                                Delete Report
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <MediaStrip albumId={a.id} media={a.media} />
                    </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Restricted Reports ({restrictedReports.length})
              </h2>
              {restrictedReports.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-500">
                  No restricted reports.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {restrictedReports.map((rep) => (
                    <div key={rep.id} className="p-3.5 rounded-2xl bg-[#121216] border border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-bold text-pink-400 capitalize">{rep.category.replace('_', ' ')}</span>
                        <span className="text-zinc-400"> — {rep.album?.title || rep.entityId}</span>
                        <p className="text-[11px] text-zinc-300 mt-0.5"><LinkifiedText text={rep.reason} /></p>
                      </div>
                      <button
                        onClick={() => void handleDeleteReport(rep.id)}
                        className="px-3 py-1 rounded-full bg-pink-600/20 border border-pink-500/40 text-pink-300 font-bold cursor-pointer"
                      >
                        Delete Report
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Restricted Pics &amp; Videos ({restrictedMedia.length})
              </h2>
              {restrictedMedia.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[#121216] border border-zinc-800 text-center text-xs text-zinc-500">
                  No individually restricted pics or videos.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {restrictedMedia.map((item) => (
                    <div key={item.id} className="p-3.5 rounded-2xl bg-[#121216] border border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        <Link
                          href={`/albums/${item.albumId}`}
                          target="_blank"
                          className="w-11 h-12 rounded-xl overflow-hidden bg-black border border-zinc-800 shrink-0 flex items-center justify-center"
                        >
                          {item.posterPath || item.mediaType === 'image' ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={item.posterPath || item.filePath} alt={item.originalName} className="w-full h-full object-cover" />
                          ) : (
                            <Film className="w-4 h-4 text-sky-400" />
                          )}
                        </Link>
                        <div className="min-w-0">
                          <Link href={`/albums/${item.albumId}`} target="_blank" className="font-bold text-white hover:text-pink-400">
                            {item.albumTitle}
                          </Link>
                          <div className="text-[11px] text-zinc-400 truncate">
                            {item.mediaType.toUpperCase()} · {item.formattedName || item.originalName}
                          </div>
                          {item.restrictionNotes && (
                            <div className="text-[11px] text-zinc-300 truncate">{item.restrictionNotes}</div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => void handleRestrictedMediaAction(item.id, 'restore')}
                          className="px-3 py-1 rounded-full bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-bold cursor-pointer"
                        >
                          Unrestrict
                        </button>
                        <button
                          onClick={async () => {
                            const confirmed = await confirmDialog({
                              title: 'Delete Restricted File',
                              message: `Permanently delete restricted file "${item.originalName}"?`,
                              confirmLabel: 'Delete File',
                              tone: 'danger',
                            });
                            if (confirmed) {
                              void handleRestrictedMediaAction(item.id, 'delete');
                            }
                          }}
                          className="px-3 py-1 rounded-full bg-pink-600/20 border border-pink-500/40 text-pink-300 font-bold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 5: STAFF CHAT */}
        {activeTab === 'chat' && (
          <section className="rounded-2xl bg-[#121216] border border-zinc-800/90 p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-pink-400" />
                <h2 className="text-sm font-bold text-white">Moderator &amp; Admin Staff Chat</h2>
              </div>
              <button
                type="button"
                onClick={() => void fetchStaffChat()}
                className="text-[11px] font-semibold text-zinc-400 hover:text-white cursor-pointer"
              >
                Refresh
              </button>
            </div>

            <div className="max-h-96 overflow-y-auto flex flex-col gap-2.5 pr-1">
              {staffMessages.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-6">No staff messages yet.</p>
              ) : (
                staffMessages.map((msg) => {
                  const isMine = currentUser?.username && msg.senderName === currentUser.username;
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[86%] sm:max-w-lg px-3.5 py-2.5 rounded-2xl text-xs space-y-1.5 shadow-sm ${
                          isMine
                            ? 'bg-[#ec4899] text-white rounded-br-sm border border-pink-400/40'
                            : 'bg-zinc-900/95 border border-zinc-800 text-zinc-200 rounded-bl-sm'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[11px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-bold text-white truncate">@{msg.senderName}</span>
                            {msg.senderRole && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${
                                  isMine
                                    ? 'bg-white/15 text-white border-white/25'
                                    : 'bg-violet-500/20 text-violet-300 border-violet-500/30'
                                }`}
                              >
                                {msg.senderRole === 'admin' ? 'ADMIN' : 'MOD'}
                              </span>
                            )}
                          </div>
                          <span className={`text-[10px] shrink-0 ${isMine ? 'text-white/80' : 'text-zinc-500'}`}>
                            {formatModTimeAgo(msg.createdAt)}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap break-words leading-relaxed">
                          <LinkifiedText
                            text={msg.message}
                            linkClassName={
                              isMine
                                ? 'text-white font-semibold underline underline-offset-2 hover:text-zinc-100 break-all'
                                : 'text-sky-300 hover:text-sky-200 font-semibold underline underline-offset-2 break-all'
                            }
                          />
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={handleSendStaffChat} className="flex gap-2 pt-2 border-t border-zinc-800">
              <input
                type="text"
                placeholder="Message moderation team..."
                value={staffChatInput}
                onChange={(e) => setStaffChatInput(e.target.value)}
                className="flex-1 px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white outline-none focus:border-pink-500"
              />
              <button
                type="submit"
                disabled={sendingStaffChat || !staffChatInput.trim()}
                className="px-4 py-2 rounded-xl bg-[#ec4899] hover:bg-pink-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </section>
        )}

        {/* Unified Restrict / Reject Reason Dialog */}
        {albumActionModal && (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
            <form
              onSubmit={handleConfirmActionReasonModal}
              className="max-w-md w-full rounded-2xl bg-[#121216] border border-zinc-800 p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border shrink-0 ${
                      albumActionModal.action === 'restrict'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                        : 'bg-pink-500/15 border-pink-500/40 text-pink-300'
                    }`}
                  >
                    {albumActionModal.action === 'restrict' ? 'Restrict' : 'Reject'}
                  </span>
                  <h3 className="text-sm font-bold text-white truncate">
                    {albumActionModal.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setAlbumActionModal(null)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Select Reason
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(albumActionModal.action === 'restrict'
                    ? RESTRICT_PRESET_REASONS
                    : REJECT_PRESET_REASONS
                  ).map((preset) => {
                    const active = actionReasonPreset === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setActionReasonPreset(preset)}
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? albumActionModal.action === 'restrict'
                              ? 'bg-amber-500 text-zinc-950 border-amber-400'
                              : 'bg-[#ec4899] text-white border-pink-400'
                            : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-zinc-400">
                  {actionReasonPreset === 'Other' ? 'Describe reason (required)' : 'Additional notes (optional)'}
                </label>
                <textarea
                  rows={3}
                  required={actionReasonPreset === 'Other'}
                  placeholder="Enter reason or moderator notes..."
                  value={actionReasonDetails}
                  onChange={(e) => setActionReasonDetails(e.target.value)}
                  className="w-full p-3 rounded-xl bg-zinc-900 border border-zinc-700 focus:border-pink-500 text-xs text-white outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setAlbumActionModal(null)}
                  className="px-3.5 py-2 rounded-xl bg-zinc-900 text-xs text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingActionModal}
                  className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 ${
                    albumActionModal.action === 'restrict'
                      ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                      : 'bg-[#ec4899] hover:bg-pink-500 text-white'
                  }`}
                >
                  {submittingActionModal
                    ? 'Saving...'
                    : albumActionModal.action === 'restrict'
                    ? 'Confirm Restrict'
                    : 'Confirm Reject'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* DMCA Dossier Modal */}
        {selectedTicket && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="max-w-2xl w-full max-h-[88vh] overflow-y-auto rounded-2xl bg-[#121216] border border-zinc-800 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-violet-300">{selectedTicket.token}</span>
                  <span className="text-xs text-zinc-400">
                    {isCompletedDmcaStatus(selectedTicket.status) ? 'Resolved' : isRejectedDmcaStatus(selectedTicket.status) ? 'Rejected' : 'Pending'}
                  </span>
                </div>
                <button onClick={() => setSelectedTicket(null)} className="p-1.5 rounded-lg bg-zinc-900 text-zinc-300 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="text-xs space-y-1.5">
                <div><strong className="text-white">Claimant:</strong> <span className="text-zinc-300">{selectedTicket.fullName} ({selectedTicket.email})</span></div>
                <div><strong className="text-white">Links:</strong> <span className="text-zinc-300 break-all"><LinkifiedText text={selectedTicket.infringingUrls} /></span></div>
                {selectedTicket.originalWorkUrl && selectedTicket.originalWorkUrl !== 'N/A' && (
                  <div><strong className="text-white">Original Work:</strong> <span className="text-zinc-300 break-all"><LinkifiedText text={selectedTicket.originalWorkUrl} /></span></div>
                )}
                <div><strong className="text-white">Reason / Work:</strong> <span className="text-zinc-300"><LinkifiedText text={selectedTicket.workDescription} /></span></div>
              </div>

              <form onSubmit={(e) => void handleUpdateTicketStatus(e, false)} className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5 text-xs">
                <div className="flex flex-wrap gap-2 items-center">
                  <select
                    value={targetTicketStatus}
                    onChange={(e) => setTargetTicketStatus(e.target.value as 'pending' | 'completed' | 'rejected')}
                    className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-white"
                  >
                    <option value="pending">Hold / Pending</option>
                    <option value="completed">Resolved (Takedown)</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <button type="submit" disabled={updatingStatus} className="px-3.5 py-1.5 rounded-lg bg-[#ec4899] text-white font-bold cursor-pointer">
                    {updatingStatus ? 'Saving...' : 'Update Status'}
                  </button>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Resolution reason..."
                  value={resolutionReasonInput}
                  onChange={(e) => setResolutionReasonInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-white"
                />
                {statusFeedback && <p className="text-emerald-400">{statusFeedback}</p>}
              </form>

              <div className="space-y-2 max-h-48 overflow-y-auto">
                {loadingTicketMessages ? (
                  <p className="text-xs text-zinc-500">Loading messages...</p>
                ) : (
                  ticketMessages.map((m) => (
                    <div key={m.id} className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs">
                      <div className="font-bold text-white">{m.senderName}</div>
                      <p className="text-zinc-300 mt-0.5 whitespace-pre-wrap"><LinkifiedText text={m.message} /></p>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={handleSendTicketReply} className="flex gap-2">
                <input
                  type="text"
                  placeholder="Reply to claimant..."
                  value={ticketReplyText}
                  onChange={(e) => setTicketReplyText(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
                />
                <button type="submit" disabled={sendingReply || !ticketReplyText.trim()} className="px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold cursor-pointer">
                  Reply
                </button>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

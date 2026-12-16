'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  ShieldAlert,
  Users,
  Search,
  Ban,
  Trash2,
  Activity,
  HardDrive,
  Database,
  Terminal,
  RefreshCw,
  CheckCircle2,
  ArrowLeft,
  ShieldCheck,
  Clock,
  Layers,
  FileText,
  Download,
  Edit3,
  RotateCcw,
  FolderArchive,
  ExternalLink,
  Megaphone,
  Inbox,
} from 'lucide-react';
import { useAppDialog } from '@/components/AppDialogProvider';
import AdminSupportInbox from '@/components/admin/AdminSupportInbox';
import AdminPruningPanel from '@/components/admin/AdminPruningPanel';

interface AdminAlbum {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  type: 'pics_only' | 'vids_only' | 'combined';
  rating: 'sfw' | 'nsfw';
  status: 'draft' | 'staging' | 'pending_review' | 'approved' | 'restricted' | 'rejected';
  visibility: 'public' | 'unlisted';
  viewCount: number;
  likeCount: number;
  deletedAt?: string | null;
  createdAt: string;
  authorUsername: string;
  mediaCount: number;
  coverUrl?: string | null;
}

interface RecycleBinReport {
  id: string;
  entityId: string;
  entityType: 'post' | 'album';
  category: string;
  reason: string;
  severity: string;
  status: 'pending' | 'resolved' | 'dismissed';
  createdAt: string;
  targetTitle?: string | null;
}

interface AdminSession {
  id: string;
  username: string;
  role: 'user' | 'moderator' | 'admin';
}

interface AdminUser {
  id: string;
  username: string;
  email: string;
  displayName?: string | null;
  role: 'user' | 'moderator' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  ipAddress?: string | null;
  lastActiveAt?: string | null;
  bannedAt?: string | null;
  banReason?: string | null;
  banExpiresAt?: string | null;
  albumCount: number;
  createdAt: string;
}

interface SystemTelemetry {
  storage?: {
    uploadsDir: string;
    totalUploadFiles: number;
    totalUploadBytes: number;
    formattedUploadStorage: string;
    databaseBytes: number;
    formattedDatabaseSize: string;
    totalSystemBytes: number;
    formattedTotalStorage: string;
  };
  database: {
    engine: string;
    journalMode: string;
    totalUsers: number;
    totalAlbums: number;
    totalMediaFiles: number;
    totalDmcaNotices: number;
    totalReports: number;
    totalAuditLogs: number;
  };
  server: {
    nodeVersion: string;
    platform: string;
    uptimeSeconds: number;
    memoryUsageMB: string;
    env: string;
    cacheEngine?: string;
    storageEngine?: string;
  };
}

export default function AdminDashboardPage() {
  const { confirmDialog, alertDialog } = useAppDialog();
  const [currentUser, setCurrentUser] = useState<AdminSession | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [activeTab, setActiveTab] = useState<
    'users' | 'albums' | 'recycle_bin' | 'support' | 'fingerprints' | 'broadcast' | 'system'
  >('users');
  const [fingerprintsList, setFingerprintsList] = useState<Array<{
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
  }>>([]);
  const [fingerprintHashDir, setFingerprintHashDir] = useState('');
  const [fingerprintFetchedAt, setFingerprintFetchedAt] = useState<number>(0);
  const [loadingFingerprints, setLoadingFingerprints] = useState(false);

  const fetchFingerprints = useCallback(async () => {
    setLoadingFingerprints(true);
    try {
      const res = await fetch('/api/admin/fingerprints');
      const data = await res.json();
      if (res.ok) {
        setFingerprintsList(data.fingerprints || []);
        setFingerprintHashDir(data.hashDir || '');
        setFingerprintFetchedAt(Date.now());
      }
    } catch {
      // ignore
    } finally {
      setLoadingFingerprints(false);
    }
  }, []);
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastAlbumId, setBroadcastAlbumId] = useState('');
  const [announcementImages, setAnnouncementImages] = useState<string[]>([]);
  const [uploadingAnnouncementImg, setUploadingAnnouncementImg] = useState(false);
  const [disableDownloads, setDisableDownloads] = useState(false);
  const [blockCapture, setBlockCapture] = useState(false);
  const [blockPublicUploads, setBlockPublicUploads] = useState(false);
  const [showAds, setShowAds] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d) => {
        setDisableDownloads(Boolean(d.disableDownloads));
        setBlockCapture(Boolean(d.blockCapture));
        setBlockPublicUploads(Boolean(d.blockPublicUploads));
        setShowAds(Boolean(d.showAds));
      })
      .catch(() => {});
  }, []);

  const handleToggleSetting = async (
    key: 'disableDownloads' | 'blockCapture' | 'blockPublicUploads' | 'showAds',
    nextVal: boolean
  ) => {
    setSavingSettings(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: nextVal }),
      });
      const data = await res.json();
      if (res.ok) {
        setDisableDownloads(Boolean(data.disableDownloads));
        setBlockCapture(Boolean(data.blockCapture));
        setBlockPublicUploads(Boolean(data.blockPublicUploads));
        setShowAds(Boolean(data.showAds));
        setActionNotice('Site protection settings updated.');
      }
    } finally {
      setSavingSettings(false);
    }
  };
  const [usersList, setUsersList] = useState<AdminUser[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Albums & Recycle Bin state
  const [adminAlbums, setAdminAlbums] = useState<AdminAlbum[]>([]);
  const [recycleBinAlbums, setRecycleBinAlbums] = useState<AdminAlbum[]>([]);
  const [recycleBinReports, setRecycleBinReports] = useState<RecycleBinReport[]>([]);
  const [recycleBinClass, setRecycleBinClass] = useState<'albums' | 'reports'>('albums');
  const [albumSearchQuery, setAlbumSearchQuery] = useState('');
  const [loadingAlbums, setLoadingAlbums] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState<AdminAlbum | null>(null);
  const [editAlbumForm, setEditAlbumForm] = useState({
    title: '',
    description: '',
    visibility: 'public' as 'public' | 'unlisted',
    status: 'approved' as AdminAlbum['status'],
    rating: 'sfw' as AdminAlbum['rating'],
    pin: '',
    clearPin: false,
  });

  // Edit User modal state
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [editUserForm, setEditUserForm] = useState({
    username: '',
    displayName: '',
    email: '',
    role: 'user' as AdminUser['role'],
    status: 'active' as AdminUser['status'],
    newPassword: '',
  });

  // Ban modal state
  const [banModalUser, setBanModalUser] = useState<AdminUser | null>(null);
  const [banDuration, setBanDuration] = useState<'7d' | '30d' | 'perm'>('7d');
  const [banReason, setBanReason] = useState('');
  const [processingAction, setProcessingAction] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Telemetry state
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);

  // Prune state
  const [pruneDays, setPruneDays] = useState(90);
  const [pruning, setPruning] = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await fetch('/api/admin/users');
      const data = await res.json();
      if (res.ok && data.users) {
        setUsersList(data.users);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  const fetchTelemetry = useCallback(async () => {
    setLoadingTelemetry(true);
    try {
      const res = await fetch('/api/admin/system');
      const data = await res.json();
      if (res.ok && data.telemetry) {
        setTelemetry(data.telemetry);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingTelemetry(false);
    }
  }, []);

  const fetchAdminAlbums = useCallback(async () => {
    setLoadingAlbums(true);
    try {
      const res = await fetch('/api/admin/albums');
      const data = await res.json();
      if (res.ok) {
        setAdminAlbums(data.albums || []);
        setRecycleBinAlbums(data.recycleBin || []);
        setRecycleBinReports(data.recycleBinReports || []);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingAlbums(false);
    }
  }, []);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.user && data.user.role === 'admin') {
          setCurrentUser(data.user);
          fetchUsers();
          fetchAdminAlbums();
          fetchTelemetry();
        } else {
          setCurrentUser(null);
        }
      })
      .catch(() => setCurrentUser(null))
      .finally(() => setCheckingAuth(false));
  }, [fetchUsers, fetchAdminAlbums, fetchTelemetry]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return usersList;
    return usersList.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.ipAddress && u.ipAddress.includes(q)) ||
        u.role.toLowerCase().includes(q)
    );
  }, [usersList, searchQuery]);

  const handleRoleChange = async (userId: string, newRole: string) => {
    const confirmed = await confirmDialog({
      title: 'Change User Role',
      message: `Change this user's role to ${newRole.toUpperCase()}?`,
      confirmLabel: 'Change Role',
      tone: 'primary',
    });
    if (!confirmed) return;
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'setRole',
          targetUserId: userId,
          role: newRole,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(data.message || 'User role updated.');
        fetchUsers();
      } else {
        await alertDialog({ title: 'Role Update Failed', message: data.error || 'Failed to update role.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while updating role.', tone: 'error' });
    }
  };

  const handleExecuteBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banModalUser) return;
    setProcessingAction(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ban',
          targetUserId: banModalUser.id,
          banDuration,
          banReason: banReason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(data.message || 'User banned.');
        setBanModalUser(null);
        setBanReason('');
        fetchUsers();
      } else {
        await alertDialog({ title: 'Ban Failed', message: data.error || 'Failed to ban user.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error executing ban.', tone: 'error' });
    } finally {
      setProcessingAction(false);
    }
  };

  const handleUnban = async (user: AdminUser) => {
    const confirmed = await confirmDialog({
      title: 'Unban User',
      message: `Lift ban for @${user.username}?`,
      confirmLabel: 'Unban User',
      tone: 'primary',
    });
    if (!confirmed) return;
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unban',
          targetUserId: user.id,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(data.message || 'User unbanned.');
        fetchUsers();
      } else {
        await alertDialog({ title: 'Unban Failed', message: data.error || 'Failed to unban user.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error unbanning user.', tone: 'error' });
    }
  };

  const handleDeleteUser = async (user: AdminUser) => {
    const confirmed = await confirmDialog({
      title: 'Delete User Permanently',
      message: `PERMANENT DESTRUCTION: Delete user @${user.username} and all uploaded leaks? This cannot be undone.`,
      confirmLabel: 'Delete Forever',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete',
          targetUserId: user.id,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(data.message || 'User permanently deleted.');
        fetchUsers();
      } else {
        await alertDialog({ title: 'Delete Failed', message: data.error || 'Failed to delete user.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error deleting user.', tone: 'error' });
    }
  };

  const handlePruneDmca = async () => {
    const confirmed = await confirmDialog({
      title: 'Prune Statutory Records',
      message: `Prune statutory DMCA and moderation records older than ${pruneDays} days?`,
      confirmLabel: 'Run Prune',
      tone: 'danger',
    });
    if (!confirmed) return;
    setPruning(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pruneDmca',
          pruneDays,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(data.message || 'Records pruned.');
        fetchTelemetry();
      } else {
        await alertDialog({ title: 'Prune Failed', message: data.error || 'Failed to prune records.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error executing prune.', tone: 'error' });
    } finally {
      setPruning(false);
    }
  };

  const handleTriggerDemotion = async () => {
    const confirmed = await confirmDialog({
      title: 'Trigger Inactive Demotion',
      message: 'Scan and auto-demote inactive moderators (no activity in 30 days)?',
      confirmLabel: 'Run Scan',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      const res = await fetch('/api/admin/system', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'triggerDemotion' }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(data.message || 'Demotion routine completed.');
        fetchUsers();
      } else {
        await alertDialog({ title: 'Demotion Failed', message: data.error || 'Failed to execute demotion routine.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error triggering demotion.', tone: 'error' });
    }
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#08090d] text-zinc-100 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#08090d] text-zinc-100 flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full p-8 rounded-3xl bg-zinc-950 border border-pink-500/30 text-center space-y-4 shadow-2xl">
          <ShieldAlert className="w-12 h-12 text-pink-500 mx-auto" />
          <h1 className="text-xl font-black text-white">403 Forbidden: Administrator Authority Required</h1>
          <p className="text-xs text-zinc-400">
            This master console is restricted exclusively to verified administrators. Your session lacks the necessary clearance.
          </p>
          <div className="flex gap-2 justify-center pt-2">
            <Link
              href="/"
              className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-xs font-bold transition-colors"
            >
              Return Home
            </Link>
            <Link
              href="/profile"
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors shadow-md shadow-violet-600/30"
            >
              Sign in as Admin
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#08090d] text-zinc-100 overflow-x-hidden">
      {/* Clean Minimal Admin Header */}
      <header className="sticky top-0 z-40 bg-[#08090d]/95 backdrop-blur-md border-b border-zinc-800 px-3 sm:px-4 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-pink-500/20 text-pink-400 border border-pink-500/30 shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-xs sm:text-sm font-black tracking-tight text-white uppercase whitespace-nowrap">
                Admin Console
              </h1>
              <span className="px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-300 font-mono text-[9px] font-black border border-pink-500/40 shrink-0">
                ROOT
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href="/api/moderation/export"
              download
              className="px-2.5 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/40 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              title="Download § 2257 compliance CSV"
            >
              <Download className="w-3 h-3 text-violet-400 shrink-0" />
              <span>§ 2257 CSV</span>
            </a>
            <Link
              href="/moderation"
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-800 text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3 h-3 shrink-0" />
              <span>Mod Queue</span>
            </Link>
            <Link
              href="/"
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-800 text-[11px] font-bold transition-colors whitespace-nowrap"
            >
              Feed
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6 animate-fade-in">
        {/* Notice alert */}
        {actionNotice && (
          <div className="p-3.5 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{actionNotice}</span>
            </div>
            <button
              onClick={() => setActionNotice(null)}
              className="text-xs text-emerald-400 hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Telemetry Summary Cards */}
        {telemetry && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800/80 hover:border-zinc-700 transition-colors space-y-1">
              <div className="flex items-center justify-between text-zinc-400 text-xs">
                <span>Storage Occupied</span>
                <HardDrive className="w-4 h-4 text-pink-400" />
              </div>
              <p className="text-xl font-black text-white">{telemetry.storage?.formattedUploadStorage || '0 MB'}</p>
              <span className="text-[10px] text-zinc-500 font-mono">
                {telemetry.storage?.totalUploadFiles ?? 0} files ({telemetry.storage?.formattedDatabaseSize || '0 MB'} db) · {telemetry.server.storageEngine || 'Local Disk'}
              </span>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800/80 hover:border-zinc-700 transition-colors space-y-1">
              <div className="flex items-center justify-between text-zinc-400 text-xs">
                <span>Total Users</span>
                <Users className="w-4 h-4 text-violet-400" />
              </div>
              <p className="text-xl font-black text-white">{telemetry.database.totalUsers}</p>
              <span className="text-[10px] text-zinc-500 font-mono">{telemetry.database.engine}</span>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800/80 hover:border-zinc-700 transition-colors space-y-1">
              <div className="flex items-center justify-between text-zinc-400 text-xs">
                <span>Published Albums</span>
                <Layers className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-xl font-black text-white">{telemetry.database.totalAlbums}</p>
              <span className="text-[10px] text-zinc-500 font-mono">{telemetry.database.totalMediaFiles} Media Files</span>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800/80 hover:border-zinc-700 transition-colors space-y-1">
              <div className="flex items-center justify-between text-zinc-400 text-xs">
                <span>DMCA Notices</span>
                <FileText className="w-4 h-4 text-amber-400" />
              </div>
              <p className="text-xl font-black text-white">{telemetry.database.totalDmcaNotices}</p>
              <span className="text-[10px] text-zinc-500 font-mono">{telemetry.database.totalReports} Reports</span>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800/80 hover:border-zinc-700 transition-colors space-y-1">
              <div className="flex items-center justify-between text-zinc-400 text-xs">
                <span>Engine &amp; Memory</span>
                <Activity className="w-4 h-4 text-sky-400" />
              </div>
              <p className="text-xl font-black text-white uppercase">{telemetry.database.journalMode}</p>
              <span className="text-[10px] text-zinc-500 font-mono">
                {telemetry.server.memoryUsageMB} MB heap · {telemetry.server.cacheEngine || 'In-Memory'}
              </span>
            </div>
          </div>
        )}

        {/* Categorized Sticky Glass Tab Navigation */}
        {(() => {
          const navGroups: Array<{
            group: string;
            items: Array<{
              id: typeof activeTab;
              label: string;
              icon: React.ReactNode;
              count?: number;
              onSelect?: () => void;
            }>;
          }> = [
            {
              group: 'People',
              items: [
                {
                  id: 'users',
                  label: 'Users',
                  icon: <Users className="w-3.5 h-3.5" />,
                  count: usersList.length,
                },
              ],
            },
            {
              group: 'Content',
              items: [
                {
                  id: 'albums',
                  label: 'Albums',
                  icon: <FolderArchive className="w-3.5 h-3.5" />,
                  count: adminAlbums.length,
                },
                {
                  id: 'recycle_bin',
                  label: 'Recycle Bin',
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  count: recycleBinAlbums.length + recycleBinReports.length,
                },
              ],
            },
            {
              group: 'Trust & Safety',
              items: [
                {
                  id: 'support',
                  label: 'Support Inbox',
                  icon: <Inbox className="w-3.5 h-3.5" />,
                },
                {
                  id: 'fingerprints',
                  label: '90d Hashes',
                  icon: <ShieldAlert className="w-3.5 h-3.5" />,
                  onSelect: () => void fetchFingerprints(),
                },
              ],
            },
            {
              group: 'Platform',
              items: [
                {
                  id: 'broadcast',
                  label: 'Broadcast',
                  icon: <Megaphone className="w-3.5 h-3.5" />,
                },
                {
                  id: 'system',
                  label: 'System',
                  icon: <Database className="w-3.5 h-3.5" />,
                },
              ],
            },
          ];

          return (
            <nav
              aria-label="Admin sections"
              className="sticky top-[52px] z-30 bg-[#08090d]/90 backdrop-blur-md border border-zinc-800 rounded-2xl p-1.5 overflow-x-auto whitespace-nowrap"
            >
              <div className="flex items-center gap-1.5 min-w-max">
                {navGroups.map((grp, groupIdx) => (
                  <React.Fragment key={grp.group}>
                    {groupIdx > 0 && <div className="h-6 w-px bg-zinc-800 mx-0.5 shrink-0" />}
                    <div className="flex items-center gap-1 px-1">
                      <span className="hidden sm:inline-block text-[9px] font-bold uppercase tracking-widest text-zinc-500 mr-1 select-none">
                        {grp.group}
                      </span>
                      {grp.items.map((item) => {
                        const isActive = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setActiveTab(item.id);
                              item.onSelect?.();
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                              isActive
                                ? 'bg-[#ec4899] text-white shadow-md shadow-pink-600/30'
                                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
                            }`}
                          >
                            {item.icon}
                            <span>{item.label}</span>
                            {typeof item.count === 'number' && (
                              <span
                                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                                  isActive ? 'bg-black/25 text-white' : 'bg-zinc-900 text-zinc-400'
                                }`}
                              >
                                {item.count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </React.Fragment>
                ))}
              </div>
            </nav>
          );
        })()}

        {/* TAB 1: User Management */}
        {activeTab === 'users' && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Search by username, email, internal IP, or role..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={fetchUsers}
                  disabled={loadingUsers}
                  className="px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-800 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {loadingUsers ? (
              <div className="p-16 text-center text-zinc-500 text-xs">Loading user registry...</div>
            ) : filteredUsers.length === 0 ? (
              <div className="p-16 rounded-3xl bg-zinc-950 border border-zinc-800 text-center space-y-2">
                <Users className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-xs text-zinc-400">No users found matching &quot;{searchQuery}&quot;.</p>
              </div>
            ) : (
              <div className="rounded-2xl bg-zinc-950 border border-zinc-800 overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-zinc-300">
                    <thead className="bg-zinc-900/80 border-b border-zinc-800 text-[11px] text-zinc-400 uppercase font-mono">
                      <tr>
                        <th className="px-4 py-3">User</th>
                        <th className="px-4 py-3">Role</th>
                        <th className="px-4 py-3">Internal IP</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Albums</th>
                        <th className="px-4 py-3">Joined</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/60 font-sans">
                      {filteredUsers.map((u) => {
                        const isSelf = u.id === currentUser?.id || u.username === currentUser?.username;
                        const isProtectedRoot = u.username.toLowerCase() === 'uadmin';
                        const isBanned = u.status === 'banned';
                        const isSuspended = u.status === 'suspended';

                        return (
                          <tr key={u.id} className="hover:bg-zinc-900/40 transition-colors">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                <Link href={`/users/${encodeURIComponent(u.username)}`} aria-label={`Open @${u.username}'s profile`} className="w-8 h-8 rounded-lg bg-violet-600/20 text-violet-100 border border-violet-400/40 flex items-center justify-center font-bold text-xs transition-colors hover:bg-violet-500/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">
                                  {u.username.slice(0, 2).toUpperCase()}
                                </Link>
                                <div>
                                  <div className="flex items-center gap-1">
                                    <Link href={`/users/${encodeURIComponent(u.username)}`} className="font-bold text-white underline decoration-transparent underline-offset-4 transition-colors hover:text-violet-200 hover:decoration-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">@{u.username}</Link>
                                    {isSelf && (
                                      <span className="px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">
                                        YOU
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[10px] text-zinc-500 font-mono block">{u.email}</span>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-3">
                              {isSelf || isProtectedRoot ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-pink-500/20 text-pink-300 border border-pink-500/40">
                                  {isProtectedRoot ? 'ADMIN (PROTECTED)' : 'ADMIN (ROOT)'}
                                </span>
                              ) : (
                                <select
                                  value={u.role}
                                  onChange={(e) => handleRoleChange(u.id, e.target.value)}
                                  className="px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs font-bold text-white outline-none focus:border-violet-500 cursor-pointer"
                                >
                                  <option value="user">USER</option>
                                  <option value="moderator">MODERATOR</option>
                                  <option value="admin">ADMIN</option>
                                </select>
                              )}
                            </td>

                            <td className="px-4 py-3 font-mono text-[11px] text-zinc-400">
                              {u.ipAddress || '127.0.0.1 (Local)'}
                            </td>

                            <td className="px-4 py-3">
                              {isBanned ? (
                                <div>
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-pink-500/20 text-pink-300 border border-pink-500/40 uppercase">
                                    Banned
                                  </span>
                                  {u.banExpiresAt && (
                                    <span className="text-[9px] text-pink-400 block font-mono">
                                      Until {new Date(u.banExpiresAt).toLocaleDateString()}
                                    </span>
                                  )}
                                </div>
                              ) : isSuspended ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 uppercase">
                                  Suspended
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 uppercase">
                                  Active
                                </span>
                              )}
                            </td>

                            <td className="px-4 py-3 font-mono">{u.albumCount}</td>
                            <td className="px-4 py-3 text-zinc-500 text-[11px]">
                              {new Date(u.createdAt).toLocaleDateString()}
                            </td>

                            <td className="px-4 py-3 text-right">
                              {!isSelf && !isProtectedRoot && (
                                <div className="flex items-center justify-end gap-1.5">
                                  {isBanned ? (
                                    <button
                                      type="button"
                                      onClick={() => handleUnban(u)}
                                      className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold transition-colors cursor-pointer"
                                    >
                                      Unban
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setBanModalUser(u);
                                        setBanDuration('7d');
                                        setBanReason('');
                                      }}
                                      className="px-2.5 py-1 rounded-lg bg-pink-600/20 hover:bg-pink-600/30 text-pink-300 border border-pink-500/30 text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1"
                                    >
                                      <Ban className="w-3 h-3" />
                                      <span>Ban</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingUser(u);
                                      setEditUserForm({
                                        username: u.username,
                                        displayName: u.displayName || '',
                                        email: u.email,
                                        role: u.role,
                                        status: u.status,
                                        newPassword: '',
                                      });
                                    }}
                                    className="p-1 rounded-lg bg-zinc-900 hover:bg-violet-600/30 text-zinc-400 hover:text-violet-300 transition-colors cursor-pointer"
                                    title="Edit User"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(u)}
                                    className="p-1 rounded-lg bg-zinc-900 hover:bg-pink-600/30 text-zinc-400 hover:text-pink-300 transition-colors cursor-pointer"
                                    title="Permanently Delete User"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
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
        )}

        {/* TAB 2: Albums Management */}
        {activeTab === 'albums' && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Search albums by title, author, or status..."
                  value={albumSearchQuery}
                  onChange={(e) => setAlbumSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-500"
                />
              </div>
              <button
                type="button"
                onClick={fetchAdminAlbums}
                className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-xs font-semibold text-zinc-300 flex items-center gap-1.5 cursor-pointer self-start"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAlbums ? 'animate-spin' : ''}`} />
                <span>Refresh Albums</span>
              </button>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-zinc-900/50 text-zinc-400">
                      <th className="py-3 px-4 font-bold">Album</th>
                      <th className="py-3 px-4 font-bold">Author</th>
                      <th className="py-3 px-4 font-bold">Visibility</th>
                      <th className="py-3 px-4 font-bold">Status</th>
                      <th className="py-3 px-4 font-bold">Items</th>
                      <th className="py-3 px-4 font-bold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {adminAlbums
                      .filter((a) => {
                        const q = albumSearchQuery.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          a.title.toLowerCase().includes(q) ||
                          a.authorUsername.toLowerCase().includes(q) ||
                          a.status.toLowerCase().includes(q)
                        );
                      })
                      .map((a) => (
                        <tr key={a.id} className="hover:bg-zinc-900/40">
                          <td className="py-3 px-4">
                            <Link href={`/albums/${a.id}`} className="font-bold text-white hover:text-pink-400 inline-flex items-center gap-2.5 group">
                              <div className="w-10 h-13 rounded-lg overflow-hidden bg-zinc-900 border border-zinc-800 shrink-0 flex items-center justify-center">
                                {a.coverUrl ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img src={a.coverUrl} alt={a.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                                ) : (
                                  <FolderArchive className="w-4 h-4 text-zinc-600" />
                                )}
                              </div>
                              <span className="truncate max-w-[200px]">{a.title}</span>
                              <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                            </Link>
                          </td>
                          <td className="py-3 px-4 text-zinc-400">@{a.authorUsername}</td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono text-[10px]">
                              {a.visibility}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              a.status === 'approved'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : a.status === 'restricted'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-zinc-800 text-zinc-300'
                            }`}>
                              {a.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-zinc-400">{a.mediaCount}</td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAlbum(a);
                                  setEditAlbumForm({
                                    title: a.title,
                                    description: a.description || '',
                                    visibility: a.visibility,
                                    status: a.status,
                                    rating: a.rating,
                                    pin: '',
                                    clearPin: false,
                                  });
                                }}
                                className="px-2.5 py-1 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/30 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await fetch('/api/admin/albums', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ action: 'softDelete', albumId: a.id }),
                                  });
                                  const data = await res.json();
                                  if (res.ok) {
                                    setActionNotice(data.message);
                                    fetchAdminAlbums();
                                  }
                                }}
                                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-pink-600/30 text-zinc-400 hover:text-pink-300 cursor-pointer"
                                title="Move to Recycle Bin"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: Recycle Bin (Classified by Albums & Reports) */}
        {activeTab === 'recycle_bin' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900 border border-zinc-800">
                <button
                  type="button"
                  onClick={() => setRecycleBinClass('albums')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    recycleBinClass === 'albums'
                      ? 'bg-[#ec4899] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Albums ({recycleBinAlbums.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRecycleBinClass('reports')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    recycleBinClass === 'reports'
                      ? 'bg-[#ec4899] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Reports ({recycleBinReports.length})
                </button>
              </div>

              {recycleBinClass === 'albums' && recycleBinAlbums.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const confirmed = await confirmDialog({
                      title: 'Empty Albums Recycle Bin',
                      message: `Permanently delete all ${recycleBinAlbums.length} album(s) in the Recycle Bin?`,
                      confirmLabel: 'Empty Bin',
                      tone: 'danger',
                    });
                    if (!confirmed) return;
                    const res = await fetch('/api/admin/albums', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'emptyBin' }),
                    });
                    const data = await res.json();
                    if (res.ok) {
                      setActionNotice(data.message);
                      fetchAdminAlbums();
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-pink-600 hover:bg-pink-500 text-white text-xs font-bold cursor-pointer"
                >
                  Empty Albums Bin
                </button>
              )}

              {recycleBinClass === 'reports' && recycleBinReports.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const confirmed = await confirmDialog({
                      title: 'Clear Archived Reports',
                      message: `Permanently clear all ${recycleBinReports.length} resolved/dismissed report(s)?`,
                      confirmLabel: 'Clear Reports',
                      tone: 'danger',
                    });
                    if (!confirmed) return;
                    const res = await fetch('/api/admin/albums', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'emptyReportsBin' }),
                    });
                    const data = await res.json();
                    if (res.ok) {
                      setActionNotice(data.message);
                      fetchAdminAlbums();
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-pink-600 hover:bg-pink-500 text-white text-xs font-bold cursor-pointer"
                >
                  Clear Archived Reports
                </button>
              )}
            </div>

            {recycleBinClass === 'albums' ? (
              recycleBinAlbums.length === 0 ? (
                <div className="p-10 rounded-2xl border border-zinc-800 bg-zinc-950/60 text-center text-xs text-zinc-500">
                  No deleted albums in Recycle Bin.
                </div>
              ) : (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-zinc-800 bg-zinc-900/50 text-zinc-400">
                          <th className="py-3 px-4 font-bold">Album</th>
                          <th className="py-3 px-4 font-bold">Author</th>
                          <th className="py-3 px-4 font-bold">Deleted At</th>
                          <th className="py-3 px-4 font-bold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/70">
                        {recycleBinAlbums.map((a) => (
                          <tr key={a.id} className="hover:bg-zinc-900/40">
                            <td className="py-3 px-4 font-bold text-white">{a.title}</td>
                            <td className="py-3 px-4 text-zinc-400">@{a.authorUsername}</td>
                            <td className="py-3 px-4 text-zinc-500 font-mono">
                              {a.deletedAt ? new Date(a.deletedAt).toLocaleString() : '—'}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await fetch('/api/admin/albums', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ action: 'restore', albumId: a.id }),
                                    });
                                    const data = await res.json();
                                    if (res.ok) {
                                      setActionNotice(data.message);
                                      fetchAdminAlbums();
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Restore</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const confirmed = await confirmDialog({
                                      title: 'Delete Album Forever',
                                      message: `Permanently delete "${a.title}" and all its files?`,
                                      confirmLabel: 'Delete Forever',
                                      tone: 'danger',
                                    });
                                    if (!confirmed) return;
                                    const res = await fetch('/api/admin/albums', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ action: 'permanentDelete', albumId: a.id }),
                                    });
                                    const data = await res.json();
                                    if (res.ok) {
                                      setActionNotice(data.message);
                                      fetchAdminAlbums();
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-pink-600/20 hover:bg-pink-600/30 text-pink-300 border border-pink-500/30 text-[11px] font-bold cursor-pointer"
                                >
                                  Delete Forever
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            ) : recycleBinReports.length === 0 ? (
              <div className="p-10 rounded-2xl border border-zinc-800 bg-zinc-950/60 text-center text-xs text-zinc-500">
                No resolved or dismissed reports in Recycle Bin.
              </div>
            ) : (
              <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-zinc-800 bg-zinc-900/50 text-zinc-400">
                        <th className="py-3 px-4 font-bold">Category</th>
                        <th className="py-3 px-4 font-bold">Status</th>
                        <th className="py-3 px-4 font-bold">Target</th>
                        <th className="py-3 px-4 font-bold">Reason</th>
                        <th className="py-3 px-4 font-bold">Created</th>
                        <th className="py-3 px-4 font-bold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {recycleBinReports.map((r) => (
                        <tr key={r.id} className="hover:bg-zinc-900/40">
                          <td className="py-3 px-4 font-bold uppercase text-white">{r.category}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                r.status === 'resolved'
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-zinc-300">
                            {r.entityType === 'album' ? (
                              <Link href={`/albums/${r.entityId}`} target="_blank" className="text-pink-400 hover:underline font-medium">
                                {r.targetTitle || `#${r.entityId.slice(0, 8)}`}
                              </Link>
                            ) : (
                              <span className="font-mono text-zinc-400">{r.entityId.slice(0, 8)}</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-zinc-400 max-w-xs truncate" title={r.reason}>
                            {r.reason}
                          </td>
                          <td className="py-3 px-4 text-zinc-500 font-mono whitespace-nowrap">
                            {new Date(r.createdAt).toLocaleDateString()}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await fetch('/api/admin/albums', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ action: 'restoreReport', reportId: r.id }),
                                  });
                                  const data = await res.json();
                                  if (res.ok) {
                                    setActionNotice(data.message);
                                    fetchAdminAlbums();
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Reopen</span>
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const confirmed = await confirmDialog({
                                    title: 'Delete Report',
                                    message: 'Permanently delete this report record?',
                                    confirmLabel: 'Delete Report',
                                    tone: 'danger',
                                  });
                                  if (!confirmed) return;
                                  const res = await fetch('/api/admin/albums', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ action: 'deleteReport', reportId: r.id }),
                                  });
                                  const data = await res.json();
                                  if (res.ok) {
                                    setActionNotice(data.message);
                                    fetchAdminAlbums();
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg bg-pink-600/20 hover:bg-pink-600/30 text-pink-300 border border-pink-500/30 text-[11px] font-bold cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 3B: Admin Support Inbox (Contact Form Submissions) */}
        {activeTab === 'support' && <AdminSupportInbox />}

        {/* TAB 4: Site-Wide Broadcast */}
        {activeTab === 'broadcast' && (
          <section className="max-w-xl rounded-2xl border border-zinc-800 bg-zinc-950/70 p-6 space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-pink-400" />
                <span>Site-Wide Announcement</span>
              </h2>
              <p className="text-xs text-zinc-400">
                Present a message (and optionally attach an album) to all users across the site.
              </p>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setProcessingAction(true);
                try {
                  const res = await fetch('/api/announcement', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      message: broadcastMessage,
                      albumId: broadcastAlbumId || null,
                      imageUrls: announcementImages,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) throw new Error(data.error || 'Failed to publish');
                  setActionNotice(data.message);
                } catch (err) {
                  setActionNotice(err instanceof Error ? err.message : 'Failed to publish announcement.');
                } finally {
                  setProcessingAction(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block text-zinc-400 font-semibold mb-1">Message</label>
                <textarea
                  rows={3}
                  required
                  maxLength={500}
                  placeholder="Write an announcement for all users..."
                  value={broadcastMessage}
                  onChange={(e) => setBroadcastMessage(e.target.value)}
                  className="w-full p-3 rounded-xl bg-zinc-900 border border-zinc-800 text-white outline-none focus:border-pink-500"
                />
              </div>

              <div>
                <label className="block text-zinc-400 font-semibold mb-1">Attach Album (Optional)</label>
                <select
                  value={broadcastAlbumId}
                  onChange={(e) => setBroadcastAlbumId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-white"
                >
                  <option value="">None (Text Only)</option>
                  {adminAlbums.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} (@{a.authorUsername})
                    </option>
                  ))}
                </select>
                {broadcastAlbumId && (() => {
                  const selected = adminAlbums.find((a) => a.id === broadcastAlbumId);
                  if (!selected) return null;
                  return (
                    <div className="mt-2 flex items-center gap-3 p-2.5 rounded-xl bg-zinc-900/90 border border-pink-500/30">
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-black border border-zinc-800 shrink-0 flex items-center justify-center">
                        {selected.coverUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={selected.coverUrl} alt={selected.title} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[10px] font-bold text-zinc-500">NO IMG</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">{selected.title}</div>
                        <div className="text-[11px] text-zinc-400">@{selected.authorUsername} · {selected.mediaCount} items</div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-zinc-400 font-semibold mb-1.5">Attach Pictures (Optional, up to 6)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-semibold cursor-pointer">
                    <span>{uploadingAnnouncementImg ? 'Uploading...' : '+ Add Pictures'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                      multiple
                      disabled={uploadingAnnouncementImg || announcementImages.length >= 6}
                      onChange={async (e) => {
                        const files = Array.from(e.target.files || []).slice(0, 6 - announcementImages.length);
                        if (files.length === 0) return;
                        setUploadingAnnouncementImg(true);
                        try {
                          const uploaded: string[] = [];
                          for (const file of files) {
                            const res = await fetch('/api/upload', {
                              method: 'POST',
                              headers: {
                                'Content-Type': file.type || 'image/jpeg',
                                'x-upload-name': encodeURIComponent(file.name),
                              },
                              body: file,
                            });
                            const data = await res.json();
                            if (res.ok && data.asset?.filePath) {
                              uploaded.push(data.asset.filePath);
                            }
                          }
                          if (uploaded.length > 0) {
                            setAnnouncementImages((prev) => [...prev, ...uploaded].slice(0, 6));
                          }
                        } finally {
                          setUploadingAnnouncementImg(false);
                          e.target.value = '';
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                  {announcementImages.length > 0 && (
                    <span className="text-[11px] text-zinc-400">{announcementImages.length}/6 attached</span>
                  )}
                </div>
                {announcementImages.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {announcementImages.map((imgUrl, idx) => (
                      <div key={`${imgUrl}-${idx}`} className="relative w-14 h-14 rounded-xl overflow-hidden border border-zinc-700 bg-black">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={imgUrl} alt="" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setAnnouncementImages((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 text-white text-[10px] flex items-center justify-center cursor-pointer"
                          title="Remove"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={processingAction || !broadcastMessage.trim()}
                  className="px-4 py-2 rounded-xl bg-[#ec4899] hover:bg-pink-500 disabled:opacity-40 text-white font-bold cursor-pointer"
                >
                  {processingAction ? 'Publishing...' : 'Publish to All Users'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setProcessingAction(true);
                    try {
                      const res = await fetch('/api/announcement', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ isActive: false }),
                      });
                      const data = await res.json();
                      if (res.ok) {
                        setBroadcastMessage('');
                        setBroadcastAlbumId('');
                        setAnnouncementImages([]);
                        setActionNotice(data.message);
                      }
                    } finally {
                      setProcessingAction(false);
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-semibold cursor-pointer"
                >
                  Clear Announcement
                </button>
              </div>
            </form>
          </section>
        )}

        {/* TAB 5: 90-Day Takedown Hashes */}
        {activeTab === 'fingerprints' && (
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
                  onClick={fetchFingerprints}
                  className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-xs font-semibold text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingFingerprints ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/admin/fingerprints', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'purgeExpired' }),
                    });
                    const data = await res.json();
                    if (res.ok) {
                      setActionNotice(data.message);
                      void fetchFingerprints();
                    }
                  }}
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
                        const daysLeft = fp.expiresAt && fingerprintFetchedAt > 0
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
                                onClick={async () => {
                                  const res = await fetch('/api/admin/fingerprints', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ action: 'unblock', id: fp.id }),
                                  });
                                  const data = await res.json();
                                  if (res.ok) {
                                    setActionNotice(data.message);
                                    void fetchFingerprints();
                                  }
                                }}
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
        )}

        {/* TAB 6: System Diagnostics & Security Controls */}
        {activeTab === 'system' && (
          <section className="space-y-6">
            {/* Site Protection Toggles */}
            <div className="p-5 sm:p-6 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-pink-400" />
                  <h3 className="font-bold text-sm text-white">Site Security &amp; Capture Controls</h3>
                </div>
                {savingSettings && <span className="text-[11px] text-pink-400 font-semibold">Saving...</span>}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="font-bold text-white">Disable Downloads Site-Wide</div>
                    <p className="text-[11px] text-zinc-400">
                      Hides all ZIP and individual media download buttons and blocks `/api/albums/[id]/download` with HTTP 403.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleToggleSetting('disableDownloads', !disableDownloads)}
                    className={`shrink-0 px-4 py-1.5 rounded-full font-bold text-xs transition-colors cursor-pointer ${
                      disableDownloads
                        ? 'bg-[#ec4899] text-white'
                        : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    }`}
                  >
                    {disableDownloads ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="font-bold text-white">Block Screenshots &amp; Screen Recording</div>
                    <p className="text-[11px] text-zinc-400">
                      Activates web privacy shield on focus loss/shortcuts, disables right-click/print. (Note: browsers cannot block OS-level hardware capture.)
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleToggleSetting('blockCapture', !blockCapture)}
                    className={`shrink-0 px-4 py-1.5 rounded-full font-bold text-xs transition-colors cursor-pointer ${
                      blockCapture
                        ? 'bg-[#ec4899] text-white'
                        : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    }`}
                  >
                    {blockCapture ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="font-bold text-white">Block Public Uploads (Users &amp; Guests)</div>
                    <p className="text-[11px] text-zinc-400">
                      Pauses album &amp; media uploads for guests and regular users while keeping moderators and admins enabled.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleToggleSetting('blockPublicUploads', !blockPublicUploads)}
                    className={`shrink-0 px-4 py-1.5 rounded-full font-bold text-xs transition-colors cursor-pointer ${
                      blockPublicUploads
                        ? 'bg-[#ec4899] text-white'
                        : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    }`}
                  >
                    {blockPublicUploads ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="font-bold text-white">Show Ad Containers Site-Wide</div>
                    <p className="text-[11px] text-zinc-400">
                      Keep OFF during early growth months for clean UX; turn ON when ready to display page ad slots.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleToggleSetting('showAds', !showAds)}
                    className={`shrink-0 px-4 py-1.5 rounded-full font-bold text-xs transition-colors cursor-pointer ${
                      showAds
                        ? 'bg-[#ec4899] text-white'
                        : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    }`}
                  >
                    {showAds ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Storage & Disk Usage */}
              <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-4">
                <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
                  <HardDrive className="w-5 h-5 text-pink-400" />
                  <h3 className="font-bold text-sm text-white">Storage & Disk Usage</h3>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Uploads Storage:</span>
                    <strong className="text-pink-400 font-mono">{telemetry?.storage?.formattedUploadStorage || '0 MB'}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Total Uploaded Files:</span>
                    <strong className="text-white font-mono">{telemetry?.storage?.totalUploadFiles ?? 0} files</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Database on Disk:</span>
                    <strong className="text-white font-mono">{telemetry?.storage?.formattedDatabaseSize || '0 MB'}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Total System Disk:</span>
                    <strong className="text-emerald-400 font-mono">{telemetry?.storage?.formattedTotalStorage || '0 MB'}</strong>
                  </div>
                </div>

                <div className="pt-1 text-[10px] text-zinc-500 font-mono truncate" title={telemetry?.storage?.uploadsDir}>
                  Path: {telemetry?.storage?.uploadsDir || './uploads'}
                </div>
              </div>

              {/* Database Telemetry */}
              <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-4">
                <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
                  <Database className="w-5 h-5 text-violet-400" />
                  <h3 className="font-bold text-sm text-white">Database Engine Telemetry</h3>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Database Engine:</span>
                    <strong className="text-white font-mono">{telemetry?.database.engine || 'PostgreSQL / SQLite'}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Journal / Mode:</span>
                    <strong className="text-emerald-400 font-mono uppercase">{telemetry?.database.journalMode || 'active'}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Cache Engine:</span>
                    <strong className="text-white font-mono">{telemetry?.server.cacheEngine || 'In-Memory'}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Total Audit Logs:</span>
                    <strong className="text-white font-mono">{telemetry?.database.totalAuditLogs || 0}</strong>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={fetchTelemetry}
                  disabled={loadingTelemetry}
                  className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-800 text-xs font-bold transition-colors cursor-pointer"
                >
                  {loadingTelemetry ? 'Refreshing...' : 'Refresh Telemetry'}
                </button>
              </div>

              {/* Server & Runtime Environment */}
              <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-4">
                <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
                  <Terminal className="w-5 h-5 text-sky-400" />
                  <h3 className="font-bold text-sm text-white">Runtime Environment</h3>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Node Runtime:</span>
                    <strong className="text-white font-mono">{telemetry?.server.nodeVersion}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Platform:</span>
                    <strong className="text-white font-mono">{telemetry?.server.platform}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Environment:</span>
                    <strong className="text-emerald-400 font-mono">{telemetry?.server.env}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-zinc-900">
                    <span className="text-zinc-400">Heap Memory Used:</span>
                    <strong className="text-white font-mono">{telemetry?.server.memoryUsageMB} MB</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Compliance & Dev Maintenance Routines */}
            <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-4">
              <div className="flex items-center gap-2 border-b border-zinc-800 pb-3">
                <HardDrive className="w-5 h-5 text-amber-400" />
                <h3 className="font-bold text-sm text-white">Compliance & Maintenance Routines</h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Routine 1: DMCA Records Pruning */}
                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-400" />
                    <strong className="text-xs font-bold text-white">90-Day DMCA Records Pruning</strong>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Statutory retrieval policy: DMCA notices and audit trails are preserved for statutory legal defense and dispute retrieval. Associated album media is permanently purged upon takedown to prevent disk space exhaustion. Prune stale logs older than:
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min={7}
                      max={365}
                      value={pruneDays}
                      onChange={(e) => setPruneDays(Number(e.target.value))}
                      className="w-20 px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white font-mono text-center outline-none"
                    />
                    <button
                      type="button"
                      onClick={handlePruneDmca}
                      disabled={pruning}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {pruning ? 'Pruning...' : 'Run Prune Routine'}
                    </button>
                  </div>
                </div>

                {/* Routine 2: Inactive Moderator Auto-Demotion */}
                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-violet-400" />
                    <strong className="text-xs font-bold text-white">Inactive Moderator Demotion</strong>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Security control: Automatically scans the moderator staff roster and revokes staff privileges for any moderator inactive for 30 or more days.
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={handleTriggerDemotion}
                      className="px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs transition-colors cursor-pointer"
                    >
                      Trigger Demotion Check
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Granular Reports & Messages Pruning */}
            <AdminPruningPanel onPruned={fetchTelemetry} />
          </section>
        )}

        {/* Ban User Modal */}
        {banModalUser && (
          <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <Ban className="w-5 h-5 text-pink-500" />
                  <h3 className="font-bold text-sm text-white">Ban User @{banModalUser.username}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setBanModalUser(null)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleExecuteBan} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Ban Duration <span className="text-pink-400">*</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setBanDuration('7d')}
                      className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        banDuration === '7d'
                          ? 'bg-pink-500/20 border-pink-500 text-pink-300'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      7 Days
                    </button>
                    <button
                      type="button"
                      onClick={() => setBanDuration('30d')}
                      className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        banDuration === '30d'
                          ? 'bg-pink-500/20 border-pink-500 text-pink-300'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      30 Days
                    </button>
                    <button
                      type="button"
                      onClick={() => setBanDuration('perm')}
                      className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        banDuration === 'perm'
                          ? 'bg-pink-600 text-white border-pink-600 shadow-md shadow-pink-600/30'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      Permanent
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Reason for Ban
                  </label>
                  <textarea
                    rows={3}
                    value={banReason}
                    onChange={(e) => setBanReason(e.target.value)}
                    placeholder="e.g. Repeated violation of § 2257 rules, commercial spamming, deceptive content..."
                    className="w-full p-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setBanModalUser(null)}
                    className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={processingAction}
                    className="px-5 py-2 rounded-xl bg-pink-600 hover:bg-pink-500 text-white font-bold transition-all shadow-md shadow-pink-600/30 cursor-pointer disabled:opacity-50"
                  >
                    {processingAction ? 'Enforcing...' : 'Enforce Ban'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        {/* Edit Album Modal */}
        {editingAlbum && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl bg-zinc-950 border border-zinc-800 p-6 space-y-4 shadow-2xl">
              <h3 className="font-bold text-base text-white">Edit Album</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProcessingAction(true);
                  try {
                    const payload: Record<string, unknown> = {
                      title: editAlbumForm.title,
                      description: editAlbumForm.description,
                      visibility: editAlbumForm.visibility,
                      status: editAlbumForm.status,
                      rating: editAlbumForm.rating,
                    };
                    if (editAlbumForm.clearPin) {
                      payload.pin = '';
                    } else if (editAlbumForm.pin.trim()) {
                      payload.pin = editAlbumForm.pin.trim();
                    }
                    const res = await fetch(`/api/albums/${editingAlbum.id}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(payload),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Update failed');
                    setActionNotice(`Updated "${editAlbumForm.title}".`);
                    setEditingAlbum(null);
                    fetchAdminAlbums();
                  } catch (err) {
                    setActionNotice(err instanceof Error ? err.message : 'Failed to update album.');
                  } finally {
                    setProcessingAction(false);
                  }
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block text-zinc-400 font-semibold mb-1">Title</label>
                  <input
                    type="text"
                    required
                    value={editAlbumForm.title}
                    onChange={(e) => setEditAlbumForm((f) => ({ ...f, title: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 font-semibold mb-1">Description</label>
                  <textarea
                    rows={3}
                    value={editAlbumForm.description}
                    onChange={(e) => setEditAlbumForm((f) => ({ ...f, description: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white outline-none focus:border-violet-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-zinc-400 font-semibold mb-1">Visibility</label>
                    <select
                      value={editAlbumForm.visibility}
                      onChange={(e) => setEditAlbumForm((f) => ({ ...f, visibility: e.target.value as 'public' | 'unlisted' }))}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                    >
                      <option value="public">public</option>
                      <option value="unlisted">unlisted</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-zinc-400 font-semibold mb-1">Status</label>
                    <select
                      value={editAlbumForm.status}
                      onChange={(e) => setEditAlbumForm((f) => ({ ...f, status: e.target.value as AdminAlbum['status'] }))}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                    >
                      <option value="approved">approved</option>
                      <option value="staging">staging</option>
                      <option value="pending_review">pending_review</option>
                      <option value="restricted">restricted</option>
                      <option value="rejected">rejected</option>
                    </select>
                  </div>
                </div>
                {editAlbumForm.visibility === 'unlisted' && (
                  <div className="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2">
                    <label className="block text-zinc-300 font-semibold">
                      Optional PIN for Unlisted Album (4–12 digits)
                    </label>
                    <input
                      type="password"
                      maxLength={12}
                      disabled={editAlbumForm.clearPin}
                      placeholder="Leave blank to keep existing / no PIN"
                      value={editAlbumForm.pin}
                      onChange={(e) =>
                        setEditAlbumForm((f) => ({ ...f, pin: e.target.value.replace(/\D/g, '') }))
                      }
                      className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-white font-mono outline-none focus:border-pink-500 disabled:opacity-40"
                    />
                    <label className="inline-flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editAlbumForm.clearPin}
                        onChange={(e) =>
                          setEditAlbumForm((f) => ({
                            ...f,
                            clearPin: e.target.checked,
                            pin: e.target.checked ? '' : f.pin,
                          }))
                        }
                        className="rounded border-zinc-700"
                      />
                      <span>Remove existing PIN (make unlisted without PIN)</span>
                    </label>
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
                  <button type="button" onClick={() => setEditingAlbum(null)} className="px-4 py-2 rounded-xl bg-zinc-900 text-zinc-300 cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" disabled={processingAction} className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold cursor-pointer">
                    {processingAction ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Edit User Modal */}
        {editingUser && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl bg-zinc-950 border border-zinc-800 p-6 space-y-4 shadow-2xl">
              <h3 className="font-bold text-base text-white">Edit User @{editingUser.username}</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProcessingAction(true);
                  try {
                    const res = await fetch('/api/admin/users', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        action: 'editUser',
                        targetUserId: editingUser.id,
                        ...editUserForm,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Failed to update user');
                    setActionNotice(data.message);
                    setEditingUser(null);
                    fetchUsers();
                  } catch (err) {
                    setActionNotice(err instanceof Error ? err.message : 'Failed to update user.');
                  } finally {
                    setProcessingAction(false);
                  }
                }}
                className="space-y-3 text-xs"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-zinc-400 font-semibold mb-1">Username</label>
                    <input
                      type="text"
                      required
                      value={editUserForm.username}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, username: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 font-semibold mb-1">Display Name</label>
                    <input
                      type="text"
                      value={editUserForm.displayName}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, displayName: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-zinc-400 font-semibold mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={editUserForm.email}
                    onChange={(e) => setEditUserForm((f) => ({ ...f, email: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-zinc-400 font-semibold mb-1">Role</label>
                    <select
                      value={editUserForm.role}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, role: e.target.value as AdminUser['role'] }))}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                    >
                      <option value="user">user</option>
                      <option value="moderator">moderator</option>
                      <option value="admin">admin</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-zinc-400 font-semibold mb-1">Status</label>
                    <select
                      value={editUserForm.status}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, status: e.target.value as AdminUser['status'] }))}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                    >
                      <option value="active">active</option>
                      <option value="suspended">suspended</option>
                      <option value="banned">banned</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-zinc-400 font-semibold mb-1">New Password (optional)</label>
                  <input
                    type="password"
                    placeholder="Leave blank to keep current password"
                    value={editUserForm.newPassword}
                    onChange={(e) => setEditUserForm((f) => ({ ...f, newPassword: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
                  <button type="button" onClick={() => setEditingUser(null)} className="px-4 py-2 rounded-xl bg-zinc-900 text-zinc-300 cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" disabled={processingAction} className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold cursor-pointer">
                    {processingAction ? 'Saving...' : 'Save User'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

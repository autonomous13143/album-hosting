'use client';

import React, { Suspense, useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  User as UserIcon,
  CheckCircle2,
  LogOut,
  UploadCloud,
  Eye,
  Heart,
  Trash2,
  Key,
  Layers,
  AlertTriangle,
  Check,
  ArrowRight,
  Bookmark,
  MessageSquare,
  Send,
  Share2,
  Settings,
  Calendar,
  X,
  Camera,
  Lock,
  Play,
  Link2,
  Clock,
} from 'lucide-react';
import LinkifiedText from '@/components/LinkifiedText';
import { invalidateClientCache } from '@/lib/client-cache';
import { useAppDialog } from '@/components/AppDialogProvider';

interface ConnectedAlbumItem {
  id: string;
  title: string;
  slug: string;
  type: string;
  coverUrl?: string;
  mediaCount?: number;
}

interface AuthUser {
  id: string;
  username: string;
  email: string;
  displayName?: string;
  bio?: string;
  avatarUrl?: string | null;
  role: 'anonymous' | 'user' | 'moderator' | 'admin';
  isModHighlighted?: boolean;
  createdAt?: string;
}

interface AlbumSnippet {
  id: string;
  slug: string;
  title: string;
  description?: string;
  type: 'pics_only' | 'vids_only' | 'combined';
  status: string;
  stagingReleaseAt?: string;
  visibility: string;
  isProtected?: boolean;
  autoDeleteAt?: string;
  viewCount: number;
  likeCount: number;
  mediaCount: number;
  hasVideo?: boolean;
  hasImage?: boolean;
  tags?: string[];
  createdAt: string;
  coverMedia?: {
    filePath: string;
    posterPath?: string | null;
    mediaType: 'image' | 'video';
  };
  items?: {
    post: { id: string; title: string };
    media: { id: string; filePath: string; mediaType: 'image' | 'video' }[];
  }[];
}

interface CommunityMessage {
  id: string;
  channel: string;
  senderId?: string;
  senderUsername: string;
  senderRole: string;
  message: string;
  createdAt: string;
}

function ProfileContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const justUploaded = searchParams.get('uploaded') === 'true';
  const uploadedVisibility = searchParams.get('visibility');
  const uploadedStatus = searchParams.get('status');
  const { confirmDialog, alertDialog } = useAppDialog();

  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [albums, setAlbums] = useState<AlbumSnippet[]>([]);
  const [loadingAlbums, setLoadingAlbums] = useState(false);

  // Tab & Saved Albums state
  const [activeTab, setActiveTab] = useState<'uploads' | 'saved' | 'chat'>('uploads');
  const [savedAlbums, setSavedAlbums] = useState<AlbumSnippet[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(false);

  // Community Chat state
  const [communityMessages, setCommunityMessages] = useState<CommunityMessage[]>([]);
  const [chatMessageInput, setChatMessageInput] = useState('');
  const [sendingCommunityChat, setSendingCommunityChat] = useState(false);

  // Profile Edit Modal state
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editAvatarUrl, setEditAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  // Album Edit Modal state
  const [editAlbumModalOpen, setEditAlbumModalOpen] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState<AlbumSnippet | null>(null);
  const [editAlbumDesc, setEditAlbumDesc] = useState('');
  const [editAlbumTags, setEditAlbumTags] = useState('');
  const [editAlbumMedia, setEditAlbumMedia] = useState<
    { id: string; filePath: string; mediaType: 'image' | 'video'; formattedName?: string }[]
  >([]);
  const [loadingEditMedia, setLoadingEditMedia] = useState(false);
  const [deletingMediaId, setDeletingMediaId] = useState<string | null>(null);
  const [editConnectedAlbums, setEditConnectedAlbums] = useState<ConnectedAlbumItem[]>([]);
  const [connectedInputUrl, setConnectedInputUrl] = useState('');
  const [lookingUpConnected, setLookingUpConnected] = useState(false);
  const [connectedLookupError, setConnectedLookupError] = useState<string | null>(null);
  const [savingAlbum, setSavingAlbum] = useState(false);
  const [editAlbumError, setEditAlbumError] = useState<string | null>(null);

  // Share profile link copied feedback
  const [copiedProfileLink, setCopiedProfileLink] = useState(false);

  // Auth form state (for logged out visitors)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [authUsername, setAuthUsername] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authOtpCode, setAuthOtpCode] = useState('');
  const [otpSentMessage, setOtpSentMessage] = useState<string | null>(null);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [authClaimToken, setAuthClaimToken] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Claim token state (for logged in users)
  const [claimTokenInput, setClaimTokenInput] = useState('');
  const [claimStatus, setClaimStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [claiming, setClaiming] = useState(false);

  // Fetch current authenticated user with timeout protection so guest view never hangs
  const fetchUser = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store', signal: controller.signal });
      const data = await res.json();
      if (data.user && data.user.role !== 'anonymous') {
        setCurrentUser(data.user);
        setEditDisplayName(data.user.displayName || '');
        setEditBio(data.user.bio || '');
        setEditAvatarUrl(data.user.avatarUrl || null);
      } else {
        setCurrentUser(null);
      }
    } catch {
      setCurrentUser(null);
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }, []);

  const fetchMyAlbums = useCallback(async () => {
    setLoadingAlbums(true);
    try {
      const res = await fetch('/api/albums?mine=true&limit=100');
      const data = await res.json();
      if (data.albums) {
        setAlbums(data.albums);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingAlbums(false);
    }
  }, []);

  const fetchSavedAlbums = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const res = await fetch('/api/albums?saved=true&limit=100');
      const data = await res.json();
      if (data.albums) {
        setSavedAlbums(data.albums);
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingSaved(false);
    }
  }, []);

  const fetchCommunityChat = useCallback(async () => {
    try {
      const res = await fetch('/api/chat?channel=community');
      const data = await res.json();
      if (res.ok && data.messages) {
        setCommunityMessages(data.messages);
      }
    } catch {
      // safe fallback
    }
  }, []);

  const handleSendCommunityChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatMessageInput.trim() || sendingCommunityChat) return;

    setSendingCommunityChat(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'community',
          message: chatMessageInput.trim(),
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setChatMessageInput('');
        fetchCommunityChat();
      } else {
        await alertDialog({ title: 'Message Failed', message: data.error || 'Failed to send message.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while sending message.', tone: 'error' });
    } finally {
      setSendingCommunityChat(false);
    }
  };

  useEffect(() => {
    if (!editAlbumModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [editAlbumModalOpen]);

  useEffect(() => {
    if (activeTab !== 'chat') return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchCommunityChat();
    }, 6000);
    const onVisibility = () => {
      if (!document.hidden) fetchCommunityChat();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeTab, fetchCommunityChat]);

  useEffect(() => {
    queueMicrotask(() => {
      fetchUser();
    });
  }, [fetchUser]);

  useEffect(() => {
    if (currentUser) {
      queueMicrotask(() => {
        fetchMyAlbums();
      });
    }
  }, [currentUser, fetchMyAlbums]);

  const authErrorParam = searchParams.get('auth_error');
  const googleAuthErrorMessage =
    authErrorParam === 'google_not_configured'
      ? 'Google OAuth is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.'
      : authErrorParam === 'google_cancelled'
      ? 'Google sign-in was cancelled.'
      : authErrorParam === 'google_unverified_email'
      ? 'Your Google account email is not verified.'
      : authErrorParam
      ? 'Google sign-in failed. Please try again or use Email OTP / password.'
      : null;

  const handleSendOtp = async () => {
    setAuthError(null);
    setOtpSentMessage(null);
    if (!authEmail.trim()) {
      setAuthError('Enter your email address first.');
      return;
    }
    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail.trim(), purpose: 'login' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send verification code.');
      setOtpSentMessage(data.message || 'Verification code sent to your email.');
    } catch (err: unknown) {
      setAuthError((err as Error).message || 'Failed to send verification code.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleOtpVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail.trim(), code: authOtpCode.trim(), purpose: 'login' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid verification code.');
      await fetchUser();
      invalidateClientCache('/api/auth/me');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('auth-state-changed'));
      }
    } catch (err: unknown) {
      setAuthError((err as Error).message || 'Verification failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    invalidateClientCache('/api/auth/me');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('auth-state-changed'));
    }
    setCurrentUser(null);
    setAlbums([]);
    router.refresh();
  };

  const handleShareProfile = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href);
      setCopiedProfileLink(true);
      setTimeout(() => setCopiedProfileLink(false), 2000);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      await alertDialog({
        title: 'Invalid File Type',
        message: 'Please select an image file (JPG, PNG, WebP, GIF, or AVIF).',
        tone: 'error',
      });
      return;
    }
    setUploadingAvatar(true);
    try {
      const res = await fetch('/api/upload?purpose=avatar', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'image/jpeg',
          'x-upload-name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = await res.json();
      if (!res.ok || !data.asset?.filePath) {
        await alertDialog({ title: 'Upload Failed', message: data.error || 'Failed to upload profile picture.', tone: 'error' });
        return;
      }
      const nextAvatarUrl: string = data.asset.filePath;
      setEditAvatarUrl(nextAvatarUrl);

      // Persist immediately so avatar displays even if modal is closed without pressing Save
      const saveRes = await fetch('/api/users/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ avatarUrl: nextAvatarUrl }),
      });
      if (saveRes.ok) {
        setCurrentUser((prev) => (prev ? { ...prev, avatarUrl: nextAvatarUrl } : prev));
        invalidateClientCache('/api/auth/me');
        window.dispatchEvent(new Event('auth-state-changed'));
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while uploading profile picture.', tone: 'error' });
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await fetch('/api/users/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editDisplayName.trim(),
          bio: editBio.trim(),
          avatarUrl: editAvatarUrl,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setEditProfileOpen(false);
        invalidateClientCache('/api/auth/me');
        window.dispatchEvent(new Event('auth-state-changed'));
        fetchUser();
      } else {
        await alertDialog({ title: 'Update Failed', message: data.error || 'Failed to update profile.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while updating profile.', tone: 'error' });
    } finally {
      setSavingProfile(false);
    }
  };

  const openEditAlbum = async (album: AlbumSnippet) => {
    setEditingAlbum(album);
    setEditAlbumDesc(album.description || '');
    setEditAlbumTags(album.tags ? album.tags.join(', ') : '');
    setEditAlbumError(null);
    setEditConnectedAlbums([]);
    setConnectedInputUrl('');
    setConnectedLookupError(null);
    setEditAlbumModalOpen(true);
    setEditAlbumMedia([]);
    setLoadingEditMedia(true);

    try {
      const res = await fetch(`/api/albums/${album.id}`);
      const data = await res.json();
      if (res.ok && data.album) {
        if (data.album.connectedAlbums && Array.isArray(data.album.connectedAlbums)) {
          setEditConnectedAlbums(data.album.connectedAlbums);
        }
        if (data.album.items) {
          const flatMedia: { id: string; filePath: string; mediaType: 'image' | 'video'; formattedName?: string }[] = [];
          const items = data.album.items as Array<{ media?: typeof flatMedia }>;
          items.forEach((item) => flatMedia.push(...(item.media || [])));
          setEditAlbumMedia(flatMedia);
        }
      }
    } catch {
      // safe fallback
    } finally {
      setLoadingEditMedia(false);
    }
  };

  const handleAddConnectedAlbum = async () => {
    if (!connectedInputUrl.trim() || lookingUpConnected) return;
    setLookingUpConnected(true);
    setConnectedLookupError(null);

    try {
      const res = await fetch(`/api/albums/lookup?query=${encodeURIComponent(connectedInputUrl.trim())}`);
      const data = await res.json();
      if (!res.ok) {
        setConnectedLookupError(data.error || 'Album not found on this site.');
        return;
      }

      if (data.album.id === editingAlbum?.id) {
        setConnectedLookupError('An album cannot be connected to itself.');
        return;
      }

      if (editConnectedAlbums.some((c) => c.id === data.album.id)) {
        setConnectedLookupError('Album is already connected.');
        return;
      }

      setEditConnectedAlbums((prev) => [...prev, data.album]);
      setConnectedInputUrl('');
    } catch {
      setConnectedLookupError('Network error looking up album.');
    } finally {
      setLookingUpConnected(false);
    }
  };

  const handleRemoveConnectedAlbum = (id: string) => {
    setEditConnectedAlbums((prev) => prev.filter((c) => c.id !== id));
  };

  const handleDeleteMediaItem = async (mediaId: string) => {
    if (!editingAlbum || deletingMediaId) return;
    const confirmed = await confirmDialog({
      title: 'Delete Media File',
      message: 'Are you sure you want to permanently delete this media file from the album?',
      confirmLabel: 'Delete File',
      tone: 'danger',
    });
    if (!confirmed) return;

    setDeletingMediaId(mediaId);
    try {
      const res = await fetch(`/api/albums/${editingAlbum.id}/media/${mediaId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok) {
        setEditAlbumMedia((prev) => prev.filter((m) => m.id !== mediaId));
        fetchMyAlbums();
      } else {
        await alertDialog({ title: 'Delete Failed', message: data.error || 'Failed to delete media file.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while deleting media file.', tone: 'error' });
    } finally {
      setDeletingMediaId(null);
    }
  };

  const handleSaveAlbumEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAlbum) return;
    setSavingAlbum(true);
    setEditAlbumError(null);

    try {
      const tagsArray = editAlbumTags
        .split(',')
        .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''))
        .filter(Boolean);

      const res = await fetch(`/api/albums/${editingAlbum.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: editAlbumDesc.trim() || null,
          tags: tagsArray,
          connectedAlbumIds: editConnectedAlbums.map((c) => c.id),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setEditAlbumError(data.error || 'Failed to update album.');
        return;
      }

      setEditAlbumModalOpen(false);
      setEditingAlbum(null);
      fetchMyAlbums();
    } catch {
      setEditAlbumError('Network error while saving album.');
    } finally {
      setSavingAlbum(false);
    }
  };

  const handleDeleteAlbum = async (id: string, albumTitle: string) => {
    const confirmed = await confirmDialog({
      title: 'Delete Album',
      message: `Are you sure you want to permanently delete "${albumTitle}"?`,
      confirmLabel: 'Delete Album',
      tone: 'danger',
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/albums/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setAlbums((prev) => prev.filter((a) => a.id !== id));
      } else {
        const err = await res.json();
        await alertDialog({ title: 'Delete Failed', message: err.error || 'Failed to delete album.', tone: 'error' });
      }
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while deleting album.', tone: 'error' });
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);

    try {
      const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        authMode === 'login'
          ? { username: authUsername.trim(), password: authPassword }
          : { username: authUsername.trim(), email: authEmail.trim(), password: authPassword };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed.');
      }

      if (authMode === 'register' && authClaimToken.trim()) {
        try {
          await fetch('/api/albums/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ claimToken: authClaimToken.trim() }),
          });
        } catch {
          // safe fallback
        }
      }

      await fetchUser();
      invalidateClientCache('/api/auth/me');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('auth-state-changed'));
      }
    } catch (err: unknown) {
      setAuthError((err as Error).message || 'Something went wrong.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimTokenInput.trim()) return;

    setClaiming(true);
    setClaimStatus(null);

    try {
      const res = await fetch('/api/albums/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimToken: claimTokenInput.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to claim album.');
      }

      setClaimStatus({
        type: 'success',
        message: data.message || 'Album successfully linked to your account!',
      });
      setClaimTokenInput('');
      fetchMyAlbums();
    } catch (err: unknown) {
      setClaimStatus({
        type: 'error',
        message: (err as Error).message || 'Invalid or already claimed token.',
      });
    } finally {
      setClaiming(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090d] text-zinc-100 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Not logged in view: Sign In / Create Account
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#08090d] text-zinc-100 flex flex-col justify-between">
        <main className="max-w-md mx-auto px-4 py-16 w-full">
          <div className="text-center mb-8">
            <div className="w-14 h-14 rounded-2xl bg-violet-500/10 border border-violet-500/30 text-violet-400 flex items-center justify-center mx-auto mb-3 shadow-lg shadow-violet-500/20">
              <UserIcon className="w-7 h-7" />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-white">
              Album<span className="text-violet-500">Hosting</span> Profile
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              Sign in to manage your albums, edit profile details, and claim anonymous uploads.
            </p>
          </div>

          <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 shadow-2xl">
            {/* Tabs */}
            <div className="grid grid-cols-2 p-1 rounded-xl bg-zinc-900 border border-zinc-800 mb-6">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError(null);
                }}
                className={`py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  authMode === 'login'
                    ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError(null);
                }}
                className={`py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  authMode === 'register'
                    ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>

            <a
              href="/api/auth/google"
              className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-100 text-zinc-900 font-bold text-xs flex items-center justify-center gap-2 border border-zinc-300 shadow-sm transition-colors"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/>
                <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.72-2.46 1.15-4.22 1.15-3.24 0-5.98-2.19-6.96-5.13H1.04v3.14C3.05 21.14 7.21 24 12 24Z"/>
                <path fill="#FBBC05" d="M5.04 14.01c-.25-.72-.39-1.49-.39-2.29s.14-1.57.39-2.29V6.29H1.04C.38 7.6 0 9.08 0 11.72c0 2.64.38 4.12 1.04 5.43l4-3.14Z"/>
                <path fill="#EA4335" d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.05 2.86 1.04 7.01l4 3.14c.98-2.94 3.72-5.4 6.96-5.4Z"/>
              </svg>
              <span>Continue with Google</span>
            </a>

            <div className="relative my-4">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-zinc-800" />
              </div>
              <div className="relative flex justify-center text-[10px] uppercase font-bold text-zinc-500">
                <span className="bg-zinc-950 px-2">or continue with credentials</span>
              </div>
            </div>

            {authMode === 'login' && (
              <div className="grid grid-cols-2 gap-1.5 mb-4 p-1 rounded-xl bg-zinc-900/70 border border-zinc-800/80 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod('password');
                    setAuthError(null);
                  }}
                  className={`py-1.5 rounded-lg transition-colors cursor-pointer ${
                    loginMethod === 'password' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod('otp');
                    setAuthError(null);
                  }}
                  className={`py-1.5 rounded-lg transition-colors cursor-pointer ${
                    loginMethod === 'otp' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Email OTP
                </button>
              </div>
            )}

            {(authError || googleAuthErrorMessage) && (
              <div className="mb-4 p-3 rounded-xl bg-pink-950/60 border border-pink-500/40 text-pink-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
                <span>{authError || googleAuthErrorMessage}</span>
              </div>
            )}

            {otpSentMessage && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{otpSentMessage}</span>
              </div>
            )}

            {authMode === 'login' && loginMethod === 'otp' ? (
              <form onSubmit={handleOtpVerifySubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Email Address
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      placeholder="you@example.com"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      onClick={handleSendOtp}
                      disabled={sendingOtp || !authEmail.trim()}
                      className="px-3.5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-xs font-bold text-white border border-zinc-700 shrink-0 cursor-pointer"
                    >
                      {sendingOtp ? 'Sending...' : 'Send OTP'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                    6-Digit OTP Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="123456"
                    value={authOtpCode}
                    onChange={(e) => setAuthOtpCode(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm font-mono tracking-widest text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting || authOtpCode.length !== 6}
                  className="w-full py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-violet-600/30 transition-all cursor-pointer disabled:opacity-50"
                >
                  {authSubmitting ? (
                    <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>Verify OTP &amp; Sign In</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </form>
            ) : (

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Username
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. cybercreator"
                  value={authUsername}
                  onChange={(e) => setAuthUsername(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                />
              </div>

              {authMode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="creator@proton.me"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  placeholder="••••••••••••"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                />
              </div>

              {authMode === 'register' && (
                <div className="pt-1">
                  <label className="block text-xs font-semibold text-violet-400 mb-1.5 flex items-center gap-1.5">
                    <Key className="w-3.5 h-3.5" />
                    Claim Token <span className="text-zinc-500 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="CLAIM-2026-XXXXXX"
                    value={authClaimToken}
                    onChange={(e) => setAuthClaimToken(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 font-mono text-xs text-violet-300 placeholder:text-zinc-600 outline-none focus:border-violet-500"
                  />
                  <p className="text-[10px] text-zinc-500 mt-1">
                    Enter the token from your anonymous upload to automatically link it to your new account.
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-violet-600/30 transition-all cursor-pointer disabled:opacity-50 mt-2"
              >
                {authSubmitting ? (
                  <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <span>{authMode === 'login' ? 'Sign In' : 'Create Account & Claim'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  // Logged-in Dashboard
  const isStaff = currentUser.role === 'moderator' || currentUser.role === 'admin';
  const joinedDate = currentUser.createdAt
    ? new Date(currentUser.createdAt).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    : 'Recently';

  return (
    <div className="min-h-screen bg-[#0a0a0d] text-zinc-100 flex flex-col justify-between">
      <main className="max-w-7xl mx-auto px-3.5 sm:px-6 py-4 sm:py-8 w-full space-y-4 sm:space-y-6 pb-24 sm:pb-10">
        {/* Upload Success Alert */}
        {justUploaded && (
          <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2.5 shadow-lg">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              {uploadedVisibility === 'private' ? (
                <>
                  <strong className="text-white block font-semibold">Private Album Published!</strong>
                  <span className="text-[11px] text-zinc-300">
                    Only you (the owner) can see this album on your profile, and others can only view it with the direct link and PIN.
                  </span>
                </>
              ) : uploadedStatus === 'approved' ? (
                <>
                  <strong className="text-white block font-semibold">Album Published!</strong>
                  <span className="text-[11px] text-zinc-300">
                    Your album is now live on your profile and public feeds.
                  </span>
                </>
              ) : (
                <>
                  <strong className="text-white block font-semibold">Album Published to Your Profile!</strong>
                  <span className="text-[11px] text-zinc-300">
                    Your album is now active in your profile and will appear publicly within 2 minutes.
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {/* User Identity Header Card */}
        <section className="p-4 sm:p-6 rounded-2xl bg-[#121216] border border-zinc-800/80 shadow-md flex flex-col md:flex-row md:items-start justify-between gap-4 sm:gap-6">
          <div className="flex items-start gap-3.5 sm:gap-4">
            {/* Avatar */}
            <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-pink-500/15 border border-pink-500/35 flex items-center justify-center shrink-0 overflow-hidden">
              {currentUser.avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.displayName || currentUser.username}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-base sm:text-xl font-black text-pink-300">
                  {(currentUser.displayName || currentUser.username).slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>

            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-2xl font-black text-white tracking-tight truncate">
                  {currentUser.displayName || currentUser.username}
                </h1>
                <span className="text-xs text-zinc-400 font-mono">@{currentUser.username}</span>
                {isStaff && (
                  <span title="Verified Staff">
                    <CheckCircle2 className="w-4 h-4 text-sky-400" />
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span className="px-2.5 py-0.5 rounded-full bg-[#0d0d11] border border-zinc-800 text-[11px] font-bold text-zinc-300">
                  {albums.length} Albums
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                  <Calendar className="w-3 h-3 text-zinc-400" />
                  Joined {joinedDate}
                </span>
              </div>

              {/* Bio */}
              <p className="text-xs text-zinc-300 max-w-md pt-0.5 leading-relaxed">
                {currentUser.bio ? (
                  <LinkifiedText text={currentUser.bio} />
                ) : (
                  'No bio set. Click Edit Profile to add a creator description.'
                )}
              </p>
            </div>
          </div>

          {/* Action Buttons: 3-column grid on mobile, inline pills on desktop */}
          <div className="grid grid-cols-3 sm:flex items-center gap-2 w-full md:w-auto">
            <button
              onClick={handleShareProfile}
              className="px-3 py-2 rounded-full bg-[#0d0d11] hover:bg-zinc-800 text-zinc-200 border border-zinc-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              title="Share profile link"
            >
              {copiedProfileLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5 text-pink-400" />}
              <span>{copiedProfileLink ? 'Copied' : 'Share'}</span>
            </button>

            <button
              onClick={() => setEditProfileOpen(true)}
              className="px-3 py-2 rounded-full bg-[#0d0d11] hover:bg-zinc-800 text-zinc-200 border border-zinc-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              title="Edit profile name and bio"
            >
              <Settings className="w-3.5 h-3.5 text-pink-400" />
              <span>Edit</span>
            </button>

            <button
              onClick={handleLogout}
              className="px-3 py-2 rounded-full bg-[#0d0d11] hover:bg-pink-950/40 text-pink-300 hover:text-pink-200 border border-zinc-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5 text-pink-400" />
              <span>Logout</span>
            </button>
          </div>
        </section>

        {/* Claim Anonymous Album Section */}
        <section className="p-4 rounded-2xl bg-[#121216] border border-zinc-800/80 shadow-md space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Key className="w-4 h-4 text-pink-400 shrink-0" />
              <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                Claim Anonymous Upload
              </h2>
              <span className="text-[11px] text-zinc-400 hidden md:inline">
                • Transfer full ownership of a guest upload using its Claim Token
              </span>
            </div>

            <form onSubmit={handleClaimSubmit} className="flex items-center gap-2 w-full sm:w-auto">
              <input
                type="text"
                placeholder="CLAIM-2026-XXXXXX"
                value={claimTokenInput}
                onChange={(e) => setClaimTokenInput(e.target.value)}
                className="flex-1 sm:w-52 px-3.5 py-2 rounded-xl bg-[#0d0d11] border border-zinc-800 text-xs text-white placeholder:text-zinc-600 font-mono tracking-wider outline-none focus:border-pink-500"
              />
              <button
                type="submit"
                disabled={claiming || !claimTokenInput.trim()}
                className="px-4 py-2 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold transition-all disabled:opacity-50 cursor-pointer shadow-md shadow-pink-950/40 shrink-0"
              >
                {claiming ? 'Linking...' : 'Claim'}
              </button>
            </form>
          </div>

          {claimStatus && (
            <div
              className={`p-2.5 rounded-xl text-xs flex items-center gap-2 ${
                claimStatus.type === 'success'
                  ? 'bg-emerald-950/50 border border-emerald-500/40 text-emerald-200'
                  : 'bg-pink-950/50 border border-pink-500/40 text-pink-200'
              }`}
            >
              {claimStatus.type === 'success' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-pink-400 shrink-0" />
              )}
              <span>{claimStatus.message}</span>
            </div>
          )}
        </section>

        {/* Section Tabs - Pill Bar matching Moderation Reference */}
        <div className="rounded-2xl bg-[#121216] border border-zinc-800/80 p-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('uploads')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'uploads'
                ? 'bg-[#ec4899] text-white shadow-lg shadow-pink-950/50'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Albums ({albums.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('saved');
              fetchSavedAlbums();
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'saved'
                ? 'bg-[#ec4899] text-white shadow-lg shadow-pink-950/50'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
            }`}
          >
            <Heart className="w-3.5 h-3.5" />
            <span>Favorites ({savedAlbums.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('chat');
              fetchCommunityChat();
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'chat'
                ? 'bg-[#ec4899] text-white shadow-lg shadow-pink-950/50'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Community Chat</span>
          </button>
        </div>

        {/* Tab 1: My Uploads rendered as 3:4 Portrait Cards */}
        {activeTab === 'uploads' && (
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-400">
                Manage your published sets. Use gear to edit or trash to delete.
              </span>
              <Link
                href="/upload"
                className="px-3.5 py-2 rounded-full bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>Upload Set</span>
              </Link>
            </div>

            {loadingAlbums ? (
              <div className="p-12 text-center text-zinc-500 text-xs">Loading albums...</div>
            ) : albums.length === 0 ? (
              <div className="p-16 rounded-2xl bg-[#121216] border border-zinc-800/80 text-center space-y-3">
                <Layers className="w-10 h-10 text-zinc-600 mx-auto" />
                <p className="text-sm font-semibold text-zinc-300">You haven&apos;t published any albums yet.</p>
                <Link
                  href="/upload"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold transition-all"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>Upload First Album</span>
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {albums.map((album) => {
                  const isVideoCover = album.coverMedia?.mediaType === 'video';
                  const coverUrl = album.coverMedia?.posterPath || (isVideoCover ? undefined : album.coverMedia?.filePath);

                  return (
                    <div
                      key={album.id}
                      data-overlay="true"
                      className="group relative flex flex-col rounded-2xl bg-[#121216] border border-zinc-800/80 hover:border-pink-500/70 transition-all duration-200 overflow-hidden shadow-sm aspect-[3/4] album-card-overlay"
                    >
                      <Link
                        href={`/albums/${album.id}`}
                        className="relative w-full h-full block cursor-pointer select-none overflow-hidden"
                      >
                        {/* Background Media */}
                        {coverUrl ? (
                          <Image
                            src={coverUrl}
                            alt={album.title}
                            fill
                            unoptimized
                            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 16vw"
                            className="object-cover transition-all duration-300 group-hover:scale-105"
                          />
                        ) : isVideoCover && album.coverMedia?.filePath ? (
                          <video
                            src={`${album.coverMedia.filePath}#t=0.5`}
                            preload="metadata"
                            muted
                            playsInline
                            className="w-full h-full object-cover transition-all duration-300 group-hover:scale-105 pointer-events-none"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center bg-[#121216] border border-zinc-800 text-zinc-400">
                            <Camera className="w-8 h-8 opacity-60 text-pink-400" />
                            <span className="text-[9px] uppercase font-bold mt-1 text-zinc-400">Album</span>
                          </div>
                        )}

                        {/* Top Floating Glass Badges */}
                        <div className="absolute top-2 inset-x-2 flex items-center justify-between z-20 pointer-events-none">
                          <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-bold text-white border border-white/10">
                            <Heart className="w-2.5 h-2.5 text-pink-400 fill-pink-400" />
                            <span className="text-white">{album.likeCount || 0}</span>
                          </div>

                          <div className="inline-flex items-center gap-1">
                            {(album.isProtected || album.visibility !== 'public') && (
                              <span
                                className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-black/75 backdrop-blur-md border border-pink-400/40 text-pink-300"
                                title="Private / PIN-locked album"
                              >
                                <Lock className="w-2.5 h-2.5" />
                              </span>
                            )}
                            {(album.status === 'pending_review' || album.status === 'staging') && (
                              <span
                                className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-black/75 backdrop-blur-md border border-amber-400/40 text-amber-300"
                                title={album.status === 'staging' ? 'Staging (2-min buffer)' : 'Pending moderation review'}
                              >
                                <Clock className="w-2.5 h-2.5" />
                              </span>
                            )}
                            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-md text-[10px] font-bold text-white border border-white/10">
                              <Eye className="w-2.5 h-2.5 text-pink-400" />
                              <span className="text-white">{album.viewCount || 0}</span>
                            </div>
                          </div>
                        </div>

                        {album.status !== 'approved' && (
                          <div className="absolute top-9 left-2 z-20 pointer-events-none">
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/90 text-black text-[9px] font-black uppercase">
                              {album.status.replace('_', ' ')}
                            </span>
                          </div>
                        )}

                        {/* Floating Action Buttons on Bottom-Left */}
                        <div className="absolute bottom-9 left-2 z-30 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              openEditAlbum(album);
                            }}
                            className="p-1.5 rounded-lg bg-black/80 hover:bg-[#ec4899] text-white backdrop-blur-md border border-white/20 transition-all shadow-md cursor-pointer"
                            title="Edit Album Metadata"
                          >
                            <Settings className="w-3.5 h-3.5 text-white" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleDeleteAlbum(album.id, album.title);
                            }}
                            className="p-1.5 rounded-lg bg-black/80 hover:bg-pink-600 text-white backdrop-blur-md border border-white/20 transition-all shadow-md cursor-pointer"
                            title="Delete Album"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-white" />
                          </button>
                        </div>

                        {/* Bottom Floating Info Pill */}
                        <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent pt-6 pb-1.5 px-2 z-20 flex flex-col justify-end gap-0.5">
                          <h3 className="font-extrabold text-xs text-white line-clamp-1 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                            {album.title}
                          </h3>
                          <div className="flex items-center justify-between text-[10px] text-white/90">
                            <span className="truncate text-white/90">@{currentUser.username}</span>
                            {album.tags && album.tags.length > 0 && (
                              <span className="text-[9px] text-pink-300 font-mono">
                                #{album.tags[0]}
                              </span>
                            )}
                          </div>
                        </div>
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Saved Leaks / Favorites */}
        {activeTab === 'saved' && (
          <section className="space-y-4">
            <span className="text-xs text-zinc-400">
              Personal bookmarks and favorite leaks.
            </span>

            {loadingSaved ? (
              <div className="p-12 text-center text-zinc-500 text-xs">Loading favorites...</div>
            ) : savedAlbums.length === 0 ? (
              <div className="p-16 rounded-3xl bg-zinc-950 border border-zinc-800 text-center space-y-3">
                <Bookmark className="w-10 h-10 text-zinc-600 mx-auto" />
                <p className="text-sm font-semibold text-zinc-300">No saved albums yet.</p>
                <Link
                  href="/albums"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-all"
                >
                  <span>Explore Leaks</span>
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {savedAlbums.map((album) => (
                  <Link
                    key={album.id}
                    href={`/albums/${album.id}`}
                    className="group relative rounded-2xl overflow-hidden bg-black border border-zinc-800 hover:border-violet-500/60 aspect-[3/4] shadow-md transition-all block"
                  >
                    {(album.coverMedia?.posterPath || (album.coverMedia?.mediaType === 'image' ? album.coverMedia?.filePath : undefined)) ? (
                      <Image
                        src={album.coverMedia?.posterPath || album.coverMedia?.filePath || ''}
                        alt={album.title}
                        fill
                        unoptimized
                        className="object-cover group-hover:scale-105 transition-transform"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-zinc-900 text-zinc-500 text-xs">
                        No Preview
                      </div>
                    )}
                    <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 to-transparent p-2.5 z-20">
                      <h4 className="text-xs font-bold text-white line-clamp-1">{album.title}</h4>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Community Chat */}
        {activeTab === 'chat' && (
          <section className="space-y-4">
            <div className="p-6 rounded-3xl bg-zinc-950 border border-zinc-800 shadow-xl space-y-4">
              <div className="h-96 overflow-y-auto space-y-3 pr-2 scrollbar-thin">
                {communityMessages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                    No community messages yet. Be the first to start the discussion!
                  </div>
                ) : (
                  communityMessages.map((msg) => {
                    const isSelf = msg.senderId === currentUser.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isSelf ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-xl px-3.5 py-2.5 rounded-2xl text-xs space-y-1.5 shadow-sm ${
                            isSelf
                              ? 'bg-violet-600/95 text-white rounded-br-sm border border-violet-400/30'
                              : 'bg-zinc-900/95 border border-zinc-800 text-zinc-200 rounded-bl-sm'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <strong className="font-bold text-white truncate">
                                @{msg.senderUsername}
                              </strong>
                              {msg.senderRole !== 'user' && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${
                                    isSelf
                                      ? 'bg-white/15 text-white border-white/25'
                                      : 'bg-sky-500/20 text-sky-300 border-sky-500/30'
                                  }`}
                                >
                                  {msg.senderRole}
                                </span>
                              )}
                            </div>
                            <span className={`text-[10px] shrink-0 ${isSelf ? 'text-white/75' : 'text-zinc-500'}`}>
                              {new Date(msg.createdAt).toLocaleTimeString()}
                            </span>
                          </div>
                          <p className="leading-relaxed whitespace-pre-wrap break-words">
                            <LinkifiedText
                              text={msg.message}
                              linkClassName={
                                isSelf
                                  ? 'text-white font-semibold underline underline-offset-2 hover:text-pink-200 break-all'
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

              <form onSubmit={handleSendCommunityChat} className="flex gap-2 pt-2 border-t border-zinc-800">
                <input
                  type="text"
                  placeholder="Join the community chat..."
                  value={chatMessageInput}
                  onChange={(e) => setChatMessageInput(e.target.value)}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-500"
                />
                <button
                  type="submit"
                  disabled={sendingCommunityChat || !chatMessageInput.trim()}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-violet-600/30 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </form>
            </div>
          </section>
        )}

        {/* Edit Profile Modal */}
        {editProfileOpen && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-3xl bg-zinc-950 border border-zinc-800 p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <h3 className="font-bold text-base text-white">Edit Profile Details</h3>
                <button
                  onClick={() => setEditProfileOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-zinc-300 mb-2">
                    Profile Picture
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="w-14 h-14 rounded-2xl bg-pink-500/15 border border-pink-500/40 flex items-center justify-center overflow-hidden shrink-0">
                      {editAvatarUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={editAvatarUrl} alt="Avatar preview" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-black text-pink-300">
                          {(editDisplayName || currentUser.username).slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="px-3 py-1.5 rounded-xl bg-pink-600 hover:bg-pink-500 text-white font-bold cursor-pointer transition-colors">
                        <span>{uploadingAvatar ? 'Uploading...' : editAvatarUrl ? 'Change Photo' : 'Upload Photo'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                          disabled={uploadingAvatar}
                          onChange={handleAvatarUpload}
                          className="hidden"
                        />
                      </label>
                      {editAvatarUrl && (
                        <button
                          type="button"
                          onClick={() => setEditAvatarUrl(null)}
                          className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Display Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Sushant"
                    maxLength={50}
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Bio / Creator Description
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Tell your fans or followers about yourself..."
                    maxLength={500}
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    className="w-full p-3 rounded-xl bg-zinc-900 border border-zinc-700 text-white placeholder:text-zinc-600 outline-none focus:border-violet-500"
                  />
                  <span className="text-[10px] text-zinc-500 block text-right mt-1">
                    {editBio.length} / 500
                  </span>
                </div>

                <div className="sticky bottom-0 bg-zinc-950 flex items-center justify-end gap-2 pt-3 pb-1 border-t border-zinc-800/80">
                  <button
                    type="button"
                    onClick={() => setEditProfileOpen(false)}
                    className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold transition-all shadow-md shadow-violet-600/30 cursor-pointer disabled:opacity-50"
                  >
                    {savingProfile ? 'Saving...' : 'Save Profile'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Edit Album Modal (Strictly re-editing metadata; NO new media uploads allowed) */}
        {editAlbumModalOpen && editingAlbum && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto overscroll-contain">
            <div className="max-w-md w-full max-h-[90vh] flex flex-col rounded-3xl bg-zinc-950 border border-zinc-800 p-6 gap-4 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3 shrink-0">
                <div className="flex items-center gap-2">
                  <Settings className="w-5 h-5 text-violet-400" />
                  <h3 className="font-bold text-base text-white">Edit Album Details</h3>
                </div>
                <button
                  onClick={() => setEditAlbumModalOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {editAlbumError && (
                <div className="p-3 rounded-xl bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
                  <span>{editAlbumError}</span>
                </div>
              )}

              <form onSubmit={handleSaveAlbumEdit} className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1 space-y-4 text-xs">
                {/* Locked Album Title Display */}
                <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-bold text-zinc-400">Album Name</span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400 font-medium">
                      <Lock className="w-3 h-3 text-violet-400" />
                      Locked
                    </span>
                  </div>
                  <p className="text-sm font-bold text-white truncate">{editingAlbum.title}</p>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={editAlbumDesc}
                    onChange={(e) => setEditAlbumDesc(e.target.value)}
                    placeholder="Add or update album notes..."
                    className="w-full p-3 rounded-xl bg-zinc-900 border border-zinc-700 text-white outline-none focus:border-violet-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Tags (Comma Separated)
                  </label>
                  <input
                    type="text"
                    placeholder="exclusive, miami, vacation"
                    value={editAlbumTags}
                    onChange={(e) => setEditAlbumTags(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white outline-none focus:border-violet-500"
                  />
                </div>

                {/* Connected Albums (Series & Parts) */}
                <div className="space-y-2 pt-1 border-t border-zinc-800">
                  <div className="flex items-center justify-between">
                    <label className="block font-semibold text-zinc-300 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-violet-400" />
                      <span>Connected Albums ({editConnectedAlbums.length})</span>
                    </label>
                    <span className="text-[10px] text-zinc-400">Site-only links</span>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Paste album URL (e.g. /albums/miami-set-part-1)"
                      value={connectedInputUrl}
                      onChange={(e) => {
                        setConnectedInputUrl(e.target.value);
                        setConnectedLookupError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddConnectedAlbum();
                        }
                      }}
                      className="flex-1 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      onClick={handleAddConnectedAlbum}
                      disabled={lookingUpConnected || !connectedInputUrl.trim()}
                      className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {lookingUpConnected ? 'Checking...' : 'Connect'}
                    </button>
                  </div>

                  {connectedLookupError && (
                    <p className="text-[11px] text-pink-400">{connectedLookupError}</p>
                  )}

                  {editConnectedAlbums.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {editConnectedAlbums.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs gap-2"
                        >
                          <div className="flex items-center gap-2 overflow-hidden">
                            <Link2 className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                            <div className="truncate">
                              <span className="font-bold text-white block truncate">{c.title}</span>
                              <span className="text-[10px] text-zinc-400 font-mono block">
                                /albums/{c.slug}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveConnectedAlbum(c.id)}
                            className="p-1 rounded-lg text-zinc-400 hover:text-pink-300 hover:bg-pink-500/20 transition-colors cursor-pointer shrink-0"
                            title="Disconnect album"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Uploaded Files Section: 1-by-1 Deletion Enabled */}
                <div className="space-y-2 pt-1 border-t border-zinc-800">
                  <div className="flex items-center justify-between">
                    <label className="block font-semibold text-zinc-300">
                      Uploaded Media Files ({editAlbumMedia.length})
                    </label>
                    <span className="text-[10px] text-zinc-400">1-by-1 item deletion</span>
                  </div>

                  {loadingEditMedia ? (
                    <div className="p-4 text-center text-zinc-500 text-xs">Loading media assets...</div>
                  ) : editAlbumMedia.length === 0 ? (
                    <div className="p-3 text-center text-zinc-500 text-xs italic bg-zinc-900 rounded-xl">
                      No media files attached.
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                      {editAlbumMedia.map((m, idx) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between p-2 rounded-xl bg-zinc-900 border border-zinc-800/80 gap-2"
                        >
                          <div className="flex items-center gap-2.5 overflow-hidden">
                            <div className="w-10 h-10 rounded-lg overflow-hidden bg-black shrink-0 relative flex items-center justify-center border border-zinc-800">
                              {m.mediaType === 'image' && m.filePath ? (
                                <Image
                                  src={m.filePath}
                                  alt={m.formattedName || 'media'}
                                  fill
                                  className="object-cover"
                                  unoptimized
                                />
                              ) : (
                                <Play className="w-4 h-4 text-violet-400" />
                              )}
                            </div>
                            <div className="truncate">
                              <span className="text-xs font-mono font-bold text-white block truncate">
                                Part {idx + 1}
                              </span>
                              <span className="text-[10px] text-zinc-400 font-mono truncate block">
                                {m.formattedName || m.filePath.split('/').pop()}
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleDeleteMediaItem(m.id)}
                            disabled={deletingMediaId === m.id}
                            className="p-1.5 rounded-lg bg-pink-600/20 hover:bg-pink-600/30 text-pink-300 border border-pink-500/30 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                            title="Delete this file from album"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 text-[11px] text-zinc-400">
                  <span className="font-bold text-zinc-300 block mb-0.5">Integrity & Permalinks:</span>
                  Album title and visibility cannot be modified after publication. You can delete uploaded photos or videos 1-by-1, but cannot add new items.
                </div>

                <div className="sticky bottom-0 bg-zinc-950 flex items-center justify-end gap-2 pt-3 pb-1 border-t border-zinc-800/80">
                  <button
                    type="button"
                    onClick={() => setEditAlbumModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingAlbum}
                    className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold transition-all shadow-md shadow-violet-600/30 cursor-pointer disabled:opacity-50"
                  >
                    {savingAlbum ? 'Updating...' : 'Save Changes'}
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

export default function ProfilePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#08090d] flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <ProfileContent />
    </Suspense>
  );
}

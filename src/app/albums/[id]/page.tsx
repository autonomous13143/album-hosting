'use client';

import React, { useEffect, useState, use, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  Lock,
  Key,
  Eye,
  Heart,
  Share2,
  Clock,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  User,
  Layers,
  ArrowLeft,
  Check,
  Flag,
  Bookmark,
  Code,
  Copy,
  MessageSquare,
  Maximize2,
  Minimize2,
  ChevronLeft,
  ChevronRight,
  X,
  Grid,
  List,
  Trash2,
  Play,
  Pause,
  Sparkles,
  Download,
  Link2,
} from 'lucide-react';
import AlbumCard, { AlbumCardData } from '@/components/AlbumCard';
import { MentionText } from '@/components/MentionText';
import { MentionTextarea } from '@/components/MentionTextarea';

import LinkifiedText from '@/components/LinkifiedText';

interface MediaAsset {
  id: string;
  filePath: string;
  posterPath?: string | null;
  mediaType: 'image' | 'video';
  originalName: string;
  formattedName?: string;
  fileSize: number;
  exifStripped?: number;
}

interface AlbumDetail {
  id: string;
  slug: string;
  title: string;
  description?: string;
  type: string;
  status: string;
  visibility: string;
  autoDeleteAt?: string;
  stagingReleaseAt?: string;
  viewCount: number;
  likeCount: number;
  createdAt: string;
  tags?: string[];
  isProtected?: boolean;
  adminBypassed?: boolean;
  coverMediaId?: string | null;
  canViewRestrictedContent?: boolean;
  restrictedReason?: string | null;
  connectedAlbumIds?: string[];
  connectedAlbums?: {
    id: string;
    title: string;
    slug: string;
    type: string;
    coverUrl?: string;
    mediaCount?: number;
  }[];
  author: {
    id: string;
    username: string;
    role?: string;
    isModHighlighted?: boolean;
  };
  items: {
    displayOrder: number;
    post: {
      id: string;
      title: string;
      description?: string;
      mediaType: string;
    };
    media: MediaAsset[];
  }[];
}

interface CommentItem {
  id: string;
  albumId: string;
  content: string;
  authorName: string;
  createdAt: string;
  user?: {
    id: string;
    username: string;
    role: string;
  } | null;
}

interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: 'anonymous' | 'user' | 'moderator' | 'admin';
}

const RESTRICT_REASONS = [
  'DMCA / Statutory Copyright Infringement',
  'Suspected Minor / CSAM (Zero Tolerance)',
  'Deepfake / Synthetic AI Morph',
  'Non-Consensual Intimate Imagery (NCII)',
  'Spam / Bot / Commercial Promotion',
  'Personal Doxxing / Private Contact Info',
  'Quality / Corrupted Media',
  'Other Community Violation',
];

export default function AlbumDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();

  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [downloadsDisabled, setDownloadsDisabled] = useState(false);
  const [albumActive, setAlbumActive] = useState(1);

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d) => setDownloadsDisabled(Boolean(d.disableDownloads)))
      .catch(() => {});

    let sid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('site_presence_id') : null;
    if (!sid) {
      sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('site_presence_id', sid);
    }
    const ping = () => {
      fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, albumId: id }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (typeof d.albumActive === 'number') setAlbumActive(Math.max(1, d.albumActive));
        })
        .catch(() => {});
    };
    ping();
    const interval = setInterval(ping, 25_000);
    return () => clearInterval(interval);
  }, [id]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Layout View mode: 'grid' (matching screenshot) or 'feed'
  const [viewMode, setViewMode] = useState<'grid' | 'feed'>('grid');

  // Lightbox viewer state
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxControlsVisible, setLightboxControlsVisible] = useState(false);
  const [slideshowActive, setSlideshowActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const lightboxRef = useRef<HTMLDivElement | null>(null);
  const touchStartX = useRef<number | null>(null);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showControlsTemporarily = useCallback(() => {
    setLightboxControlsVisible(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => {
      setLightboxControlsVisible(false);
    }, 3000);
  }, []);

  const toggleLightboxControls = useCallback(() => {
    setLightboxControlsVisible((prev) => {
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
      if (prev) return false;
      controlsTimerRef.current = setTimeout(() => {
        setLightboxControlsVisible(false);
      }, 3000);
      return true;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    };
  }, []);

  // Gallery Codes modal state
  const [showCodesModal, setShowCodesModal] = useState(false);
  const [codeType, setCodeType] = useState<'bbcode' | 'html' | 'markdown'>('bbcode');
  const [copiedCode, setCopiedCode] = useState(false);

  // PIN unlock state
  const [isProtected, setIsProtected] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  // Share link copy state
  const [copiedLink, setCopiedLink] = useState(false);

  // Likes state
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(0);

  // Bookmark / Favorites state
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  // Comments state
  const [commentsList, setCommentsList] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  // Related Albums state
  const [relatedAlbums, setRelatedAlbums] = useState<AlbumCardData[]>([]);

  // Moderator / Admin Controls state
  const [showRestrictModal, setShowRestrictModal] = useState(false);
  const [selectedReason, setSelectedReason] = useState(RESTRICT_REASONS[0]);
  const [restrictDescription, setRestrictDescription] = useState('');
  const [savingCoverId, setSavingCoverId] = useState<string | null>(null);
  const [isProcessingAction, setIsProcessingAction] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(null);

  // Community Content Report Modal State (Separate from DMCA)
  const [showReportModal, setShowReportModal] = useState(false);
  type ReportCategory = 'underage' | 'non_consensual' | 'spam' | 'marketing' | 'other';
  const [reportCategory, setReportCategory] = useState<ReportCategory>('underage');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportSuccessMessage, setReportSuccessMessage] = useState<string | null>(null);
  const [reportErrorMessage, setReportErrorMessage] = useState<string | null>(null);

  const fetchAlbum = useCallback(async (pin?: string) => {
    try {
      const res = await fetch(`/api/albums/${id}`, {
        headers: pin ? { 'x-album-pin': pin } : undefined,
      });
      const data = await res.json();

      if (res.status === 403 && data.isProtected) {
        setIsProtected(true);
        if (pin) setPinError('Incorrect 6-digit PIN. Access denied.');
        setLoading(false);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || 'Failed to load album.');
      }

      setAlbum(data.album);
      setIsProtected(false);
      setPinError(null);
      setLikesCount(data.album.likeCount || 0);
    } catch (err: unknown) {
      setError((err as Error).message || 'Album not found or has expired.');
    } finally {
      setLoading(false);
      setUnlocking(false);
    }
  }, [id]);

  const fetchComments = useCallback(async () => {
    try {
      const res = await fetch(`/api/comments?albumId=${id}`);
      const data = await res.json();
      if (res.ok) {
        setCommentsList(data.comments || []);
      }
    } catch {
      // safe fallback
    }
  }, [id]);

  const fetchRelated = useCallback(async () => {
    try {
      const res = await fetch('/api/albums?limit=6');
      const data = await res.json();
      if (res.ok) {
        const filtered = (data.albums || []).filter((a: AlbumCardData) => a.id !== id);
        setRelatedAlbums(filtered.slice(0, 6));
      }
    } catch {
      // safe fallback
    }
  }, [id]);

  useEffect(() => {
    queueMicrotask(() => {
      fetchAlbum();
      fetchComments();
      fetchRelated();
    });

    // Check for deep-linked moderation / DMCA action
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.get('action') === 'restrict') {
        const dmcaToken = searchParams.get('dmcaToken');
        queueMicrotask(() => {
          setShowRestrictModal(true);
          if (dmcaToken) {
            setRestrictDescription(`Statutory DMCA Takedown Notice: ${dmcaToken}`);
          }
        });
      }
    }

    // Check user authentication
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.user) {
          setCurrentUser(data.user);
          setCommentAuthor(data.user.username);
        }
      })
      .catch(() => {});

    // Check saved state
    fetch(`/api/albums/${id}/save`)
      .then((res) => res.json())
      .then((data) => {
        if (data.saved) setSaved(true);
      })
      .catch(() => {});

    // Check like state
    fetch(`/api/albums/${id}/like`)
      .then((res) => res.json())
      .then((data) => {
        if (data.liked !== undefined) setLiked(data.liked);
        if (data.likeCount !== undefined) setLikesCount(data.likeCount);
      })
      .catch(() => {});
  }, [id, fetchAlbum, fetchComments, fetchRelated]);

  // Keyboard navigation for Lightbox
  const allMedia = useMemo(() => (album ? album.items.flatMap((item) => item.media) : []), [album]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && lightboxRef.current) {
        await lightboxRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen API rejections (e.g. unsupported browser)
    }
  };

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const anyModalOpen = lightboxIndex !== null || showCodesModal || showRestrictModal || showReportModal;
    if (anyModalOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [lightboxIndex, showCodesModal, showRestrictModal, showReportModal]);

  const closeLightbox = () => {
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setSlideshowActive(false);
    setLightboxControlsVisible(false);
    setLightboxIndex(null);
  };

  useEffect(() => {
    if (!slideshowActive || lightboxIndex === null || allMedia.length <= 1) return;
    const current = allMedia[lightboxIndex];
    if (!current || current.mediaType === 'video') return;
    const timer = setTimeout(() => {
      setLightboxIndex((prev) => (prev !== null && prev < allMedia.length - 1 ? prev + 1 : 0));
    }, 3500);
    return () => clearTimeout(timer);
  }, [slideshowActive, lightboxIndex, allMedia]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (lightboxIndex === null) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) => (prev !== null && prev < allMedia.length - 1 ? prev + 1 : 0));
      }
      if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : allMedia.length - 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxIndex, allMedia.length]);

  const handleSaveToggle = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/albums/${id}/save`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setSaved(data.saved);
      } else {
        alert(data.error || 'Please sign in to bookmark leaks.');
      }
    } catch {
      alert('Failed to update bookmark.');
    } finally {
      setSaving(false);
    }
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setUnlocking(true);
    setPinError(null);
    fetchAlbum(pinInput.trim());
  };

  const handleCopyShare = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const handleLikeToggle = async () => {
    try {
      const res = await fetch(`/api/albums/${id}/like`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setLiked(data.liked);
        setLikesCount(data.likeCount);
      }
    } catch {
      setLiked(!liked);
      setLikesCount((c) => (liked ? Math.max(0, c - 1) : c + 1));
    }
  };

  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCommentError(null);
    if (!commentText.trim()) return;

    setSubmittingComment(true);
    try {
      const res = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          albumId: id,
          content: commentText.trim(),
          authorName: commentAuthor.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setCommentError(data.error || 'Failed to post comment.');
        return;
      }

      setCommentText('');
      fetchComments();
    } catch {
      setCommentError('Network error while posting comment.');
    } finally {
      setSubmittingComment(false);
    }
  };

  // Moderator / Admin Action Handlers
  const handleModRestrict = async () => {
    setIsProcessingAction(true);
    setActionSuccessMessage(null);
    try {
      const isRestricted = album?.status === 'restricted';
      const action = isRestricted ? 'restore' : 'restrict';

      const res = await fetch('/api/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityId: id,
          entityType: 'album',
          action,
          reason: selectedReason,
          description: restrictDescription.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Failed to update moderation state.');
        return;
      }

      setShowRestrictModal(false);
      setRestrictDescription('');
      setActionSuccessMessage(
        isRestricted ? 'Album restored & approved for discovery.' : 'Album restricted and frozen from public feeds.'
      );
      fetchAlbum();
    } catch {
      alert('Network error while applying moderation action.');
    } finally {
      setIsProcessingAction(false);
    }
  };

  const handleSetCover = async (mediaId: string) => {
    if (!album || savingCoverId) return;
    setSavingCoverId(mediaId);
    try {
      const response = await fetch(`/api/albums/${id}/cover`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update album cover.');
      setAlbum((previous) => previous ? { ...previous, coverMediaId: data.coverMediaId } : previous);
      setActionSuccessMessage('Album thumbnail updated.');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Could not update album cover.');
    } finally {
      setSavingCoverId(null);
    }
  };

  const handleAdminDelete = async () => {
    if (!currentUser || currentUser.role !== 'admin') {
      alert('Only administrators can permanently delete albums.');
      return;
    }

    if (
      !confirm(
        `PERMANENT AUDIT ACTION: Are you sure you want to completely purge and delete "${album?.title}"? All associated media files will be deleted.`
      )
    ) {
      return;
    }

    setIsProcessingAction(true);
    try {
      const res = await fetch('/api/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityId: id,
          entityType: 'album',
          action: 'delete',
          reason: 'Administrator manual purge',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Failed to delete album.');
        return;
      }

      alert('Album permanently deleted.');
      router.push('/albums');
    } catch {
      alert('Failed to delete album.');
    } finally {
      setIsProcessingAction(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingReport(true);
    setReportErrorMessage(null);
    setReportSuccessMessage(null);

    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityId: id,
          entityType: 'album',
          category: reportCategory,
          reason: reportDetails.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to submit report.');
      }

      setReportSuccessMessage(
        data.message || 'Report submitted to moderation. Thank you for keeping the community safe.'
      );
      setTimeout(() => {
        setShowReportModal(false);
        setReportDetails('');
        setReportSuccessMessage(null);
      }, 2500);
    } catch (err: unknown) {
      setReportErrorMessage((err as Error).message || 'Failed to submit report.');
    } finally {
      setSubmittingReport(false);
    }
  };

  // Gallery Codes generator strings
  const pageUrl = typeof window !== 'undefined' ? window.location.href : `https://albumhosting.com/albums/${id}`;
  const selectedCover = (album?.coverMediaId ? allMedia.find((m) => m.id === album.coverMediaId) : null)
    || allMedia.find((m) => m.posterPath || m.mediaType === 'image')
    || allMedia[0];
  const coverRelativePath = selectedCover?.posterPath || selectedCover?.filePath || '';
  const firstCoverUrl = coverRelativePath ? `${typeof window !== 'undefined' ? window.location.origin : ''}${coverRelativePath}` : '';

  const bbCodeSnippet = `[URL=${pageUrl}][IMG]${firstCoverUrl}[/IMG][/URL]\n[B]${album?.title || 'Album Hosting album'}[/B] (${allMedia.length} Pics/Vids)\n[URL=${pageUrl}]View Full Album on Album Hosting[/URL]`;
  const htmlSnippet = `<a href="${pageUrl}" target="_blank" rel="noopener noreferrer"><img src="${firstCoverUrl}" alt="${album?.title || 'Album'}" /></a><br /><a href="${pageUrl}"><strong>${album?.title || 'Album'}</strong> on Album Hosting</a>`;
  const markdownSnippet = `[![${album?.title || 'Album'}](${firstCoverUrl})](${pageUrl})\n**[${album?.title || 'Album'}](${pageUrl})** (${allMedia.length} media items on Album Hosting)`;

  const currentSnippet =
    codeType === 'bbcode' ? bbCodeSnippet : codeType === 'html' ? htmlSnippet : markdownSnippet;

  const handleCopyCode = () => {
    navigator.clipboard.writeText(currentSnippet);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090d] text-white flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // PIN Lock Screen
  if (isProtected) {
    return (
      <div className="min-h-screen bg-[#08090d] text-white flex flex-col justify-between">
        <main className="max-w-md mx-auto px-4 py-20 w-full text-center space-y-6">
          <div className="w-16 h-16 rounded-3xl bg-violet-500/10 border border-violet-500/30 text-violet-400 flex items-center justify-center mx-auto shadow-xl shadow-violet-500/20">
            <Lock className="w-8 h-8" />
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-black text-white">Private Leak Protected</h1>
            <p className="text-xs text-white/80 max-w-xs mx-auto">
              This leak is protected with a private PIN. Enter the 6-digit numeric key to unlock access.
            </p>
          </div>

          {pinError && (
            <div className="p-3 rounded-xl bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs flex items-center justify-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
              <span>{pinError}</span>
            </div>
          )}

          <form onSubmit={handlePinSubmit} className="space-y-4">
            <div className="relative">
              <input
                type="password"
                maxLength={12}
                autoFocus
                placeholder="Enter 6-Digit PIN"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-zinc-950 border border-zinc-800 text-center tracking-widest text-lg font-mono text-white placeholder:text-zinc-600 focus:border-violet-500 outline-none transition-all"
              />
              <Key className="w-4 h-4 text-zinc-500 absolute left-4 top-4" />
            </div>

            <button
              type="submit"
              disabled={unlocking || !pinInput.trim()}
              className="w-full py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider transition-all shadow-lg shadow-violet-600/20 cursor-pointer"
            >
              {unlocking ? 'Verifying PIN...' : 'Unlock Private Album'}
            </button>
          </form>
        </main>
      </div>
    );
  }

  // Error / Not Found Screen
  if (error || !album) {
    return (
      <div className="min-h-screen bg-[#08090d] text-white flex flex-col justify-between">
        <main className="max-w-md mx-auto px-4 py-20 w-full text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-pink-500/10 border border-pink-500/30 text-pink-400 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-black text-white">Album Not Found</h1>
          <p className="text-xs text-white/80">
            {error || 'This album does not exist, was auto-deleted after 24 hours, or is currently under moderation review.'}
          </p>
          <div>
            <Link
              href="/albums"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs transition-colors"
            >
              <Layers className="w-4 h-4" />
              <span>Browse Live Leaks</span>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const isStaffAuthor = album.author.role === 'moderator' || album.author.role === 'admin';
  const isModViewer = currentUser && (currentUser.role === 'moderator' || currentUser.role === 'admin');
  const isAdminViewer = currentUser && currentUser.role === 'admin';
  const canSetCover = Boolean(isModViewer || (currentUser && currentUser.id === album.author.id));

  if (album.status === 'restricted' && !album.canViewRestrictedContent) {
    return (
      <main className="mx-auto flex min-h-[75vh] max-w-3xl flex-col justify-center px-4 py-16">
        <section className="rounded-3xl border border-pink-400/30 bg-gradient-to-br from-pink-950/50 to-zinc-950 p-7 shadow-2xl sm:p-10">
          <div className="mb-5 inline-flex rounded-2xl border border-pink-400/30 bg-pink-500/10 p-3 text-pink-300">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-pink-300">Restricted album</p>
          <h1 className="mt-2 text-2xl font-black text-white sm:text-3xl">{album.title}</h1>
          <p className="mt-2 text-sm text-zinc-300">The album’s photos and videos are hidden while a moderator reviews it.</p>
          <div className="mt-6 rounded-2xl border border-white/10 bg-black/30 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Reason provided by moderation</p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-100">{album.restrictedReason || 'This album is under moderator review.'}</p>
          </div>
          <p className="mt-5 text-sm text-zinc-300">Uploaded by <Link href={`/users/${encodeURIComponent(album.author.username)}`} className="font-semibold text-violet-200 hover:text-white">@{album.author.username}</Link></p>
          <Link href="/albums" className="mt-7 inline-flex rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-violet-500">Back to albums</Link>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#08090d] text-white flex flex-col justify-between">
      <main className="max-w-7xl mx-auto px-3 sm:px-6 pt-3 pb-16 w-full space-y-3">
        {/* Admin Community Safety Inspection Banner */}
        {album.adminBypassed && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              <strong>Administrator Safety Inspection Active:</strong> This private album was unlocked without a PIN under statutory community compliance authority.
            </span>
          </div>
        )}

        {/* Action success alert */}
        {actionSuccessMessage && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{actionSuccessMessage}</span>
            </div>
            <button
              onClick={() => setActionSuccessMessage(null)}
              className="text-emerald-400 hover:text-white font-bold"
            >
              ✕
            </button>
          </div>
        )}

        {/* 2-Min Staging Notice for Author / Staff */}
        {album.status === 'staging' && (
          <div className="p-3.5 rounded-2xl bg-violet-500/10 border border-violet-500/30 text-violet-300 text-xs flex items-center gap-2.5">
            <Clock className="w-4 h-4 shrink-0 text-violet-400" />
            <span>
              <strong>Staging Buffer Active:</strong> This album is currently in the 2-minute buffer and will automatically be released to the public feed shortly.
            </span>
          </div>
        )}

        {/* Restricted Album Notice */}
        {album.status === 'restricted' && (
          <div className="p-3.5 rounded-2xl bg-pink-500/10 border border-pink-500/30 text-pink-300 text-xs flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 text-pink-400" />
            <span className="leading-5">
              <strong>Album Restricted:</strong> {album.restrictedReason || 'This album has been quarantined for review.'}
            </span>
          </div>
        )}

        {/* Top Header & Breadcrumbs matching reference screenshot media_1790442191492.png */}
        <section className="space-y-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <Link
              href="/albums"
              className="hover:text-violet-400 transition-colors flex items-center gap-1 font-semibold"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Albums Explorer</span>
            </Link>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-violet-600 text-white border-violet-500 shadow-sm'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
                }`}
                title="Gallery Grid View"
              >
                <Grid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Grid</span>
              </button>

              <button
                onClick={() => setViewMode('feed')}
                className={`p-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                  viewMode === 'feed'
                    ? 'bg-violet-600 text-white border-violet-500 shadow-sm'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
                }`}
                title="Continuous Stream View"
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Stream</span>
              </button>

              {allMedia.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setLightboxIndex(0);
                    setLightboxControlsVisible(false);
                    setSlideshowActive(true);
                  }}
                  className="p-1.5 px-2.5 rounded-lg border border-pink-500/40 bg-pink-500/15 hover:bg-[#ec4899] text-pink-300 hover:text-white text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                  title="Play slideshow of all pics and videos"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Slideshow</span>
                </button>
              )}

              {allMedia.some((m) => m.mediaType === 'video') && (
                <Link
                  href={`/reels?albumId=${encodeURIComponent(id)}`}
                  className="p-1.5 px-2.5 rounded-lg border border-pink-500/40 bg-pink-500/15 hover:bg-[#ec4899] text-pink-300 hover:text-white text-xs font-semibold flex items-center gap-1 transition-colors"
                  title="Watch this album's videos in Reels"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Reels</span>
                </Link>
              )}
            </div>
          </div>

          {/* Compact Album Header */}
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug">
                {album.title}
              </h1>

              <div className="flex items-center gap-2.5 text-[11px] font-bold text-zinc-400 shrink-0">
                <span className="inline-flex items-center gap-1 text-zinc-200">
                  <Layers className="w-3.5 h-3.5 text-pink-400" />
                  <span>{allMedia.length}</span>
                </span>
                <span className="text-zinc-600">•</span>
                <span className="inline-flex items-center gap-1 text-zinc-200">
                  <Eye className="w-3.5 h-3.5 text-pink-400" />
                  <span>{album.viewCount}</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold" title="Active users viewing this album">
                  <Eye className="w-3 h-3" />
                  <span>{albumActive} live</span>
                </span>
              </div>
            </div>

            {/* Small Bold Author + Tags Row */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Link
                href={`/users/${encodeURIComponent(album.author.username)}`}
                className="inline-flex items-center gap-1 font-bold text-zinc-200 hover:text-pink-300 transition-colors"
              >
                <User className="w-3.5 h-3.5 text-pink-400" />
                <span>@{album.author.username}</span>
              </Link>
              {isStaffAuthor && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[9px] font-black border border-sky-500/40">
                  <CheckCircle2 className="w-2.5 h-2.5" />
                  MOD
                </span>
              )}

              {album.tags && album.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {album.tags.map((tag) => (
                    <Link
                      key={tag}
                      href={`/albums?q=${encodeURIComponent(tag)}`}
                      className="px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/10 text-zinc-200 border border-white/10 text-[10px] font-bold transition-colors"
                    >
                      #{tag}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {album.description && (
              <p className="text-xs text-zinc-400 max-w-3xl leading-relaxed">
                <LinkifiedText text={album.description} />
              </p>
            )}
          </div>

          {/* Compact Translucent Action Strip */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
            <button
              onClick={handleLikeToggle}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
                liked
                  ? 'bg-[#ec4899] text-white border-pink-400/50 shadow-sm'
                  : 'bg-white/[0.05] hover:bg-white/10 text-zinc-200 border-white/10'
              }`}
              title={liked ? 'Liked this album' : 'Like this album'}
            >
              <Heart className={`w-3.5 h-3.5 ${liked ? 'fill-white text-white' : 'text-pink-400'}`} />
              <span>{likesCount}</span>
            </button>

            <button
              onClick={handleCopyShare}
              className="px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/10 text-zinc-200 border border-white/10 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Copy share link"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Share</span>
                </>
              )}
            </button>

            <button
              onClick={handleSaveToggle}
              disabled={saving}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
                saved
                  ? 'bg-pink-500/20 text-pink-300 border-pink-500/40'
                  : 'bg-white/[0.05] hover:bg-white/10 text-zinc-200 border-white/10'
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${saved ? 'fill-pink-400 text-pink-400' : 'text-zinc-400'}`} />
              <span>{saved ? 'Saved' : 'Save'}</span>
            </button>

            {!downloadsDisabled && (
              <a
                href={`/api/albums/${id}/download`}
                download
                className="px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-[#ec4899] text-zinc-200 hover:text-white border border-white/10 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Download entire album as ZIP"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ZIP</span>
              </a>
            )}

            <a
              href="#comments-section"
              className="px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/10 text-zinc-200 border border-white/10 text-[11px] font-bold flex items-center gap-1.5 transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5 text-zinc-400" />
              <span>{commentsList.length}</span>
            </a>

            <button
              type="button"
              onClick={() => {
                setShowReportModal(true);
                setReportSuccessMessage(null);
                setReportErrorMessage(null);
              }}
              className="px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-pink-500/20 text-zinc-400 hover:text-pink-300 border border-white/10 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Report Violation"
            >
              <Flag className="w-3.5 h-3.5 text-pink-400" />
              <span>Report</span>
            </button>
          </div>
        </section>

        {/* Media Gallery Section */}
        <section className="space-y-6">
          {allMedia.length === 0 ? (
            <div className="p-16 text-center text-zinc-400 text-sm bg-zinc-950 rounded-3xl border border-zinc-800">
              No media assets attached to this album.
            </div>
          ) : viewMode === 'grid' ? (
            /* Gallery Grid View matching media_1790442191492.png (6 columns on desktop, 3:4 aspect cards) */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {allMedia.map((media, idx) => (
                <div
                  key={media.id || idx}
                  onClick={() => setLightboxIndex(idx)}
                  onContextMenu={(e) => e.preventDefault()}
                  className="group relative aspect-[3/4] rounded-2xl overflow-hidden bg-black border border-zinc-800 hover:border-violet-500/70 transition-all duration-200 cursor-pointer shadow-md select-none"
                >
                  {/* Anti-Scraping Discrete Watermark - Small ~30px corner badge */}
                  <div className="absolute top-2.5 left-2 pointer-events-none select-none opacity-40 z-10">
                    <span className="text-[9px] font-mono font-bold tracking-widest text-white/80 uppercase px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-xs border border-white/10">
                      Album Hosting
                    </span>
                  </div>

                  {media.mediaType === 'image' ? (
                    <Image
                      src={media.posterPath || media.filePath}
                      alt={media.formattedName || `Part ${idx + 1}`}
                      fill
                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 16vw"
                      draggable={false}
                      className="object-cover group-hover:scale-105 transition-transform duration-300"
                      unoptimized
                    />
                  ) : (
                    <div className="w-full h-full relative bg-zinc-950 flex items-center justify-center">
                      <video src={media.posterPath ? media.filePath : `${media.filePath}#t=0.5`} poster={media.posterPath || undefined} preload="metadata" muted playsInline className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                        <div className="w-9 h-9 rounded-lg bg-black/80 border border-white/20 text-white flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Play className="w-4 h-4 fill-white ml-0.5" />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Top-Right Translucent Download Button Only */}
                  {!downloadsDisabled && (
                    <div className="absolute top-2 right-2 z-20">
                      <a
                        href={`/api/albums/${id}/download?mediaId=${media.id}${pinInput ? `&pin=${encodeURIComponent(pinInput)}` : ''}`}
                        download
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 rounded-full bg-black/50 backdrop-blur-md border border-white/10 hover:bg-pink-600 text-white shadow transition-colors inline-flex items-center justify-center"
                        title={`Download ${media.mediaType}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}

                  {/* Bottom Part Number Pill */}
                  <div className="absolute bottom-2 left-2 z-20">
                    <span className="px-1.5 py-0.5 rounded-md bg-black/80 backdrop-blur-sm text-[10px] font-mono font-bold text-white shadow">
                      #{idx + 1}
                    </span>
                  </div>
                  {canSetCover && (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); void handleSetCover(media.id); }}
                      disabled={savingCoverId !== null}
                      aria-label={album.coverMediaId === media.id ? 'Current album thumbnail' : 'Set as album thumbnail'}
                      title={album.coverMediaId === media.id ? 'Current album thumbnail' : 'Set as album thumbnail'}
                      className={`absolute bottom-2 right-2 z-30 rounded-lg border px-2 py-1 text-[10px] font-bold shadow-lg transition-colors cursor-pointer ${
                        album.coverMediaId === media.id
                          ? 'border-pink-300 bg-[#ec4899] text-white'
                          : 'border-white/30 bg-black/80 text-white hover:border-pink-300 hover:bg-pink-600'
                      } disabled:cursor-wait disabled:opacity-70`}
                    >
                      {savingCoverId === media.id ? 'Saving…' : album.coverMediaId === media.id ? 'Cover' : 'Set cover'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            /* Continuous Feed Stream View */
            <div className="space-y-6">
              {allMedia.map((media, idx) => (
                <div
                  key={media.id || idx}
                  className="rounded-3xl bg-zinc-950 border border-zinc-800 overflow-hidden shadow-2xl p-4 space-y-3"
                >
                  <div
                    onContextMenu={(e) => e.preventDefault()}
                    className="relative rounded-2xl overflow-hidden bg-black flex items-center justify-center min-h-[300px] max-h-[85vh] select-none"
                  >
                    {/* Anti-Scraping Discrete Watermark - Small ~30px corner badge */}
                    <div className="absolute bottom-4 right-4 pointer-events-none select-none opacity-45 z-10">
                      <span className="text-[10px] font-mono font-bold tracking-widest text-white/90 uppercase px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-xs border border-white/15 shadow-sm">
                        Album Hosting
                      </span>
                    </div>

                    {media.mediaType === 'image' ? (
                      <div className="relative w-full h-[600px] max-h-[80vh]">
                        <Image
                          src={media.filePath}
                          alt={media.formattedName || album.title}
                          fill
                          draggable={false}
                          className="object-contain pointer-events-auto"
                          unoptimized
                        />
                      </div>
                    ) : (
                      <video
                        key={media.id || media.filePath}
                        src={media.filePath}
                        poster={media.posterPath || undefined}
                        controls
                        preload="metadata"
                        controlsList="nodownload"
                        playsInline
                        draggable={false}
                        className="max-h-[80vh] w-full rounded-2xl"
                      />
                    )}
                  </div>

                  <div className="px-2 py-1 flex items-center justify-between text-xs text-white">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-violet-400 font-bold">Part {idx + 1}</span>
                      <span className="text-white/40">•</span>
                      <span className="font-mono text-zinc-300">
                        {media.formattedName || media.originalName}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {!downloadsDisabled && (
                        <a
                          href={`/api/albums/${id}/download?mediaId=${media.id}${pinInput ? `&pin=${encodeURIComponent(pinInput)}` : ''}`}
                          download
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-pink-600 border border-zinc-800 text-xs font-semibold text-white transition-colors"
                          title={`Download ${media.mediaType}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </a>
                      )}
                      <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-bold">
                        EXIF STRIPPED
                      </span>
                      <span className="text-zinc-400 font-medium">
                        {(media.fileSize / 1024 / 1024).toFixed(2)} MB
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Gallery Codes Button matching media_1790442191492.png */}
          <div className="pt-2">
            <button
              onClick={() => setShowCodesModal(true)}
              className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white border border-violet-500/40 text-xs font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer"
            >
              <Code className="w-4 h-4 text-violet-500" />
              <span>&lt;/&gt; Gallery Codes</span>
            </button>
          </div>
        </section>

        {/* Lightbox Modal Viewer (Full-screen translucent backdrop, 3s auto-hide controls on tap) */}
        {lightboxIndex !== null && (
          <div
            ref={lightboxRef}
            className="fixed inset-0 z-[100] h-[100dvh] w-screen bg-black/75 backdrop-blur-2xl flex items-center justify-center p-0 select-none overflow-hidden"
            onContextMenu={(e) => e.preventDefault()}
            onClick={toggleLightboxControls}
            onTouchStart={(e) => {
              touchStartX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null || allMedia.length <= 1) return;
              const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
              const diff = touchStartX.current - endX;
              touchStartX.current = null;
              if (Math.abs(diff) < 45) return;
              if (diff > 0) {
                setLightboxIndex((prev) => (prev !== null && prev < allMedia.length - 1 ? prev + 1 : 0));
              } else {
                setLightboxIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : allMedia.length - 1));
              }
            }}
          >
            {/* Top-Right Floating Control Pill (visible for 3s on tap/click) */}
            {lightboxControlsVisible && (
              <div
                className="absolute top-3 right-3 sm:top-5 sm:right-5 z-30"
                onClick={(e) => {
                  e.stopPropagation();
                  showControlsTemporarily();
                }}
              >
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-900/80 backdrop-blur-md border border-white/15 shadow-xl">
                  <span className="px-1.5 text-xs font-mono font-bold text-zinc-200">
                    {lightboxIndex + 1} / {allMedia.length}
                  </span>
                  {allMedia.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSlideshowActive((s) => !s)}
                      className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                        slideshowActive
                          ? 'bg-[#ec4899] text-white'
                          : 'hover:bg-white/10 text-zinc-200 hover:text-white'
                      }`}
                      title={slideshowActive ? 'Pause Slideshow' : 'Start Slideshow'}
                    >
                      {slideshowActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    </button>
                  )}
                  {!downloadsDisabled && (
                    <a
                      href={`/api/albums/${id}/download?mediaId=${allMedia[lightboxIndex].id}${pinInput ? `&pin=${encodeURIComponent(pinInput)}` : ''}`}
                      download
                      className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors"
                      title="Download"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors cursor-pointer"
                    title={isFullscreen ? 'Exit Fullscreen' : 'Expand / Fullscreen'}
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={closeLightbox}
                    className="p-1.5 rounded-full hover:bg-white/10 text-zinc-200 hover:text-white transition-colors cursor-pointer"
                    title="Close (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Left Arrow (visible on touch/click) */}
            {lightboxControlsVisible && allMedia.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((prev) =>
                    prev !== null && prev > 0 ? prev - 1 : allMedia.length - 1
                  );
                }}
                className="hidden sm:flex absolute left-4 z-30 w-10 h-10 rounded-full bg-zinc-900/75 hover:bg-zinc-800/90 text-white backdrop-blur-md border border-white/15 items-center justify-center transition-all cursor-pointer"
                title="Previous (Left Arrow)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {/* Full-Viewport Media */}
            <div className="relative w-full h-full flex items-center justify-center">
              {allMedia[lightboxIndex]?.mediaType === 'image' ? (
                <div className="relative w-full h-full">
                  <Image
                    src={allMedia[lightboxIndex].filePath}
                    alt={allMedia[lightboxIndex].formattedName || 'media'}
                    fill
                    draggable={false}
                    className="object-contain"
                    unoptimized
                  />
                </div>
              ) : (
                <video
                  key={allMedia[lightboxIndex].id || allMedia[lightboxIndex].filePath}
                  src={allMedia[lightboxIndex].filePath}
                  poster={allMedia[lightboxIndex].posterPath || undefined}
                  controls={lightboxControlsVisible}
                  preload="metadata"
                  autoPlay
                  loop={!slideshowActive}
                  onEnded={() => {
                    if (slideshowActive && allMedia.length > 1) {
                      setLightboxIndex((prev) =>
                        prev !== null && prev < allMedia.length - 1 ? prev + 1 : 0
                      );
                    }
                  }}
                  controlsList="nodownload"
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              )}
            </div>

            {/* Right Arrow (visible on touch/click) */}
            {lightboxControlsVisible && allMedia.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((prev) =>
                    prev !== null && prev < allMedia.length - 1 ? prev + 1 : 0
                  );
                }}
                className="hidden sm:flex absolute right-4 z-30 w-10 h-10 rounded-full bg-zinc-900/75 hover:bg-zinc-800/90 text-white backdrop-blur-md border border-white/15 items-center justify-center transition-all cursor-pointer"
                title="Next (Right Arrow)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            {/* Bottom-Center Filename Pill (visible on touch/click) */}
            {lightboxControlsVisible && (
              <div
                className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="inline-flex items-center gap-2 max-w-[90vw] sm:max-w-md px-3.5 py-1.5 rounded-full bg-zinc-900/80 backdrop-blur-md border border-white/15 text-xs text-zinc-200 font-mono shadow-lg">
                  <span className="truncate">
                    {allMedia[lightboxIndex]?.formattedName || allMedia[lightboxIndex]?.originalName}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Gallery Codes Modal */}
        {showCodesModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-xl w-full rounded-3xl bg-zinc-950 border border-zinc-800 p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <Code className="w-5 h-5 text-violet-500" />
                  <h3 className="font-bold text-base text-white">Gallery Share Codes</h3>
                </div>
                <button
                  onClick={() => setShowCodesModal(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Code type tabs */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCodeType('bbcode')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    codeType === 'bbcode'
                      ? 'bg-violet-600 text-white'
                      : 'bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  BBCode (Forums)
                </button>
                <button
                  onClick={() => setCodeType('html')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    codeType === 'html'
                      ? 'bg-violet-600 text-white'
                      : 'bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  HTML Embed
                </button>
                <button
                  onClick={() => setCodeType('markdown')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    codeType === 'markdown'
                      ? 'bg-violet-600 text-white'
                      : 'bg-zinc-900 text-zinc-400 hover:text-white'
                  }`}
                >
                  Markdown / Discord
                </button>
              </div>

              {/* Code Area */}
              <div className="relative">
                <textarea
                  readOnly
                  rows={4}
                  value={currentSnippet}
                  className="w-full p-3 rounded-2xl bg-zinc-900 border border-zinc-800 font-mono text-xs text-zinc-300 outline-none select-all"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-zinc-500">
                  Ready to copy and paste into discussion boards or leak forums.
                </span>
                <button
                  onClick={handleCopyCode}
                  className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-violet-600/20 cursor-pointer"
                >
                  {copiedCode ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedCode ? 'Copied Snippet!' : 'Copy Code'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Connected Albums & Parts */}
        {album.connectedAlbums && album.connectedAlbums.length > 0 && (
          <section className="pt-2 space-y-4">
            <div className="border-t border-zinc-800/80 pt-6 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 className="w-5 h-5 text-violet-500" />
                <h2 className="text-xl font-black text-white tracking-wide uppercase">
                  Connected Albums & Parts
                </h2>
                <span className="text-xs px-2 py-0.5 rounded-md bg-violet-950/60 border border-violet-700/50 text-violet-300 font-bold">
                  {album.connectedAlbums.length}
                </span>
              </div>
              <span className="text-xs text-zinc-500 hidden sm:inline">
                Related parts & collections in this series
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
              {album.connectedAlbums.map((cAlbum) => (
                <Link
                  key={cAlbum.id}
                  href={`/albums/${cAlbum.slug}`}
                  className="group relative rounded-2xl bg-zinc-900/80 border border-zinc-800/80 hover:border-violet-500/50 overflow-hidden transition-all flex flex-col"
                >
                  <div className="aspect-[4/3] w-full relative bg-zinc-950 overflow-hidden">
                    {cAlbum.coverUrl ? (
                      cAlbum.coverUrl.match(/\.(mp4|webm|mov)$/i) ? (
                        <video
                          src={cAlbum.coverUrl}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          muted
                          playsInline
                        />
                      ) : (
                        <Image
                          src={cAlbum.coverUrl}
                          alt={cAlbum.title}
                          fill
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      )
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-700 bg-zinc-950">
                        <Layers className="w-8 h-8 opacity-40" />
                      </div>
                    )}
                    <div className="absolute top-2 left-2 z-10">
                      <span className="px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-bold text-violet-300 uppercase tracking-wider border border-white/10">
                        {cAlbum.type}
                      </span>
                    </div>
                    {cAlbum.mediaCount !== undefined && (
                      <div className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[10px] font-mono text-zinc-300 border border-white/10">
                        {cAlbum.mediaCount} items
                      </div>
                    )}
                  </div>
                  <div className="p-3 flex-1 flex flex-col justify-between">
                    <h4 className="text-xs font-bold text-zinc-200 group-hover:text-violet-400 line-clamp-1 transition-colors">
                      {cAlbum.title}
                    </h4>
                    <span className="text-[10px] text-zinc-500 font-mono mt-1">
                      /albums/{cAlbum.slug}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Comments Section */}
        <section id="comments-section" className="pt-2 space-y-3">
          <div className="border-t border-zinc-800/80 pt-3">
            <h2 className="text-base sm:text-lg font-black text-white tracking-wide uppercase flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-pink-400" />
              Comment
            </h2>
          </div>

          {/* Comment Submission Form */}
          <form
            onSubmit={handleCommentSubmit}
            className="p-3.5 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-2 shadow-lg"
          >
            {commentError && (
              <div className="p-2.5 rounded-xl bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
                <span>{commentError}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                type="text"
                placeholder="Your username or anonymous handle"
                value={commentAuthor}
                onChange={(e) => setCommentAuthor(e.target.value)}
                disabled={Boolean(currentUser)}
                className="w-full sm:w-56 px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-pink-500 disabled:opacity-60 shrink-0"
              />
              <div className="flex-1">
                <MentionTextarea
                  rows={1}
                  maxLength={300}
                  required
                  placeholder="Write a comment (max 300 chars)... Use @username to tag"
                  value={commentText}
                  onChange={setCommentText}
                  className="w-full px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-pink-500 resize-none overflow-hidden min-h-[34px]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
              <span>{commentText.length} / 300</span>
              <button
                type="submit"
                disabled={submittingComment || !commentText.trim()}
                className="px-4 py-1.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
              >
                {submittingComment ? 'Submitting...' : 'Submit'}
              </button>
            </div>
          </form>

          {/* Comments Stream */}
          <div className="space-y-2">
            {commentsList.length === 0 ? (
              <div className="py-4 px-4 text-center text-xs text-zinc-500 bg-zinc-950/40 rounded-2xl border border-zinc-900">
                No comments yet on this leak. Be the first to share your thoughts!
              </div>
            ) : (
              commentsList.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <strong className="text-white font-bold">{c.authorName}</strong>
                      {c.user?.role && (c.user.role === 'moderator' || c.user.role === 'admin') && (
                        <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-black border border-sky-500/30">
                          {c.user.role.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-500">
                      {new Date(c.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed break-words">
                    <MentionText text={c.content} />
                  </p>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Related Leaks Stream matching bottom of screenshot */}
        {relatedAlbums.length > 0 && (
          <section className="pt-6 space-y-4 border-t border-zinc-800/80">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-violet-500" />
              <h2 className="text-lg font-black text-white tracking-wide uppercase">
                Related Leaks
              </h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {relatedAlbums.map((item) => (
                <AlbumCard key={item.id} album={item} />
              ))}
            </div>
          </section>
        )}

        {/* Floating Bottom-Right Moderator / Admin Icon-Only Controls */}
        {isModViewer && (
          <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-40 flex items-center gap-2.5 pointer-events-auto">
            {/* Option 1: Restrict (Yellow) / Unrestrict (Green) */}
            <button
              onClick={() => setShowRestrictModal(true)}
              disabled={isProcessingAction}
              className={`w-11 h-11 rounded-full flex items-center justify-center shadow-xl backdrop-blur-md transition-all cursor-pointer border ${
                album.status === 'restricted'
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/60'
                  : 'bg-amber-500 hover:bg-amber-400 text-zinc-950 border-amber-300/60'
              }`}
              title={album.status === 'restricted' ? 'Unrestrict / Release Album' : 'Restrict Entire Album'}
              aria-label={album.status === 'restricted' ? 'Unrestrict Album' : 'Restrict Album'}
            >
              {album.status === 'restricted' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </button>

            {/* Option 2: Move to Recycle Bin / Delete (Red, Admin Only) */}
            {isAdminViewer && (
              <button
                onClick={handleAdminDelete}
                disabled={isProcessingAction}
                className="w-11 h-11 rounded-full bg-pink-600 hover:bg-pink-500 text-white flex items-center justify-center shadow-xl backdrop-blur-md border border-pink-400/60 transition-all cursor-pointer"
                title="Delete Album (Move to Recycle Bin)"
                aria-label="Delete Album"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            )}
          </div>
        )}

        {/* Restrict Reasons & Description Modal */}
        {showRestrictModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-xl bg-zinc-950 border border-zinc-800 p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <Lock className="w-5 h-5 text-amber-400" />
                  <h3 className="font-bold text-base text-white">
                    {album.status === 'restricted' ? 'Unrestrict Album' : 'Restrict Entire Album'}
                  </h3>
                </div>
                <button
                  onClick={() => setShowRestrictModal(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Violation Category / Reason <span className="text-pink-400">*</span>
                  </label>
                  <select
                    value={selectedReason}
                    onChange={(e) => setSelectedReason(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white outline-none focus:border-violet-500"
                  >
                    {RESTRICT_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-300 mb-1.5">
                    Case Description / Ticket Reference <span className="text-zinc-500 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Enter case notes, DMCA ticket token, or complainant report context..."
                    value={restrictDescription}
                    onChange={(e) => setRestrictDescription(e.target.value)}
                    className="w-full p-3 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRestrictModal(false)}
                  className="px-4 py-2 rounded-xl bg-zinc-900 text-zinc-300 hover:text-white text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleModRestrict}
                  disabled={isProcessingAction}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs transition-colors cursor-pointer shadow-md shadow-amber-500/20"
                >
                  {isProcessingAction
                    ? 'Updating...'
                    : album.status === 'restricted'
                    ? 'Confirm Release'
                    : 'Confirm Restriction'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Community Policy Violation Report Modal (Separate from DMCA) */}
        {showReportModal && (
          <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-pink-500/20 text-pink-400">
                    <Flag className="w-4 h-4" />
                  </div>
                  <h3 className="font-bold text-sm text-white">Report Content Violation</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReportModal(false)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800/80 text-[11px] text-zinc-300 space-y-1">
                <span className="font-semibold text-white block">Community Standards vs DMCA:</span>
                <p className="text-zinc-400 leading-relaxed">
                  Use this form to flag illegal, abusive, or spam content for our moderation queue. For statutory copyright takedowns,{' '}
                  <Link href={`/dmca?target=${id}`} className="text-violet-400 hover:underline">
                    file a DMCA notice here
                  </Link>.
                </p>
              </div>

              {reportSuccessMessage ? (
                <div className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-500/50 text-emerald-200 text-xs text-center space-y-1">
                  <Check className="w-5 h-5 text-emerald-400 mx-auto" />
                  <p className="font-bold">{reportSuccessMessage}</p>
                </div>
              ) : (
                <form onSubmit={handleSubmitReport} className="space-y-3.5 text-xs">
                  {reportErrorMessage && (
                    <div className="p-2.5 rounded-lg bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs">
                      {reportErrorMessage}
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold text-zinc-300 mb-1.5">
                      Select Violation Category <span className="text-pink-400">*</span>
                    </label>
                    <div className="space-y-1.5">
                      {[
                        { id: 'underage', label: 'Underage / Minor Safety (Zero Tolerance)', critical: true },
                        { id: 'non_consensual', label: 'Non-Consensual Intimate Imagery / Revenge', critical: true },
                        { id: 'spam', label: 'Spam / Misleading / Scam Content', critical: false },
                        { id: 'marketing', label: 'Commercial Promotion / Advertisements / Spam Bots', critical: false },
                        { id: 'other', label: 'Other Community Guidelines Violation', critical: false },
                      ].map((cat) => (
                        <label
                          key={cat.id}
                          className={`flex items-center gap-2.5 p-2 rounded-xl border cursor-pointer transition-colors ${
                            reportCategory === cat.id
                              ? 'bg-violet-600/15 border-violet-500 text-white font-medium'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          <input
                            type="radio"
                            name="report_cat"
                            value={cat.id}
                            checked={reportCategory === cat.id}
                            onChange={() => setReportCategory(cat.id as ReportCategory)}
                            className="accent-violet-500"
                          />
                          <span className="flex-1">{cat.label}</span>
                          {cat.critical && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-300">
                              URGENT
                            </span>
                          )}
                        </label>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-zinc-300 mb-1">
                      Additional Details (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={reportDetails}
                      onChange={(e) => setReportDetails(e.target.value)}
                      placeholder="Specify timestamps, file numbers, or context..."
                      className="w-full p-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-violet-500"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setShowReportModal(false)}
                      className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submittingReport}
                      className="px-4 py-2 rounded-xl bg-pink-600 hover:bg-pink-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors shadow-md shadow-pink-600/30"
                    >
                      {submittingReport ? 'Submitting...' : 'Submit Report'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

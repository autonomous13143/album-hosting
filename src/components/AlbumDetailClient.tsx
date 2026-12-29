'use client';

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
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
  X,
  Grid,
  List,
  Trash2,
  Play,
  Sparkles,
  Download,
  Link2,
  CheckSquare,
  Unlock,
  Plus,
  Star,
} from 'lucide-react';
import {
  getFavoriteCreators,
  isFavoriteCreator,
  recordRecentlyViewed,
  toggleFavoriteCreator,
} from '@/lib/recently-viewed';
import AlbumCard, { AlbumCardData } from '@/components/AlbumCard';
import { MentionText } from '@/components/MentionText';
import { MentionTextarea } from '@/components/MentionTextarea';
import LinkifiedText from '@/components/LinkifiedText';
import dynamic from 'next/dynamic';
const LightboxPreview = dynamic(() => import('@/components/LightboxPreview'), { ssr: false });
import NotFoundWithFreshAlbums from '@/components/NotFoundWithFreshAlbums';
import AdSlot from '@/components/AdSlot';
import { useAppDialog } from '@/components/AppDialogProvider';
import { recordInterestTags, getTopInterestTags } from '@/lib/interests';
import { fetchJsonCached } from '@/lib/client-cache';
import { buildAlbumPath } from '@/lib/seo';
import type { AlbumUnavailableReason } from '@/lib/album-server';

interface MediaAsset {
  id: string;
  filePath: string;
  posterPath?: string | null;
  mediaType: 'image' | 'video';
  sourceType?: 'upload' | 'embed' | 'external_image';
  originalName: string;
  formattedName?: string;
  fileSize: number;
  exifStripped?: number;
  isRestricted?: boolean;
  restrictionNotes?: string | null;
}

export interface AlbumDetail {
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
  likedByMe?: boolean;
  savedByMe?: boolean;
  connectedAlbumIds?: string[];
  connectedAlbums?: {
    id: string;
    title: string;
    slug: string;
    type?: string;
    coverUrl?: string | null;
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

export default function AlbumDetailClient({
  routeParam,
  initialAlbum = null,
  initialMediaId = null,
  freshAlbums = [],
}: {
  routeParam: string;
  initialAlbum?: AlbumDetail | null;
  initialMediaId?: string | null;
  freshAlbums?: AlbumCardData[];
}) {
  const router = useRouter();
  const { alertDialog, confirmDialog } = useAppDialog();

  const [album, setAlbum] = useState<AlbumDetail | null>(initialAlbum);
  const id = album?.id || routeParam;
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [downloadsDisabled, setDownloadsDisabled] = useState(false);
  const [albumActive, setAlbumActive] = useState(1);
  const [failedMediaIds, setFailedMediaIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    fetchJsonCached<{ disableDownloads?: boolean }>('/api/settings', 20_000)
      .then((d) => setDownloadsDisabled(Boolean(d.disableDownloads)))
      .catch(() => {});

    let sid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('site_presence_id') : null;
    if (!sid) {
      sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('site_presence_id', sid);
    }
    const ping = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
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
    const interval = setInterval(ping, 60_000);
    const onVisibility = () => {
      if (!document.hidden) ping();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [id]);
  const [loading, setLoading] = useState(!initialAlbum);
  const [error, setError] = useState<string | null>(null);
  const [errorReason, setErrorReason] = useState<AlbumUnavailableReason>('not_found');

  // Layout View mode: 'grid' (matching screenshot) or 'feed'
  const [viewMode, setViewMode] = useState<'grid' | 'feed'>('grid');

  // Lightbox viewer state (pre-opened when ?media=<id> matches SSR album)
  const hasAppliedDeepLinkRef = useRef(Boolean(initialAlbum && initialMediaId));
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(() => {
    if (!initialAlbum || !initialMediaId) return null;
    const flat = initialAlbum.items.flatMap((item) => item.media);
    const matchIdx = flat.findIndex((m) => m.id === initialMediaId);
    return matchIdx >= 0 ? matchIdx : null;
  });
  const [slideshowActive, setSlideshowActive] = useState(false);

  // Gallery Codes modal state
  const [showCodesModal, setShowCodesModal] = useState(false);
  const [codeType, setCodeType] = useState<'bbcode' | 'html' | 'markdown'>('bbcode');
  const [copiedCode, setCopiedCode] = useState(false);

  // PIN unlock state
  const [isProtected, setIsProtected] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinLockSeconds, setPinLockSeconds] = useState(0);
  const [unlocking, setUnlocking] = useState(false);

  // Share link copy state
  const [copiedLink, setCopiedLink] = useState(false);

  // Likes state
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(initialAlbum?.likeCount || 0);
  const [liking, setLiking] = useState(false);

  // Bookmark / Favorites state
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  // Comments state
  const [commentsList, setCommentsList] = useState<CommentItem[]>([]);
  const [showCommentForm, setShowCommentForm] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  // Related Albums, Recommendation Mode & More from Creator state
  const [relatedAlbums, setRelatedAlbums] = useState<Array<AlbumCardData & { matchReason?: string }>>([]);
  const [recMode, setRecMode] = useState<'all' | 'similar' | 'likes' | 'trending'>('all');
  const [creatorAlbums, setCreatorAlbums] = useState<AlbumCardData[]>([]);
  const [isCreatorFav, setIsCreatorFav] = useState(false);

  // Moderator / Admin Controls state
  const [showRestrictModal, setShowRestrictModal] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);
  const [restrictTargetMediaIds, setRestrictTargetMediaIds] = useState<string[] | null>(null);
  const [restrictActionOverride, setRestrictActionOverride] = useState<'restrict' | 'restore' | null>(null);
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

  useEffect(() => {
    if (pinLockSeconds <= 0) return;
    const timer = setInterval(() => {
      setPinLockSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [pinLockSeconds]);

  const fetchAlbum = useCallback(async (pin?: string) => {
    try {
      const res = await fetch(`/api/albums/${id}`, {
        headers: pin ? { 'x-album-pin': pin } : undefined,
      });
      const data = await res.json();

      if ((res.status === 403 || res.status === 429) && data.isProtected) {
        setIsProtected(true);
        if (res.status === 429) {
          const retrySecs = Number(data.retryAfterSeconds) || 0;
          setPinLockSeconds(retrySecs);
          setPinError(data.error || 'Too many incorrect PIN attempts. Access temporarily locked.');
        } else {
          setPinLockSeconds(0);
          if (pin) setPinError(data.error || 'Incorrect PIN. Access denied.');
        }
        setLoading(false);
        return;
      }

      if (!res.ok) {
        if (data.reason === 'copyright_removed' || data.reason === 'deleted' || data.reason === 'not_found') {
          setErrorReason(data.reason);
        }
        throw new Error(data.error || 'Failed to load album.');
      }

      setAlbum(data.album);
      if (initialMediaId && !hasAppliedDeepLinkRef.current) {
        hasAppliedDeepLinkRef.current = true;
        const fetchedMedia: MediaAsset[] = (data.album?.items || []).flatMap(
          (item: { media?: MediaAsset[] }) => item.media || []
        );
        const matchIdx = fetchedMedia.findIndex((m) => m.id === initialMediaId);
        if (matchIdx >= 0) {
          setLightboxIndex(matchIdx);
        }
      }
      recordInterestTags(data.album.tags, 1);
      setIsProtected(false);
      setPinError(null);
      setPinLockSeconds(0);
      setLikesCount(data.album.likeCount || 0);
      if (data.album.likedByMe !== undefined) setLiked(Boolean(data.album.likedByMe));
      if (data.album.savedByMe !== undefined) setSaved(Boolean(data.album.savedByMe));
      if (pin) {
        void fetchComments();
      }
    } catch (err: unknown) {
      setError((err as Error).message || 'Album not found or has expired.');
    } finally {
      setLoading(false);
      setUnlocking(false);
    }
  }, [id, fetchComments, initialMediaId]);

  const fetchRelated = useCallback(async (modeOverride?: 'all' | 'similar' | 'likes' | 'trending') => {
    try {
      const mode = modeOverride ?? recMode;
      const interestParam = getTopInterestTags().join(',');
      const favParam = getFavoriteCreators().join(',');
      const qs = new URLSearchParams({ albumId: id, limit: '6', mode });
      if (interestParam) qs.set('interestTags', interestParam);
      if (favParam) qs.set('favCreators', favParam);
      const res = await fetch(`/api/albums/recommended?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) {
        const filtered = (data.albums || []).filter((a: AlbumCardData) => a.id !== id);
        setRelatedAlbums(filtered.slice(0, 6));
      }
    } catch {
      // safe fallback
    }
  }, [id, recMode]);

  const lastRecordedAlbumIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!album || lastRecordedAlbumIdRef.current === album.id) return;
    lastRecordedAlbumIdRef.current = album.id;
    const flatMedia = (album.items || []).flatMap((item) => item.media || []);
    const coverCandidate =
      flatMedia.find((m) => m.id === album.coverMediaId) ||
      flatMedia.find((m) => Boolean(m.posterPath) || m.mediaType === 'image') ||
      flatMedia[0];
    recordRecentlyViewed({
      id: album.id,
      slug: album.slug,
      title: album.title,
      coverUrl: coverCandidate
        ? coverCandidate.posterPath || (coverCandidate.mediaType === 'image' ? coverCandidate.filePath : null)
        : null,
      type: (album.type as 'pics_only' | 'vids_only' | 'combined') || 'combined',
      mediaCount: flatMedia.length,
      authorUsername: album.author.username,
    });
    queueMicrotask(() => setIsCreatorFav(isFavoriteCreator(album.author.id)));

    if (album.author.username && album.author.username !== 'anonymous') {
      fetch(`/api/albums?q=${encodeURIComponent(`@${album.author.username}`)}&limit=7`)
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d.albums)) {
            setCreatorAlbums(
              d.albums
                .filter((a: AlbumCardData) => a.id !== album.id && a.author?.id === album.author.id)
                .slice(0, 6)
            );
          }
        })
        .catch(() => {});
    } else {
      queueMicrotask(() => setCreatorAlbums([]));
    }
  }, [album]);

  useEffect(() => {
    queueMicrotask(() => {
      fetchAlbum();
      fetchComments();
      fetchRelated();
    });

    // Check for deep-linked moderation / DMCA action (wait for auth check so guests never see staff modal)
    let pendingActionRestrict = false;
    let pendingDmcaToken: string | null = null;
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.get('action') === 'restrict') {
        pendingActionRestrict = true;
        pendingDmcaToken = searchParams.get('dmcaToken');
      }
    }

    // Check user authentication (deduplicated with Navbar)
    fetchJsonCached<{ user?: AuthUser | null }>('/api/auth/me', 8_000)
      .then((data) => {
        if (data.user) {
          setCurrentUser(data.user);
          setCommentAuthor(data.user.username);
          if (pendingActionRestrict && (data.user.role === 'moderator' || data.user.role === 'admin')) {
            setShowRestrictModal(true);
            if (pendingDmcaToken) {
              setRestrictDescription(`Statutory DMCA Takedown Notice: ${pendingDmcaToken}`);
            }
          }
        }
      })
      .catch(() => {});
  }, [id, fetchAlbum, fetchComments, fetchRelated]);

  // Keyboard navigation for Lightbox
  const allMedia = useMemo(() => (album ? album.items.flatMap((item) => item.media) : []), [album]);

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
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    hasAppliedDeepLinkRef.current = true;
    setSlideshowActive(false);
    setLightboxIndex(null);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !album) return;
    const url = new URL(window.location.href);
    const activeItem = lightboxIndex !== null ? allMedia[lightboxIndex] : null;
    if (activeItem?.id) {
      if (url.searchParams.get('media') !== activeItem.id) {
        url.searchParams.set('media', activeItem.id);
        window.history.replaceState(null, '', url.toString());
      }
    } else if (url.searchParams.has('media')) {
      url.searchParams.delete('media');
      window.history.replaceState(null, '', url.toString());
    }
  }, [lightboxIndex, allMedia, album]);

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
    const prevSaved = saved;
    // Optimistic update: flip UI immediately, roll back on error/unauth
    setSaved(!prevSaved);
    setSaving(true);
    try {
      const res = await fetch(`/api/albums/${id}/save`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setSaved(Boolean(data.saved));
      } else {
        setSaved(prevSaved);
        await alertDialog({ title: 'Bookmark', message: data.error || 'Please sign in to bookmark leaks.', tone: 'info' });
      }
    } catch {
      setSaved(prevSaved);
      await alertDialog({ title: 'Bookmark Failed', message: 'Failed to update bookmark.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinLockSeconds > 0) return;
    const cleanPin = pinInput.trim();
    if (!/^\d{4,12}$/.test(cleanPin)) {
      setPinError('Please enter a 4–12 digit numeric PIN.');
      return;
    }
    setUnlocking(true);
    setPinError(null);
    fetchAlbum(cleanPin);
  };

  const handleCopyShare = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const handleLikeToggle = async () => {
    if (liking) return;
    const prevLiked = liked;
    const prevCount = likesCount;
    // Optimistic update: reflect tap immediately, reconcile or roll back
    setLiked(!prevLiked);
    setLikesCount(prevLiked ? Math.max(0, prevCount - 1) : prevCount + 1);
    setLiking(true);
    try {
      const res = await fetch(`/api/albums/${id}/like`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setLiked(Boolean(data.liked));
        if (typeof data.likeCount === 'number') setLikesCount(data.likeCount);
      } else {
        setLiked(prevLiked);
        setLikesCount(prevCount);
      }
    } catch {
      setLiked(prevLiked);
      setLikesCount(prevCount);
    } finally {
      setLiking(false);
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

  // Moderator / Admin Action Handlers (Optimistic UI with automatic rollback)
  const handleModRestrict = async () => {
    const prevAlbum = album;
    setIsProcessingAction(true);
    setActionSuccessMessage(null);
    try {
      if (restrictTargetMediaIds && restrictTargetMediaIds.length > 0) {
        const targetIds = [...restrictTargetMediaIds];
        const targetSet = new Set(targetIds);
        const targetAction = restrictActionOverride || 'restrict';
        const nextRestricted = targetAction !== 'restore';
        const nextNotes = nextRestricted
          ? [selectedReason, restrictDescription.trim()].filter(Boolean).join(' - ')
          : null;

        // Optimistically update media restriction badges immediately
        if (prevAlbum) {
          setAlbum({
            ...prevAlbum,
            items: prevAlbum.items.map((it) => ({
              ...it,
              media: it.media.map((m) =>
                targetSet.has(m.id) ? { ...m, isRestricted: nextRestricted, restrictionNotes: nextNotes } : m
              ),
            })),
          });
        }
        setShowRestrictModal(false);
        setRestrictDescription('');
        setRestrictTargetMediaIds(null);
        setRestrictActionOverride(null);
        setSelectedMediaIds([]);
        setSelectionMode(false);
        setActionSuccessMessage(
          `${targetAction === 'restore' ? 'Unrestricted' : 'Restricted'} ${targetIds.length} media item(s).`
        );

        const res = await fetch('/api/moderation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entityType: 'media',
            mediaIds: targetIds,
            action: targetAction,
            reason: selectedReason,
            description: restrictDescription.trim() || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (prevAlbum) setAlbum(prevAlbum);
          setActionSuccessMessage(null);
          await alertDialog({ title: 'Moderation Error', message: data.error || 'Failed to update media moderation state.', tone: 'error' });
          return;
        }
        setActionSuccessMessage(
          data.message ||
            `${targetAction === 'restore' ? 'Unrestricted' : 'Restricted'} ${targetIds.length} media item(s).`
        );
        fetchAlbum();
        return;
      }

      const isRestricted = album?.status === 'restricted';
      const action = isRestricted ? 'restore' : 'restrict';
      const nextStatus = isRestricted ? 'approved' : 'restricted';

      // Optimistically update album restriction banner immediately
      if (prevAlbum) {
        setAlbum({
          ...prevAlbum,
          status: nextStatus,
          restrictedReason: isRestricted ? null : [selectedReason, restrictDescription.trim()].filter(Boolean).join(' - '),
        });
      }
      setShowRestrictModal(false);
      setRestrictDescription('');
      setActionSuccessMessage(
        isRestricted ? 'Album restored & approved for discovery.' : 'Album restricted and frozen from public feeds.'
      );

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
        if (prevAlbum) setAlbum(prevAlbum);
        setActionSuccessMessage(null);
        await alertDialog({ title: 'Moderation Error', message: data.error || 'Failed to update moderation state.', tone: 'error' });
        return;
      }

      fetchAlbum();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error while applying moderation action.', tone: 'error' });
    } finally {
      setIsProcessingAction(false);
    }
  };

  const toggleMediaSelection = (mediaId: string) => {
    setSelectedMediaIds((prev) =>
      prev.includes(mediaId) ? prev.filter((item) => item !== mediaId) : [...prev, mediaId]
    );
  };

  const handleBulkMediaDelete = async () => {
    if (!currentUser || currentUser.role !== 'admin' || selectedMediaIds.length === 0) return;
    const confirmed = await confirmDialog({
      title: 'Delete Selected Media',
      message: `PERMANENT AUDIT ACTION: Delete ${selectedMediaIds.length} selected media file(s) from disk and this album?`,
      confirmLabel: 'Delete Media',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }
    setIsProcessingAction(true);
    try {
      const res = await fetch('/api/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: 'media',
          mediaIds: selectedMediaIds,
          action: 'delete',
          reason: 'Administrator manual media purge',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        await alertDialog({ title: 'Delete Failed', message: data.error || 'Failed to delete selected media.', tone: 'error' });
        return;
      }
      setSelectedMediaIds([]);
      setSelectionMode(false);
      setActionSuccessMessage(data.message || 'Selected media permanently deleted.');
      fetchAlbum();
    } catch {
      await alertDialog({ title: 'Network Error', message: 'Network error deleting media.', tone: 'error' });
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
      await alertDialog({
        title: 'Cover Update Failed',
        message: error instanceof Error ? error.message : 'Could not update album cover.',
        tone: 'error',
      });
    } finally {
      setSavingCoverId(null);
    }
  };

  const handleAdminDelete = async () => {
    if (!currentUser || currentUser.role !== 'admin') {
      await alertDialog({ title: 'Restricted Action', message: 'Only administrators can permanently delete albums.', tone: 'error' });
      return;
    }

    const confirmed = await confirmDialog({
      title: 'Delete Album Permanently',
      message: `PERMANENT AUDIT ACTION: Completely purge and delete "${album?.title}"? All associated media files will be deleted.`,
      confirmLabel: 'Delete Album',
      tone: 'danger',
    });
    if (!confirmed) {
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
        await alertDialog({ title: 'Delete Failed', message: data.error || 'Failed to delete album.', tone: 'error' });
        return;
      }

      await alertDialog({ title: 'Album Deleted', message: 'Album permanently deleted.', tone: 'success' });
      router.push('/albums');
    } catch {
      await alertDialog({ title: 'Delete Failed', message: 'Failed to delete album.', tone: 'error' });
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
  const pageUrl = typeof window !== 'undefined' ? window.location.href : buildAlbumPath({ id, slug: album?.slug });
  const selectedCover = (album?.coverMediaId ? allMedia.find((m) => m.id === album.coverMediaId) : null)
    || allMedia.find((m) => m.posterPath || m.mediaType === 'image')
    || allMedia[0];
  const coverRelativePath = selectedCover?.posterPath || selectedCover?.filePath || '';
  const firstCoverUrl = coverRelativePath
    ? coverRelativePath.startsWith('http://') || coverRelativePath.startsWith('https://')
      ? coverRelativePath
      : `${typeof window !== 'undefined' ? window.location.origin : ''}${coverRelativePath}`
    : '';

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
      <div className="min-h-screen bg-[#08090d] text-white">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-4 pb-16 space-y-5 animate-pulse">
          <div className="flex items-center justify-between gap-2">
            <div className="h-5 w-32 rounded-lg skeleton-shimmer" />
            <div className="flex items-center gap-2">
              <div className="h-8 w-16 rounded-lg skeleton-shimmer" />
              <div className="h-8 w-20 rounded-lg skeleton-shimmer" />
            </div>
          </div>
          <div className="space-y-3">
            <div className="h-8 w-2/3 sm:w-96 rounded-xl skeleton-shimmer" />
            <div className="h-4 w-48 rounded-lg skeleton-shimmer" />
            <div className="flex gap-2 pt-2">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-7 w-16 rounded-full skeleton-shimmer" />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 pt-2">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
              <div key={n} className="aspect-[3/4] rounded-2xl border border-zinc-800/40 skeleton-shimmer" />
            ))}
          </div>
        </div>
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
            <h1 className="text-2xl font-black text-white">Private Album Protected</h1>
            <p className="text-xs text-white/80 max-w-xs mx-auto">
              This album is protected with a private PIN. Enter the 4–12 digit numeric PIN to unlock access.
            </p>
          </div>

          {pinError && (
            <div className="p-3 rounded-xl bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs flex flex-col items-center justify-center gap-1">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
                <span>{pinError}</span>
              </div>
              {pinLockSeconds > 0 && (
                <span className="font-mono text-[11px] font-bold text-pink-300">
                  Retry in {Math.floor(pinLockSeconds / 60)}m {String(pinLockSeconds % 60).padStart(2, '0')}s
                </span>
              )}
            </div>
          )}

          <form onSubmit={handlePinSubmit} className="space-y-4">
            <div className="relative">
              <input
                type="password"
                inputMode="numeric"
                minLength={4}
                maxLength={12}
                pattern="\d{4,12}"
                autoFocus
                disabled={pinLockSeconds > 0}
                placeholder="4–12 digit PIN"
                aria-label="4 to 12 digit numeric PIN"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 12))}
                className="w-full px-4 py-3 rounded-2xl bg-zinc-950 border border-zinc-800 text-center tracking-widest text-lg font-mono text-white placeholder:text-zinc-600 focus:border-violet-500 outline-none transition-all disabled:opacity-50"
              />
              <Key className="w-4 h-4 text-zinc-500 absolute left-4 top-4" />
            </div>

            <button
              type="submit"
              disabled={unlocking || pinLockSeconds > 0 || !/^\d{4,12}$/.test(pinInput.trim())}
              className="w-full py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider transition-all shadow-lg shadow-violet-600/20 cursor-pointer"
            >
              {pinLockSeconds > 0
                ? `Locked (${Math.floor(pinLockSeconds / 60)}m ${String(pinLockSeconds % 60).padStart(2, '0')}s)`
                : unlocking
                ? 'Verifying PIN...'
                : 'Unlock Private Album'}
            </button>
          </form>
        </main>
      </div>
    );
  }

  // Error / Not Found Screen
  if (error || !album) {
    return (
      <NotFoundWithFreshAlbums
        reason={errorReason}
        customMessage={error}
        freshAlbums={freshAlbums}
      />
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
      <main className="max-w-7xl mx-auto px-3 sm:px-6 pt-3 pb-16 w-full space-y-3 animate-fade-in">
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

        {/* Realigned Compact Header & Action Strip */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <Link
              href="/albums"
              className="hover:text-violet-400 transition-colors inline-flex items-center gap-1 font-semibold shrink-0 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Albums</span>
            </Link>

            <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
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
                className={`p-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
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
                    setSlideshowActive(true);
                  }}
                  className="px-2 py-1.5 rounded-lg border border-pink-500/40 bg-pink-500/15 hover:bg-[#ec4899] text-pink-300 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  title="Play slideshow of all pics and videos"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Slideshow</span>
                </button>
              )}

              {allMedia.some((m) => m.mediaType === 'video') && (
                <Link
                  href={`/reels?albumId=${encodeURIComponent(id)}`}
                  className="px-2 py-1.5 rounded-lg border border-pink-500/40 bg-pink-500/15 hover:bg-[#ec4899] text-pink-300 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                  title="Watch this album's videos in Reels"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Reels</span>
                </Link>
              )}

              {isModViewer && allMedia.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode((prev) => {
                      if (prev) setSelectedMediaIds([]);
                      return !prev;
                    });
                  }}
                  className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                    selectionMode
                      ? 'bg-amber-500 text-black border-amber-400 shadow-sm'
                      : 'bg-zinc-900 text-amber-300 border-amber-500/35 hover:bg-amber-500/15'
                  }`}
                  title="Select 1 or multiple pics/videos to restrict or restore"
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>{selectionMode ? 'Done' : 'Select'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Tight Album Title, Stats & Author/Tags */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h1 className="text-lg sm:text-2xl font-black text-white tracking-tight leading-tight min-w-0">
                {album.title}
              </h1>

              <div className="flex items-center gap-2 text-[11px] font-bold text-zinc-400 shrink-0">
                <span className="inline-flex items-center gap-1 text-zinc-200">
                  <Layers className="w-3 h-3 text-pink-400" />
                  <span>{allMedia.length}</span>
                </span>
                <span className="text-zinc-600">•</span>
                <span className="inline-flex items-center gap-1 text-zinc-200">
                  <Eye className="w-3 h-3 text-pink-400" />
                  <span>{album.viewCount}</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold" title="Active users viewing this album">
                  <Eye className="w-3 h-3" />
                  <span>{albumActive} live</span>
                </span>
              </div>
            </div>

            {/* Inline Author + Tags Row */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <Link
                href={`/users/${encodeURIComponent(album.author.username)}`}
                className="inline-flex items-center gap-1 font-bold text-zinc-200 hover:text-pink-300 transition-colors mr-1"
              >
                <User className="w-3 h-3 text-pink-400" />
                <span>@{album.author.username}</span>
              </Link>
              {isStaffAuthor && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[9px] font-black border border-sky-500/40 mr-1">
                  <CheckCircle2 className="w-2.5 h-2.5" />
                  MOD
                </span>
              )}
              {album.author.username !== 'anonymous' && (
                <button
                  type="button"
                  onClick={() => {
                    const next = toggleFavoriteCreator(album.author.id);
                    setIsCreatorFav(next);
                  }}
                  className={`tap-bounce inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors cursor-pointer mr-1 ${
                    isCreatorFav
                      ? 'tap-bounce-pop bg-amber-500/20 text-amber-300 border-amber-400/40'
                      : 'bg-white/[0.04] text-zinc-400 hover:text-amber-200 border-white/10'
                  }`}
                  title={isCreatorFav ? 'Starred creator (boosted in recommendations)' : 'Star creator to boost in recommendations'}
                >
                  <Star className={`w-2.5 h-2.5 ${isCreatorFav ? 'fill-amber-300 text-amber-300' : ''}`} />
                  <span>{isCreatorFav ? 'Starred' : 'Follow'}</span>
                </button>
              )}

              {album.tags && album.tags.map((tag) => (
                <Link
                  key={tag}
                  href={`/albums?q=${encodeURIComponent(tag)}`}
                  className="px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/10 text-zinc-200 border border-white/10 text-[10px] font-bold transition-colors"
                >
                  #{tag}
                </Link>
              ))}
            </div>

            {album.description && (
              <p className="text-xs text-zinc-400 max-w-3xl leading-relaxed">
                <LinkifiedText text={album.description} />
              </p>
            )}
          </div>

          {/* Single-Row Aligned Action Strip (scrolls cleanly on narrow phones, wraps on desktop) */}
          <div className="flex items-center gap-1.5 pt-2 border-t border-white/10 overflow-x-auto no-scrollbar sm:flex-wrap">
            <button
              onClick={handleLikeToggle}
              className={`tap-bounce px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer border shrink-0 whitespace-nowrap ${
                liked
                  ? 'tap-bounce-pop bg-[#ec4899] text-white border-pink-400/50 shadow-sm'
                  : 'bg-white/[0.05] hover:bg-white/10 text-zinc-200 border-white/10'
              }`}
              title={liked ? 'Liked this album' : 'Like this album'}
            >
              <Heart className={`w-3.5 h-3.5 ${liked ? 'fill-white text-white' : 'text-pink-400'}`} />
              <span>{likesCount}</span>
            </button>

            <button
              onClick={handleCopyShare}
              className="px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-white/10 text-zinc-200 border border-white/10 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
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
              className={`tap-bounce px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer border shrink-0 whitespace-nowrap ${
                saved
                  ? 'tap-bounce-pop bg-pink-500/20 text-pink-300 border-pink-500/40'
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
                className="px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-[#ec4899] text-zinc-200 hover:text-white border border-white/10 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                title="Download entire album as ZIP"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ZIP</span>
              </a>
            )}

            <a
              href="#comments-section"
              onClick={() => setShowCommentForm(true)}
              className="px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-white/10 text-zinc-200 border border-white/10 text-[11px] font-bold inline-flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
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
              className="px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-pink-500/20 text-zinc-400 hover:text-pink-300 border border-white/10 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              title="Report Violation"
            >
              <Flag className="w-3.5 h-3.5 text-pink-400" />
              <span>Report</span>
            </button>
          </div>
        </section>

        {/* Ad Slot 1: Top Banner */}
        <AdSlot slotId="album-top-banner" variant="banner" label="Album Header Banner (728×90)" />

        {/* Media Gallery Section */}
        <section className="space-y-6">
          {allMedia.length === 0 ? (
            <div className="p-16 text-center text-zinc-400 text-sm bg-zinc-950 rounded-3xl border border-zinc-800">
              No media assets attached to this album.
            </div>
          ) : viewMode === 'grid' ? (
            /* Gallery Grid View (6 columns on desktop, 3:4 aspect cards) */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {allMedia.map((media, idx) => {
                const isSelected = selectedMediaIds.includes(media.id);
                return (
                <div
                  key={media.id || idx}
                  onClick={() => {
                    if (selectionMode && isModViewer) {
                      toggleMediaSelection(media.id);
                    } else {
                      setLightboxIndex(idx);
                    }
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`group relative aspect-[3/4] rounded-2xl overflow-hidden bg-black border transition-all duration-200 cursor-pointer shadow-md select-none ${
                    isSelected
                      ? 'border-amber-400 ring-2 ring-amber-400/70'
                      : media.isRestricted
                      ? 'border-amber-500/70 ring-1 ring-amber-500/40'
                      : 'border-zinc-800 hover:border-violet-500/70'
                  }`}
                >
                  {/* Anti-Scraping Discrete Watermark - Small ~30px corner badge */}
                  <div className="absolute top-2.5 left-2 pointer-events-none select-none opacity-40 z-10">
                    <span className="text-[9px] font-mono font-bold tracking-widest text-white/80 uppercase px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-xs border border-white/10">
                      Album Hosting
                    </span>
                  </div>

                  {media.isRestricted && (
                    <div className="absolute top-2 left-2 z-25 pointer-events-none">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500 text-black text-[9px] font-black uppercase shadow">
                        <Lock className="w-2.5 h-2.5" />
                        Restricted
                      </span>
                    </div>
                  )}

                  {selectionMode && isModViewer && (
                    <div
                      className={`absolute top-2 right-2 z-30 w-6 h-6 rounded-full border flex items-center justify-center shadow transition-colors ${
                        isSelected
                          ? 'bg-amber-400 border-amber-200 text-black'
                          : 'bg-black/70 border-white/40 text-white/70'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </div>
                  )}

                  {media.mediaType === 'image' ? (
                    (() => {
                      const imgSrc = media.posterPath || media.filePath;
                      if (failedMediaIds[media.id]) {
                        return (
                          <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-black flex flex-col items-center justify-center p-3 text-center gap-1">
                            <span className="text-[11px] font-semibold text-zinc-300">External Preview Unavailable</span>
                            <span className="text-[10px] text-zinc-500">Host blocked or timed out</span>
                          </div>
                        );
                      }
                      if (imgSrc.startsWith('http://') || imgSrc.startsWith('https://')) {
                        return (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={imgSrc}
                            alt={`${album.title} - ${media.formattedName || `Photo ${idx + 1}`}`}
                            loading={idx < 8 ? 'eager' : 'lazy'}
                            draggable={false}
                            referrerPolicy="no-referrer"
                            onError={() => setFailedMediaIds((prev) => ({ ...prev, [media.id]: true }))}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        );
                      }
                      return (
                        <Image
                          src={imgSrc}
                          alt={`${album.title} - ${media.formattedName || `Photo ${idx + 1}`}`}
                          fill
                          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 16vw"
                          loading={idx < 8 ? 'eager' : 'lazy'}
                          draggable={false}
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                          unoptimized
                        />
                      );
                    })()
                  ) : (
                    <div className="w-full h-full relative bg-zinc-950 flex items-center justify-center">
                      {media.posterPath ? (
                        <Image
                          src={media.posterPath}
                          alt={`${album.title} - ${media.formattedName || `Video ${idx + 1}`}`}
                          fill
                          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 16vw"
                          loading={idx < 8 ? 'eager' : 'lazy'}
                          draggable={false}
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                          unoptimized
                        />
                      ) : media.sourceType === 'embed' ? (
                        <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-black flex flex-col items-center justify-center p-2 text-center text-xs text-zinc-300">
                          <span className="font-semibold truncate max-w-full">{media.formattedName || 'Embedded Video'}</span>
                        </div>
                      ) : (
                        <video src={`${media.filePath}#t=0.5`} preload="metadata" muted playsInline className="w-full h-full object-cover" />
                      )}
                      <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                        <div className="w-9 h-9 rounded-lg bg-black/80 border border-white/20 text-white flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Play className="w-4 h-4 fill-white ml-0.5" />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Top-Right Translucent Download Button Only */}
                  {!downloadsDisabled && !(selectionMode && isModViewer) && media.sourceType !== 'embed' && (
                    <div className="absolute top-2 right-2 z-20">
                      <a
                        href={`/api/albums/${id}/download?mediaId=${media.id}`}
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
                );
              })}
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
                      failedMediaIds[media.id] ? (
                        <div className="p-8 text-center space-y-2">
                          <p className="text-xs font-bold text-zinc-200">External image failed to load</p>
                          <p className="text-[11px] text-zinc-400">Host timed out or blocked from your connection.</p>
                          {media.filePath.startsWith('https://') && (
                            <a
                              href={media.filePath}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white"
                            >
                              Open Original Image
                            </a>
                          )}
                        </div>
                      ) : media.filePath.startsWith('http://') || media.filePath.startsWith('https://') ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={media.posterPath || media.filePath}
                          alt={`${album.title} - ${media.formattedName || `Photo ${idx + 1}`}`}
                          draggable={false}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedMediaIds((prev) => ({ ...prev, [media.id]: true }))}
                          className="max-h-[80vh] w-auto max-w-full object-contain mx-auto"
                        />
                      ) : (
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
                      )
                    ) : media.sourceType === 'embed' ? (
                      <div className="w-full">
                        <iframe
                          key={media.id || media.filePath}
                          src={media.filePath}
                          title={`${album.title} - Video ${idx + 1}`}
                          allow="autoplay; fullscreen; picture-in-picture"
                          allowFullScreen
                          loading="lazy"
                          referrerPolicy="strict-origin-when-cross-origin"
                          className="w-full aspect-video min-h-[320px] sm:min-h-[480px] max-h-[80vh] rounded-2xl border-0 bg-black block"
                        />
                      </div>
                    ) : (
                      <video
                        key={media.id || media.filePath}
                        src={media.filePath}
                        poster={media.posterPath || undefined}
                        controls
                        preload={media.posterPath ? 'none' : 'metadata'}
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
                      {media.sourceType === 'embed' && (
                        <a
                          href={media.filePath}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-violet-600 border border-zinc-800 text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
                        >
                          <span>Open player</span>
                        </a>
                      )}
                      {!downloadsDisabled && !(selectionMode && isModViewer) && media.sourceType !== 'embed' && (
                        <a
                          href={`/api/albums/${id}/download?mediaId=${media.id}`}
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

          {/* Gallery Codes Button */}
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

        {/* Ad Slot 2: Mid Banner */}
        <AdSlot slotId="album-mid-banner" variant="banner" label="Album Mid Banner / Sponsor" />

        {/* Lightbox Modal Viewer */}
        {lightboxIndex !== null && (
          <LightboxPreview
            albumId={id}
            mediaList={allMedia}
            index={lightboxIndex}
            onChangeIndex={setLightboxIndex}
            onClose={closeLightbox}
            downloadsDisabled={downloadsDisabled}
            pinParam={pinInput}
            slideshowActive={slideshowActive}
            onToggleSlideshow={() => setSlideshowActive((s) => !s)}
            canModerate={Boolean(isModViewer)}
            onRestrictMedia={(mediaId, currentlyRestricted) => {
              closeLightbox();
              setRestrictTargetMediaIds([mediaId]);
              setRestrictActionOverride(currentlyRestricted ? 'restore' : 'restrict');
              setShowRestrictModal(true);
            }}
            upNextAlbum={
              relatedAlbums[0]
                ? {
                    id: relatedAlbums[0].id,
                    slug: relatedAlbums[0].slug,
                    title: relatedAlbums[0].title,
                    coverUrl:
                      relatedAlbums[0].coverMedia?.posterPath ||
                      (relatedAlbums[0].coverMedia?.mediaType === 'image'
                        ? relatedAlbums[0].coverMedia.filePath
                        : null),
                    matchReason: relatedAlbums[0].matchReason,
                    mediaCount: relatedAlbums[0].mediaCount,
                  }
                : null
            }
          />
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
                  href={buildAlbumPath({ id: cAlbum.id, slug: cAlbum.slug })}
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
                          unoptimized
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      )
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-700 bg-zinc-950">
                        <Layers className="w-8 h-8 opacity-40" />
                      </div>
                    )}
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

        {/* Comments Section (Compact unless comments exist or user taps + Add Comment) */}
        <section id="comments-section" className="pt-2 space-y-2.5">
          <div className="border-t border-zinc-800/80 pt-3 flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-black text-white tracking-wide uppercase flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-pink-400" />
              <span>Comments</span>
              {commentsList.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-mono text-zinc-300">
                  {commentsList.length}
                </span>
              )}
            </h2>

            <button
              type="button"
              onClick={() => setShowCommentForm((prev) => !prev)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                showCommentForm
                  ? 'bg-zinc-800 text-zinc-200 border-zinc-700'
                  : 'bg-[#ec4899]/15 hover:bg-[#ec4899] text-pink-300 hover:text-white border-pink-500/40'
              }`}
            >
              <Plus className={`w-3.5 h-3.5 transition-transform ${showCommentForm ? 'rotate-45' : ''}`} />
              <span>{showCommentForm ? 'Close' : 'Add Comment'}</span>
            </button>
          </div>

          {showCommentForm && (
            <form
              onSubmit={handleCommentSubmit}
              className="p-3 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-2 shadow-lg animate-fade-in"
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
          )}

          {commentsList.length > 0 && (
            <div className="space-y-2">
              {commentsList.map((c) => (
                <div
                  key={c.id}
                  className="p-3.5 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-1.5"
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
              ))}
            </div>
          )}
        </section>

        {/* Related Albums Stream */}
        {creatorAlbums.length > 0 && (
          <section className="pt-6 space-y-3 border-t border-zinc-800/80">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <User className="w-4 h-4 text-pink-400 shrink-0" />
                <h2 className="text-sm sm:text-base font-black text-white tracking-wide uppercase truncate">
                  More from @{album.author.username}
                </h2>
              </div>
              <Link
                href={`/users/${encodeURIComponent(album.author.username)}`}
                className="text-xs font-semibold text-pink-300 hover:text-pink-200 shrink-0"
              >
                View Profile →
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {creatorAlbums.map((item) => (
                <AlbumCard key={item.id} album={item} />
              ))}
            </div>
          </section>
        )}

        {relatedAlbums.length > 0 && (
          <section className="pt-6 space-y-4 border-t border-zinc-800/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-violet-500" />
                <h2 className="text-lg font-black text-white tracking-wide uppercase">
                  Recommended For You
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { id: 'all', label: 'All' },
                  { id: 'similar', label: 'Similar to this' },
                  { id: 'likes', label: 'From your likes' },
                  { id: 'trending', label: 'Trending now' },
                ] as const).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setRecMode(chip.id);
                      void fetchRelated(chip.id);
                    }}
                    className={`tap-bounce px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                      recMode === chip.id
                        ? 'bg-violet-500/20 text-violet-200 border-violet-400/50'
                        : 'bg-white/[0.04] text-zinc-400 hover:text-zinc-200 border-white/10'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {relatedAlbums.map((item) => (
                <div key={item.id} className="space-y-1">
                  <AlbumCard album={item} />
                  {item.matchReason && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-violet-500/12 border border-violet-500/25 text-[10px] font-semibold text-violet-300 truncate max-w-full">
                      {item.matchReason}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Ad Slot 3: Bottom Banner */}
        <AdSlot slotId="album-bottom-banner" variant="banner" label="Album Footer Banner (728×90)" />

        {/* Floating Bottom Selection Bar (Moderators & Admins selecting single/multiple media) */}
        {isModViewer && selectionMode && (
          <div className="fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 z-50 max-w-[95vw] px-3 sm:px-4 py-2.5 rounded-2xl bg-zinc-950/95 border border-amber-500/45 shadow-2xl backdrop-blur-xl flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-amber-300 px-1.5">
              {selectedMediaIds.length} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedMediaIds(allMedia.map((m) => m.id))}
              className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-semibold cursor-pointer"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setSelectedMediaIds([])}
              className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 font-semibold cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={selectedMediaIds.length === 0 || isProcessingAction}
              onClick={() => {
                setRestrictTargetMediaIds(selectedMediaIds);
                setRestrictActionOverride('restrict');
                setShowRestrictModal(true);
              }}
              className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Restrict</span>
            </button>
            {selectedMediaIds.some((mid) => allMedia.find((m) => m.id === mid)?.isRestricted) && (
              <button
                type="button"
                disabled={isProcessingAction}
                onClick={() => {
                  setRestrictTargetMediaIds(selectedMediaIds);
                  setRestrictActionOverride('restore');
                  setShowRestrictModal(true);
                }}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unrestrict</span>
              </button>
            )}
            {isAdminViewer && (
              <button
                type="button"
                disabled={selectedMediaIds.length === 0 || isProcessingAction}
                onClick={handleBulkMediaDelete}
                className="px-3 py-1 rounded-lg bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>
        )}

        {/* Floating Bottom-Right Moderator / Admin Icon-Only Controls */}
        {isModViewer && !selectionMode && (
          <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-40 flex items-center gap-2.5 pointer-events-auto">
            {/* Option 1: Restrict (Yellow) / Unrestrict (Green) */}
            <button
              onClick={() => {
                setRestrictTargetMediaIds(null);
                setRestrictActionOverride(null);
                setShowRestrictModal(true);
              }}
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
        {showRestrictModal && isModViewer && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-xl bg-zinc-950 border border-zinc-800 p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <Lock className="w-5 h-5 text-amber-400" />
                  <h3 className="font-bold text-base text-white">
                    {restrictTargetMediaIds && restrictTargetMediaIds.length > 0
                      ? restrictActionOverride === 'restore'
                        ? `Unrestrict ${restrictTargetMediaIds.length} Media Item${restrictTargetMediaIds.length > 1 ? 's' : ''}`
                        : `Restrict ${restrictTargetMediaIds.length} Media Item${restrictTargetMediaIds.length > 1 ? 's' : ''}`
                      : album.status === 'restricted'
                      ? 'Unrestrict Album'
                      : 'Restrict Entire Album'}
                  </h3>
                </div>
                <button
                  onClick={() => {
                    setShowRestrictModal(false);
                    setRestrictTargetMediaIds(null);
                    setRestrictActionOverride(null);
                  }}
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
                  onClick={() => {
                    setShowRestrictModal(false);
                    setRestrictTargetMediaIds(null);
                    setRestrictActionOverride(null);
                  }}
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
                    : restrictTargetMediaIds && restrictTargetMediaIds.length > 0
                    ? restrictActionOverride === 'restore'
                      ? 'Confirm Restore'
                      : `Restrict ${restrictTargetMediaIds.length} Item${restrictTargetMediaIds.length > 1 ? 's' : ''}`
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

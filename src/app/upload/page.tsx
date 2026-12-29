'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { parseBulkExternalMediaInput } from '@/lib/external-media';
import {
  UploadCloud,
  Clock,
  Check,
  Copy,
  AlertTriangle,
  FileVideo,
  ArrowRight,
  Lock,
  User,
  X,
  CheckCircle2,
  Link2,
  ChevronUp,
  ChevronDown,
  RotateCw,
  WifiOff,
} from 'lucide-react';

interface ConnectedAlbumItem {
  id: string;
  title: string;
  slug: string;
  type: string;
  coverUrl?: string;
  mediaCount?: number;
}

interface QueueItem {
  id: string;
  file?: File;
  displayName: string;
  previewUrl: string;
  mediaType: 'image' | 'video';
  sourceType: 'upload' | 'embed' | 'external_image';
  externalUrl?: string;
  customPosterFile?: File;
  providerLabel?: string;
  fileSize: number;
  fingerprint: string;
  sha256?: string;
  uploadId?: string;
  uploadToken?: string;
  status: 'idle' | 'uploading' | 'paused' | 'completed' | 'error';
  progress: number;
  assetId?: string;
  errorMessage?: string;
}

const CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
const MAX_CHUNK_RETRIES = 10;

async function computeFullSha256(file: File): Promise<string | undefined> {
  if (typeof window === 'undefined' || !window.crypto?.subtle || file.size > 50 * 1024 * 1024) {
    return undefined;
  }
  const buf = await file.arrayBuffer();
  const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getResumeStorageKey(fingerprint: string): string {
  return `upload_resume:${fingerprint}`;
}

function loadSavedUploadSession(fingerprint: string): { uploadId: string; uploadToken: string } | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(getResumeStorageKey(fingerprint));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uploadId?: string; uploadToken?: string };
    if (parsed.uploadId && parsed.uploadToken) {
      return { uploadId: parsed.uploadId, uploadToken: parsed.uploadToken };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveUploadSession(fingerprint: string, uploadId: string, uploadToken: string) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(getResumeStorageKey(fingerprint), JSON.stringify({ uploadId, uploadToken }));
  } catch {
    // ignore storage errors
  }
}

function createQueueItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 12);
  }
  return `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
};

function inferUploadMimeType(file: File): string {
  if (file.type && file.type !== 'application/octet-stream') {
    return file.type;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function clearSavedUploadSession(fingerprint: string) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(getResumeStorageKey(fingerprint));
  } catch {
    // ignore storage errors
  }
}

async function computeFileFingerprint(file: File): Promise<string> {
  const sampleSize = 65536; // 64 KB head + mid + tail slices
  const slices: Blob[] = [];
  if (file.size <= sampleSize * 3) {
    slices.push(file);
  } else {
    const mid = Math.floor(file.size / 2) - Math.floor(sampleSize / 2);
    slices.push(file.slice(0, sampleSize));
    slices.push(file.slice(mid, mid + sampleSize));
    slices.push(file.slice(file.size - sampleSize, file.size));
  }
  const merged = new Uint8Array(await new Blob(slices).arrayBuffer());
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', merged);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `${file.size}:${hex}`;
  }
  // Fast FNV-1a fallback for non-HTTPS LAN URLs where crypto.subtle is unavailable
  let h = 2166136261;
  for (let i = 0; i < merged.length; i++) {
    h ^= merged[i];
    h = Math.imul(h, 16777619);
  }
  return `${file.size}:${(h >>> 0).toString(16)}`;
}

interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: 'anonymous' | 'user' | 'moderator' | 'admin';
}

const PRESET_TAGS = ['exclusive', 'verified', 'amateur', 'hd'];

export default function UploadPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Auth & settings state
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [blockPublicUploads, setBlockPublicUploads] = useState(false);

  // Upload mode toggle: Direct file upload vs Embedded / External links
  const [uploadSourceTab, setUploadSourceTab] = useState<'direct' | 'embed'>('direct');

  // External link / embed builder state
  const [externalUrlInput, setExternalUrlInput] = useState('');
  const [externalMode, setExternalMode] = useState<'auto' | 'embed' | 'external_image'>('auto');
  const [externalPosterFile, setExternalPosterFile] = useState<File | null>(null);
  const [externalError, setExternalError] = useState<string | null>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [pin, setPin] = useState('');
  const [autoDelete, setAutoDelete] = useState(false);
  const [autoDeleteHours, setAutoDeleteHours] = useState(24);
  const [autoDeleteMins, setAutoDeleteMins] = useState(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');

  // Queue & network state
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const queueRef = useRef<QueueItem[]>([]);
  const [isOffline, setIsOffline] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  const [uploading, setUploading] = useState(false);
  const [retryingItemId, setRetryingItemId] = useState<string | null>(null);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [overallProgress, setOverallProgress] = useState(0);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);

  // Connected albums state (series/parts strictly from our platform)
  const [connectedAlbums, setConnectedAlbums] = useState<ConnectedAlbumItem[]>([]);
  const [connectedAlbumInput, setConnectedAlbumInput] = useState('');
  const [lookingUpConnectedAlbum, setLookingUpConnectedAlbum] = useState(false);
  const [connectedAlbumError, setConnectedAlbumError] = useState<string | null>(null);

  // Success modal state for anonymous claim token
  const [anonymousClaimToken, setAnonymousClaimToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        setCurrentUser(data.user);
        if (!data.user || data.user.role === 'anonymous') {
          setVisibility('public');
          setPin('');
        }
      })
      .catch(() => {});
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        setBlockPublicUploads(Boolean(data.blockPublicUploads));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncNetwork = () => setIsOffline(!navigator.onLine);
    syncNetwork();
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
    };
  }, []);

  const applyAutoDeleteTime = (rawHours: number, rawMins: number) => {
    const h = Math.min(24, Math.max(0, Math.trunc(Number.isFinite(rawHours) ? rawHours : 0)));
    if (h >= 24) {
      setAutoDeleteHours(24);
      setAutoDeleteMins(0);
      return;
    }
    let m = Math.min(59, Math.max(0, Math.trunc(Number.isFinite(rawMins) ? rawMins : 0)));
    if (h === 0 && m < 5) m = 5;
    setAutoDeleteHours(h);
    setAutoDeleteMins(m);
  };

  const stepAutoDeleteHours = (delta: number) => {
    applyAutoDeleteTime(autoDeleteHours + delta, autoDeleteMins);
  };

  const stepAutoDeleteMins = (delta: number) => {
    const total = Math.min(1440, Math.max(5, autoDeleteHours * 60 + autoDeleteMins + delta));
    setAutoDeleteHours(Math.floor(total / 60));
    setAutoDeleteMins(total % 60);
  };

  const isGuest = !currentUser || currentUser.role === 'anonymous';
  const isStaff = currentUser?.role === 'admin' || currentUser?.role === 'moderator';
  const uploadsLockedForUser = blockPublicUploads && !isStaff;
  const effectiveVisibility: 'public' | 'private' = isGuest ? 'public' : visibility;

  // Slug calculation for live renamed file preview
  const albumSlug =
    title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'leak';

  const totalBytes = queue.reduce((sum, item) => sum + item.fileSize, 0);
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);
  const guestMaxMB = 500;
  const isOverGuestLimit = isGuest && totalBytes > guestMaxMB * 1024 * 1024;

  const addFilesToQueue = async (files: File[]) => {
    setGeneralError(null);
    setDuplicateNotice(null);
    const MAX_FILES = 200;
    const currentQueue = queueRef.current;
    const availableSlots = Math.max(0, MAX_FILES - currentQueue.length);
    if (availableSlots <= 0) {
      setGeneralError('Maximum 200 files reached for this album.');
      return;
    }

    if (files.length > availableSlots) {
      setGeneralError(`Maximum 200 files allowed per album. Adding ${availableSlots} files (skipped remaining).`);
    }

    const filesToProcess = files.slice(0, availableSlots);
    const newItems: QueueItem[] = [];
    const seenFingerprints = new Set(currentQueue.map((q) => q.fingerprint));
    const seenSha256s = new Set(
      currentQueue.map((q) => q.sha256).filter((v): v is string => Boolean(v))
    );
    let skippedDuplicates = 0;

    for (const file of filesToProcess) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const allowedImageExts = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'];
      const allowedVideoExts = ['mp4', 'webm', 'mov', 'mkv'];

      const isImg = file.type.startsWith('image/') || allowedImageExts.includes(ext);
      const isVid = file.type.startsWith('video/') || allowedVideoExts.includes(ext);

      if (!isImg && !isVid) {
        setGeneralError(`Skipped "${file.name}": Unsupported format. Supported: JPG, PNG, WEBP, GIF, AVIF (Photos) & MP4, WEBM, MOV, MKV (Videos).`);
        continue;
      }

      // Check size caps: 5MB for images, 200MB for videos
      if (isImg && file.size > 5 * 1024 * 1024) {
        setGeneralError(`Skipped "${file.name}": Image exceeds 5 MB limit (${(file.size / 1024 / 1024).toFixed(2)} MB).`);
        continue;
      }

      if (isVid && file.size > 200 * 1024 * 1024) {
        setGeneralError(`Skipped "${file.name}": Video exceeds 200 MB limit (${(file.size / 1024 / 1024).toFixed(1)} MB).`);
        continue;
      }

      const fingerprint = await computeFileFingerprint(file);
      const sha256 = await computeFullSha256(file);
      if (seenFingerprints.has(fingerprint) || (sha256 && seenSha256s.has(sha256))) {
        skippedDuplicates++;
        continue;
      }
      seenFingerprints.add(fingerprint);
      if (sha256) seenSha256s.add(sha256);

      const savedSession = loadSavedUploadSession(fingerprint);
      newItems.push({
        id: createQueueItemId(),
        file,
        displayName: file.name,
        previewUrl: URL.createObjectURL(file),
        mediaType: isImg ? 'image' : 'video',
        sourceType: 'upload',
        fileSize: file.size,
        fingerprint,
        sha256,
        uploadId: savedSession?.uploadId,
        uploadToken: savedSession?.uploadToken,
        status: 'idle',
        progress: 0,
      });
    }

    if (skippedDuplicates > 0) {
      setDuplicateNotice(`Skipped ${skippedDuplicates} duplicate ${skippedDuplicates === 1 ? 'file' : 'files'} (matching content).`);
    }
    if (newItems.length > 0) {
      queueRef.current = [...queueRef.current, ...newItems];
      setQueue((prev) => [...prev, ...newItems]);

      // Instant Layer 1 preflight check against taken-down DMCA / non-consensual hashes
      void (async () => {
        for (const item of newItems) {
          if (!item.sha256) continue;
          try {
            const res = await fetch('/api/upload/preflight', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sha256: item.sha256 }),
            });
            const data = await res.json().catch(() => ({}));
            if (data.blocked) {
              setQueue((prev) => prev.filter((q) => q.id !== item.id));
              if (item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
              clearSavedUploadSession(item.fingerprint);
              setGeneralError(data.warning || 'Upload blocked: This media matches previously taken-down content.');
            }
          } catch {
            // Non-fatal; server-side upload route enforces Layer 1 & Layer 2 unconditionally
          }
        }
      })();
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    void addFilesToQueue(Array.from(e.target.files));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const collectFilesFromDataTransfer = async (dt: DataTransfer): Promise<File[]> => {
    const items = Array.from(dt.items || []);
    const entries = items
      .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
      .filter((entry): entry is FileSystemEntry => Boolean(entry));

    if (entries.length === 0) {
      return Array.from(dt.files || []);
    }

    const readEntry = async (entry: FileSystemEntry): Promise<File[]> => {
      if (entry.isFile) {
        return new Promise((resolve) => {
          (entry as FileSystemFileEntry).file(
            (file) => resolve([file]),
            () => resolve([])
          );
        });
      }
      if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        const allChildren: FileSystemEntry[] = [];
        const readBatch = (): Promise<void> =>
          new Promise((resolve) => {
            reader.readEntries(
              (batch) => {
                if (!batch.length) {
                  resolve();
                  return;
                }
                allChildren.push(...batch);
                void readBatch().then(resolve);
              },
              () => resolve()
            );
          });
        await readBatch();
        const nested = await Promise.all(allChildren.map(readEntry));
        return nested.flat();
      }
      return [];
    };

    const collected = (await Promise.all(entries.map(readEntry))).flat();
    return collected.length > 0 ? collected : Array.from(dt.files || []);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (uploading) return;
    if (e.dataTransfer) {
      const dropped = await collectFilesFromDataTransfer(e.dataTransfer);
      if (dropped.length > 0) {
        void addFilesToQueue(dropped);
      }
    }
  };

  // Window-level drag & drop so dropping anywhere on the Upload page on PC works cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types || []).includes('Files');

    const onWindowDragEnter = (e: DragEvent) => {
      if (!hasFiles(e) || uploading) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    };

    const onWindowDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = uploading ? 'none' : 'copy';
      }
    };

    const onWindowDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFiles(false);
      }
    };

    const onWindowDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (uploading || !e.dataTransfer) return;
      if (uploadSourceTab !== 'direct') {
        setUploadSourceTab('direct');
      }
      void collectFilesFromDataTransfer(e.dataTransfer).then((dropped) => {
        if (dropped.length > 0) void addFilesToQueue(dropped);
      });
    };

    window.addEventListener('dragenter', onWindowDragEnter);
    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('dragleave', onWindowDragLeave);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('dragenter', onWindowDragEnter);
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('dragleave', onWindowDragLeave);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, [uploading, uploadSourceTab]);

  const handleAddConnectedAlbum = async () => {
    const raw = connectedAlbumInput.trim();
    if (!raw) return;
    setConnectedAlbumError(null);
    setLookingUpConnectedAlbum(true);

    try {
      const res = await fetch(`/api/albums/lookup?query=${encodeURIComponent(raw)}`);
      const data = await res.json();

      if (!res.ok) {
        setConnectedAlbumError(data.error || 'Failed to find album on our platform.');
        return;
      }

      if (data.album) {
        if (connectedAlbums.some((a) => a.id === data.album.id)) {
          setConnectedAlbumError('This album is already connected.');
          return;
        }
        setConnectedAlbums((prev) => [...prev, data.album]);
        setConnectedAlbumInput('');
      }
    } catch {
      setConnectedAlbumError('Network error looking up album.');
    } finally {
      setLookingUpConnectedAlbum(false);
    }
  };

  const removeConnectedAlbum = (id: string) => {
    setConnectedAlbums((prev) => prev.filter((a) => a.id !== id));
  };

  const cleanupQueueItemResources = (item: QueueItem) => {
    if (item.previewUrl && item.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(item.previewUrl);
    }
    clearSavedUploadSession(item.fingerprint);
    if (item.assetId) {
      void fetch(`/api/upload?assetId=${encodeURIComponent(item.assetId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    } else if (item.uploadId) {
      void fetch(`/api/upload/init?uploadId=${encodeURIComponent(item.uploadId)}`, {
        method: 'DELETE',
        headers: item.uploadToken ? { 'X-Upload-Token': item.uploadToken } : undefined,
      }).catch(() => {});
    }
  };

  const removeQueueItem = (id: string) => {
    if (uploading || retryingItemId) return;
    const target = queueRef.current.find((item) => item.id === id);
    if (target) cleanupQueueItemResources(target);
    queueRef.current = queueRef.current.filter((item) => item.id !== id);
    setQueue((prev) => prev.filter((item) => item.id !== id));
    setDuplicateNotice(null);
  };

  const clearAllQueue = () => {
    if (uploading || retryingItemId) return;
    for (const item of queueRef.current) {
      cleanupQueueItemResources(item);
    }
    queueRef.current = [];
    setQueue([]);
    setDuplicateNotice(null);
  };

  const handleAddExternalLink = () => {
    setExternalError(null);
    const available = Math.max(0, 200 - queue.length);
    if (available <= 0) {
      setExternalError('Maximum 200 items reached for this album.');
      return;
    }

    const { items: parsedItems, invalidEntries } = parseBulkExternalMediaInput(
      externalUrlInput,
      externalMode
    );

    if (parsedItems.length === 0) {
      setExternalError(
        'No valid HTTPS image URLs (ImgBB, Postimages, ImageTwist, PixHost, Eporner) or video links/<iframe>s (Eporner, xVideos, xHamster, SpankBang, LuluVideo, Streamtape, Vidara) found.'
      );
      return;
    }

    const existingUrls = new Set(queue.map((q) => q.externalUrl).filter(Boolean));
    const freshItems = parsedItems.filter((p) => !existingUrls.has(p.url));
    const toAdd = freshItems.slice(0, available);

    if (toAdd.length === 0) {
      setExternalError('All pasted links are already in the queue.');
      return;
    }

    const newQueueItems: QueueItem[] = toAdd.map((parsed, idx) => {
      const attachCustomPoster = idx === 0 ? externalPosterFile : null;
      const posterPreview = attachCustomPoster
        ? URL.createObjectURL(attachCustomPoster)
        : parsed.mediaType === 'image'
        ? parsed.url
        : '';
      return {
        id: createQueueItemId(),
        displayName: `${parsed.providerLabel} (${parsed.mediaType === 'video' ? 'Embed' : 'Ext Img'})`,
        previewUrl: posterPreview,
        mediaType: parsed.mediaType,
        sourceType: parsed.sourceType,
        externalUrl: parsed.url,
        customPosterFile: attachCustomPoster || undefined,
        providerLabel: parsed.providerLabel,
        fileSize: 0,
        fingerprint: `ext:${parsed.url}`,
        status: 'idle',
        progress: 0,
      };
    });

    queueRef.current = [...queueRef.current, ...newQueueItems];
    setQueue((prev) => [...prev, ...newQueueItems]);
    setExternalUrlInput('');
    setExternalPosterFile(null);

    if (invalidEntries.length > 0 || freshItems.length > available) {
      const notes: string[] = [];
      if (invalidEntries.length > 0) {
        notes.push(`Skipped ${invalidEntries.length} unsupported/invalid entry(s).`);
      }
      if (freshItems.length > available) {
        notes.push(`Added first ${available} links (200 item limit).`);
      }
      setExternalError(notes.join(' '));
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleAddCustomTag = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const clean = customTagInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (clean && !selectedTags.includes(clean)) {
        setSelectedTags((prev) => [...prev, clean]);
        setCustomTagInput('');
      }
    }
  };

  const waitForOnline = (timeoutMs = 120_000): Promise<void> => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined' || navigator.onLine) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener('online', onOnline);
        clearInterval(pollId);
        clearTimeout(timeoutId);
      };
      const onOnline = () => {
        if (settled) return;
        settled = true;
        cleanup();
        setIsOffline(false);
        resolve();
      };
      const pollId = setInterval(() => {
        if (navigator.onLine) onOnline();
      }, 1000);
      const timeoutId = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Network stayed offline for too long. Click Retry once reconnected.'));
      }, timeoutMs);
      window.addEventListener('online', onOnline);
    });
  };

  const fetchJsonWithNetworkRetry = async (
    url: string,
    init: RequestInit,
    itemId: string,
    maxAttempts = MAX_CHUNK_RETRIES
  ): Promise<{ status: number; data: Record<string, unknown> }> => {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setQueue((prev) =>
          prev.map((q) => (q.id === itemId ? { ...q, status: 'paused', errorMessage: 'Paused offline' } : q))
        );
        setUploadProgressText('Connection offline — waiting to resume automatically...');
        await waitForOnline(120_000);
        setQueue((prev) =>
          prev.map((q) => (q.id === itemId ? { ...q, status: 'uploading', errorMessage: undefined } : q))
        );
      }

      try {
        const res = await fetch(url, init);
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
          const delay = Math.min(15_000, 800 * Math.pow(1.6, attempt));
          setUploadProgressText(`Temporary server/network pause (${res.status}). Retrying...`);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        return { status: res.status, data };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error('Network connection interrupted.');
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          continue;
        }
        const delay = Math.min(15_000, 800 * Math.pow(1.6, attempt));
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw lastError || new Error('Network connection lost. Please retry.');
  };

  const sendChunkOnce = (
    chunkBlob: Blob,
    uploadId: string,
    uploadToken: string,
    chunkIndex: number,
    totalChunks: number,
    onProgress: (loaded: number, total: number) => void
  ): Promise<{ status: number; data: Record<string, unknown> }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.timeout = 30_000;
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      };
      xhr.onload = () => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        resolve({ status: xhr.status, data: parsed });
      };
      xhr.onerror = () => reject(new Error('Network error during chunk upload.'));
      xhr.ontimeout = () => reject(new Error('Chunk upload timed out.'));

      xhr.open('PUT', '/api/upload/chunk');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Upload-Id', uploadId);
      xhr.setRequestHeader('X-Upload-Token', uploadToken);
      xhr.setRequestHeader('X-Chunk-Index', String(chunkIndex));
      xhr.setRequestHeader('X-Chunk-Total', String(totalChunks));
      xhr.send(chunkBlob);
    });
  };

  const uploadSingleShotFallback = async (
    item: QueueItem,
    albumTitle: string,
    index: number
  ): Promise<string> => {
    if (!item.file) throw new Error('Missing local file.');
    const localFile = item.file;
    const uploadParams = new URLSearchParams({ albumTitle, index: String(index) });

    for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt++) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'paused', errorMessage: 'Paused offline' } : q))
        );
        setUploadProgressText('Connection offline — waiting to resume automatically...');
        await waitForOnline(120_000);
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading', errorMessage: undefined } : q))
        );
      }

      try {
        const result = await new Promise<{ status: number; data: Record<string, unknown> }>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.timeout = 120_000;
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
              const percent = Math.round((e.loaded / e.total) * 100);
              setQueue((prev) =>
                prev.map((q) => (q.id === item.id ? { ...q, progress: percent } : q))
              );
            }
          };
          xhr.onload = () => {
            let parsed: Record<string, unknown> = {};
            try {
              parsed = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
            } catch {
              parsed = {};
            }
            resolve({ status: xhr.status, data: parsed });
          };
          xhr.onerror = () => reject(new Error(`Network error uploading "${localFile.name}".`));
          xhr.ontimeout = () => reject(new Error(`Upload timed out for "${localFile.name}".`));
          xhr.open('POST', `/api/upload?${uploadParams.toString()}`);
          xhr.setRequestHeader('Content-Type', inferUploadMimeType(localFile));
          xhr.setRequestHeader('X-Upload-Name', encodeURIComponent(localFile.name));
          xhr.send(localFile);
        });

        if (result.status === 429 || result.status === 502 || result.status === 503 || result.status === 504) {
          const delay = Math.min(15_000, 1000 * Math.pow(1.6, attempt));
          setUploadProgressText(`Temporary pause (${result.status}). Retrying "${localFile.name}"...`);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }

        const asset = result.data.asset as { id?: string } | undefined;
        if (result.status >= 200 && result.status < 300 && asset?.id) {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id ? { ...q, status: 'completed', progress: 100, assetId: asset.id, errorMessage: undefined } : q
            )
          );
          return asset.id;
        }

        const msg = (result.data.error as string) || `Upload failed with HTTP ${result.status}`;
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
        );
        throw new Error(msg);
      } catch (err) {
        if (err instanceof Error && !err.message.startsWith('Network error') && !err.message.startsWith('Upload timed out')) {
          throw err;
        }
        if (attempt >= MAX_CHUNK_RETRIES - 1) {
          const msg = err instanceof Error ? err.message : 'Network connection lost.';
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
          );
          throw new Error(msg);
        }
        const delay = Math.min(15_000, 800 * Math.pow(1.6, attempt));
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw new Error(`Failed to upload "${localFile.name}" after retries.`);
  };

  const uploadSingleFile = async (
    item: QueueItem,
    albumTitle: string,
    index: number
  ): Promise<string> => {
    if (item.status === 'completed' && item.assetId) {
      return item.assetId;
    }
    if (!item.file) {
      throw new Error('Missing local file.');
    }
    const localFile = item.file;
    const savedSession = item.uploadId && item.uploadToken
      ? { uploadId: item.uploadId, uploadToken: item.uploadToken }
      : loadSavedUploadSession(item.fingerprint);

    const initRes = await fetchJsonWithNetworkRetry(
      '/api/upload/init',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: localFile.name,
          mimeType: inferUploadMimeType(localFile),
          fileSize: localFile.size,
          fingerprint: item.fingerprint,
          sha256: item.sha256,
          albumTitle,
          index,
          uploadId: savedSession?.uploadId,
          uploadToken: savedSession?.uploadToken,
        }),
      },
      item.id
    );

    if (initRes.status === 404 || initRes.status === 501) {
      return uploadSingleShotFallback(item, albumTitle, index);
    }

    if (initRes.status < 200 || initRes.status >= 300) {
      const msg = (initRes.data.error as string) || `Failed to initialize upload (HTTP ${initRes.status})`;
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
      );
      throw new Error(msg);
    }

    const immediateAsset = initRes.data.asset as { id?: string } | undefined;
    if (immediateAsset?.id) {
      clearSavedUploadSession(item.fingerprint);
      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? { ...q, status: 'completed', progress: 100, assetId: immediateAsset.id, uploadId: undefined, uploadToken: undefined, errorMessage: undefined }
            : q
        )
      );
      return immediateAsset.id;
    }

    const uploadId = initRes.data.uploadId as string;
    const uploadToken = initRes.data.uploadToken as string;
    const chunkSize = Number(initRes.data.chunkSize || CHUNK_SIZE_BYTES);
    const totalChunks = Number(initRes.data.totalChunks || Math.max(1, Math.ceil(localFile.size / chunkSize)));
    const uploadedChunks = new Set<number>(
      Array.isArray(initRes.data.uploadedChunks) ? (initRes.data.uploadedChunks as number[]) : []
    );

    if (!uploadId || !uploadToken) {
      throw new Error('Invalid chunk upload initialization response.');
    }

    saveUploadSession(item.fingerprint, uploadId, uploadToken);
    setQueue((prev) =>
      prev.map((q) => (q.id === item.id ? { ...q, uploadId, uploadToken } : q))
    );

    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
      if (uploadedChunks.has(chunkIdx)) {
        const pct = Math.min(92, Math.round(((chunkIdx + 1) / totalChunks) * 92));
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, progress: Math.max(q.progress, pct) } : q))
        );
        continue;
      }

      const start = chunkIdx * chunkSize;
      const end = Math.min(localFile.size, start + chunkSize);
      const chunkBlob = localFile.slice(start, end);

      let chunkDone = false;
      let lastChunkErr: Error | null = null;
      for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt++) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'paused', errorMessage: 'Paused offline' } : q))
          );
          setUploadProgressText(`Offline — paused "${localFile.name}" at chunk ${chunkIdx + 1}/${totalChunks}`);
          await waitForOnline(120_000);
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading', errorMessage: undefined } : q))
          );
        }

        try {
          const chunkRes = await sendChunkOnce(
            chunkBlob,
            uploadId,
            uploadToken,
            chunkIdx,
            totalChunks,
            (loaded, total) => {
              const frac = total > 0 ? loaded / total : 0;
              const pct = Math.min(92, Math.round(((chunkIdx + frac) / totalChunks) * 92));
              setQueue((prev) =>
                prev.map((q) => (q.id === item.id ? { ...q, progress: pct } : q))
              );
            }
          );

          if (chunkRes.status >= 200 && chunkRes.status < 300) {
            chunkDone = true;
            if (attempt > 0) {
              setUploadProgressText(`Resumed "${localFile.name}" (chunk ${chunkIdx + 1}/${totalChunks})`);
            }
            break;
          }

          if (chunkRes.status === 429 || chunkRes.status === 502 || chunkRes.status === 503 || chunkRes.status === 504) {
            const delay = Math.min(5_000, 600 * Math.pow(1.5, attempt));
            setUploadProgressText(
              `Retrying chunk ${chunkIdx + 1}/${totalChunks} for "${localFile.name}" (HTTP ${chunkRes.status}, ${attempt + 1}/${MAX_CHUNK_RETRIES})...`
            );
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }

          const msg = (chunkRes.data.error as string) || `Chunk ${chunkIdx + 1} failed (HTTP ${chunkRes.status})`;
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
          );
          throw new Error(msg);
        } catch (err) {
          if (err instanceof Error && !err.message.includes('Network error') && !err.message.includes('timed out')) {
            throw err;
          }
          lastChunkErr = err instanceof Error ? err : new Error('Network connection lost.');
          const reason = lastChunkErr.message.includes('timed out') ? 'timeout' : 'network drop';
          const delay = Math.min(5_000, 600 * Math.pow(1.5, attempt));
          setUploadProgressText(
            `Reconnecting chunk ${chunkIdx + 1}/${totalChunks} for "${localFile.name}" (${reason}, ${attempt + 1}/${MAX_CHUNK_RETRIES})...`
          );
          await new Promise((r) => setTimeout(r, delay));
        }
      }

      if (!chunkDone) {
        const msg = lastChunkErr?.message || `Failed to upload chunk ${chunkIdx + 1}/${totalChunks}.`;
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
        );
        throw new Error(msg);
      }
    }

    setQueue((prev) =>
      prev.map((q) => (q.id === item.id ? { ...q, progress: 95 } : q))
    );

    const finRes = await fetchJsonWithNetworkRetry(
      '/api/upload/finalize',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId, uploadToken, albumTitle, index }),
      },
      item.id
    );

    const finAsset = finRes.data.asset as { id?: string } | undefined;
    if (finRes.status < 200 || finRes.status >= 300 || !finAsset?.id) {
      const msg = (finRes.data.error as string) || `Finalizing upload failed (HTTP ${finRes.status})`;
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
      );
      throw new Error(msg);
    }

    clearSavedUploadSession(item.fingerprint);
    setQueue((prev) =>
      prev.map((q) =>
        q.id === item.id
          ? {
              ...q,
              status: 'completed',
              progress: 100,
              assetId: finAsset.id,
              uploadId: undefined,
              uploadToken: undefined,
              errorMessage: undefined,
            }
          : q
      )
    );
    return finAsset.id;
  };

  const uploadExternalItem = async (item: QueueItem): Promise<string> => {
    let posterAssetId: string | undefined;
    if (item.customPosterFile) {
      const posterRes = await fetch('/api/upload', {
        method: 'POST',
        headers: {
          'Content-Type': item.customPosterFile.type || 'image/jpeg',
          'X-Upload-Name': encodeURIComponent(item.customPosterFile.name),
        },
        body: item.customPosterFile,
      });
      if (posterRes.ok) {
        const posterJson = await posterRes.json();
        posterAssetId = posterJson.asset?.id;
      }
    }

    const res = await fetch('/api/upload/external', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: item.externalUrl,
        mode: item.sourceType,
        posterAssetId,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.asset?.id) {
      const msg = data.error || 'Failed to attach external URL.';
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
      );
      throw new Error(msg);
    }
    setQueue((prev) =>
      prev.map((q) =>
        q.id === item.id ? { ...q, status: 'completed', progress: 100, assetId: data.asset.id } : q
      )
    );
    return data.asset.id;
  };

  const retryQueueItem = async (itemId: string) => {
    if (uploading || retryingItemId) return;
    const idx = queueRef.current.findIndex((q) => q.id === itemId);
    if (idx === -1) return;
    const target = queueRef.current[idx];
    if (target.status === 'completed' && target.assetId) return;

    setGeneralError(null);
    setRetryingItemId(itemId);
    setQueue((prev) =>
      prev.map((q) => (q.id === itemId ? { ...q, status: 'uploading', errorMessage: undefined } : q))
    );
    try {
      const albumTitle = title.trim() || 'Album';
      if (target.sourceType === 'upload') {
        await uploadSingleFile(target, albumTitle, idx + 1);
      } else {
        await uploadExternalItem(target);
      }
    } catch (err) {
      setGeneralError(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setRetryingItemId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);

    if (!title.trim()) {
      setGeneralError('Please enter an album title.');
      return;
    }

    const currentQueue = queueRef.current;
    if (currentQueue.length === 0) {
      setGeneralError('Please select at least one image or video to upload.');
      return;
    }

    if (isOverGuestLimit) {
      setGeneralError(`Guest upload limit is ${guestMaxMB} MB. Current album is ${totalMB} MB. Remove some files or sign in.`);
      return;
    }

    if (effectiveVisibility === 'private') {
      if (isGuest) {
        setGeneralError('Private PIN-protected albums require a registered account. Please sign in first.');
        return;
      }
      if (!/^\d{4,12}$/.test(pin.trim())) {
        setGeneralError('Private album PIN must be 4–12 numeric digits.');
        return;
      }
    }

    setUploading(true);
    setOverallProgress(5);
    setUploadProgressText('Preparing files and resuming uploads...');

    // Preserve already-completed items instead of resetting them
    setQueue((prev) =>
      prev.map((q) =>
        q.status === 'completed' && q.assetId
          ? q
          : { ...q, status: 'idle', errorMessage: undefined }
      )
    );

    try {
      const assetIds: string[] = new Array(currentQueue.length);
      let completedCount = 0;
      const claimed = new Set<number>();
      let workerFailed = false;
      let activeVideos = 0;
      // Limit images to 3 concurrent files, and videos to 1 at a time so FFmpeg finalize/chunks never starve the server.
      const hasVideos = currentQueue.some((item) => item.mediaType === 'video' && item.sourceType === 'upload');
      const concurrency = hasVideos ? Math.min(2, currentQueue.length) : Math.min(3, currentQueue.length);

      const takeNextIndex = (): number | null => {
        if (workerFailed) return null;
        for (let scan = 0; scan < currentQueue.length; scan++) {
          if (claimed.has(scan)) continue;
          const candidate = queueRef.current[scan] || currentQueue[scan];
          if (candidate.mediaType === 'video' && candidate.sourceType === 'upload' && activeVideos >= 1) {
            continue;
          }
          claimed.add(scan);
          return scan;
        }
        return null;
      };

      // Step 1: Bounded parallel resilient upload with clean stop-on-error and max 1 active video
      const runWorker = async () => {
        while (!workerFailed) {
          const i = takeNextIndex();
          if (i === null) {
            if (claimed.size >= currentQueue.length || activeVideos === 0) return;
            await new Promise((r) => setTimeout(r, 250));
            continue;
          }

          const latestItem = queueRef.current[i] || currentQueue[i];
          if (latestItem.status === 'completed' && latestItem.assetId) {
            assetIds[i] = latestItem.assetId;
            completedCount += 1;
            setOverallProgress(Math.round((completedCount / currentQueue.length) * 85));
            continue;
          }

          const isLocalVideo = latestItem.mediaType === 'video' && latestItem.sourceType === 'upload';
          if (isLocalVideo) activeVideos += 1;

          setQueue((prev) =>
            prev.map((q) => (q.id === latestItem.id ? { ...q, status: 'uploading', errorMessage: undefined } : q))
          );

          setUploadProgressText(`Uploading ${completedCount + 1} of ${currentQueue.length}: ${latestItem.displayName}`);

          try {
            const assetId =
              latestItem.sourceType === 'upload'
                ? await uploadSingleFile(latestItem, title.trim(), i + 1)
                : await uploadExternalItem(latestItem);
            assetIds[i] = assetId;
            completedCount += 1;
            setOverallProgress(Math.round((completedCount / currentQueue.length) * 85));
          } catch (err) {
            workerFailed = true;
            throw err;
          } finally {
            if (isLocalVideo) activeVideos = Math.max(0, activeVideos - 1);
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

      // Step 2: Create Album only after 100% of files have uploaded cleanly
      setOverallProgress(90);
      setUploadProgressText('All files verified. Creating album record in database...');

      const pendingTag = customTagInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const finalTags = Array.from(new Set([...selectedTags, ...(pendingTag ? [pendingTag] : [])]));
      const uniqueAssetIds = Array.from(new Set(assetIds));

      const albumPayload = {
        title: title.trim(),
        description: description.trim() || undefined,
        visibility: effectiveVisibility,
        pin: effectiveVisibility === 'private' ? pin.trim() : undefined,
        autoDelete,
        autoDeleteMinutes: autoDelete
          ? Math.min(1440, Math.max(5, autoDeleteHours * 60 + autoDeleteMins))
          : undefined,
        assetIds: uniqueAssetIds,
        tags: finalTags,
        connectedAlbumIds: connectedAlbums.map((a) => a.id),
      };

      const albumRes = await fetch('/api/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(albumPayload),
      });

      const albumData = await albumRes.json();

      if (!albumRes.ok) {
        throw new Error(albumData.error || 'Failed to create album record.');
      }

      for (const item of queueRef.current) {
        clearSavedUploadSession(item.fingerprint);
      }

      setOverallProgress(100);
      setUploadProgressText('Album published successfully!');

      // Step 3: Handle post-upload redirection / modal
      if (isGuest && albumData.claimToken) {
        setAnonymousClaimToken(albumData.claimToken);
        setUploading(false);
      } else if (effectiveVisibility === 'private') {
        router.push('/profile?uploaded=true&visibility=private');
      } else if (albumData.status === 'staging') {
        router.push('/profile?uploaded=true&status=staging');
      } else {
        router.push('/profile?uploaded=true&status=approved');
      }
    } catch (err: unknown) {
      console.error('Upload halted:', err);
      setGeneralError((err as Error).message || 'An error occurred during upload. Completed files were preserved—click Retry to continue.');
      setUploading(false);
    }
  };

  const handleCopyClaimToken = () => {
    if (anonymousClaimToken) {
      navigator.clipboard.writeText(anonymousClaimToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2500);
    }
  };

  if (uploadsLockedForUser) {
    return (
      <div className="min-h-screen bg-[#0a0a0d] text-white flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full rounded-3xl bg-[#121216] border border-zinc-800 p-7 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-pink-500/15 border border-pink-500/30 text-pink-400 flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-black text-white">Public Uploads Paused</h1>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Uploads for guest and standard user accounts are currently disabled by the site administrator. Only moderators and admins can publish new albums right now.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link
              href="/albums"
              className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-white transition-colors"
            >
              Browse Albums
            </Link>
            <Link
              href="/profile"
              className="px-4 py-2 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-xs font-bold text-white transition-colors"
            >
              Staff Sign In
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0a0a0d] text-white py-4 px-4 sm:px-6 lg:px-8 relative">
      {isDraggingFiles && !uploading && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-black/65 backdrop-blur-sm flex items-center justify-center p-6 animate-fade-in">
          <div className="max-w-md w-full rounded-3xl border-2 border-dashed border-pink-400 bg-[#121216]/95 p-8 text-center shadow-[0_0_60px_rgba(236,72,153,0.35)] space-y-2">
            <div className="w-14 h-14 rounded-2xl bg-[#ec4899] text-white flex items-center justify-center mx-auto shadow-lg shadow-pink-500/40 animate-bounce">
              <UploadCloud className="w-7 h-7" />
            </div>
            <p className="text-base font-black text-white">Drop files or folders anywhere</p>
            <p className="text-xs text-pink-200/80">Supports images &amp; videos up to 200 items</p>
          </div>
        </div>
      )}
      <div className="max-w-7xl mx-auto space-y-2.5">
        {/* Minimal Creator / Anonymous Pill */}
        <div className="px-3.5 py-2 rounded-xl bg-[#121216] border border-zinc-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-pink-500/15 border border-pink-500/30 flex items-center justify-center text-pink-400 shrink-0">
              {isGuest ? <User className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5 text-emerald-400" />}
            </div>
            <span className="text-xs font-bold text-white truncate">
              {isGuest ? 'Anonymous' : `@${currentUser.username}`}
            </span>
          </div>

          {isGuest && (
            <Link
              href="/profile"
              className="px-3 py-1 rounded-full bg-zinc-900 hover:bg-zinc-800 text-[11px] font-semibold text-zinc-200 border border-zinc-800 transition-colors shrink-0"
            >
              Sign In
            </Link>
          )}
        </div>

        {/* Offline Banner */}
        {isOffline && (
          <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2.5 shadow-md">
            <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
            <span className="font-medium">
              Network offline — active uploads will pause and automatically resume when your connection returns.
            </span>
          </div>
        )}

        {/* General Error Banner */}
        {generalError && (
          <div className="p-3.5 rounded-2xl bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs flex items-center gap-2.5 shadow-md">
            <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
            <span className="font-medium">{generalError}</span>
          </div>
        )}

        {/* Two-Column Studio Layout */}
        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_370px] gap-4 lg:gap-5 items-start">
          {/* LEFT COLUMN: Media Source Card */}
          <div className="min-w-0 rounded-2xl bg-[#121216] border border-zinc-800/80 p-3.5 sm:p-4 space-y-2.5 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              {/* Sliding Toggle: Direct Upload vs Embedded Upload */}
              <div
                role="tablist"
                aria-label="Upload method"
                className="relative grid grid-cols-2 p-0.5 rounded-xl bg-[#0d0d11] border border-zinc-800 w-56 sm:w-64"
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-lg bg-[#ec4899] shadow-md transition-transform duration-200 ease-out ${
                    uploadSourceTab === 'embed' ? 'translate-x-full' : 'translate-x-0'
                  }`}
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={uploadSourceTab === 'direct'}
                  onClick={() => setUploadSourceTab('direct')}
                  className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-bold transition-colors cursor-pointer ${
                    uploadSourceTab === 'direct' ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>Direct</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={uploadSourceTab === 'embed'}
                  onClick={() => setUploadSourceTab('embed')}
                  className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-bold transition-colors cursor-pointer ${
                    uploadSourceTab === 'embed' ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Embedded</span>
                </button>
              </div>
            </div>

            {/* Compact Guidelines Strip */}
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                <strong className="font-bold text-amber-300">Before uploading:</strong> review{' '}
                <Link href="/privacy" className="underline text-amber-300 hover:text-amber-200 font-semibold">
                  Community Guidelines &amp; Content Rules
                </Link>.
              </span>
            </div>

            {uploadSourceTab === 'direct' ? (
              /* Direct File Dropzone (Compact) */
              <div
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!uploading) setIsDraggingFiles(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = uploading ? 'none' : 'copy';
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={handleDrop}
                onClick={() => {
                  if (!uploading) fileInputRef.current?.click();
                }}
                className={`relative border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center transition-all duration-200 cursor-pointer group ${
                  uploading
                    ? 'border-zinc-800 bg-[#0d0d11] cursor-not-allowed opacity-60'
                    : isDraggingFiles
                    ? 'border-pink-400 bg-pink-500/10 ring-2 ring-pink-500/40 scale-[1.01]'
                    : 'border-zinc-800 hover:border-pink-500/60 bg-[#0d0d11] hover:bg-[#101016]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  disabled={uploading}
                  accept=".jpg,.jpeg,.png,.webp,.gif,.avif,.mp4,.webm,.mov,.mkv,image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime,video/x-matroska"
                  onChange={handleFileSelect}
                  className="hidden"
                />

                <div className="w-11 h-11 rounded-full bg-[#ec4899] text-white flex items-center justify-center mx-auto mb-3 shadow-lg shadow-pink-950/60 group-hover:scale-105 transition-transform">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <h2 className="text-sm sm:text-base font-bold text-white mb-2">
                  Drop files here or click to upload
                </h2>
                <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-zinc-400">
                  <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-medium">
                    <strong className="text-zinc-200">200</strong> files / batch
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-medium">
                    <strong className="text-zinc-200">5 MB</strong> images
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-medium">
                    <strong className="text-zinc-200">200 MB</strong> videos
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 font-mono text-[10px] text-zinc-300">
                    JPG · PNG · WEBP · GIF · MP4 · MOV
                  </span>
                </div>
              </div>
            ) : (
              /* Embedded / External Host URL Adder */
              <div className="rounded-2xl bg-[#0d0d11] border border-zinc-800/90 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-pink-400" />
                    <span className="text-xs font-bold text-white">Add External Image or Video Embed</span>
                  </div>
                  <select
                    value={externalMode}
                    onChange={(e) => setExternalMode(e.target.value as 'auto' | 'embed' | 'external_image')}
                    className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-[11px] text-zinc-200 outline-none"
                  >
                    <option value="auto">Auto-detect URL</option>
                    <option value="embed">Video Embed (Eporner / Tube / Stream)</option>
                    <option value="external_image">External Image Host</option>
                  </select>
                </div>
                <p className="text-[11px] text-zinc-400">
                  Paste one or many links (per line or space-separated): Eporner / xVideos / xHamster / SpankBang / Pornhub / LuluVideo / Streamtape / Vidara (or <code className="text-zinc-300">&lt;iframe&gt;</code>), or ImgBB / Postimages / ImageTwist / PixHost URLs.
                </p>
                <div className="space-y-2">
                  <textarea
                    rows={4}
                    value={externalUrlInput}
                    onChange={(e) => setExternalUrlInput(e.target.value)}
                    placeholder={"https://i.postimg.cc/.../img1.jpg\nhttps://i.postimg.cc/.../img2.jpg\nhttps://www.eporner.com/video-.../"}
                    disabled={uploading}
                    className="w-full px-3 py-2 rounded-xl bg-[#18181d] border border-zinc-800 focus:border-pink-500 text-xs font-mono text-white placeholder:text-zinc-500 outline-none resize-y"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-400">
                      {externalUrlInput.trim()
                        ? (() => {
                            const preview = parseBulkExternalMediaInput(externalUrlInput, externalMode);
                            return `${preview.items.length} valid link${preview.items.length === 1 ? '' : 's'} detected${
                              preview.invalidEntries.length > 0
                                ? ` (${preview.invalidEntries.length} unsupported)`
                                : ''
                            }`;
                          })()
                        : 'Supports bulk multi-line paste'}
                    </span>
                    <button
                      type="button"
                      onClick={handleAddExternalLink}
                      disabled={uploading || !externalUrlInput.trim()}
                      className="px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-bold text-xs cursor-pointer shrink-0"
                    >
                      Add Links to Queue
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <label className="inline-flex items-center gap-2 cursor-pointer hover:text-zinc-200">
                    <span>Optional cover thumbnail:</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploading}
                      onChange={(e) => setExternalPosterFile(e.target.files?.[0] || null)}
                      className="text-[11px] text-zinc-300 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-zinc-800 file:text-zinc-200 file:text-[11px]"
                    />
                  </label>
                  {externalPosterFile && (
                    <span className="text-emerald-400 font-mono truncate max-w-[180px]">
                      {externalPosterFile.name}
                    </span>
                  )}
                </div>
                {externalError && (
                  <p className="text-[11px] text-pink-400">{externalError}</p>
                )}
              </div>
            )}

            {/* Upload Progress Bar (Active when uploading) */}
            {duplicateNotice && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-between gap-2">
                <span>{duplicateNotice}</span>
                <button type="button" onClick={() => setDuplicateNotice(null)} className="font-bold cursor-pointer">×</button>
              </div>
            )}

            {uploading && (
              <div className="p-3.5 rounded-2xl bg-[#0d0d11] border border-cyan-500/30 space-y-2.5 shadow-[0_0_28px_rgba(6,182,212,0.12)]">
                <div className="flex items-center justify-between text-xs gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
                    </span>
                    <span className="font-bold text-cyan-200 truncate">{uploadProgressText}</span>
                  </div>
                  <span className="font-mono text-white font-bold shrink-0">{overallProgress}%</span>
                </div>
                <div className="relative w-full h-2.5 rounded-full bg-zinc-800/90 overflow-hidden">
                  <div
                    className="relative h-full rounded-full upload-aurora-bar transition-[width] duration-300 ease-out overflow-hidden"
                    style={{ width: `${overallProgress}%` }}
                  >
                    <div className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent upload-fill-shimmer" />
                  </div>
                </div>
              </div>
            )}

            {/* Compact Queued Files List */}
            {queue.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-400 pb-1">
                  <span className="font-semibold text-white">Queued Media ({queue.length} / 200)</span>
                  {!uploading && !retryingItemId && (
                    <button
                      type="button"
                      onClick={clearAllQueue}
                      className="text-[11px] text-pink-400 hover:text-pink-300 cursor-pointer"
                    >
                      Clear All
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 max-h-80 overflow-y-auto pr-1">
                  {queue.map((item, idx) => {
                    const itemSizeMB = (item.fileSize / (1024 * 1024)).toFixed(1);
                    const pct = item.status === 'completed' ? 100 : item.progress;
                    return (
                      <div
                        key={item.id}
                        className="group relative min-w-0 flex flex-col rounded-xl bg-[#0d0d11] border border-zinc-800 hover:border-zinc-700 overflow-hidden transition-colors"
                      >
                        {/* Thumbnail Preview */}
                        <div className="relative aspect-square bg-black overflow-hidden">
                          {item.sourceType === 'embed' ? (
                            item.previewUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.previewUrl}
                                alt={item.displayName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-950 text-zinc-400 text-[11px] p-2 text-center">
                                <Link2 className="w-5 h-5 text-pink-400 mb-1" />
                                <span className="font-semibold">{item.providerLabel || 'Embed'}</span>
                                <span className="text-[10px] text-zinc-500">Auto-thumb on submit</span>
                              </div>
                            )
                          ) : item.mediaType === 'image' ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.previewUrl}
                              alt={item.displayName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <video
                              src={item.previewUrl}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover"
                            />
                          )}

                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono font-bold text-white">
                            #{idx + 1}
                          </span>

                          {!uploading && (
                            <button
                              type="button"
                              onClick={() => removeQueueItem(item.id)}
                              className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/75 hover:bg-pink-600 text-white transition-colors cursor-pointer"
                              title="Remove file"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}

                          {item.mediaType === 'video' && (
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-sky-300 flex items-center gap-1 z-10">
                              <FileVideo className="w-2.5 h-2.5" />
                              {item.sourceType === 'embed' ? 'EMBED' : 'VID'}
                            </span>
                          )}
                          {item.sourceType === 'external_image' && (
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-violet-300 z-10">
                              EXT IMG
                            </span>
                          )}

                          {/* Creative Orbital Progress Ring Overlay while Uploading */}
                          {item.status === 'uploading' && (
                            <div className="absolute inset-0 bg-zinc-950/75 backdrop-blur-[3px] pointer-events-none z-20 flex flex-col items-center justify-center gap-1">
                              <div className="relative w-11 h-11 sm:w-12 sm:h-12 flex items-center justify-center shrink-0">
                                {/* Orbiting halo ring */}
                                <div className="absolute inset-0 rounded-full border border-cyan-400/25 upload-orbit-spin">
                                  <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.95)]" />
                                </div>
                                {/* SVG progress arc */}
                                <svg className="w-10 h-10 sm:w-11 sm:h-11 -rotate-90" viewBox="0 0 44 44">
                                  <circle
                                    cx="22"
                                    cy="22"
                                    r="18"
                                    fill="none"
                                    stroke="rgba(255,255,255,0.12)"
                                    strokeWidth="3.2"
                                  />
                                  <circle
                                    cx="22"
                                    cy="22"
                                    r="18"
                                    fill="none"
                                    stroke={`url(#uploadRingGrad-${item.id})`}
                                    strokeWidth="3.2"
                                    strokeLinecap="round"
                                    strokeDasharray={113.1}
                                    strokeDashoffset={113.1 - (113.1 * Math.min(100, Math.max(0, pct))) / 100}
                                    className="transition-[stroke-dashoffset] duration-200 ease-out"
                                  />
                                  <defs>
                                    <linearGradient id={`uploadRingGrad-${item.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
                                      <stop offset="0%" stopColor="#22d3ee" />
                                      <stop offset="55%" stopColor="#a78bfa" />
                                      <stop offset="100%" stopColor="#34d399" />
                                    </linearGradient>
                                  </defs>
                                </svg>
                                <span className="absolute text-[10px] font-mono font-black text-white">
                                  {pct}%
                                </span>
                              </div>
                              <span className="text-[9px] font-bold uppercase tracking-wider text-cyan-200/90">
                                {pct >= 95 ? 'Finalizing' : 'Syncing'}
                              </span>
                            </div>
                          )}

                          {item.status === 'completed' && (
                            <div className="absolute top-1.5 right-1.5 z-20 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-md">
                              <Check className="w-3 h-3" />
                            </div>
                          )}
                        </div>

                        {/* File Info & Per-Item Progress Bar */}
                        <div className="p-1.5 space-y-1">
                          <div className="flex items-center justify-between gap-1 text-[11px]">
                            <span className="font-medium text-white truncate">{item.displayName}</span>
                            <span className="text-[10px] text-zinc-500 font-mono shrink-0">
                              {item.sourceType === 'upload' ? `${itemSizeMB}MB` : 'LINK'}
                            </span>
                          </div>

                          <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full transition-[width] duration-200 ${
                                item.status === 'error'
                                  ? 'bg-pink-500'
                                  : item.status === 'completed'
                                  ? 'bg-emerald-500'
                                  : 'upload-aurora-bar'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                            <span
                              className={`truncate ${
                                item.status === 'error'
                                  ? 'text-pink-400'
                                  : item.status === 'paused'
                                  ? 'text-amber-300'
                                  : item.status === 'completed'
                                  ? 'text-emerald-400'
                                  : item.status === 'uploading'
                                  ? 'text-cyan-300'
                                  : 'text-zinc-500'
                              }`}
                              title={item.errorMessage || undefined}
                            >
                              {item.status === 'completed'
                                ? 'Uploaded'
                                : item.status === 'paused'
                                ? 'Paused (offline)'
                                : item.status === 'error'
                                ? item.errorMessage || 'Failed'
                                : item.status === 'uploading'
                                ? `Uploading ${pct}%`
                                : 'Ready'}
                            </span>
                            {item.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                            {item.status === 'error' && !uploading && (
                              <button
                                type="button"
                                onClick={() => void retryQueueItem(item.id)}
                                disabled={Boolean(retryingItemId)}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-pink-600 hover:bg-pink-500 text-white font-sans font-bold text-[9px] cursor-pointer shrink-0 disabled:opacity-50"
                                title="Retry this file without re-uploading completed files"
                              >
                                <RotateCw className={`w-2.5 h-2.5 ${retryingItemId === item.id ? 'animate-spin' : ''}`} />
                                <span>Retry</span>
                              </button>
                            )}
                            {item.status === 'error' && uploading && <AlertTriangle className="w-3.5 h-3.5 text-pink-400 shrink-0" />}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

          </div>

          {/* RIGHT COLUMN: ALBUM DETAILS Card */}
          <div className="min-w-0 rounded-2xl bg-[#121216] border border-zinc-800/80 p-4 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-black text-pink-400 uppercase tracking-widest">
                ALBUM DETAILS
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-[10px] font-medium text-zinc-400">
                optional
              </span>
            </div>

            {/* Album Title */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-zinc-200">Album title</label>
                <span className="text-[10px] text-zinc-500">required · max 160</span>
              </div>
              <input
                type="text"
                required
                maxLength={160}
                placeholder="Give your album a title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#18181d] border border-zinc-800 focus:border-pink-500 text-xs text-white placeholder:text-zinc-500 outline-none transition-all"
              />
              {title.trim() && (
                <p className="text-[10px] text-zinc-500 mt-1 truncate">
                  File prefix: <span className="font-mono text-pink-400">{albumSlug}_01</span>
                </p>
              )}
            </div>

            {/* Description */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-zinc-200">Description</label>
                <span className="text-[10px] text-zinc-500">max 2000</span>
              </div>
              <textarea
                rows={3}
                maxLength={2000}
                placeholder="Write a short description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#18181d] border border-zinc-800 focus:border-pink-500 text-xs text-white placeholder:text-zinc-500 outline-none transition-all resize-y"
              />
            </div>

            {/* Privacy & Auto-Delete Side-by-Side */}
            <div className="space-y-2.5 pt-1">
              <span className="text-xs font-semibold text-zinc-200 block">Privacy &amp; Timer</span>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-[#18181d] border border-zinc-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={effectiveVisibility === 'private'}
                      disabled={isGuest}
                      onClick={() => {
                        if (isGuest) return;
                        setVisibility(effectiveVisibility === 'private' ? 'public' : 'private');
                      }}
                      className={`w-8 h-4.5 rounded-full transition-colors p-0.5 shrink-0 ${
                        isGuest
                          ? 'bg-zinc-800 opacity-50 cursor-not-allowed'
                          : effectiveVisibility === 'private'
                            ? 'bg-[#ec4899] cursor-pointer'
                            : 'bg-zinc-700 cursor-pointer'
                      }`}
                    >
                      <span
                        className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                          effectiveVisibility === 'private' ? 'translate-x-3.5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                    <span className="text-[11px] text-zinc-200 font-medium truncate">Private</span>
                  </div>
                  <Lock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                </div>

                <div className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-[#18181d] border border-zinc-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoDelete}
                      onClick={() => setAutoDelete(!autoDelete)}
                      className={`w-8 h-4.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                        autoDelete ? 'bg-[#ec4899]' : 'bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                          autoDelete ? 'translate-x-3.5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                    <span className="text-[11px] text-zinc-200 font-medium truncate">Auto delete</span>
                  </div>
                  <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                </div>
              </div>

              {isGuest && (
                <p className="text-[11px] text-zinc-400">
                  Private PIN albums require an account.{' '}
                  <Link href="/profile" className="text-pink-400 hover:underline font-semibold">
                    Sign in
                  </Link>{' '}
                  to enable.
                </p>
              )}

              {!isGuest && effectiveVisibility === 'private' && (
                <div className="space-y-1">
                  <input
                    type="password"
                    inputMode="numeric"
                    minLength={4}
                    maxLength={12}
                    pattern="\d{4,12}"
                    placeholder="Enter 4–12 digit PIN"
                    aria-label="Private album 4 to 12 digit PIN"
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    className="w-full px-3.5 py-2 rounded-xl bg-[#18181d] border border-pink-500/50 text-xs font-mono text-white outline-none focus:ring-1 focus:ring-pink-500"
                  />
                  <p className="text-[10px] text-zinc-400">4–12 digit numeric PIN required to unlock</p>
                </div>
              )}

              {autoDelete && (
                <div className="p-3 rounded-xl bg-[#18181d] border border-pink-500/35 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-zinc-300">Auto-Delete Timer</span>
                    <span className="text-xs font-mono font-bold text-pink-300">
                      {String(autoDeleteHours).padStart(2, '0')}h : {String(autoDeleteMins).padStart(2, '0')}m
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {/* Hours numeric input with increment/decrement arrows */}
                    <div className="space-y-1">
                      <span className="text-[10px] text-zinc-400 block">Hours (0–24)</span>
                      <div className="flex items-center rounded-xl bg-[#0d0d11] border border-zinc-800 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => stepAutoDeleteHours(-1)}
                          disabled={autoDeleteHours <= 0}
                          aria-label="Decrease hours"
                          className="px-2 py-1.5 text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={24}
                          aria-label="Auto-delete hours"
                          value={autoDeleteHours}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAutoDeleteHours(0);
                              return;
                            }
                            const h = Math.min(24, Math.max(0, Math.trunc(Number(raw) || 0)));
                            setAutoDeleteHours(h);
                            if (h >= 24) setAutoDeleteMins(0);
                          }}
                          onBlur={() => applyAutoDeleteTime(autoDeleteHours, autoDeleteMins)}
                          className="w-full py-1.5 bg-transparent text-center text-xs font-mono font-bold text-white outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          onClick={() => stepAutoDeleteHours(1)}
                          disabled={autoDeleteHours >= 24}
                          aria-label="Increase hours"
                          className="px-2 py-1.5 text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Minutes numeric input with increment/decrement arrows */}
                    <div className="space-y-1">
                      <span className="text-[10px] text-zinc-400 block">Minutes (0–59)</span>
                      <div className="flex items-center rounded-xl bg-[#0d0d11] border border-zinc-800 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => stepAutoDeleteMins(-1)}
                          disabled={autoDeleteHours === 0 && autoDeleteMins <= 5}
                          aria-label="Decrease minutes"
                          className="px-2 py-1.5 text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={59}
                          disabled={autoDeleteHours >= 24}
                          aria-label="Auto-delete minutes"
                          value={autoDeleteMins}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAutoDeleteMins(0);
                              return;
                            }
                            const m = Math.min(59, Math.max(0, Math.trunc(Number(raw) || 0)));
                            setAutoDeleteMins(autoDeleteHours >= 24 ? 0 : m);
                          }}
                          onBlur={() => applyAutoDeleteTime(autoDeleteHours, autoDeleteMins)}
                          className="w-full py-1.5 bg-transparent text-center text-xs font-mono font-bold text-white outline-none disabled:opacity-40 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          onClick={() => stepAutoDeleteMins(1)}
                          disabled={autoDeleteHours >= 24}
                          aria-label="Increase minutes"
                          className="px-2 py-1.5 text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="text-[10px] text-zinc-400">Min 5m · Max 24h (moves to Recycle Bin on expiry)</p>
                </div>
              )}
            </div>

            {/* Tags */}
            <div className="space-y-2 pt-1">
              <span className="text-xs font-semibold text-zinc-200 block">Tags</span>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_TAGS.map((t) => {
                  const active = selectedTags.includes(t);
                  return (
                    <button
                      type="button"
                      key={t}
                      onClick={() => toggleTag(t)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${
                        active
                          ? 'bg-pink-500/15 border-pink-500/70 text-white'
                          : 'bg-[#18181d] border-zinc-800 text-zinc-400 hover:text-white'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-[#ec4899]' : 'bg-zinc-600'}`} />
                      <span>{t}</span>
                    </button>
                  );
                })}
                {selectedTags
                  .filter((t) => !PRESET_TAGS.includes(t))
                  .map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-pink-500/15 border border-pink-500/70 text-white text-[11px] font-semibold"
                    >
                      #{t}
                      <button
                        type="button"
                        onClick={() => toggleTag(t)}
                        className="hover:text-pink-300 font-bold text-xs cursor-pointer ml-0.5"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
              </div>
              <div className="flex gap-1.5 pt-1">
                <input
                  type="text"
                  placeholder="Custom tag..."
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={handleAddCustomTag}
                  className="flex-1 px-3 py-1.5 rounded-xl bg-[#18181d] border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-pink-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (customTagInput.trim()) {
                      const clean = customTagInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
                      if (clean && !selectedTags.includes(clean)) {
                        setSelectedTags((prev) => [...prev, clean]);
                      }
                      setCustomTagInput('');
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-bold transition-all shrink-0 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Connected Albums */}
            <div className="pt-2 border-t border-zinc-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-pink-400" />
                  <span>Connected Albums</span>
                </label>
                <span className="text-[10px] text-zinc-500">Site albums only</span>
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Paste site album URL or slug..."
                  value={connectedAlbumInput}
                  onChange={(e) => {
                    setConnectedAlbumInput(e.target.value);
                    setConnectedAlbumError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddConnectedAlbum();
                    }
                  }}
                  className="flex-1 px-3 py-1.5 rounded-xl bg-[#18181d] border border-zinc-800 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-pink-500 font-medium"
                />
                <button
                  type="button"
                  onClick={handleAddConnectedAlbum}
                  disabled={lookingUpConnectedAlbum || !connectedAlbumInput.trim()}
                  className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-bold transition-all shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {lookingUpConnectedAlbum ? '...' : 'Connect'}
                </button>
              </div>

              {connectedAlbumError && (
                <p className="text-[11px] text-pink-400 font-medium flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{connectedAlbumError}</span>
                </p>
              )}

              {connectedAlbums.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {connectedAlbums.map((album) => (
                    <div
                      key={album.id}
                      className="flex items-center justify-between p-2 rounded-xl bg-[#0d0d11] border border-zinc-800 text-xs text-zinc-200"
                    >
                      <div className="flex items-center gap-2.5 truncate mr-2">
                        <div className="w-8 h-8 rounded-lg bg-zinc-900 overflow-hidden shrink-0 relative border border-zinc-700">
                          {album.coverUrl ? (
                            <Image
                              src={album.coverUrl}
                              alt={album.title}
                              fill
                              unoptimized
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500">
                              Set
                            </div>
                          )}
                        </div>
                        <div className="truncate">
                          <span className="font-bold text-white block truncate">{album.title}</span>
                          <span className="text-[10px] text-zinc-400">/{album.slug} • {album.mediaCount} files</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeConnectedAlbum(album.id)}
                        className="p-1 rounded-md text-zinc-500 hover:text-pink-400 cursor-pointer"
                        title="Disconnect album"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Primary Upload CTA at the end with internal filling progress */}
            <button
              type="submit"
              disabled={uploading || queue.length === 0}
              className={`relative overflow-hidden w-full py-3.5 rounded-xl bg-zinc-900 border disabled:opacity-40 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg transition-colors cursor-pointer disabled:cursor-not-allowed ${
                uploading
                  ? 'border-cyan-500/40 shadow-cyan-950/40'
                  : 'border-pink-500/40 shadow-pink-950/50'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 transition-[width] duration-300 ease-out ${
                  uploading
                    ? 'upload-aurora-bar'
                    : 'bg-gradient-to-r from-[#ec4899] via-fuchsia-500 to-violet-500'
                }`}
                style={{ width: uploading ? `${overallProgress}%` : '100%' }}
              >
                {uploading && (
                  <span className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent upload-fill-shimmer" />
                )}
              </span>
              <span className="relative z-10 flex items-center justify-center gap-2">
                {uploading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/25 border-t-white rounded-full animate-spin" />
                    <span>Uploading ({overallProgress}%)</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="w-4 h-4" />
                    <span>{queue.length > 0 ? `Upload ${queue.length} ${queue.length === 1 ? 'file' : 'files'}` : 'Upload files'}</span>
                  </>
                )}
              </span>
            </button>
          </div>
        </form>
      </div>

      {/* Guest Upload Claim Token Modal */}
      {anonymousClaimToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="max-w-md w-full rounded-2xl bg-[#121216] border border-zinc-800 p-6 space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/30">
              <Check className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 className="text-lg font-black text-white">Album Staged for Review!</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Save your unique Claim Token below. If you create an account, you can enter this token to instantly transfer ownership of this album to your profile.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1 text-center">
              <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">
                Anonymous Claim Token
              </span>
              <span className="text-base font-mono font-black text-pink-400 select-all tracking-wider">
                {anonymousClaimToken}
              </span>
            </div>

            <div className="flex gap-2">
              <button
                onClick={handleCopyClaimToken}
                className="flex-1 py-2.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedToken ? 'Token Copied!' : 'Copy Token'}</span>
              </button>
              <Link
                href="/profile"
                className="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-xs font-bold flex items-center gap-1 border border-zinc-800 transition-colors"
              >
                <span>Register</span>
                <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            <div className="text-center pt-1">
              <Link
                href="/albums"
                className="text-xs text-zinc-500 hover:text-white transition-colors"
              >
                Return to Albums Feed
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

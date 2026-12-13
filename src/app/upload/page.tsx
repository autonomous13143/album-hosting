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
  status: 'idle' | 'uploading' | 'completed' | 'error';
  progress: number;
  assetId?: string;
  errorMessage?: string;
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

const PRESET_TAGS = ['exclusive', 'verified', 'studio', 'leaked', 'amateur', 'hd', 'backstage'];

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
  const [albumType, setAlbumType] = useState<'combined' | 'pics_only' | 'vids_only'>('combined');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [pin, setPin] = useState('');
  const [autoDelete, setAutoDelete] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>(['exclusive']);
  const [customTagInput, setCustomTagInput] = useState('');

  // Queue state
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [uploading, setUploading] = useState(false);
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
      })
      .catch(() => {});
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        setBlockPublicUploads(Boolean(data.blockPublicUploads));
      })
      .catch(() => {});
  }, []);

  const isGuest = !currentUser || currentUser.role === 'anonymous';
  const isStaff = currentUser?.role === 'admin' || currentUser?.role === 'moderator';
  const uploadsLockedForUser = blockPublicUploads && !isStaff;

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

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    addFilesToQueue(Array.from(e.target.files));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files) {
      addFilesToQueue(Array.from(e.dataTransfer.files));
    }
  };

  const addFilesToQueue = async (files: File[]) => {
    setGeneralError(null);
    setDuplicateNotice(null);
    const MAX_FILES = 200;
    const availableSlots = Math.max(0, MAX_FILES - queue.length);
    if (availableSlots <= 0) {
      setGeneralError('Maximum 200 files reached for this album.');
      return;
    }

    if (files.length > availableSlots) {
      setGeneralError(`Maximum 200 files allowed per album. Adding ${availableSlots} files (skipped remaining).`);
    }

    const filesToProcess = files.slice(0, availableSlots);
    const newItems: QueueItem[] = [];
    const seenFingerprints = new Set(queue.map((q) => q.fingerprint));
    const seenNameSizes = new Set(
      queue.filter((q) => q.file).map((q) => `${q.file!.name.toLowerCase()}::${q.fileSize}`)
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

      const nameSizeKey = `${file.name.toLowerCase()}::${file.size}`;
      const fingerprint = await computeFileFingerprint(file);
      if (seenFingerprints.has(fingerprint) || seenNameSizes.has(nameSizeKey)) {
        skippedDuplicates++;
        continue;
      }
      seenFingerprints.add(fingerprint);
      seenNameSizes.add(nameSizeKey);

      newItems.push({
        id: Math.random().toString(36).substring(2, 9),
        file,
        displayName: file.name,
        previewUrl: URL.createObjectURL(file),
        mediaType: isImg ? 'image' : 'video',
        sourceType: 'upload',
        fileSize: file.size,
        fingerprint,
        status: 'idle',
        progress: 0,
      });
    }

    if (skippedDuplicates > 0) {
      setDuplicateNotice(`Removed ${skippedDuplicates} duplicate ${skippedDuplicates === 1 ? 'file' : 'files'} (matching content or filename).`);
    }
    if (newItems.length > 0) {
      setQueue((prev) => [...prev, ...newItems]);

      // Instant Layer 1 preflight check against taken-down DMCA / non-consensual hashes
      if (typeof window !== 'undefined' && window.crypto?.subtle) {
        void (async () => {
          for (const item of newItems) {
            if (!item.file || item.file.size > 50 * 1024 * 1024) continue;
            try {
              const buf = await item.file.arrayBuffer();
              const hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
              const sha256 = Array.from(new Uint8Array(hashBuf))
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('');
              const res = await fetch('/api/upload/preflight', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sha256 }),
              });
              const data = await res.json().catch(() => ({}));
              if (data.blocked) {
                setQueue((prev) => prev.filter((q) => q.id !== item.id));
                if (item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
                setGeneralError(data.warning || 'Upload blocked: This media matches previously taken-down content.');
              }
            } catch {
              // Non-fatal; server-side upload route enforces Layer 1 & Layer 2 unconditionally
            }
          }
        })();
      }
    }
  };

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

  const removeQueueItem = (id: string) => {
    if (uploading) return;
    setQueue((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl && target.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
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
        id: Math.random().toString(36).substring(2, 9),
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

  const uploadSingleFile = (
    item: QueueItem,
    albumTitle: string,
    index: number
  ): Promise<string> => {
    return new Promise((resolve, reject) => {
      if (!item.file) {
        reject(new Error('Missing local file.'));
        return;
      }
      const localFile = item.file;
      const xhr = new XMLHttpRequest();
      const uploadParams = new URLSearchParams({ albumTitle, index: String(index) });

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.round((e.loaded / e.total) * 100);
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, progress: percent } : q))
          );
        }
      };

      xhr.onload = () => {
        if (xhr.status === 429) {
          const attempts = (item as QueueItem & { _retries?: number })._retries ?? 0;
          if (attempts >= 5) {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: 'Rate limit exceeded. Please retry later.' } : q))
            );
            reject(new Error('Rate limit exceeded after multiple retries.'));
            return;
          }
          (item as QueueItem & { _retries?: number })._retries = attempts + 1;
          setUploadProgressText(`Rate limit pause: retrying file ${index} of ${queue.length} in 2.5 seconds...`);
          setTimeout(() => {
            uploadSingleFile(item, albumTitle, index).then(resolve).catch(reject);
          }, 2500);
          return;
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const res = JSON.parse(xhr.responseText);
            if (res.asset?.id) {
              setQueue((prev) =>
                prev.map((q) =>
                  q.id === item.id ? { ...q, status: 'completed', progress: 100, assetId: res.asset.id } : q
                )
              );
              resolve(res.asset.id);
            } else {
              setQueue((prev) =>
                prev.map((q) =>
                  q.id === item.id ? { ...q, status: 'error', errorMessage: res.error || 'Missing asset ID.' } : q
                )
              );
              reject(new Error(res.error || 'Failed to receive asset ID.'));
            }
          } catch {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, status: 'error' } : q))
            );
            reject(new Error('Invalid response parsing JSON.'));
          }
        } else {
          try {
            const res = JSON.parse(xhr.responseText);
            setQueue((prev) =>
              prev.map((q) =>
                q.id === item.id ? { ...q, status: 'error', errorMessage: res.error || `HTTP ${xhr.status}` } : q
              )
            );
            reject(new Error(res.error || `Upload failed with HTTP ${xhr.status}`));
          } catch {
            setQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, status: 'error' } : q))
            );
            reject(new Error(`Upload failed with HTTP ${xhr.status}`));
          }
        }
      };

      xhr.onerror = () => {
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: 'Network connection lost.' } : q))
        );
        reject(new Error(`Network error uploading "${localFile.name}".`));
      };

      xhr.open('POST', `/api/upload?${uploadParams.toString()}`);
      xhr.setRequestHeader('Content-Type', localFile.type || 'application/octet-stream');
      xhr.setRequestHeader('X-Upload-Name', encodeURIComponent(localFile.name));
      xhr.send(localFile);
    });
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);

    if (!title.trim()) {
      setGeneralError('Please enter an album title.');
      return;
    }

    if (queue.length === 0) {
      setGeneralError('Please select at least one image or video to upload.');
      return;
    }

    if (albumType === 'pics_only' && queue.some((q) => q.mediaType === 'video')) {
      setGeneralError('Photos Only albums cannot contain video files. Remove videos or switch Album Type to Combined.');
      return;
    }
    if (albumType === 'vids_only' && queue.some((q) => q.mediaType === 'image')) {
      setGeneralError('Videos Only albums cannot contain image files. Remove images or switch Album Type to Combined.');
      return;
    }

    if (isOverGuestLimit) {
      setGeneralError(`Guest upload limit is ${guestMaxMB} MB. Current album is ${totalMB} MB. Remove some files or sign in.`);
      return;
    }

    if (visibility === 'private') {
      if (!/^\d{6,}$/.test(pin.trim())) {
        setGeneralError('Private album PIN must contain at least 6 numeric digits.');
        return;
      }
    }

    setUploading(true);
    setOverallProgress(5);
    setUploadProgressText('Preparing files and starting uploads...');

    // Reset status of queue items
    setQueue((prev) => prev.map((q) => ({ ...q, status: 'idle', progress: 0, errorMessage: undefined })));

    try {
      const assetIds: string[] = [];

      // Step 1: Sequential upload with individual progress feedback
      // Enforce ATOMIC ALL-OR-NOTHING: If any item fails, halt immediately and abort.
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading' } : q))
        );

        setUploadProgressText(`Processing item ${i + 1} of ${queue.length}: ${item.displayName}`);

        const assetId =
          item.sourceType === 'upload'
            ? await uploadSingleFile(item, title.trim(), i + 1)
            : await uploadExternalItem(item);
        assetIds.push(assetId);

        const currentOverall = Math.round(((i + 1) / queue.length) * 85);
        setOverallProgress(currentOverall);
      }

      // Step 2: Create Album only after 100% of files have uploaded without bottlenecks
      setOverallProgress(90);
      setUploadProgressText('All files verified. Creating album record in database...');

      const pendingTag = customTagInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const finalTags = Array.from(new Set([...selectedTags, ...(pendingTag ? [pendingTag] : [])]));

      const albumPayload = {
        title: title.trim(),
        description: description.trim() || undefined,
        type: albumType,
        visibility,
        pin: visibility === 'private' ? pin.trim() : undefined,
        autoDelete,
        assetIds,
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

      setOverallProgress(100);
      setUploadProgressText('Album published successfully!');

      // Step 3: Handle post-upload redirection / modal
      if (isGuest && albumData.claimToken) {
        setAnonymousClaimToken(albumData.claimToken);
        setUploading(false);
      } else {
        router.push('/profile?uploaded=true');
      }
    } catch (err: unknown) {
      console.error('Upload halted:', err);
      setGeneralError((err as Error).message || 'An error occurred during upload. Album creation was aborted to prevent corrupt data.');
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
    <div className="min-h-screen bg-[#0a0a0d] text-white py-4 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-3.5">
        {/* Compact Uploader Status Bar */}
        <div className="px-4 py-2.5 rounded-2xl bg-[#121216] border border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-pink-500/15 border border-pink-500/30 flex items-center justify-center text-pink-400 shrink-0">
              {isGuest ? <User className="w-4 h-4" /> : <Check className="w-4 h-4 text-emerald-400" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-white">
                  {isGuest ? 'Anonymous Guest Upload' : `Creator: @${currentUser.username}`}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                    isGuest
                      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  }`}
                >
                  {isGuest ? 'Pre-Mod Quarantine' : '2-Min Staging Buffer'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                {isGuest
                  ? '500 MB max • 5 uploads/24h • Claim token issued upon upload completion'
                  : 'Instant profile visibility • 2-minute staging buffer before public discovery'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            {isGuest ? (
              <Link
                href="/profile"
                className="px-3.5 py-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200 border border-zinc-800 transition-colors"
              >
                Sign In to Claim
              </Link>
            ) : (
              <span className="text-[11px] text-zinc-500 font-mono">
                Safe Harbor § 2257 Verified
              </span>
            )}
          </div>
        </div>

        {/* General Error Banner */}
        {generalError && (
          <div className="p-3.5 rounded-2xl bg-pink-950/60 border border-pink-500/50 text-pink-200 text-xs flex items-center gap-2.5 shadow-md">
            <AlertTriangle className="w-4 h-4 shrink-0 text-pink-400" />
            <span className="font-medium">{generalError}</span>
          </div>
        )}

        {/* Two-Column Studio Layout */}
        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-[1fr_370px] gap-4 lg:gap-5 items-start">
          {/* LEFT COLUMN: UPLOAD Card */}
          <div className="rounded-2xl bg-[#121216] border border-zinc-800/80 p-4 space-y-3 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <h1 className="text-xs font-black text-pink-400 uppercase tracking-widest">
                  UPLOAD
                </h1>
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

              <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-[11px] font-semibold text-zinc-400">
                {queue.length} / 200 ready {queue.length > 0 ? `(${totalMB} MB${isGuest ? ` / ${guestMaxMB} MB` : ''})` : ''}
              </span>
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
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => {
                  if (!uploading) fileInputRef.current?.click();
                }}
                className={`relative border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center transition-all cursor-pointer group ${
                  uploading
                    ? 'border-zinc-800 bg-[#0d0d11] cursor-not-allowed opacity-60'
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
              <div className="p-3.5 rounded-xl bg-[#0d0d11] border border-pink-500/30 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-pink-300">{uploadProgressText}</span>
                  <span className="font-mono text-white font-bold">{overallProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-[#ec4899] transition-all duration-200 ease-out"
                    style={{ width: `${overallProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Compact Queued Files List */}
            {queue.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-400 pb-1">
                  <span className="font-semibold text-white">Queued Media ({queue.length} / 200)</span>
                  {!uploading && (
                    <button
                      type="button"
                      onClick={() => setQueue([])}
                      className="text-[11px] text-pink-400 hover:text-pink-300 cursor-pointer"
                    >
                      Clear All
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-96 overflow-y-auto pr-1">
                  {queue.map((item, idx) => {
                    const itemSizeMB = (item.fileSize / (1024 * 1024)).toFixed(1);
                    const pct = item.status === 'completed' ? 100 : item.progress;
                    return (
                      <div
                        key={item.id}
                        className="group relative flex flex-col rounded-xl bg-[#0d0d11] border border-zinc-800 hover:border-zinc-700 overflow-hidden transition-all"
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
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-sky-300 flex items-center gap-1">
                              <FileVideo className="w-2.5 h-2.5" />
                              {item.sourceType === 'embed' ? 'EMBED' : 'VID'}
                            </span>
                          )}
                          {item.sourceType === 'external_image' && (
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-violet-300">
                              EXT IMG
                            </span>
                          )}
                        </div>

                        {/* File Info & Per-Item Progress Bar */}
                        <div className="p-2 space-y-1.5">
                          <div className="flex items-center justify-between gap-1 text-[11px]">
                            <span className="font-medium text-white truncate">{item.displayName}</span>
                            <span className="text-[10px] text-zinc-500 font-mono shrink-0">
                              {item.sourceType === 'upload' ? `${itemSizeMB}MB` : 'LINK'}
                            </span>
                          </div>

                          <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-200 ${
                                item.status === 'error'
                                  ? 'bg-pink-500'
                                  : item.status === 'completed'
                                  ? 'bg-emerald-500'
                                  : 'bg-[#ec4899]'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span
                              className={
                                item.status === 'error'
                                  ? 'text-pink-400'
                                  : item.status === 'completed'
                                  ? 'text-emerald-400'
                                  : item.status === 'uploading'
                                  ? 'text-pink-300'
                                  : 'text-zinc-500'
                              }
                            >
                              {item.status === 'completed'
                                ? 'Uploaded'
                                : item.status === 'error'
                                ? item.errorMessage || 'Failed'
                                : item.status === 'uploading'
                                ? `Uploading ${pct}%`
                                : 'Ready'}
                            </span>
                            {item.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                            {item.status === 'error' && <AlertTriangle className="w-3.5 h-3.5 text-pink-400" />}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Primary Upload CTA Button matching Reference */}
            <button
              type="submit"
              disabled={uploading || queue.length === 0}
              className="w-full py-3.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 disabled:opacity-40 disabled:hover:bg-[#ec4899] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-pink-950/50 transition-all cursor-pointer disabled:cursor-not-allowed"
            >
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
            </button>
          </div>

          {/* RIGHT COLUMN: ALBUM DETAILS Card */}
          <div className="rounded-2xl bg-[#121216] border border-zinc-800/80 p-4 space-y-3 shadow-xl">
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

            {/* Privacy Switches */}
            <div className="space-y-2.5 pt-1">
              <span className="text-xs font-semibold text-zinc-200 block">Privacy</span>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={visibility === 'private'}
                    onClick={() => setVisibility(visibility === 'private' ? 'public' : 'private')}
                    className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer ${
                      visibility === 'private' ? 'bg-[#ec4899]' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                        visibility === 'private' ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                  <span className="text-xs text-zinc-200 font-medium">Private album</span>
                </div>
                <Lock className="w-3.5 h-3.5 text-zinc-500" />
              </div>
              <p className="text-[10px] text-zinc-500">
                Note: to set a PIN, enable Private album first.
              </p>

              {visibility === 'private' && (
                <input
                  type="password"
                  maxLength={12}
                  placeholder="Enter 6-digit numeric PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#18181d] border border-pink-500/50 text-xs font-mono text-white outline-none focus:ring-1 focus:ring-pink-500"
                />
              )}

              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoDelete}
                    onClick={() => setAutoDelete(!autoDelete)}
                    className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer ${
                      autoDelete ? 'bg-[#ec4899]' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                        autoDelete ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                  <span className="text-xs text-zinc-200 font-medium">Auto delete (24h)</span>
                </div>
                <Clock className="w-3.5 h-3.5 text-zinc-500" />
              </div>
            </div>

            {/* Format / Category Chips */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-200">Content Format</span>
                <span className="text-[10px] text-zinc-500">pick one</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'combined', label: 'Combined' },
                    { id: 'pics_only', label: 'Photos Only' },
                    { id: 'vids_only', label: 'Videos Only' },
                  ] as const
                ).map((opt) => {
                  const active = albumType === opt.id;
                  return (
                    <button
                      type="button"
                      key={opt.id}
                      onClick={() => setAlbumType(opt.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                        active
                          ? 'bg-pink-500/15 border-pink-500/70 text-white'
                          : 'bg-[#18181d] border-zinc-800 text-zinc-400 hover:text-white'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-[#ec4899]' : 'bg-zinc-600'}`} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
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

            {/* Bottom Compliance Warning Box matching Reference */}
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-[11px] text-amber-200/90 flex items-start gap-2 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong className="font-bold text-amber-300">Fake or morphed content is strictly prohibited</strong> and removed immediately. Upload 18+ consensual content only.
              </span>
            </div>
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

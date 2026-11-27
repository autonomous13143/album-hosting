'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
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
  file: File;
  previewUrl: string;
  mediaType: 'image' | 'video';
  fileSize: number;
  status: 'idle' | 'uploading' | 'completed' | 'error';
  progress: number;
  assetId?: string;
  errorMessage?: string;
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

  // Auth state
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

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
  }, []);

  const isGuest = !currentUser || currentUser.role === 'anonymous';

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

  const addFilesToQueue = (files: File[]) => {
    setGeneralError(null);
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

      newItems.push({
        id: Math.random().toString(36).substring(2, 9),
        file,
        previewUrl: URL.createObjectURL(file),
        mediaType: isImg ? 'image' : 'video',
        fileSize: file.size,
        status: 'idle',
        progress: 0,
      });
    }

    setQueue((prev) => [...prev, ...newItems]);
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
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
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
          // Graceful rate limit handling: pause and auto-retry without breaking the queue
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
        reject(new Error(`Network error uploading "${item.file.name}".`));
      };

      xhr.open('POST', `/api/upload?${uploadParams.toString()}`);
      xhr.setRequestHeader('Content-Type', item.file.type || 'application/octet-stream');
      xhr.setRequestHeader('X-Upload-Name', encodeURIComponent(item.file.name));
      xhr.send(item.file);
    });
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

        setUploadProgressText(`Uploading file ${i + 1} of ${queue.length}: ${item.file.name}`);

        const assetId = await uploadSingleFile(item, title.trim(), i + 1);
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

  return (
    <div className="min-h-screen bg-[#0a0a0d] text-white py-6 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Compact Uploader Status Bar */}
        <div className="p-3.5 sm:px-5 rounded-2xl bg-[#121216] border border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

        {/* Two-Column Studio Layout matching Reference */}
        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 items-start">
          {/* LEFT COLUMN: UPLOAD Card */}
          <div className="rounded-2xl bg-[#121216] border border-zinc-800/80 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h1 className="text-xs font-black text-pink-400 uppercase tracking-widest">
                UPLOAD
              </h1>
              <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-[11px] font-semibold text-zinc-400">
                {queue.length} / 200 files ready {queue.length > 0 ? `(${totalMB} MB${isGuest ? ` / ${guestMaxMB} MB` : ''})` : ''}
              </span>
            </div>

            {/* Amber Guidelines Banner */}
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong className="font-bold text-amber-300">Before uploading:</strong> please review our{' '}
                <Link href="/privacy" className="underline text-amber-300 hover:text-amber-200 font-semibold">
                  Community Guidelines &amp; Content Rules
                </Link>{' '}
                to make sure your content complies.
              </span>
            </div>

            {/* Large Dashed Dropzone */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => {
                if (!uploading) fileInputRef.current?.click();
              }}
              className={`relative border-2 border-dashed rounded-2xl p-8 sm:p-14 text-center transition-all cursor-pointer group ${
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

              <div className="w-14 h-14 rounded-full bg-[#ec4899] text-white flex items-center justify-center mx-auto mb-4 shadow-lg shadow-pink-950/60 group-hover:scale-105 transition-transform">
                <UploadCloud className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-white mb-3">
                Drop files here or click to upload
              </h2>
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-zinc-400">
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 font-medium">
                  <strong className="text-zinc-200">200</strong> files / batch
                </span>
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 font-medium">
                  <strong className="text-zinc-200">5 MB</strong> images
                </span>
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 font-medium">
                  <strong className="text-zinc-200">200 MB</strong> videos
                </span>
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 font-mono text-[10px] text-zinc-300">
                  JPG · PNG · WEBP · GIF · MP4 · MOV
                </span>
              </div>
            </div>

            {/* Upload Progress Bar (Active when uploading) */}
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
                          {item.mediaType === 'image' ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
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
                              VID
                            </span>
                          )}
                        </div>

                        {/* File Info & Per-Item Progress Bar */}
                        <div className="p-2 space-y-1.5">
                          <div className="flex items-center justify-between gap-1 text-[11px]">
                            <span className="font-medium text-white truncate">{item.file.name}</span>
                            <span className="text-[10px] text-zinc-500 font-mono shrink-0">{itemSizeMB}MB</span>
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
          <div className="rounded-2xl bg-[#121216] border border-zinc-800/80 p-5 space-y-4 shadow-xl">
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

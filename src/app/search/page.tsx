'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ScanSearch, UploadCloud, X, Film, ShieldAlert, Lock, Trash2, Loader2 } from 'lucide-react';
import { buildAlbumPath } from '@/lib/seo';

interface SearchResultItem {
  mediaAssetId: string;
  albumId: string;
  albumSlug: string;
  albumTitle: string;
  mediaType: 'image' | 'video';
  sourceType: 'upload' | 'embed' | 'external_image';
  previewUrl: string | null;
  similarity: number;
  status: string;
  visibility: string;
  isProtected: boolean;
  isDeleted: boolean;
}

function ImageSearchContent() {
  const searchParams = useSearchParams();
  const initialMediaId = searchParams.get('mediaId')?.trim() || '';
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [resultView, setResultView] = useState<'albums' | 'media'>('albums');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video'>('all');
  const [minSimilarity, setMinSimilarity] = useState<number>(60);
  const [hasSearched, setHasSearched] = useState(false);
  const [scope, setScope] = useState<'public' | 'admin'>('public');

  const filteredResults = React.useMemo(() => {
    return results.filter((item) => {
      if (mediaFilter !== 'all' && item.mediaType !== mediaFilter) return false;
      if (item.similarity < minSimilarity) return false;
      return true;
    });
  }, [results, mediaFilter, minSimilarity]);

  const groupedAlbums = React.useMemo(() => {
    const map = new Map<
      string,
      {
        albumId: string;
        albumSlug: string;
        albumTitle: string;
        bestSimilarity: number;
        matchCount: number;
        previewUrl: string | null;
        mediaType: 'image' | 'video';
        status: string;
        visibility: string;
        isProtected: boolean;
        isDeleted: boolean;
      }
    >();
    for (const item of filteredResults) {
      const existing = map.get(item.albumId);
      if (existing) {
        existing.matchCount += 1;
        if (item.similarity > existing.bestSimilarity) {
          existing.bestSimilarity = item.similarity;
          if (item.previewUrl) existing.previewUrl = item.previewUrl;
        }
      } else {
        map.set(item.albumId, {
          albumId: item.albumId,
          albumSlug: item.albumSlug,
          albumTitle: item.albumTitle,
          bestSimilarity: item.similarity,
          matchCount: 1,
          previewUrl: item.previewUrl,
          mediaType: item.mediaType,
          status: item.status,
          visibility: item.visibility,
          isProtected: item.isProtected,
          isDeleted: item.isDeleted,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.bestSimilarity - a.bestSimilarity);
  }, [filteredResults]);

  const runSimilarByMediaId = useCallback(async (mediaAssetId: string) => {
    setLoading(true);
    setError(null);
    setHasSearched(true);
    try {
      const res = await fetch('/api/search/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaAssetId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResults([]);
        setError(data.error || 'Visual search failed.');
        return;
      }
      setResults(data.results || []);
      setScope(data.scope === 'admin' ? 'admin' : 'public');
    } catch {
      setResults([]);
      setError('Network error while searching.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialMediaId) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void runSimilarByMediaId(initialMediaId);
    });
    return () => {
      active = false;
    };
  }, [initialMediaId, runSimilarByMediaId]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please pick a valid image file (JPG, PNG, WebP, GIF, AVIF).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Query image must be 5 MB or smaller.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setError(null);
  };

  const handleSearch = async () => {
    if (!selectedFile) return;
    setLoading(true);
    setError(null);
    setHasSearched(true);

    try {
      const form = new FormData();
      form.append('file', selectedFile);
      form.append('mediaType', mediaFilter);
      form.append('minSimilarity', String(minSimilarity));
      const res = await fetch('/api/search/image', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        setResults([]);
        setError(data.error || 'Visual search failed.');
        return;
      }
      setResults(data.results || []);
      setScope(data.scope === 'admin' ? 'admin' : 'public');
    } catch {
      setResults([]);
      setError('Network error while searching.');
    } finally {
      setLoading(false);
    }
  };

  const clearSelection = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setResults([]);
    setError(null);
    setHasSearched(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-pink-400">
          <ScanSearch className="w-4 h-4" />
          <span>Visual Image Search</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
          Find Visually Similar Images &amp; Thumbnails
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl">
          Drop an image to match similar scenes, backgrounds, and thumbnails across the gallery using SigLIP embeddings. Query images are processed in memory and never saved.
        </p>
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFilePick(e.dataTransfer.files?.[0] || null);
        }}
        className={`rounded-3xl border-2 border-dashed p-6 sm:p-8 transition-colors bg-zinc-950/60 ${
          dragging ? 'border-pink-500 bg-pink-500/10' : 'border-zinc-800 hover:border-zinc-700'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          className="hidden"
          onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
        />

        {!previewUrl ? (
          <div className="flex flex-col items-center justify-center text-center gap-3 py-6">
            <div className="w-12 h-12 rounded-2xl bg-pink-500/15 border border-pink-500/30 flex items-center justify-center">
              <UploadCloud className="w-6 h-6 text-pink-400" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Drag &amp; drop an image here</p>
              <p className="text-xs text-zinc-500 mt-0.5">JPG, PNG, WebP, GIF, or AVIF • Max 5 MB</p>
            </div>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-1 px-4 py-2 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-pink-500/60 text-xs font-bold text-white cursor-pointer"
            >
              Choose Image
            </button>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="relative w-32 h-40 rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-900 shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewUrl} alt="Query preview" className="w-full h-full object-cover" />
              <button
                type="button"
                onClick={clearSelection}
                className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                title="Remove image"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 text-center sm:text-left space-y-2">
              <div className="text-sm font-bold text-white truncate max-w-md">{selectedFile?.name}</div>
              <div className="text-xs text-zinc-400">
                {selectedFile ? `${(selectedFile.size / 1024).toFixed(1)} KB` : ''}
              </div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleSearch()}
                  className="px-5 py-2.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanSearch className="w-4 h-4" />}
                  <span>{loading ? 'Searching…' : 'Search Similar'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="px-4 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 text-zinc-300 text-xs font-semibold cursor-pointer"
                >
                  Change Image
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <span>{error}</span>
        </div>
      )}

      {hasSearched && !loading && !error && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900 border border-zinc-800">
                <button
                  type="button"
                  onClick={() => setResultView('albums')}
                  className={`px-3 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                    resultView === 'albums' ? 'bg-[#ec4899] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Albums ({groupedAlbums.length})
                </button>
                <button
                  type="button"
                  onClick={() => setResultView('media')}
                  className={`px-3 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                    resultView === 'media' ? 'bg-[#ec4899] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Media ({filteredResults.length})
                </button>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900 border border-zinc-800">
                {(['all', 'image', 'video'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setMediaFilter(t)}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer capitalize transition-colors ${
                      mediaFilter === t ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t === 'all' ? 'All' : t === 'image' ? 'Images' : 'Videos'}
                  </button>
                ))}
              </div>
              <select
                value={minSimilarity}
                onChange={(e) => setMinSimilarity(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 outline-none cursor-pointer"
                aria-label="Minimum similarity"
              >
                <option value={0}>Any match</option>
                <option value={60}>60%+ match</option>
                <option value={70}>70%+ match</option>
                <option value={80}>80%+ match</option>
              </select>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-[10px] font-bold uppercase">
              Scope: {scope === 'admin' ? 'Admin (All DB)' : 'Public Only'}
            </span>
          </div>

          {filteredResults.length === 0 ? (
            <div className="p-10 rounded-2xl border border-zinc-800 bg-zinc-950/60 text-center text-xs text-zinc-500">
              No matches at {minSimilarity}%+ for this filter. Try lowering the similarity threshold or switching to All.
            </div>
          ) : resultView === 'albums' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {groupedAlbums.map((album) => (
                <Link
                  key={album.albumId}
                  href={buildAlbumPath({ id: album.albumId, slug: album.albumSlug })}
                  className="group rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-950 hover:border-pink-500/50 transition-colors"
                >
                  <div className="relative aspect-[3/4] bg-zinc-900 overflow-hidden">
                    {album.previewUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={album.previewUrl}
                        alt={album.albumTitle}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600">
                        <Film className="w-6 h-6" />
                      </div>
                    )}
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-pink-300 font-mono text-[10px] font-bold">
                      {album.bestSimilarity}%
                    </span>
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-zinc-200 font-mono text-[10px] font-bold">
                      {album.matchCount} hit{album.matchCount === 1 ? '' : 's'}
                    </span>
                    {scope === 'admin' && (album.isDeleted || album.status !== 'approved' || album.isProtected || album.visibility !== 'public') && (
                      <div className="absolute bottom-1.5 left-1.5 right-1.5 flex flex-wrap gap-1">
                        {album.isDeleted && (
                          <span className="px-1.5 py-0.5 rounded bg-red-600/85 text-white text-[9px] font-bold inline-flex items-center gap-0.5">
                            <Trash2 className="w-2.5 h-2.5" /> BIN
                          </span>
                        )}
                        {album.isProtected && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-600/85 text-white text-[9px] font-bold inline-flex items-center gap-0.5">
                            <Lock className="w-2.5 h-2.5" /> PIN
                          </span>
                        )}
                        {album.status !== 'approved' && (
                          <span className="px-1.5 py-0.5 rounded bg-violet-600/85 text-white text-[9px] font-bold uppercase">
                            {album.status}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5">
                    <div className="text-xs font-bold text-white truncate group-hover:text-pink-300">
                      {album.albumTitle}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {filteredResults.map((item) => (
                <Link
                  key={item.mediaAssetId}
                  href={`${buildAlbumPath({ id: item.albumId, slug: item.albumSlug })}?media=${encodeURIComponent(item.mediaAssetId)}`}
                  className="group rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-950 hover:border-pink-500/50 transition-colors"
                >
                  <div className="relative aspect-[3/4] bg-zinc-900 overflow-hidden">
                    {item.previewUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={item.previewUrl}
                        alt={item.albumTitle}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600">
                        <Film className="w-6 h-6" />
                      </div>
                    )}
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-pink-300 font-mono text-[10px] font-bold">
                      {item.similarity}%
                    </span>
                    {item.mediaType === 'video' && (
                      <span className="absolute top-2 right-2 p-1 rounded bg-black/75 text-white">
                        <Film className="w-3 h-3" />
                      </span>
                    )}
                    {scope === 'admin' && (item.isDeleted || item.status !== 'approved' || item.isProtected || item.visibility !== 'public') && (
                      <div className="absolute bottom-1.5 left-1.5 right-1.5 flex flex-wrap gap-1">
                        {item.isDeleted && (
                          <span className="px-1.5 py-0.5 rounded bg-red-600/85 text-white text-[9px] font-bold inline-flex items-center gap-0.5">
                            <Trash2 className="w-2.5 h-2.5" /> BIN
                          </span>
                        )}
                        {item.isProtected && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-600/85 text-white text-[9px] font-bold inline-flex items-center gap-0.5">
                            <Lock className="w-2.5 h-2.5" /> PIN
                          </span>
                        )}
                        {item.status !== 'approved' && (
                          <span className="px-1.5 py-0.5 rounded bg-violet-600/85 text-white text-[9px] font-bold uppercase">
                            {item.status}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5">
                    <div className="text-xs font-bold text-white truncate group-hover:text-pink-300">
                      {item.albumTitle}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ImageSearchPage() {
  return (
    <Suspense fallback={<div className="max-w-6xl mx-auto px-4 py-12 text-xs text-zinc-500">Loading visual search…</div>}>
      <ImageSearchContent />
    </Suspense>
  );
}

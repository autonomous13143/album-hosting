'use client';

import React from 'react';
import Link from 'next/link';
import { ExternalLink, Tag as TagIcon, Trash2, AlertTriangle } from 'lucide-react';
import MediaViewer, { MediaItem } from './MediaViewer';

export interface PostCardProps {
  post: {
    id: string;
    title: string;
    description: string | null;
    linkUrl: string | null;
    mediaType: 'pic' | 'vid' | 'combined' | 'text' | 'link';
    status: 'draft' | 'pending_review' | 'approved' | 'restricted' | 'rejected';
    rejectionReason?: string | null;
    restrictionNotes?: string | null;
    createdAt: string | number | Date;
    author: {
      id: string;
      username: string;
    };
    media: MediaItem[];
    tags: { id: string; name: string; slug: string }[];
  };
  currentUserId?: string | null;
  isAdminUser?: boolean;
  onDelete?: (id: string) => void;
}

export default function PostCard({ post, currentUserId, isAdminUser, onDelete }: PostCardProps) {
  const isOwner = currentUserId && currentUserId === post.author.id;
  const canDelete = isOwner || isAdminUser;

  const typeBadgeColors = {
    pic: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    vid: 'bg-sky-500/10 text-sky-400 border-sky-500/20',
    combined: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
    link: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    text: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
  };

  const formattedDate = new Date(post.createdAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <article className="group flex flex-col bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-700/80 rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-xl hover:shadow-black/40">
      {/* Media Box */}
      {post.media && post.media.length > 0 && (
        <div className="relative">
          <Link href={`/posts/${post.id}`} className="block">
            <MediaViewer media={post.media} title={post.title} compact />
          </Link>
        </div>
      )}

      {/* Card Body */}
      <div className="p-4 sm:p-5 flex flex-col flex-1">
        {/* Status Alert Banner if Restricted or Pending */}
        {post.status !== 'approved' && (
          <div className={`mb-3 p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
            post.status === 'restricted'
              ? 'bg-pink-500/10 border-pink-500/30 text-pink-300'
              : post.status === 'rejected'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              : 'bg-zinc-800/80 border-zinc-700 text-zinc-300'
          }`}>
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-pink-400" />
            <div>
              <p className="font-semibold uppercase tracking-wider text-[10px]">
                {post.status === 'restricted' ? 'Quarantined (Restricted)' : post.status}
              </p>
              <p className="text-[11px] opacity-90 mt-0.5">
                {post.restrictionNotes || post.rejectionReason || 'Item hidden from public view pending administrative review.'}
              </p>
            </div>
          </div>
        )}

        {/* Top Meta: Type & Author */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <span
            className={`text-[11px] uppercase font-semibold px-2 py-0.5 rounded-md border tracking-wider ${
              typeBadgeColors[post.mediaType] || typeBadgeColors.pic
            }`}
          >
            {post.mediaType}
          </span>
          <span className="text-xs text-zinc-500 font-mono">{formattedDate}</span>
        </div>

        {/* Title */}
        <Link href={`/posts/${post.id}`} className="group-hover:text-indigo-400 transition-colors">
          <h3 className="font-bold text-base sm:text-lg text-zinc-100 leading-snug tracking-tight line-clamp-2">
            {post.title}
          </h3>
        </Link>

        {/* Description */}
        {post.description && (
          <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 line-clamp-2 leading-relaxed">
            {post.description}
          </p>
        )}

        {/* External Link Embed */}
        {post.linkUrl && (
          <div className="mt-3">
            <a
              href={post.linkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 hover:text-indigo-300 bg-indigo-950/40 hover:bg-indigo-950/70 border border-indigo-800/40 rounded-lg px-2.5 py-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="truncate max-w-[220px]">{post.linkUrl}</span>
            </a>
          </div>
        )}

        {/* Tags */}
        {post.tags && post.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {post.tags.map((tag) => (
              <Link
                key={tag.id}
                href={`/?tag=${tag.slug}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-800/60 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 text-xs transition-colors"
              >
                <TagIcon className="w-2.5 h-2.5 text-zinc-500" />
                <span>{tag.name}</span>
              </Link>
            ))}
          </div>
        )}

        {/* Footer Meta & Controls */}
        <div className="mt-auto pt-4 border-t border-zinc-800/60 flex items-center justify-between text-xs text-zinc-500">
          <span className="font-medium text-zinc-400">
            by <Link href={`/users/${encodeURIComponent(post.author.username)}`} className="text-zinc-200 underline decoration-transparent underline-offset-2 transition-colors hover:text-violet-200 hover:decoration-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300">@{post.author.username}</Link>
          </span>

          {canDelete && onDelete && (
            <button
              onClick={() => onDelete(post.id)}
              className="p-1 rounded-md text-zinc-500 hover:text-pink-400 hover:bg-pink-500/10 transition-colors"
              title="Delete post"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

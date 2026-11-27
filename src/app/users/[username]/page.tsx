'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import AlbumCard, { type AlbumCardData } from '@/components/AlbumCard';
import LinkifiedText from '@/components/LinkifiedText';

interface ProfileData {
  id: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  avatarUrl?: string | null;
  role: string;
  isModHighlighted: number;
  createdAt: string;
  isOwner: boolean;
  canSeePrivate: boolean;
}

export default function UserProfilePage() {
  const params = useParams<{ username: string }>();
  const username = params.username;
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [albums, setAlbums] = useState<AlbumCardData[]>([]);
  const [loadedUsername, setLoadedUsername] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch(`/api/users/${encodeURIComponent(username)}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'This profile is not available.');
        if (!active) return;
        setProfile(data.profile);
        setAlbums(data.albums || []);
        setError('');
      })
      .catch((cause: unknown) => {
        if (active) {
          setProfile(null);
          setError(cause instanceof Error ? cause.message : 'This profile is not available.');
        }
      })
      .finally(() => {
        if (active) setLoadedUsername(username);
      });
    return () => { active = false; };
  }, [username]);

  if (loadedUsername !== username) {
    return <main className="mx-auto min-h-[65vh] max-w-6xl px-4 py-20 text-center text-zinc-300">Loading profile…</main>;
  }

  if (!profile) {
    return (
      <main className="mx-auto flex min-h-[65vh] max-w-xl flex-col items-center justify-center px-4 text-center">
        <UserRound className="mb-4 h-10 w-10 text-pink-400" />
        <h1 className="text-2xl font-bold text-white">Profile unavailable</h1>
        <p className="mt-2 text-zinc-400">{error || 'This profile could not be found.'}</p>
        <Link href="/" className="mt-6 rounded-full bg-[#ec4899] px-5 py-2.5 text-xs font-bold text-white transition-colors hover:bg-pink-500">
          Back to albums
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-7xl px-3.5 pb-20 pt-6 sm:px-6">
      <Link href="/albums" className="inline-flex items-center gap-2 rounded-full bg-[#121216] border border-zinc-800 px-3.5 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:text-white hover:border-zinc-700">
        <ArrowLeft className="h-3.5 w-3.5" /> Browse albums
      </Link>

      <section className="mt-4 overflow-hidden rounded-2xl border border-zinc-800/80 bg-[#121216] p-4 shadow-xl sm:mt-6 sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
          <div className="flex items-center gap-3.5 sm:gap-5 flex-1 min-w-0">
            <div className="flex h-14 w-14 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-2xl border border-pink-500/40 bg-pink-500/15 text-lg sm:text-2xl font-black text-pink-300 overflow-hidden">
              {profile.avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={profile.avatarUrl}
                  alt={profile.displayName || profile.username}
                  className="w-full h-full object-cover"
                />
              ) : (
                profile.username.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-black tracking-tight text-white sm:text-3xl">
                  {profile.displayName || `@${profile.username}`}
                </h1>
                {profile.isModHighlighted ? <ShieldCheck className="h-5 w-5 text-sky-400" aria-label="Verified staff" /> : null}
                {profile.canSeePrivate && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-pink-500/30 bg-pink-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-pink-300">
                    <LockKeyhole className="h-3 w-3" /> Private access
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs sm:text-sm font-mono text-zinc-400">@{profile.username}</p>
              {profile.bio && (
                <p className="mt-2 max-w-3xl whitespace-pre-wrap text-xs sm:text-sm leading-relaxed text-zinc-300">
                  <LinkifiedText text={profile.bio} />
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between sm:block rounded-xl border border-zinc-800 bg-[#0d0d11] px-4 py-2.5 sm:py-3 text-xs sm:text-sm text-zinc-200 shrink-0">
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-zinc-400 sm:block">Albums</span>
            <span className="sm:mt-1 block text-lg sm:text-xl font-black text-white">{albums.length}</span>
          </div>
        </div>
      </section>

      <div className="mb-4 mt-7 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white">Albums</h2>
          <p className="mt-0.5 text-xs sm:text-sm text-zinc-400">
            {profile.canSeePrivate ? 'Includes private and unpublished albums visible to you.' : 'Public albums from this creator.'}
          </p>
        </div>
      </div>

      {albums.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-6">
          {albums.map((album) => <AlbumCard key={album.id} album={album} />)}
        </div>
      ) : (
        <div className="rounded-2xl border border-zinc-800/80 bg-[#121216] px-6 py-14 text-center">
          <p className="text-sm font-semibold text-zinc-300">No albums to show yet.</p>
        </div>
      )}
    </main>
  );
}

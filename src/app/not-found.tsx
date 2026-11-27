import Link from 'next/link';
import { FolderArchive, UploadCloud, Home, SearchX } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16">
      <div className="max-w-md w-full rounded-2xl bg-[#121216] border border-zinc-800/90 p-8 text-center shadow-2xl space-y-6">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-pink-500/10 border border-pink-500/30 flex items-center justify-center text-pink-400">
          <SearchX className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-mono font-bold uppercase tracking-widest text-pink-400">
            Error 404
          </p>
          <h1 className="text-2xl font-black tracking-tight text-white">
            Page Not Found
          </h1>
          <p className="text-sm text-zinc-400 leading-relaxed">
            This album, file, or page doesn&apos;t exist, was removed, or has expired.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
          <Link
            href="/albums"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#ec4899] hover:bg-pink-500 text-white text-xs font-bold transition-colors"
          >
            <FolderArchive className="w-4 h-4" />
            <span>Browse Albums</span>
          </Link>
          <Link
            href="/upload"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold transition-colors"
          >
            <UploadCloud className="w-4 h-4 text-pink-400" />
            <span>Upload</span>
          </Link>
          <Link
            href="/"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold transition-colors"
          >
            <Home className="w-4 h-4 text-zinc-400" />
            <span>Home</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

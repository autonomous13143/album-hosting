'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#0a0a0d] text-zinc-100 antialiased min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-white/10 bg-white/[0.04] backdrop-blur-xl p-6 text-center space-y-4 shadow-2xl">
          <h2 className="text-lg font-black text-white">Something went wrong</h2>
          <p className="text-xs text-zinc-400">
            {error.message || 'An unexpected application error occurred.'}
          </p>
          <button
            onClick={reset}
            className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Try Again
          </button>
        </div>
      </body>
    </html>
  );
}

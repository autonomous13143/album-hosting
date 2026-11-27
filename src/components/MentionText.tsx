'use client';

import React from 'react';
import Link from 'next/link';

export function MentionText({ text }: { text: string }) {
  const parts = text.split(/(@[a-zA-Z0-9_.-]{2,30})/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('@') && part.length > 2) {
          const username = part.slice(1).toLowerCase();
          return (
            <Link
              key={idx}
              href={`/users/${encodeURIComponent(username)}`}
              className="text-pink-400 hover:text-pink-300 font-semibold hover:underline"
            >
              {part}
            </Link>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
}

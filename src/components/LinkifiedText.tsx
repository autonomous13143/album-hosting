'use client';

import React from 'react';

interface LinkifiedTextProps {
  text?: string | null;
  className?: string;
  linkClassName?: string;
}

const URL_REGEX = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|(?<![\w/])\/(?:albums|posts|users)\/[^\s<>"']+)/gi;

export default function LinkifiedText({ text, className, linkClassName }: LinkifiedTextProps) {
  if (!text) return null;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push(text.slice(lastIndex, idx));
    }

    let raw = match[0];
    let trailing = '';
    while (raw.length > 0 && /[.,!?;:)\]]/.test(raw[raw.length - 1])) {
      trailing = raw[raw.length - 1] + trailing;
      raw = raw.slice(0, -1);
    }

    if (raw) {
      const isInternalPath = raw.startsWith('/');
      const href = isInternalPath ? raw : raw.toLowerCase().startsWith('http') ? raw : `https://${raw}`;
      parts.push(
        <a
          key={`${idx}-${raw}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={linkClassName || 'text-pink-400 hover:text-pink-300 underline underline-offset-2 break-all'}
        >
          {raw}
        </a>
      );
    }
    if (trailing) {
      parts.push(trailing);
    }

    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <span className={className}>{parts}</span>;
}

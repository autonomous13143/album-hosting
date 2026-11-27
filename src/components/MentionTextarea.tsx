'use client';

import React, { useState, useEffect } from 'react';

interface UserSuggestion {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
}

interface MentionTextareaProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  required?: boolean;
  className?: string;
}

export function MentionTextarea({
  value,
  onChange,
  placeholder = 'Write a comment... Use @username to tag someone',
  rows = 3,
  maxLength = 2000,
  required = false,
  className = '',
}: MentionTextareaProps) {
  const [suggestions, setSuggestions] = useState<UserSuggestion[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  useEffect(() => {
    const match = value.match(/(?:^|\s)@([a-zA-Z0-9_.-]{1,20})$/);
    if (!match) {
      queueMicrotask(() => {
        setMentionQuery(null);
        setSuggestions([]);
      });
      return;
    }

    const q = match[1].toLowerCase();
    queueMicrotask(() => setMentionQuery(q));

    const controller = new AbortController();
    fetch(`/api/users/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((data) => setSuggestions(Array.isArray(data.users) ? data.users : []))
      .catch(() => {});

    return () => controller.abort();
  }, [value]);

  const insertMention = (username: string) => {
    const updated = value.replace(/@([a-zA-Z0-9_.-]{1,20})$/, `@${username} `);
    onChange(updated);
    setSuggestions([]);
    setMentionQuery(null);
  };

  return (
    <div className="relative">
      <textarea
        rows={rows}
        maxLength={maxLength}
        required={required}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          e.target.style.height = 'auto';
          e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
        }}
        className={className}
      />
      {mentionQuery !== null && suggestions.length > 0 && (
        <div className="absolute left-0 bottom-full mb-1.5 z-40 w-64 max-h-48 overflow-y-auto rounded-xl bg-[#121216] border border-zinc-700 shadow-2xl p-1">
          {suggestions.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => insertMention(u.username)}
              className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 flex items-center justify-between text-xs text-white transition-colors cursor-pointer"
            >
              <span className="font-semibold text-pink-400">@{u.username}</span>
              {u.displayName && <span className="text-[11px] text-zinc-400 truncate ml-2">{u.displayName}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

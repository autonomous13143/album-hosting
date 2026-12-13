'use client';

import React, { useState } from 'react';
import { Mail, AlertTriangle, Send, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';

export default function ContactPage() {
  const [topic, setTopic] = useState<'general' | 'urgent_abuse' | 'moderation'>('general');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, email, subject, message }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to send message. Please try again.');
        return;
      }
      setSubmitted(true);
      setSubject('');
      setMessage('');
    } catch {
      setError('Network error while sending message.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="text-center space-y-3">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-500/10 border border-violet-500/30 text-violet-400 text-xs font-bold">
          <Mail className="w-3.5 h-3.5" />
          <span>Support & Abuse Desk</span>
        </div>
        <h1 className="text-3xl font-black text-white tracking-tight">Contact Album Hosting</h1>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-lg mx-auto">
          Need assistance or reporting urgent violations? Select the category below to reach the appropriate operations desk.
        </p>
      </div>

      {submitted ? (
        <div className="p-8 rounded-xl bg-zinc-950 border border-zinc-800 text-center space-y-3">
          <div className="w-12 h-12 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/30">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-white">Message Transmitted</h2>
          <p className="text-xs text-zinc-300">
            Your inquiry has been received. Our team will follow up via email within 24 hours.
          </p>
          <button
            onClick={() => setSubmitted(false)}
            className="mt-4 px-4 py-2 rounded-lg bg-zinc-800 text-zinc-200 text-xs font-semibold hover:bg-zinc-700 transition-colors"
          >
            Send Another Message
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="p-6 sm:p-8 rounded-3xl bg-zinc-950 border border-zinc-800/90 space-y-5">
          {/* Strict Anti-Spam & Copyright Enforcement Banner */}
          <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
            <div className="space-y-1.5">
              <strong className="font-bold text-white block text-xs uppercase tracking-wider">
                Strict Anti-Spam Policy & Copyright Claims Notice
              </strong>
              <p className="text-[11px] text-zinc-300 leading-relaxed">
                Do not submit copyright infringement notices or takedown demands via this contact form. Automated bots, scraping scripts, and anonymous copyright threats will be immediately discarded. Genuine rights owners and legal representatives must file through the official{' '}
                <Link href="/dmca" className="underline font-bold text-white hover:text-violet-300">
                  DMCA Notice Portal
                </Link>
                , where government-issued photo ID verification (with legal name unredacted) is mandatory to combat bad-faith extortion and competitive censorship.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">Inquiry Type</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setTopic('general')}
                className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  topic === 'general'
                    ? 'bg-white text-black border-white'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
                }`}
              >
                General Inquiry
              </button>
              <button
                type="button"
                onClick={() => setTopic('urgent_abuse')}
                className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  topic === 'urgent_abuse'
                    ? 'bg-pink-500 text-white border-pink-500'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
                }`}
              >
                Urgent Abuse
              </button>
              <button
                type="button"
                onClick={() => setTopic('moderation')}
                className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                  topic === 'moderation'
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white'
                }`}
              >
                Moderation Appeal
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">Your Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@domain.com"
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">Subject</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Brief summary..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">Message Body</label>
            <textarea
              required
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Include all relevant URLs and details..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-6 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-bold text-xs border border-violet-500/40 transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Sending...' : 'Send Message'}</span>
          </button>
        </form>
      )}
    </div>
  );
}

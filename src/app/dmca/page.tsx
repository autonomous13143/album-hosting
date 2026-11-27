'use client';

import React, { useState } from 'react';
import {
  Scale,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  ArrowRight,
  Search,
  AlertTriangle,
  Clock,
  Send,
  MessageSquare,
} from 'lucide-react';

interface DmcaMessageItem {
  id: string;
  senderType: 'complainant' | 'staff';
  senderName: string;
  message: string;
  createdAt: string;
}

interface DmcaTicketData {
  id: string;
  token: string;
  fullName: string;
  email: string;
  status: 'pending' | 'completed' | 'rejected' | string;
  resolutionReason?: string | null;
  slaDeadline: string;
  createdAt: string;
  updatedAt: string;
  workDescription: string;
  targetUrls: string;
  originalWorkUrl?: string;
  targetAlbumId?: string;
  signature?: string;
}

export default function DmcaPage() {
  const [activeTab, setActiveTab] = useState<'submit' | 'track'>('submit');

  // Form states
  const [claimantName, setClaimantName] = useState('');
  const [claimantEmail, setClaimantEmail] = useState('');
  const [workDescription, setWorkDescription] = useState('');
  const [targetUrls, setTargetUrls] = useState('');
  const [verificationProof, setVerificationProof] = useState('');
  const [goodFaithCheck, setGoodFaithCheck] = useState(false);
  const [perjuryCheck, setPerjuryCheck] = useState(false);
  const [idAffirmationCheck, setIdAffirmationCheck] = useState(false);
  const [signature, setSignature] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submittedToken, setSubmittedToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Tracking states
  const [lookupToken, setLookupToken] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingTicket, setTrackingTicket] = useState<DmcaTicketData | null>(null);
  const [trackingMessages, setTrackingMessages] = useState<DmcaMessageItem[]>([]);
  const [trackingError, setTrackingError] = useState('');

  // Reply state
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replySuccess, setReplySuccess] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!idAffirmationCheck) {
      setErrorMsg(
        'You must confirm that you have provided or will furnish verifiable photo identification with legal name unredacted.'
      );
      return;
    }

    setSubmitting(true);

    try {
      const combinedDescription = verificationProof.trim()
        ? `${workDescription.trim()}\n\n[Claimant Photo ID / Proof URL: ${verificationProof.trim()}]`
        : workDescription.trim();

      const res = await fetch('/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimantName,
          claimantEmail,
          workDescription: combinedDescription,
          targetUrls,
          originalWorkUrl: verificationProof.trim() || undefined,
          goodFaithCheck,
          perjuryCheck,
          signature,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Submission failed.');
        return;
      }

      setSubmittedToken(data.token);
    } catch {
      setErrorMsg('Network error submitting takedown request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrack = async (e?: React.FormEvent, tokenToUse?: string) => {
    if (e) e.preventDefault();
    const token = (tokenToUse || lookupToken).trim();
    if (!token) return;

    setTrackingError('');
    setTrackingLoading(true);

    try {
      const res = await fetch(`/api/dmca?token=${encodeURIComponent(token)}`);
      const data = await res.json();
      if (!res.ok) {
        setTrackingError(data.error || 'Ticket not found.');
        setTrackingTicket(null);
        return;
      }

      setTrackingTicket(data.ticket);
      setTrackingMessages(data.messages || []);
    } catch {
      setTrackingError('Network error checking ticket.');
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingTicket || !replyText.trim()) return;

    setSendingReply(true);
    setReplySuccess('');
    setTrackingError('');

    try {
      const res = await fetch('/api/dmca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reply',
          token: trackingTicket.token,
          message: replyText.trim(),
          senderName: trackingTicket.fullName,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setTrackingError(data.error || 'Failed to send reply.');
        return;
      }

      setReplyText('');
      setReplySuccess('Your reply has been sent to our compliance team.');
      if (data.messages) {
        setTrackingMessages(data.messages);
      }
      // Re-fetch ticket to get updated timestamp / status
      handleTrack(undefined, trackingTicket.token);
    } catch {
      setTrackingError('Network error sending reply.');
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Header */}
      <div className="text-center space-y-3">
        <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-violet-500/10 border border-violet-500/30 text-violet-400 text-xs font-bold">
          <Scale className="w-3.5 h-3.5" />
          <span>DMCA Copyright & Takedown Desk</span>
        </div>
        <h1 className="text-3xl font-black text-white tracking-tight">
          DMCA Notice & Review Target
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-xl mx-auto">
          Album Hosting accepts copyright notices through this form and records an internal 24-hour review target. Submission does not guarantee a response or resolution by that time.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex justify-center">
        <div className="flex bg-zinc-900/90 p-1 rounded-lg border border-zinc-800">
          <button
            onClick={() => setActiveTab('submit')}
            className={`px-5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'submit'
                ? 'bg-violet-600 text-white border border-violet-500/40'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Submit Notice
          </button>
          <button
            onClick={() => setActiveTab('track')}
            className={`px-5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'track'
                ? 'bg-violet-600 text-white border border-violet-500/40'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Track by Token & Reply
          </button>
        </div>
      </div>

      {/* Anti-Fraud / Anti-Spam Statutory Warning (17 U.S.C. § 512(f)) */}
      <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-2 shadow-md">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="font-bold text-white text-xs uppercase tracking-wider">
            Notice Concerning Frivolous Filings & Bot Abuse (17 U.S.C. § 512(f))
          </h2>
        </div>
        <p className="text-[11px] leading-relaxed text-zinc-300">
          Under Section 512(f) of the DMCA, any person who knowingly materially misrepresents that online material or activity is infringing shall be liable for damages, including court costs and attorneys&apos; fees incurred by the alleged infringer or the service provider. Automated scraping bots, copyright extortion rings, and malicious notices designed to harass performers or censor competitors will be dismissed immediately and reported to legal authorities. Only genuine copyright owners or authorized legal agents with verifiable identification may file.
        </p>
      </div>

      {/* 10-Point DMCA Protocol & Safe Harbor Explainer */}
      <div className="p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 space-y-4 shadow-lg">
        <div className="flex items-center gap-2 pb-2 border-b border-zinc-800">
          <ShieldCheck className="w-5 h-5 text-violet-400 shrink-0" />
          <h2 className="text-sm sm:text-base font-bold text-white">
            DMCA Compliance Protocol & Safe Harbor Procedure (10 Rules & Guarantees)
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">1. Statutory Safe Harbor (17 U.S.C. § 512)</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Album Hosting acts as an automated hosting intermediary and interactive computer service. We promptly quarantine and restrict infringing works upon receipt of a compliant notification.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">2. Who May Submit a Claim</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Only authentic copyright owners or officially designated legal agents with verified power of attorney may submit a takedown request under federal copyright law.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">3. Mandatory Identity Verification (Anti-Fraud)</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              To eliminate automated spam scripts, malicious trolls, and extortion rings, all claimants must provide government-issued photo identification proof to corroborate their claim.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">4. Permitted Redactions (Privacy Protected)</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Claimants are encouraged to blur or redact sensitive details like driver&apos;s license numbers, SSN, and addresses. However, your <strong>Full Legal Name must remain unredacted</strong> to match the sworn signature.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">5. Zero ID Storage & Immediate Deletion Policy</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              For complete claimant safety and privacy, <strong>we do NOT store any identification documents or photo IDs</strong>. Verification media is reviewed strictly in temporary volatile memory to authenticate signatures and is <strong>immediately and permanently purged</strong>.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">6. Zero Tolerance for Spam Bots & Extortion</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Automated scraper bots, bulk automated submissions, and anonymous extortion threats are automatically dismissed by firewalls and logged for legal prosecution.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">7. 17 U.S.C. § 512(f) Perjury Liability</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Filing a fraudulent takedown claim exposes the submitter to severe civil liability, statutory damages, and attorney fees under federal law and 18 U.S.C. § 1001.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">8. Exact Infringing URLs Required</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Notices must pinpoint direct Album Hosting URLs (e.g. <code>https://albumhosting.com/albums/...</code>). Vague claims or general search queries cannot be actioned.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">9. Review Target</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              We aim to review notices promptly. This application records a 24-hour target but does not enforce or guarantee a review deadline.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
            <span className="font-bold text-violet-400 block">10. Interactive Token Tracking & Two-Way Replies</span>
            <p className="text-zinc-400 text-[11px] leading-relaxed">
              Track status in real time and converse directly with compliance officers. If additional proof or URLs are requested, you can reply directly using your token.
            </p>
          </div>
        </div>
      </div>

      {/* Submission Success State */}
      {submittedToken ? (
        <div className="p-8 rounded-xl bg-zinc-950 border border-zinc-800 text-center space-y-4 shadow-md">
          <div className="w-12 h-12 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/30">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-white">Notice Successfully Submitted</h2>
          <p className="text-xs text-zinc-300 max-w-md mx-auto">
            Your notice has been recorded. The review time shown is an internal target, not a guaranteed deadline.
          </p>
          <div className="p-4 rounded-lg bg-zinc-900 border border-zinc-800 max-w-md mx-auto">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold block">Your Case Tracking Token</span>
            <span className="text-lg font-mono font-black text-violet-400 tracking-wider select-all">
              {submittedToken}
            </span>
          </div>
          <button
            onClick={() => {
              setLookupToken(submittedToken);
              setActiveTab('track');
              handleTrack(undefined, submittedToken);
              setSubmittedToken(null);
            }}
            className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            Track & Open Two-Way Case Thread
          </button>
        </div>
      ) : activeTab === 'submit' ? (
        /* Statutory Submission Form */
        <form onSubmit={handleSubmit} className="p-6 sm:p-8 rounded-3xl bg-zinc-950 border border-zinc-800/90 space-y-6">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-pink-500/10 border border-pink-500/30 text-pink-300 text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-pink-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                Full Legal Name *
              </label>
              <input
                type="text"
                required
                value={claimantName}
                onChange={(e) => setClaimantName(e.target.value)}
                placeholder="Copyright holder or authorized agent"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                Contact Email *
              </label>
              <input
                type="email"
                required
                value={claimantEmail}
                onChange={(e) => setClaimantEmail(e.target.value)}
                placeholder="agent@company.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">
              Description of Copyrighted Work *
            </label>
            <textarea
              required
              rows={3}
              value={workDescription}
              onChange={(e) => setWorkDescription(e.target.value)}
              placeholder="Describe original work and ownership details..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">
              Infringing Material URLs on Album Hosting *
            </label>
            <textarea
              required
              rows={3}
              value={targetUrls}
              onChange={(e) => setTargetUrls(e.target.value)}
              placeholder="https://albumhosting.com/albums/..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
            />
          </div>

          {/* Mandatory Identity Verification Proof Box */}
          <div className="p-4 sm:p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-violet-400 shrink-0" />
              <h3 className="font-bold text-white text-xs">
                Mandatory Identity Verification (Anti-Fraud Protocol)
              </h3>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              To eliminate automated spam scripts and fraudulent claims, all takedown requests must provide photo identification proof. You <strong>may blur or redact</strong> sensitive details such as license numbers, residential addresses, and dates of birth, but your <strong>full legal name must remain unredacted and clearly legible</strong> to match your sworn digital signature.
            </p>
            <div>
              <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                Photo ID Verification Link or Storage URL *
              </label>
              <input
                type="text"
                required
                value={verificationProof}
                onChange={(e) => setVerificationProof(e.target.value)}
                placeholder="Secure cloud or image URL showing ID with visible legal name"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none font-mono"
              />
              <span className="text-[10px] text-zinc-400 mt-1.5 block">
                <strong>Zero Storage Guarantee:</strong> We do NOT store your ID. It is verified strictly in volatile memory and purged immediately.
              </span>
            </div>
          </div>

          {/* Statutory Statements & Affirmations */}
          <div className="space-y-3 p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800/80 text-xs text-zinc-300">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={goodFaithCheck}
                onChange={(e) => setGoodFaithCheck(e.target.checked)}
                className="mt-0.5 rounded border-zinc-700 text-violet-600 focus:ring-violet-500"
              />
              <span>
                I have a good faith belief that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={perjuryCheck}
                onChange={(e) => setPerjuryCheck(e.target.checked)}
                className="mt-0.5 rounded border-zinc-700 text-violet-600 focus:ring-violet-500"
              />
              <span>
                The information in this notification is accurate, and under penalty of perjury, I am the owner or authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={idAffirmationCheck}
                onChange={(e) => setIdAffirmationCheck(e.target.checked)}
                className="mt-0.5 rounded border-zinc-700 text-violet-600 focus:ring-violet-500"
              />
              <span>
                I confirm that I am a genuine copyright holder or attorney-in-fact, and I have provided photo identification with my legal name clearly visible (with optional redaction of non-essential identification numbers).
              </span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-300 mb-1.5">
              Electronic Signature (Type Full Legal Name) *
            </label>
            <input
              type="text"
              required
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              placeholder="/s/ Full Legal Name"
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:border-violet-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-6 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs border border-violet-500/40 transition-colors disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
          >
            {submitting ? (
              <span>Submitting Notice...</span>
            ) : (
              <>
                <span>Submit Official DMCA Notice</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      ) : (
        /* Status Tracking & Two-Way Communication Form */
        <div className="space-y-6">
          <form onSubmit={(e) => handleTrack(e)} className="p-6 sm:p-8 rounded-3xl bg-zinc-950 border border-zinc-800/90 space-y-4">
            <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <Search className="w-4 h-4 text-violet-500" />
              <span>Lookup DMCA Case & Two-Way Thread by Token</span>
            </h2>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={lookupToken}
                onChange={(e) => setLookupToken(e.target.value)}
                placeholder="DMCA-2026-XXXXXX"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-white focus:border-violet-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={trackingLoading}
                className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {trackingLoading ? 'Checking...' : 'Check Status'}
              </button>
            </div>
            {trackingError && (
              <p className="text-xs text-pink-400 font-semibold">{trackingError}</p>
            )}
          </form>

          {/* Ticket Details & Two-Way Communication Thread */}
          {trackingTicket && (
            <div className="p-6 sm:p-8 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-6">
              {/* Header Status Strip */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-800/80">
                <div>
                  <span className="text-[11px] font-mono text-zinc-500 uppercase block">Ticket Identifier</span>
                  <div className="flex items-center gap-2">
                    <span className="text-lg font-mono font-black text-white">{trackingTicket.token}</span>
                    <span className="text-xs text-zinc-400">({trackingTicket.fullName})</span>
                  </div>
                </div>

                <div>
                  <span className="text-[11px] font-mono text-zinc-500 uppercase block mb-1">Status</span>
                  <span
                    className={`inline-block px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wider ${
                      trackingTicket.status === 'completed' || trackingTicket.status === 'takedown_complete'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : trackingTicket.status === 'rejected'
                        ? 'bg-pink-500/20 text-pink-300 border border-pink-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {trackingTicket.status === 'completed' || trackingTicket.status === 'takedown_complete'
                      ? 'Completed (Takedown Enforced)'
                      : trackingTicket.status === 'rejected'
                      ? 'Rejected (Dismissed)'
                      : 'Pending (Action Required / Reviewing)'}
                  </span>
                </div>
              </div>

              {/* Resolution Reason Callout */}
              {trackingTicket.resolutionReason && (
                <div
                  className={`p-4 rounded-2xl border text-xs space-y-1 shadow-sm ${
                    trackingTicket.status === 'completed' || trackingTicket.status === 'takedown_complete'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                      : trackingTicket.status === 'rejected'
                      ? 'bg-pink-950/40 border-pink-500/40 text-pink-200'
                      : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                  }`}
                >
                  <strong className="block font-bold text-white uppercase tracking-wider text-[10px]">
                    Status Resolution & Reason:
                  </strong>
                  <p className="leading-relaxed">{trackingTicket.resolutionReason}</p>
                </div>
              )}

              {/* Timestamp & SLA */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
                  <span className="text-zinc-500 uppercase text-[10px] font-bold block">Filing Timestamp</span>
                  <span className="text-white font-medium">
                    {new Date(trackingTicket.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 space-y-1">
                  <span className="text-zinc-500 uppercase text-[10px] font-bold block flex items-center gap-1">
                    <Clock className="w-3 h-3 text-violet-400" />
                    <span>Internal review target</span>
                  </span>
                  <span className="text-violet-400 font-bold">
                    {new Date(trackingTicket.slaDeadline).toLocaleString()}
                  </span>
                </div>
              </div>

              {/* Infringing Targets & Work Description */}
              <div className="p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-2 text-xs">
                <span className="text-zinc-400 uppercase text-[10px] font-bold block">Target Material URLs</span>
                <p className="font-mono text-zinc-300 break-all bg-black/50 p-2.5 rounded-lg border border-zinc-800">
                  {trackingTicket.targetUrls}
                </p>
                <div className="pt-2">
                  <span className="text-zinc-400 uppercase text-[10px] font-bold block">Claim Description</span>
                  <p className="text-zinc-200 mt-1 leading-relaxed">{trackingTicket.workDescription}</p>
                </div>
              </div>

              {/* Two-Way Communication Stream */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-violet-400" />
                    <span>Two-Way Case Communication Thread ({trackingMessages.length})</span>
                  </h3>
                  <span className="text-[10px] text-zinc-400">All updates and staff inquiries appear here</span>
                </div>

                <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                  {trackingMessages.length === 0 ? (
                    <p className="text-xs text-zinc-500 italic">No messages recorded for this case yet.</p>
                  ) : (
                    trackingMessages.map((m) => {
                      const isStaff = m.senderType === 'staff';
                      return (
                        <div
                          key={m.id}
                          className={`p-4 rounded-2xl text-xs space-y-1.5 border transition-all ${
                            isStaff
                              ? 'bg-violet-950/20 border-violet-500/30'
                              : 'bg-zinc-900 border-zinc-800'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className={`font-bold ${isStaff ? 'text-violet-300' : 'text-white'}`}>
                                {m.senderName}
                              </span>
                              {isStaff && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-violet-500/30 text-violet-200 border border-violet-500/40">
                                  Legal Staff
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-zinc-500 font-mono">
                              {new Date(m.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-zinc-200 leading-relaxed whitespace-pre-wrap">{m.message}</p>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Reply Input for Claimant */}
                <form onSubmit={handleSendReply} className="pt-3 border-t border-zinc-800 space-y-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-white">
                      Reply to Legal Staff / Provide Missing Information
                    </label>
                    <p className="text-[11px] text-zinc-400">
                      Use this box to respond to staff requests, provide missing verification proof URLs, or clarify details.
                    </p>
                  </div>

                  <textarea
                    rows={3}
                    required
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Enter your message, additional proof links, or response to staff inquiries..."
                    className="w-full p-3 rounded-xl bg-zinc-900 border border-zinc-700 text-white placeholder:text-zinc-500 text-xs outline-none focus:border-violet-500"
                  />

                  {replySuccess && (
                    <p className="text-xs text-emerald-400 font-semibold">{replySuccess}</p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={sendingReply || !replyText.trim()}
                      className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-2 shadow-md shadow-violet-600/30"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{sendingReply ? 'Sending Reply...' : 'Send Reply to Staff'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import React from 'react';
import { ShieldCheck, FileText, Lock, Clock, AlertTriangle, Users, Scale, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';

export default function PrivacyPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-4">
      <div className="space-y-1.5 pb-4 border-b border-zinc-800">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/30 text-violet-400 text-[11px] font-bold">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Privacy Policy &amp; Platform Rules</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
          Privacy Policy &amp; Content Governance
        </h1>
        <p className="text-xs text-zinc-400 max-w-2xl">
          How Album Hosting handles uploaded media, metadata removal, copyright/DMCA takedowns, and abuse reports.
        </p>
      </div>

      {/* Compact Key Highlights */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <div className="flex items-center gap-2 text-violet-400">
            <Lock className="w-4 h-4 shrink-0" />
            <h3 className="text-xs font-bold text-white">Best-Effort Metadata Removal</h3>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Uploaded JPG, JPEG, PNG, WebP, AVIF images and MP4, MKV, MOV, WebM videos undergo best-effort metadata removal on upload. Complete removal is not guaranteed—strip sensitive info beforehand.
          </p>
        </div>

        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <div className="flex items-center gap-2 text-pink-400">
            <Clock className="w-4 h-4 shrink-0" />
            <h3 className="text-xs font-bold text-white">Timed Auto-Delete</h3>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Auto-delete albums expire after the chosen timer (up to 24h) and move to the recycle bin on schedule. Exact-second expiration is not guaranteed.
          </p>
        </div>

        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <div className="flex items-center gap-2 text-amber-400">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h3 className="text-xs font-bold text-white">Deepfakes &amp; Abuse Reporting</h3>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            AI deepfakes, non-consensual content, and copyright violations are not permitted. If spotted, please report them—we respond as soon as possible, delete offending media, and may issue bans.
          </p>
        </div>
      </div>

      {/* Policy Sections — minimal gaps */}
      <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
        <section className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Scale className="w-4 h-4 text-violet-400" />
            <span>1. Non-Ownership &amp; Third-Party Content Disclaimer</span>
          </h2>
          <p>
            <strong>Album Hosting does not own, create, or claim ownership over media hosted on this platform.</strong> Content appearing on the site is submitted by independent third-party uploaders or consists of material already publicly circulating on the internet.
          </p>
          <p className="text-zinc-400">
            We operate strictly as a technical hosting intermediary under 47 U.S.C. § 230 and 17 U.S.C. § 512 (DMCA) and do not proactively certify all user-submitted files.
          </p>
        </section>

        <section className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span>2. Deepfakes, Copyright, Non-Consensual &amp; Illegal Content</span>
          </h2>
          <p>
            We prohibit deepfakes/AI morphs, underage depictions, non-consensual intimate content, copyrighted material uploaded without authorization, and any illegal content. However, automated filtering is not guaranteed to catch everything before publication.
          </p>
          <p className="text-zinc-300">
            <strong>Please report violations immediately:</strong> If you find any copyright infringement, non-consensual material, deepfake, or illegal content, submit a report through our{' '}
            <Link href="/dmca" className="text-pink-400 underline hover:text-pink-300 font-semibold">DMCA Section</Link>{' '}
            or{' '}
            <Link href="/contact" className="text-pink-400 underline hover:text-pink-300 font-semibold">Contact Forms</Link>.
            We review reports and respond as soon as possible, permanently delete confirmed deepfakes, copyrighted, non-consensual, or illegal content, and may issue account or IP bans accordingly.
          </p>
        </section>

        <section className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            <span>3. Metadata Handling &amp; Uploader Responsibilities</span>
          </h2>
          <ul className="space-y-1 list-disc pl-4 text-zinc-300">
            <li><strong className="text-white">Supported Formats:</strong> Best-effort EXIF/container metadata stripping is applied to PNG, JPG, JPEG, WebP, AVIF images and MP4, MKV, MOV, WebM videos upon upload.</li>
            <li><strong className="text-white">No Absolute Guarantee:</strong> Edge-case containers, embedded frames, or external links may still retain metadata; strip sensitive data locally before uploading if privacy is critical.</li>
            <li><strong className="text-white">Age &amp; Consent:</strong> Uploaders must ensure all depicted subjects are consenting adults (18+). Anonymous uploads may enter moderation before appearing publicly.</li>
          </ul>
        </section>

        <section className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            <span>4. Fraudulent Claims &amp; Platform Abuse</span>
          </h2>
          <p>
            <strong>Fraudulent or bad-faith DMCA / takedown claims are strictly not tolerated.</strong> Submitting false ownership claims, fabricated evidence, or harassing takedown notices results in immediate claim rejection, potential platform bans, and possible statutory liability under 17 U.S.C. § 512(f).
          </p>
          <p className="text-zinc-400">
            Automated scraping, PIN brute-forcing, or abusive traffic is also prohibited and may result in rate limiting or IP blocks.
          </p>
        </section>

        <section className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Lock className="w-4 h-4 text-violet-400" />
            <span>5. DMCA Verification &amp; Data Retention</span>
          </h2>
          <p>
            To deter fraudulent takedowns, DMCA requests may require claimant identity verification matching the legal signature (sensitive ID numbers may be blurred). Submitted verification materials are used strictly for review and discarded after verification is completed—they are not archived for marketing or third-party sharing.
          </p>
          <p className="text-zinc-400">
            Moderation actions and abuse reports are logged in the application database for compliance auditing and repeat-offender enforcement.
          </p>
        </section>

        <section id="2257" className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
          <h2 className="text-sm font-bold text-violet-400 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>6. 18 U.S.C. § 2257 Record-Keeping Notice</span>
          </h2>
          <p>
            Album Hosting is not a primary producer of user-uploaded media under 18 U.S.C. § 2257 and 28 C.F.R. Part 75. Uploaders remain solely responsible for maintaining required age and identity records. For legal or compliance inquiries, reach us via the{' '}
            <Link href="/contact" className="text-violet-400 underline hover:text-violet-300">
              Contact Form
            </Link>{' '}
            or{' '}
            <Link href="/dmca" className="text-violet-400 underline hover:text-violet-300">
              DMCA Desk
            </Link>.
          </p>
        </section>
      </div>
    </div>
  );
}

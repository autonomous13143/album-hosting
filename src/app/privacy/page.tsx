import React from 'react';
import { ShieldCheck, FileText, Lock, Clock, AlertTriangle, Users, ShieldAlert, Scale, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';

export default function PrivacyPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-10">
      {/* Header */}
      <div className="text-center space-y-3 pb-6 border-b border-zinc-800">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-500/10 border border-violet-500/30 text-violet-400 text-xs font-bold">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Platform Governance & Legal Compliance</span>
        </div>
        <h1 className="text-3xl font-black text-white tracking-tight">
          Privacy Policy, Content Rules & Statutory Notices
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl mx-auto">
          Operational rules for uploaders, users, and moderators, including non-ownership hosting disclaimers and federal § 2257 / DMCA safe-harbor standards.
        </p>
      </div>

      {/* Highlights Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2 shadow-sm">
          <div className="w-8 h-8 rounded-lg bg-violet-500/10 border border-violet-500/30 flex items-center justify-center text-violet-400">
            <Lock className="w-4 h-4" />
          </div>
          <h3 className="text-sm font-bold text-white">Limited Image Metadata Removal</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            The app removes selected metadata from JPEG and PNG images. Other image formats and videos are stored without metadata removal. Do not upload files containing location or device information you need kept private.
          </p>
        </div>

        <div className="p-5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2 shadow-sm">
          <div className="w-8 h-8 rounded-lg bg-pink-500/10 border border-pink-500/30 flex items-center justify-center text-pink-400">
            <Clock className="w-4 h-4" />
          </div>
          <h3 className="text-sm font-bold text-white">24h Auto-Delete Shredder</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Expired albums are hidden after 24 hours. The app removes their database records and files the next time its cleanup path runs; this is not a guaranteed exact-time deletion service.
          </p>
        </div>

        <div className="p-5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2 shadow-sm">
          <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <h3 className="text-sm font-bold text-white">Anti-Deepfake Guarantee</h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Zero tolerance for AI morphs, deepfakes, or non-consensual imagery. Submissions are subject to pre-moderation quarantine and immediate bans.
          </p>
        </div>
      </div>

      {/* Main Legal Content */}
      <div className="space-y-8 text-xs text-zinc-300 leading-relaxed">
        {/* Section 1: Non-Ownership & Public Domain Hosting Disclaimer */}
        <section className="space-y-3 p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-md">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Scale className="w-4 h-4 text-violet-400" />
            <span>1. Content Hosting & Non-Ownership Disclaimer</span>
          </h2>
          <p className="leading-relaxed">
            <strong>Album Hosting does not own, produce, originate, or commercially license the media hosted on this website.</strong> All content hosted on Album Hosting represents material submitted by independent third-party users or reflects publicly circulating media already available and published across the internet.
          </p>
          <p className="leading-relaxed text-zinc-400">
            Album Hosting operates strictly as an automated interactive computer service provider and automated technical hosting intermediary pursuant to Section 230 of the Communications Decency Act (47 U.S.C. § 230) and Title II of the Digital Millennium Copyright Act (17 U.S.C. § 512). The operators of Album Hosting exercise no editorial creation over user-submitted material and maintain an expedited 24-hour statutory notice-and-takedown desk for rights holders.
          </p>
        </section>

        {/* Section 2: Rules for Uploaders & Content Creators */}
        <section className="space-y-3 p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-md">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            <span>2. Operational Rules for Uploaders & Creators</span>
          </h2>
          <ul className="space-y-2.5 list-disc pl-4 text-zinc-300">
            <li>
              <strong className="text-white">Strict 18+ Age of Majority Requirement:</strong> All individuals depicted in uploaded media must be at least 18 years of age. Uploaders certify they maintain primary record-keeping documentation in compliance with 18 U.S.C. § 2257.
            </li>
            <li>
              <strong className="text-white">Absolute Prohibition on Deepfakes & AI Morphs:</strong> Uploading synthetically generated, face-swapped, or AI-morphed adult content is strictly prohibited. Violators face immediate and permanent IP/account bans.
            </li>
            <li>
              <strong className="text-white">100% Consensual Media:</strong> Non-consensual intimate imagery (NCII), covert recordings, revenge material, or any depiction of minors is illegal under federal law. Any violation is immediately reported to the National Center for Missing and Exploited Children (NCMEC) and federal law enforcement.
            </li>
            <li>
              <strong className="text-white">Image Metadata:</strong> The app removes selected metadata from JPEG and PNG images only. Other supported images and videos may retain metadata, including location information. Remove sensitive metadata before uploading those formats.
            </li>
            <li>
              <strong className="text-white">Anonymous Guest Quotas:</strong> Guest uploads are capped at 500 MB per album, limited to 4-5 uploads per 24 hours, and undergo compulsory moderation quarantine before public discovery.
            </li>
          </ul>
        </section>

        {/* Section 3: Rules for General Users & Consumers */}
        <section className="space-y-3 p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-md">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            <span>3. Rules for General Users & Consumers</span>
          </h2>
          <ul className="space-y-2.5 list-disc pl-4 text-zinc-300">
            <li>
              <strong className="text-white">Age Confirmation:</strong> You must be at least 18 years old (or the legal age of majority in your jurisdiction) to browse, search, or view albums on Album Hosting.
            </li>
            <li>
              <strong className="text-white">Prohibition on Scrapers & Exploits:</strong> Automated scraping, bot harvesting, DDoS attacks, or attempting to bypass private album PIN protections is strictly forbidden and results in firewall blacklisting.
            </li>
            <li>
              <strong className="text-white">No Frivolous or Extortionist DMCA Filings:</strong> Weaponizing the copyright system or submitting bad-faith takedown notices against performers or competitors exposes the submitter to federal perjury liability and damages under 17 U.S.C. § 512(f).
            </li>
            <li>
              <strong className="text-white">Discreet Mode Available:</strong> Users browsing in sensitive environments may toggle Discreet Mode to blur album covers until individually hovered.
            </li>
          </ul>
        </section>

        {/* Section 4: Standard Operating Procedures (SOP) for Moderators */}
        <section className="space-y-3 p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-md">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-violet-400" />
            <span>4. Standard Operating Procedures (SOP) for Staff & Moderators</span>
          </h2>
          <ul className="space-y-2.5 list-disc pl-4 text-zinc-300">
            <li>
              <strong className="text-white">DMCA Review:</strong> The site may set an internal review target, but this application does not enforce a 24-hour handling deadline.
            </li>
            <li>
              <strong className="text-white">Mandatory Photo ID Cross-Verification:</strong> Prior to restricting or removing user content under a DMCA claim, moderators must verify that the claimant submitted legitimate government photo ID matching the legal signature.
            </li>
            <li>
              <strong className="text-white">Immediate Zero-Tolerance Purge:</strong> Any reported or discovered depiction of a minor or non-consensual imagery must be immediately destroyed from disks and logged for statutory law enforcement reporting.
            </li>
            <li>
              <strong className="text-white">Moderation Logs:</strong> Moderation actions are stored in the application database. No automatic 90-day deletion or cryptographic audit log is configured.
            </li>
            <li>
              <strong className="text-white">Strict Confidentiality:</strong> Staff members are strictly prohibited from sharing, leaking, or disclosing claimant verification documents, IP records, or private moderation chat logs to any external party.
            </li>
          </ul>
        </section>

        {/* Section 5: DMCA Claimant Identity Verification & Zero ID Storage Policy */}
        <section className="space-y-3 p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-md">
          <h2 className="text-base font-bold text-violet-400 flex items-center gap-2">
            <Lock className="w-4 h-4" />
            <span>5. DMCA Claimant Identity Verification & Zero ID Storage Guarantee</span>
          </h2>
          <p>
            To eliminate automated scraping bots, copyright extortion schemes, and bad-faith notices designed to harass creators, Album Hosting mandates photo identification verification for all DMCA takedown requests. Claimants are encouraged to redact or blur sensitive identification numbers and addresses, but must keep their legal name clearly visible to corroborate sworn digital signatures.
          </p>
          <p className="text-zinc-300">
            <strong>Immediate Deletion Policy (Zero Storage):</strong> We prioritize user and creator privacy above all else. <strong>We do NOT store any identification documents, passports, or ID cards after verification.</strong> Any verification proof or ID submitted is inspected solely in temporary volatile memory to confirm authentic ownership and is <strong>immediately and permanently deleted</strong> once verified. No identification media is ever saved to persistent disk, archived, indexed, or shared with third parties.
          </p>
        </section>

        {/* Section 6: 18 U.S.C. § 2257 Record-Keeping Compliance Notice */}
        <section id="2257" className="space-y-3 p-5 sm:p-6 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-md">
          <h2 className="text-base font-bold text-violet-400 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-violet-400" />
            <span>6. 18 U.S.C. § 2257 Record-Keeping Notice</span>
          </h2>
          <p>
            The operators of Album Hosting are not primary producers of the media content uploaded to or hosted on this website under 18 U.S.C. § 2257 and 28 C.F.R. Part 75. All content appearing on Album Hosting is uploaded and published by third-party users and independent content creators. Content creators are required to maintain age and identity verification records for all participants appearing in adult media pursuant to federal law.
          </p>
          <p className="text-zinc-400">
            For statutory record-keeper inquiries, please contact our legal desk via the{' '}
            <Link href="/contact" className="text-violet-400 underline hover:text-violet-300">
              Compliance Contact Desk
            </Link>.
          </p>
        </section>
      </div>
    </div>
  );
}

import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import Navbar from '@/components/Navbar';
import LegalFooter from '@/components/LegalFooter';
import AgeGateModal from '@/components/AgeGateModal';
import AnnouncementBanner from '@/components/AnnouncementBanner';
import CaptureGuard from '@/components/CaptureGuard';

import { getConfiguredSiteUrl } from '@/lib/seo';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

const configuredSiteUrl = getConfiguredSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(configuredSiteUrl || 'http://localhost:3000'),
  title: {
    default: 'Album Hosting: Media Publishing & Discovery',
    template: '%s | Album Hosting',
  },
  description: 'Media publishing and discovery with album management, photo galleries, and video reels.',
  icons: {
    icon: '/logo.jpg',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-video-preview': -1,
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    siteName: 'Album Hosting',
    title: 'Album Hosting: Media Publishing & Discovery',
    description: 'Media publishing and discovery with album management, photo galleries, and video reels.',
    images: [{ url: '/logo.jpg', alt: 'Album Hosting' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['/logo.jpg'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased dark beta-glass`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const theme = localStorage.getItem('theme');
                document.documentElement.classList.remove('dark', 'light', 'midnight', 'velvet');
                if (theme === 'light' || theme === 'midnight') {
                  document.documentElement.classList.add(theme);
                } else {
                  document.documentElement.classList.add('dark');
                }
                if (localStorage.getItem('beta-glass') === 'off') {
                  document.documentElement.classList.remove('beta-glass');
                } else {
                  document.documentElement.classList.add('beta-glass');
                }
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col bg-[#08090d] text-zinc-100 font-sans selection:bg-violet-500/30 selection:text-violet-200">
        <AgeGateModal />
        <CaptureGuard />
        <Navbar />
        <AnnouncementBanner />
        <main className="flex-1">{children}</main>
        <LegalFooter />
      </body>
    </html>
  );
}

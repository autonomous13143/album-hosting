import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import Navbar from '@/components/Navbar';
import LegalFooter from '@/components/LegalFooter';
import AgeGateModal from '@/components/AgeGateModal';
import AnnouncementBanner from '@/components/AnnouncementBanner';
import CaptureGuard from '@/components/CaptureGuard';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'Album Hosting: Media Publishing & Discovery',
  description: 'Adult media publishing and discovery with album management and moderation tools.',
  icons: {
    icon: '/logo.jpg',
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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased dark`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const theme = localStorage.getItem('theme');
                document.documentElement.classList.remove('dark', 'light', 'midnight', 'velvet');
                if (theme === 'light' || theme === 'midnight' || theme === 'velvet') {
                  document.documentElement.classList.add(theme);
                } else {
                  document.documentElement.classList.add('dark');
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

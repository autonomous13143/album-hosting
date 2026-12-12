import type { Metadata } from 'next';
import AlbumsExplorerClient from '@/components/AlbumsExplorerClient';
import { getDiscoveryBootstrapData } from '@/lib/album-server';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Browse Albums & Videos',
  description: 'Explore recently uploaded photo albums, image galleries, and video collections.',
  alternates: {
    canonical: '/albums',
  },
};

export default async function AlbumsPage() {
  const bootstrap = await getDiscoveryBootstrapData().catch(() => ({
    top24h: [],
    topWeek: [],
    newAlbums: [],
    totalPages: 1,
  }));
  return (
    <AlbumsExplorerClient
      initialTop24h={bootstrap.top24h}
      initialTopWeek={bootstrap.topWeek}
      initialNewAlbums={bootstrap.newAlbums}
      initialTotalPages={bootstrap.totalPages}
    />
  );
}

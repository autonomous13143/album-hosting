import NotFoundWithFreshAlbums from '@/components/NotFoundWithFreshAlbums';
import { getPublicAlbumsForDiscovery } from '@/lib/album-server';

export const dynamic = 'force-dynamic';

export default async function NotFound() {
  const freshAlbums = await getPublicAlbumsForDiscovery(12, 'new').catch(() => []);
  return <NotFoundWithFreshAlbums reason="not_found" freshAlbums={freshAlbums} />;
}

import { describe, it, expect } from 'vitest';
import { parseExternalMediaInput, parseBulkExternalMediaInput, isDisallowedHostname } from './external-media';
import { getSiteSettings, updateSiteSettings } from './site-settings';

describe('External Media & Embed Parser', () => {
  it('normalizes Eporner watch pages, embed URLs, and raw iframes', () => {
    const watch = parseExternalMediaInput('https://www.eporner.com/video-AbCd1234/sample-clip-title/');
    expect(watch?.sourceType).toBe('embed');
    expect(watch?.mediaType).toBe('video');
    expect(watch?.url).toBe('https://www.eporner.com/embed/AbCd1234/');
    expect(watch?.host).toBe('eporner.com');

    const iframe = parseExternalMediaInput(
      '<iframe src="https://www.eporner.com/embed/XyZ987/" frameborder="0" allowfullscreen></iframe>'
    );
    expect(iframe?.sourceType).toBe('embed');
    expect(iframe?.url).toBe('https://www.eporner.com/embed/XyZ987/');
  });

  it('normalizes other allowlisted tube and streaming embed hosts', () => {
    expect(parseExternalMediaInput('https://www.xvideos.com/video.k12345ab/demo')?.url).toBe(
      'https://www.xvideos.com/embedframe/k12345ab'
    );
    expect(parseExternalMediaInput('https://xhamster.com/videos/sample-clip-xh991122')?.url).toBe(
      'https://xhamster.com/embed/xh991122'
    );
    expect(parseExternalMediaInput('https://spankbang.com/abcde/video/sample')?.url).toBe(
      'https://spankbang.com/abcde/embed/'
    );
    expect(parseExternalMediaInput('https://www.pornhub.com/view_video.php?viewkey=ph123456')?.url).toBe(
      'https://www.pornhub.com/embed/ph123456'
    );
    expect(parseExternalMediaInput('https://luluvdo.com/e/vid001')?.sourceType).toBe('embed');
  });

  it('accepts external image hosts and direct https image URLs', () => {
    const ibb = parseExternalMediaInput('https://i.ibb.co/abc123/cover.jpg');
    expect(ibb?.sourceType).toBe('external_image');
    expect(ibb?.mediaType).toBe('image');

    const postimg = parseExternalMediaInput('https://postimg.cc/xyz789');
    expect(postimg?.sourceType).toBe('external_image');
    expect(postimg?.host).toBe('postimg.cc');
  });

  it('rejects non-https, private networks, and untrusted iframe hosts', () => {
    expect(parseExternalMediaInput('http://www.eporner.com/embed/123/')).toBeNull();
    expect(parseExternalMediaInput('javascript:alert(1)')).toBeNull();
    expect(parseExternalMediaInput('https://127.0.0.1/embed/123')).toBeNull();
    expect(parseExternalMediaInput('https://evil-phishing-site.xyz/embed/123', 'embed')).toBeNull();
    expect(parseExternalMediaInput('https://pixhost.to/manage/muo-kFPb4_lBpnvQ0WtjGlQ3u43FHtkxPvDctLMQ8f8')).toBeNull();
    expect(isDisallowedHostname('localhost')).toBe(true);
    expect(isDisallowedHostname('192.168.1.1')).toBe(true);
  });

  it('parses bulk multi-line external images and Eporner links together', () => {
    const bulkInput = `
      https://i.postimg.cc/mDWQRWZ4/IMG-20261124-104957-022.jpg
      https://i.postimg.cc/ydCFBC6B/IMG-20261124-104957-039.jpg
      https://i.postimg.cc/XJ6w36NV/IMG-20261124-104957-614.jpg
      https://www.eporner.com/video-924HnEksoLw/sample-video-title/
      not-a-valid-url
    `;
    const res = parseBulkExternalMediaInput(bulkInput);
    expect(res.items.length).toBe(4);
    expect(res.invalidEntries).toEqual(['not-a-valid-url']);
    expect(res.items[0].sourceType).toBe('external_image');
    expect(res.items[3].sourceType).toBe('embed');
    expect(res.items[3].url).toBe('https://www.eporner.com/embed/924HnEksoLw/');
    expect(res.items[3].epornerVideoId).toBe('924HnEksoLw');
  });
});

describe('Site Settings: blockPublicUploads & showAds toggles', () => {
  it('persists and toggles blockPublicUploads and showAds safely', async () => {
    const initial = await getSiteSettings();
    const enabled = await updateSiteSettings({ blockPublicUploads: true, showAds: true });
    expect(enabled.blockPublicUploads).toBe(true);
    expect(enabled.showAds).toBe(true);

    const disabled = await updateSiteSettings({ blockPublicUploads: false, showAds: false });
    expect(disabled.blockPublicUploads).toBe(false);
    expect(disabled.showAds).toBe(false);

    // Restore original settings
    await updateSiteSettings({
      blockPublicUploads: initial.blockPublicUploads,
      showAds: initial.showAds,
    });
  });
});

import { describe, it, expect } from 'vitest';
import {
  validateFile,
  saveUploadedFile,
  deleteUploadedFile,
  generateAlbumFormattedName,
  generateClaimToken,
  MAX_IMAGE_SIZE,
  MAX_VIDEO_SIZE,
  MAX_ANONYMOUS_UPLOADS_PER_DAY,
  MAX_ANONYMOUS_ALBUM_SIZE,
  UPLOAD_DIR,
} from './storage';

describe('Storage & File Validation with Strict Limits', () => {
  it('enforces 5MB image and 200MB video caps', () => {
    expect(MAX_IMAGE_SIZE).toBe(5 * 1024 * 1024);
    expect(MAX_VIDEO_SIZE).toBe(200 * 1024 * 1024);

    expect(validateFile('image/jpeg', 2 * 1024 * 1024).valid).toBe(true);
    expect(validateFile('image/jpeg', MAX_IMAGE_SIZE + 1).valid).toBe(false);

    expect(validateFile('video/mp4', 150 * 1024 * 1024).valid).toBe(true);
    expect(validateFile('video/mp4', MAX_VIDEO_SIZE + 1).valid).toBe(false);
  });

  it('enforces anonymous guest quota and 500MB album limit', () => {
    expect(MAX_ANONYMOUS_UPLOADS_PER_DAY).toBe(5);
    expect(MAX_ANONYMOUS_ALBUM_SIZE).toBe(500 * 1024 * 1024);

    const claimToken = generateClaimToken();
    expect(claimToken).toMatch(/^CLAIM-\d{4}-[A-F0-9]{32}$/);
  });

  it('generates sequential album-based formatted names', () => {
    const formatted = generateAlbumFormattedName('Summer Vacation 2026', 1, '.jpg');
    expect(formatted).toBe('summer-vacation-2026_01.jpg');

    const formatted2 = generateAlbumFormattedName('Trip & Travel!', 12, '.mp4');
    expect(formatted2).toBe('trip-travel_12.mp4');
  });

  it('saves file with album title and index', async () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const blob = new Blob([pngHeader, Buffer.from('sample-img-bytes')], { type: 'image/png' });
    const file = new File([blob], 'raw_camera_shot.png', { type: 'image/png' });

    const result = await saveUploadedFile(file, 'Tokyo Drift', 3);
    expect(result.formattedName).toBe('tokyo-drift_03.png');
    expect(result.filePath).toContain('tokyo-drift_03_');
    expect(result.exifStripped).toBe(true);

    const deleted = await deleteUploadedFile(result.filePath);
    expect(deleted).toBe(true);
  });

  it('rejects files whose content does not match the declared type', async () => {
    const fakePng = new File(['<script>alert(1)</script>'], 'evil.png', { type: 'image/png' });
    await expect(saveUploadedFile(fakePng)).rejects.toThrow(/not a recognised/);

    const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const jpegAsVideo = new File([jpegHeader], 'x.mp4', { type: 'video/mp4' });
    await expect(saveUploadedFile(jpegAsVideo)).rejects.toThrow(/does not match/);
  });

  it('ignores client filename extension and uses the verified type', async () => {
    const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const file = new File([jpegHeader], 'sneaky.html', { type: 'image/jpeg' });
    const result = await saveUploadedFile(file);
    expect(result.filePath.endsWith('.jpg')).toBe(true);
    await deleteUploadedFile(result.filePath);
  });

  it('strips EXIF APP1 metadata segment from JPEG in-memory', async () => {
    // Construct minimal valid JPEG with APP1 (EXIF) segment and SOS
    // SOI: FF D8
    // APP1: FF E1 (length = 0x000A) + 8 bytes payload (e.g. "Exif\0\0GPS")
    // DQT: FF DB (length = 0x0005) + 3 bytes table
    // EOI: FF D9
    const exifPayload = Buffer.from('Exif\0\0GPSDATA', 'ascii');
    const app1Length = 2 + exifPayload.length;
    const app1 = Buffer.concat([
      Buffer.from([0xFF, 0xE1, (app1Length >> 8) & 0xFF, app1Length & 0xFF]),
      exifPayload,
    ]);

    const dqtPayload = Buffer.from([0x01, 0x02, 0x03]);
    const dqtLength = 2 + dqtPayload.length;
    const dqt = Buffer.concat([
      Buffer.from([0xFF, 0xDB, (dqtLength >> 8) & 0xFF, dqtLength & 0xFF]),
      dqtPayload,
    ]);

    const mockJpeg = Buffer.concat([
      Buffer.from([0xFF, 0xD8]), // SOI
      app1,                      // APP1 (Exif)
      dqt,                       // DQT (Quantization table)
      Buffer.from([0xFF, 0xD9]), // EOI
    ]);

    // Verify APP1 exists before stripping
    expect(mockJpeg.includes(Buffer.from([0xFF, 0xE1]))).toBe(true);
    expect(mockJpeg.toString('ascii')).toContain('GPSDATA');

    // Run stripper
    const file = new File([mockJpeg], 'test_camera.jpg', { type: 'image/jpeg' });
    const result = await saveUploadedFile(file, 'Desert Run', 1);

    expect(result.exifStripped).toBe(true);
    // Read the saved file back from disk to verify it actually stripped before writing
    const fs = await import('fs');
    const path = await import('path');
    const diskPath = path.join(UPLOAD_DIR, path.basename(result.filePath));
    const savedBytes = await fs.promises.readFile(diskPath);

    expect(savedBytes.includes(Buffer.from([0xFF, 0xE1]))).toBe(false);
    expect(savedBytes.toString('ascii')).not.toContain('GPSDATA');
    // Ensure DQT is preserved
    expect(savedBytes.includes(Buffer.from([0xFF, 0xDB]))).toBe(true);

    await deleteUploadedFile(result.filePath);
  });

  it('strips metadata chunks (tEXt, eXIf) from PNG in-memory', async () => {
    const pngSig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    // Minimal IHDR chunk: length 13, 'IHDR', 13 zero bytes, 4-byte CRC
    const ihdr = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x0D]),
      Buffer.from('IHDR', 'ascii'),
      Buffer.alloc(13),
      Buffer.from([0x12, 0x34, 0x56, 0x78]),
    ]);
    // tEXt chunk: length 12, 'tEXt', payload "Author\0Hacker", CRC
    const textData = Buffer.from('Author\0Hacker', 'ascii');
    const textChunk = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, textData.length]),
      Buffer.from('tEXt', 'ascii'),
      textData,
      Buffer.from([0xAA, 0xBB, 0xCC, 0xDD]),
    ]);
    // IEND chunk: length 0, 'IEND', CRC
    const iend = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x00]),
      Buffer.from('IEND', 'ascii'),
      Buffer.from([0xAE, 0x42, 0x60, 0x82]),
    ]);

    const mockPng = Buffer.concat([pngSig, ihdr, textChunk, iend]);
    expect(mockPng.toString('ascii')).toContain('Author\0Hacker');

    const file = new File([mockPng], 'device_capture.png', { type: 'image/png' });
    const result = await saveUploadedFile(file, 'Tokyo Night', 2);
    expect(result.exifStripped).toBe(true);

    const fs = await import('fs');
    const path = await import('path');
    const diskPath = path.join(UPLOAD_DIR, path.basename(result.filePath));
    const savedBytes = await fs.promises.readFile(diskPath);

    expect(savedBytes.toString('ascii')).not.toContain('Author\0Hacker');
    expect(savedBytes.toString('ascii')).not.toContain('tEXt');
    expect(savedBytes.toString('ascii')).toContain('IHDR');
    expect(savedBytes.toString('ascii')).toContain('IEND');

    await deleteUploadedFile(result.filePath);
  });
});



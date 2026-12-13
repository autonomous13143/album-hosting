import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';

export const ALLOWED_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
];

export const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
];

// Strict size limits as specified by user: 5 MB for images, 200 MB for videos
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_SIZE = 200 * 1024 * 1024; // 200 MB

// Anonymous guest quota and album limits:
export const MAX_ANONYMOUS_UPLOADS_PER_DAY = 5; // 4 to 5 uploads per 24 hours
export const MAX_ANONYMOUS_ALBUM_SIZE = 500 * 1024 * 1024; // 500 MB max for anonymous album

/**
 * Generates an anonymous upload claim token allowing a guest user
 * to claim their uploaded albums if they later decide to register.
 * Format: CLAIM-2026-X8K9M2
 */
export function generateClaimToken(): string {
  const year = new Date().getFullYear();
  const code = crypto.randomBytes(16).toString('hex').toUpperCase();
  return `CLAIM-${year}-${code}`;
}

export interface SavedFileResult {
  filePath: string;
  posterPath: string | null;
  originalName: string;
  formattedName: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  mediaType: 'image' | 'video';
  exifStripped: boolean;
}

const MAX_CONCURRENT_FFMPEG = 2;
let activeFfmpegCount = 0;
const ffmpegWaitQueue: Array<() => void> = [];

function acquireFfmpegSlot(): Promise<void> {
  if (activeFfmpegCount < MAX_CONCURRENT_FFMPEG) {
    activeFfmpegCount++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    ffmpegWaitQueue.push(() => {
      activeFfmpegCount++;
      resolve();
    });
  });
}

function releaseFfmpegSlot(): void {
  activeFfmpegCount = Math.max(0, activeFfmpegCount - 1);
  const next = ffmpegWaitQueue.shift();
  if (next) next();
}

async function createCoverFrame(inputPath: string, outputPath: string, mediaType: 'image' | 'video'): Promise<boolean> {
  await acquireFfmpegSlot();
  try {
    return await new Promise((resolve) => {
      const ffmpeg = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        ...(mediaType === 'video' ? ['-ss', '1'] : []),
        '-i', inputPath,
        '-frames:v', '1',
        '-vf', 'scale=640:853:force_original_aspect_ratio=increase,crop=640:853',
        '-q:v', '4', '-map_metadata', '-1', outputPath,
      ], { stdio: 'ignore' });
      const timer = setTimeout(() => ffmpeg.kill(), 15_000);
      ffmpeg.once('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
      ffmpeg.once('close', async (code) => {
        clearTimeout(timer);
        if (code === 0) return resolve(true);
        await fs.promises.unlink(outputPath).catch(() => {});
        resolve(false);
      });
    });
  } finally {
    releaseFfmpegSlot();
  }
}

// Stored outside /public so files are never served statically; they are served by src/app/uploads/[file]/route.ts.
// Set UPLOAD_DIR to an absolute path on a persistent volume in production.
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');

export function ensureUploadDirExists() {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
}

/**
 * Strips EXIF (APP1), IPTC (APP13), and Comment (COM) segments from a JPEG Buffer in-memory.
 */
export function stripJpegExif(buffer: Buffer): Buffer {
  if (buffer.length < 4 || buffer[0] !== 0xFF || buffer[1] !== 0xD8) {
    return buffer; // Not a valid JPEG SOI
  }

  const chunks: Buffer[] = [Buffer.from([0xFF, 0xD8])];
  let offset = 2;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xFF) {
      chunks.push(buffer.subarray(offset));
      break;
    }

    while (offset < buffer.length && buffer[offset] === 0xFF) {
      offset++;
    }

    if (offset >= buffer.length) break;

    const marker = buffer[offset++];

    if (marker === 0xD9) { // EOI
      chunks.push(Buffer.from([0xFF, 0xD9]));
      break;
    }

    if (marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
      chunks.push(Buffer.from([0xFF, marker]));
      continue;
    }

    if (offset + 2 > buffer.length) {
      break;
    }

    const length = buffer.readUInt16BE(offset);
    if (length < 2) {
      // Malformed/crafted length: stop processing rather than appending unstripped tail
      break;
    }
    const segmentEnd = offset + length;
    if (segmentEnd > buffer.length) {
      chunks.push(buffer.subarray(offset - 2));
      break;
    }

    // Drop APP1 (0xE1: Exif/XMP), APP13 (0xED: Photoshop IPTC), COM (0xFE: Comments)
    const isExifOrMeta = marker === 0xE1 || marker === 0xED || marker === 0xFE;

    if (!isExifOrMeta) {
      chunks.push(Buffer.from([0xFF, marker]));
      chunks.push(buffer.subarray(offset, segmentEnd));
    }

    offset = segmentEnd;

    // 0xDA = Start of Scan (SOS): image data follows
    if (marker === 0xDA) {
      chunks.push(buffer.subarray(offset));
      break;
    }
  }

  return Buffer.concat(chunks);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const STRIP_PNG_CHUNKS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

/**
 * Strips eXIf, tEXt, zTXt, iTXt, and tIME metadata chunks from a PNG Buffer in-memory.
 */
export function stripPngExif(buffer: Buffer): Buffer {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return buffer; // Not a PNG
  }

  const chunks: Buffer[] = [PNG_SIGNATURE];
  let offset = 8;

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const chunkType = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const totalChunkLength = 12 + length;

    if (offset + totalChunkLength > buffer.length) {
      chunks.push(buffer.subarray(offset));
      break;
    }

    if (!STRIP_PNG_CHUNKS.has(chunkType)) {
      chunks.push(buffer.subarray(offset, offset + totalChunkLength));
    }

    offset += totalChunkLength;

    if (chunkType === 'IEND') {
      break;
    }
  }

  return Buffer.concat(chunks);
}

/**
 * Universal in-memory EXIF metadata stripper for supported image types.
 */
export function stripExif(buffer: Buffer, mimeType: string): { buffer: Buffer; stripped: boolean } {
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return { buffer: stripJpegExif(buffer), stripped: true };
  }
  if (mimeType === 'image/png') {
    return { buffer: stripPngExif(buffer), stripped: true };
  }
  return { buffer, stripped: false };
}

export function validateFile(mimeType: string, size: number): { valid: boolean; mediaType?: 'image' | 'video'; error?: string } {
  const isImage = ALLOWED_IMAGE_TYPES.includes(mimeType);
  const isVideo = ALLOWED_VIDEO_TYPES.includes(mimeType);

  if (!isImage && !isVideo) {
    return {
      valid: false,
      error: `Unsupported file type: ${mimeType}. Allowed formats: JPG, PNG, WEBP, GIF, AVIF (Photos) and MP4, WEBM, MOV, MKV (Videos).`,
    };
  }

  if (isImage && size > MAX_IMAGE_SIZE) {
    return { valid: false, error: `Image exceeds maximum allowed size of ${MAX_IMAGE_SIZE / 1024 / 1024}MB.` };
  }

  if (isVideo && size > MAX_VIDEO_SIZE) {
    return { valid: false, error: `Video exceeds maximum allowed size of ${MAX_VIDEO_SIZE / 1024 / 1024}MB.` };
  }

  return {
    valid: true,
    mediaType: isImage ? 'image' : 'video',
  };
}

/**
 * Generates an automatic sequential filename based on album title and item index.
 * Example: "Neon City", index 1 -> "neon-city_01"
 */
export function generateAlbumFormattedName(albumTitle: string, index: number, ext: string): string {
  const cleanSlug = albumTitle
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'album';
  const paddedIndex = String(index).padStart(2, '0');
  return `${cleanSlug}_${paddedIndex}${ext}`;
}

/**
 * Detects the real media type from file signature bytes. Returns null if unrecognised.
 */
export function sniffMime(head: Buffer): string | null {
  const b = head;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (b.length >= 6 && b.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    // EBML container: WebM or Matroska
    return b.includes(Buffer.from('webm', 'ascii')) ? 'video/webm' : 'video/x-matroska';
  }
  if (b.length >= 12 && b.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = b.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4'; // isom, mp41, mp42, M4V, etc.
  }
  return null;
}

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
};

export async function saveUploadedStream(
  stream: ReadableStream<Uint8Array>,
  originalName: string,
  declaredMime: string,
  declaredSize: number,
  albumTitle?: string,
  index?: number
): Promise<SavedFileResult> {
  originalName = path.basename(originalName).slice(0, 255) || 'upload';
  const validation = validateFile(declaredMime, declaredSize);
  if (!validation.valid || !validation.mediaType) {
    throw new Error(validation.error || 'Invalid file');
  }

  const source = Readable.fromWeb(stream as import('stream/web').ReadableStream);
  const iterator = source[Symbol.asyncIterator]();
  const prefixChunks: Buffer[] = [];
  let prefixSize = 0;
  while (prefixSize < 64) {
    const next = await iterator.next();
    if (next.done) break;
    const chunk = Buffer.from(next.value);
    prefixChunks.push(chunk);
    prefixSize += chunk.length;
  }
  const prefix = Buffer.concat(prefixChunks);

  async function* withPrefix() {
    if (prefix.length > 0) yield prefix;
    while (true) {
      const next = await iterator.next();
      if (next.done) return;
      yield Buffer.from(next.value);
    }
  }

  // Trust the bytes, not the client: sniff the real type from the first bytes.
  const realMime = sniffMime(prefix.subarray(0, 64));
  if (!realMime) {
    throw new Error('File content is not a recognised image or video format.');
  }
  const realValidation = validateFile(realMime, declaredSize);
  if (!realValidation.valid || !realValidation.mediaType) {
    throw new Error(realValidation.error || 'Invalid file');
  }
  if (realValidation.mediaType !== validation.mediaType) {
    throw new Error('File content does not match its declared type.');
  }
  const mediaType = realValidation.mediaType;

  ensureUploadDirExists();

  // Extension comes from the verified type, never from the client-supplied filename.
  const ext = EXT_BY_MIME[realMime];
  const shortHash = crypto.randomBytes(3).toString('hex');

  let formattedName = originalName;
  let uniqueDiskFilename: string;

  if (albumTitle && index !== undefined) {
    const baseFormatted = generateAlbumFormattedName(albumTitle, index, ext);
    formattedName = baseFormatted;
    const nameWithoutExt = path.basename(baseFormatted, ext);
    uniqueDiskFilename = `${nameWithoutExt}_${shortHash}${ext}`;
  } else {
    uniqueDiskFilename = `${crypto.randomUUID()}${ext}`;
  }

  const targetDiskPath = path.join(UPLOAD_DIR, uniqueDiskFilename);
  let exifStripped = false;
  let fileSize = 0;
  let fileHash = '';

  if (mediaType === 'image') {
    // Images are capped at 5 MB: buffer them so EXIF can be stripped before touching disk.
    const imageChunks: Buffer[] = [];
    for await (const chunk of withPrefix()) {
      fileSize += chunk.length;
      if (fileSize > MAX_IMAGE_SIZE) throw new Error('Image exceeds maximum allowed size of 5MB.');
      imageChunks.push(chunk);
    }
    if (fileSize !== declaredSize) throw new Error('Upload size did not match the declared file size.');
    const buffer = Buffer.concat(imageChunks);
    const stripResult = stripExif(buffer, realMime);
    exifStripped = stripResult.stripped;
    fileSize = stripResult.buffer.length;
    fileHash = crypto.createHash('sha256').update(stripResult.buffer).digest('hex');
    try {
      await fs.promises.writeFile(targetDiskPath, stripResult.buffer);
    } catch (err) {
      await fs.promises.unlink(targetDiskPath).catch(() => {});
      throw err;
    }
  } else {
    // Videos can be up to 200 MB: stream to disk, never hold the whole file in memory.
    const hasher = crypto.createHash('sha256');
    try {
      const limiter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          fileSize += chunk.length;
          if (fileSize > MAX_VIDEO_SIZE) callback(new Error('Video exceeds maximum allowed size of 200MB.'));
          else {
            hasher.update(chunk);
            callback(null, chunk);
          }
        },
      });
      await pipeline(Readable.from(withPrefix()), limiter, fs.createWriteStream(targetDiskPath));
      if (fileSize !== declaredSize) throw new Error('Upload size did not match the declared file size.');
      fileHash = hasher.digest('hex');
    } catch (err) {
      await fs.promises.unlink(targetDiskPath).catch(() => {});
      throw err;
    }
  }

  const posterFilename = `${path.basename(uniqueDiskFilename, ext)}_thumb.jpg`;
  const posterDiskPath = path.join(UPLOAD_DIR, posterFilename);
  const posterPath = await createCoverFrame(targetDiskPath, posterDiskPath, mediaType)
    ? `/uploads/${posterFilename}`
    : null;

  return {
    filePath: `/uploads/${uniqueDiskFilename}`,
    posterPath,
    originalName,
    formattedName,
    mimeType: realMime,
    fileSize,
    fileHash,
    mediaType,
    exifStripped,
  };
}

export async function saveUploadedFile(
  file: File,
  albumTitle?: string,
  index?: number
): Promise<SavedFileResult> {
  return saveUploadedStream(file.stream(), file.name, file.type, file.size, albumTitle, index);
}

export async function saveThumbnailFromBuffer(
  buffer: Buffer,
  baseName = 'external'
): Promise<string | null> {
  if (!buffer || buffer.length === 0 || buffer.length > MAX_IMAGE_SIZE) return null;
  const realMime = sniffMime(buffer);
  if (!realMime || !ALLOWED_IMAGE_TYPES.includes(realMime)) return null;

  ensureUploadDirExists();
  const ext = EXT_BY_MIME[realMime] || '.jpg';
  const safeBase = baseName.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 40) || 'external';
  const uniqueId = `${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
  const rawFilename = `${uniqueId}_${safeBase}${ext}`;
  const rawDiskPath = path.join(UPLOAD_DIR, rawFilename);
  const thumbFilename = `${uniqueId}_${safeBase}_thumb.jpg`;
  const thumbDiskPath = path.join(UPLOAD_DIR, thumbFilename);

  const { buffer: cleanBuffer } = stripExif(buffer, realMime);
  await fs.promises.writeFile(rawDiskPath, cleanBuffer);

  const converted = await createCoverFrame(rawDiskPath, thumbDiskPath, 'image');
  if (converted) {
    await fs.promises.unlink(rawDiskPath).catch(() => {});
    return `/uploads/${thumbFilename}`;
  }

  return `/uploads/${rawFilename}`;
}

export async function deleteUploadedFile(publicPath: string): Promise<boolean> {
  try {
    if (!publicPath || publicPath.startsWith('http://') || publicPath.startsWith('https://')) {
      return false;
    }
    const filename = path.basename(publicPath);
    const targetDiskPath = path.join(UPLOAD_DIR, filename);
    if (fs.existsSync(targetDiskPath)) {
      await fs.promises.unlink(targetDiskPath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

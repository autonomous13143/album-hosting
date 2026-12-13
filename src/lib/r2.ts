import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const R2_ENDPOINT = process.env.R2_ENDPOINT?.trim() || '';
const R2_BUCKET = process.env.R2_BUCKET?.trim() || '';
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID?.trim() || '';
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
const R2_PUBLIC_CDN_URL = (process.env.R2_PUBLIC_CDN_URL?.trim() || '').replace(/\/+$/, '');

let s3Client: S3Client | null = null;

export function isR2Enabled(): boolean {
  return Boolean(R2_ENDPOINT && R2_BUCKET && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY);
}

export function getR2Client(): S3Client {
  if (!isR2Enabled()) {
    throw new Error('Cloudflare R2 is not configured in environment variables.');
  }
  if (!s3Client) {
    s3Client = new S3Client({
      region: 'auto',
      endpoint: R2_ENDPOINT,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

export function getR2PublicUrl(objectKey: string): string {
  const cleanKey = objectKey.replace(/^\/+/, '');
  if (R2_PUBLIC_CDN_URL) {
    return `${R2_PUBLIC_CDN_URL}/${cleanKey}`;
  }
  return `/uploads/${cleanKey}`;
}

export async function createPresignedUploadUrl(
  objectKey: string,
  contentType: string,
  contentLength: number,
  expiresInSeconds = 900
): Promise<{ uploadUrl: string; objectKey: string; publicUrl: string }> {
  const client = getR2Client();
  const cmd = new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: objectKey,
    ContentType: contentType,
    ContentLength: contentLength,
  });
  const uploadUrl = await getSignedUrl(client, cmd, { expiresIn: expiresInSeconds });
  return {
    uploadUrl,
    objectKey,
    publicUrl: getR2PublicUrl(objectKey),
  };
}

export async function createPresignedDownloadUrl(
  objectKey: string,
  expiresInSeconds = 300
): Promise<string> {
  const client = getR2Client();
  const cmd = new GetObjectCommand({
    Bucket: R2_BUCKET,
    Key: objectKey.replace(/^\/+/, ''),
  });
  return getSignedUrl(client, cmd, { expiresIn: expiresInSeconds });
}

export async function uploadBufferToR2(
  objectKey: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  const client = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: objectKey.replace(/^\/+/, ''),
      Body: buffer,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    })
  );
  return getR2PublicUrl(objectKey);
}

export async function deleteObjectFromR2(objectKey: string): Promise<boolean> {
  if (!isR2Enabled() || !objectKey) return false;
  try {
    const cleanKey = objectKey
      .replace(R2_PUBLIC_CDN_URL, '')
      .replace(/^\/uploads\//, '')
      .replace(/^\/+/, '');
    if (!cleanKey) return false;
    const client = getR2Client();
    await client.send(
      new DeleteObjectCommand({
        Bucket: R2_BUCKET,
        Key: cleanKey,
      })
    );
    return true;
  } catch {
    return false;
  }
}

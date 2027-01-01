import { createHash } from 'node:crypto';
import { validateAttachmentMeta } from '../../shared/domain.js';

export const DEFAULT_CLOUDINARY_FOLDER = 'ebudgeting-kodein';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

export interface SignedUploadInput {
  mime: string;
  sizeBytes: number;
  subfolder?: string;
  timestamp?: number;
}

export interface SignedUploadPayload {
  cloudName: string;
  apiKey: string;
  uploadUrl: string;
  folder: string;
  type: 'authenticated';
  resourceType: 'image' | 'raw';
  timestamp: number;
  signature: string;
}

function normalizeFolderSegment(value: string): string {
  return value
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
}

export function getCloudinaryConfig(env: NodeJS.ProcessEnv = process.env): CloudinaryConfig {
  const folder = normalizeFolderSegment(env.CLOUDINARY_FOLDER ?? '') || DEFAULT_CLOUDINARY_FOLDER;
  return {
    cloudName: (env.CLOUDINARY_CLOUD_NAME ?? '').trim(),
    apiKey: (env.CLOUDINARY_API_KEY ?? '').trim(),
    apiSecret: (env.CLOUDINARY_API_SECRET ?? '').trim(),
    folder,
  };
}

export function resolveCloudinaryFolder(
  subfolder?: string,
  baseFolder: string = getCloudinaryConfig().folder,
): string {
  const normalizedBase = normalizeFolderSegment(baseFolder) || DEFAULT_CLOUDINARY_FOLDER;
  const normalizedSub = subfolder ? normalizeFolderSegment(subfolder) : '';
  return normalizedSub ? `${normalizedBase}/${normalizedSub}` : normalizedBase;
}

export function signCloudinaryUploadParams(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const serialized = Object.entries(params)
    .filter(([, value]) => value !== '' && value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  return createHash('sha1').update(`${serialized}${apiSecret}`).digest('hex');
}

export function createSignedUploadPayload(
  input: SignedUploadInput,
  config: CloudinaryConfig = getCloudinaryConfig(),
): SignedUploadPayload {
  const validation = validateAttachmentMeta({
    mime: input.mime,
    sizeBytes: input.sizeBytes,
  });
  if (!validation.valid) {
    throw new Error(validation.reason ?? 'Lampiran tidak valid.');
  }

  if (!config.cloudName || !config.apiKey || !config.apiSecret) {
    throw new Error('Konfigurasi Cloudinary belum lengkap.');
  }

  const folder = resolveCloudinaryFolder(input.subfolder, config.folder);
  const resourceType: 'image' | 'raw' =
    input.mime.toLowerCase() === 'application/pdf' ? 'raw' : 'image';
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  const type = 'authenticated' as const;

  const signature = signCloudinaryUploadParams(
    {
      folder,
      timestamp,
      type,
    },
    config.apiSecret,
  );

  return {
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloudName}/${resourceType}/upload`,
    folder,
    type,
    resourceType,
    timestamp,
    signature,
  };
}

export function isPublicIdInFolder(
  publicId: string,
  baseFolder: string = getCloudinaryConfig().folder,
): boolean {
  const normalizedBase = normalizeFolderSegment(baseFolder) || DEFAULT_CLOUDINARY_FOLDER;
  const normalizedId = publicId.trim().replace(/^\/+/, '');
  return normalizedId.startsWith(`${normalizedBase}/`);
}

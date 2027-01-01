import { describe, expect, it } from 'bun:test';
import {
  createSignedUploadPayload,
  DEFAULT_CLOUDINARY_FOLDER,
  getCloudinaryConfig,
  isPublicIdInFolder,
  resolveCloudinaryFolder,
} from '../src/server/integrations/cloudinary';

describe('Cloudinary integration (folder ebudgeting-kodein)', () => {
  it('defaults folder to ebudgeting-kodein when CLOUDINARY_FOLDER is unset', () => {
    const config = getCloudinaryConfig({
      CLOUDINARY_CLOUD_NAME: 'dobqvvjtx',
      CLOUDINARY_API_KEY: 'test-key',
      CLOUDINARY_API_SECRET: 'test-secret',
    });

    expect(config.folder).toBe(DEFAULT_CLOUDINARY_FOLDER);
    expect(config.folder).toBe('ebudgeting-kodein');
  });

  it('resolves subfolders safely under ebudgeting-kodein', () => {
    expect(resolveCloudinaryFolder(undefined, 'ebudgeting-kodein')).toBe('ebudgeting-kodein');
    expect(resolveCloudinaryFolder('bukti-bayar', 'ebudgeting-kodein')).toBe(
      'ebudgeting-kodein/bukti-bayar',
    );
    expect(resolveCloudinaryFolder('../kdninv/nota', 'ebudgeting-kodein')).toBe(
      'ebudgeting-kodein/kdninv/nota',
    );
  });

  it('creates signed authenticated upload payload in ebudgeting-kodein folder', () => {
    const payload = createSignedUploadPayload(
      {
        mime: 'application/pdf',
        sizeBytes: 1024 * 500,
        subfolder: 'pengajuan',
        timestamp: 1700000000,
      },
      {
        cloudName: 'dobqvvjtx',
        apiKey: 'api-key-123',
        apiSecret: 'api-secret-xyz',
        folder: 'ebudgeting-kodein',
      },
    );

    expect(payload.folder).toBe('ebudgeting-kodein/pengajuan');
    expect(payload.type).toBe('authenticated');
    expect(payload.resourceType).toBe('raw');
    expect(payload.uploadUrl).toBe('https://api.cloudinary.com/v1_1/dobqvvjtx/raw/upload');
    expect(payload.signature).toHaveLength(40);
  });

  it('validates that confirmed public_id stays inside ebudgeting-kodein folder', () => {
    expect(isPublicIdInFolder('ebudgeting-kodein/pengajuan/abc123', 'ebudgeting-kodein')).toBe(
      true,
    );
    expect(isPublicIdInFolder('kdninv/abc123', 'ebudgeting-kodein')).toBe(false);
    expect(isPublicIdInFolder('abc123', 'ebudgeting-kodein')).toBe(false);
  });
});

import { validateAttachmentMeta } from '../../shared/domain.js';
import {
  createSignedUploadPayload,
  getCloudinaryConfig,
} from '../integrations/cloudinary.js';

export type AttachmentCategory =
  | 'rab'
  | 'invoice'
  | 'receipt_note'
  | 'goods_photo'
  | 'handover_proof'
  | 'transfer_proof'
  | 'capex_delivery_note'
  | 'capex_bast'
  | 'lpj_note'
  | 'refund_proof'
  | 'other';

export interface AttachmentRecord {
  id: string;
  ownerId: string;
  requestId?: string;
  category: AttachmentCategory;
  fileName: string;
  mime: string;
  sizeBytes: number;
  publicId: string;
  url: string;
  createdAt: string;
}

export class AttachmentService {
  records = new Map<string, AttachmentRecord>();

  private getConfiguredCloudinary() {
    const cfg = getCloudinaryConfig();
    if (cfg.cloudName && cfg.apiKey && cfg.apiSecret) {
      return cfg;
    }
    return null;
  }

  signUpload(input: {
    ownerId: string;
    requestId?: string;
    category: AttachmentCategory;
    fileName: string;
    mime: string;
    sizeBytes: number;
  }): {
    upload?: {
      mode: 'cloudinary' | 'local_dev';
      uploadUrl?: string;
      cloudName?: string;
      apiKey?: string;
      signature?: string;
      timestamp?: number;
      folder: string;
      publicId: string;
      resourceType: 'image' | 'raw';
    };
    error?: string;
  } {
    const check = validateAttachmentMeta({ mime: input.mime, sizeBytes: input.sizeBytes });
    if (!check.valid) {
      return { error: check.reason };
    }
    const folder = `ebudgeting/${input.category}`;
    const publicId = `${folder}/${crypto.randomUUID()}`;
    const resourceType = input.mime === 'application/pdf' ? 'raw' : 'image';
    const cfg = this.getConfiguredCloudinary();
    if (!cfg) {
      return {
        upload: {
          mode: 'local_dev',
          folder,
          publicId,
          resourceType,
        },
      };
    }
    const signed = createSignedUploadPayload(
      {
        mime: input.mime,
        sizeBytes: input.sizeBytes,
        subfolder: input.category,
      },
      cfg,
    );
    return {
      upload: {
        mode: 'cloudinary',
        uploadUrl: signed.uploadUrl,
        cloudName: signed.cloudName,
        apiKey: signed.apiKey,
        signature: signed.signature,
        timestamp: signed.timestamp,
        folder: signed.folder,
        publicId: `${signed.folder}/${crypto.randomUUID()}`,
        resourceType: signed.resourceType,
      },
    };
  }

  register(input: {
    ownerId: string;
    requestId?: string;
    category: AttachmentCategory;
    fileName: string;
    mime: string;
    sizeBytes: number;
    publicId: string;
    url?: string;
  }): { attachment?: AttachmentRecord; error?: string } {
    const check = validateAttachmentMeta({ mime: input.mime, sizeBytes: input.sizeBytes });
    if (!check.valid) {
      return { error: check.reason };
    }
    if (!input.fileName.trim() || !input.publicId.trim()) {
      return { error: 'Nama berkas dan public_id wajib diisi.' };
    }
    const record: AttachmentRecord = {
      id: crypto.randomUUID(),
      ownerId: input.ownerId,
      requestId: input.requestId,
      category: input.category,
      fileName: input.fileName.trim(),
      mime: input.mime.toLowerCase(),
      sizeBytes: input.sizeBytes,
      publicId: input.publicId.trim(),
      url: input.url?.trim() || `local://attachments/${input.publicId.trim()}`,
      createdAt: new Date().toISOString(),
    };
    this.records.set(record.id, record);
    return { attachment: record };
  }

  getDownloadUrl(id: string): { url?: string; attachment?: AttachmentRecord; error?: string } {
    const attachment = this.records.get(id);
    if (!attachment) return { error: 'Lampiran tidak ditemukan.' };
    return { url: attachment.url, attachment };
  }

  listByRequest(requestId: string): AttachmentRecord[] {
    return [...this.records.values()].filter((a) => a.requestId === requestId);
  }
}

import { useState } from 'react';
import { ALLOWED_ATTACHMENT_MIMES, MAX_ATTACHMENT_BYTES } from '../../shared/domain';
import { apiJson } from '../lib/format';

export interface UploadedAttachment {
  id: string;
  fileName: string;
  category: string;
}

interface SignResponse {
  upload: {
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
}

interface RegisterResponse {
  attachment: {
    id: string;
    fileName: string;
    category: string;
  };
}

export function AttachmentUploader({
  category,
  label,
  requestId,
  disabled,
  uploaded,
  onUploaded,
}: {
  category: string;
  label: string;
  requestId?: string;
  disabled?: boolean;
  uploaded: UploadedAttachment[];
  onUploaded: (item: UploadedAttachment) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);

    if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
      setError('Ukuran berkas melebihi batas maksimal 10 MB (T9).');
      return;
    }
    if (!ALLOWED_ATTACHMENT_MIMES.has(file.type.toLowerCase())) {
      setError('Format berkas wajib PDF, JPG/JPEG, PNG, atau WebP (T10).');
      return;
    }

    setBusy(true);
    try {
      const signed = await apiJson<SignResponse>('/api/app/lampiran/sign', {
        method: 'POST',
        body: JSON.stringify({
          request_id: requestId,
          category,
          file_name: file.name,
          mime: file.type,
          size_bytes: file.size,
        }),
      });

      let publicId = signed.upload.publicId;
      let url: string | undefined;

      if (signed.upload.mode === 'cloudinary' && signed.upload.uploadUrl) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('api_key', signed.upload.apiKey ?? '');
        fd.append('timestamp', String(signed.upload.timestamp ?? ''));
        fd.append('signature', signed.upload.signature ?? '');
        fd.append('folder', signed.upload.folder);
        fd.append('type', 'authenticated');
        const cloudRes = await fetch(signed.upload.uploadUrl, { method: 'POST', body: fd });
        const cloudJson = (await cloudRes.json().catch(() => null)) as {
          public_id?: string;
          secure_url?: string;
          error?: { message?: string };
        } | null;
        if (!cloudRes.ok || !cloudJson?.public_id) {
          throw new Error(cloudJson?.error?.message ?? 'Unggah ke Cloudinary gagal.');
        }
        publicId = cloudJson.public_id;
        url = cloudJson.secure_url;
      }

      const registered = await apiJson<RegisterResponse>('/api/app/lampiran', {
        method: 'POST',
        body: JSON.stringify({
          request_id: requestId,
          category,
          file_name: file.name,
          mime: file.type,
          size_bytes: file.size,
          public_id: publicId,
          url,
        }),
      });

      onUploaded({
        id: registered.attachment.id,
        fileName: registered.attachment.fileName,
        category: registered.attachment.category,
      });
      e.target.value = '';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah berkas.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700">{label}</span>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100">
          <span>{busy ? 'Mengunggah...' : 'Pilih / Foto Berkas'}</span>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            capture="environment"
            disabled={busy || disabled}
            onChange={handleFileChange}
            className="hidden"
          />
        </label>
      </div>
      <p className="text-[11px] text-slate-500">PDF/JPG/PNG/WebP, maks 10 MB (T9–T10).</p>
      {error && <p className="text-xs font-medium text-rose-600">{error}</p>}
      {uploaded.length > 0 && (
        <ul className="space-y-1 pt-1">
          {uploaded.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between rounded bg-white px-2 py-1 text-xs text-slate-700 ring-1 ring-slate-200"
            >
              <span className="truncate">{item.fileName}</span>
              <span className="ml-2 shrink-0 text-[10px] uppercase text-emerald-700">Terunggah</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

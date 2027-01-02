export interface PasskeySummary {
  id: string;
  name: string;
  device_type: string;
  backed_up: boolean;
  transports: string[];
  created_at: string;
  last_used_at: string | null;
}

export interface MfaSummary {
  enabled: boolean;
  required_for_account: boolean;
  totp_enabled: boolean;
  passkey_count: number;
  recovery_codes_remaining: number;
  passkeys: PasskeySummary[];
}

export type FreshAuthRequirement = {
  code: 'REAUTH_REQUIRED' | 'STEP_UP_REQUIRED';
  requiredMethod: 'primary' | 'mfa';
  message: string;
};

export function parseFreshAuthRequirement(data: unknown): FreshAuthRequirement | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (record.code !== 'REAUTH_REQUIRED' && record.code !== 'STEP_UP_REQUIRED') {
    return null;
  }
  const requiredMethod =
    record.required_method === 'mfa' || record.code === 'STEP_UP_REQUIRED' ? 'mfa' : 'primary';
  return {
    code: record.code,
    requiredMethod,
    message:
      typeof record.message === 'string' && record.message.trim()
        ? record.message
        : requiredMethod === 'mfa'
          ? 'Verifikasi MFA ulang diperlukan untuk melanjutkan tindakan ini.'
          : 'Verifikasi kredensial utama diperlukan untuk melanjutkan tindakan ini.',
  };
}

export function formatMfaTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Belum pernah digunakan';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatWebAuthnError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    if (err.name === 'NotAllowedError') {
      return 'Permintaan passkey dibatalkan atau waktu habis.';
    }
    if (err.name === 'InvalidStateError') {
      return 'Perangkat atau passkey ini sudah terdaftar pada akun Anda.';
    }
    if (err.name === 'NotSupportedError') {
      return 'Perangkat atau browser ini tidak mendukung passkey (WebAuthn).';
    }
    if (err.message) return err.message;
  }
  return fallback;
}

export function downloadRecoveryCodesTxt(codes: string[], accountLabel: string) {
  if (!codes.length) return;
  const lines = [
    'Anggaran Sekolah KODEIN - MFA Recovery Codes',
    ...(accountLabel ? [`Akun: ${accountLabel}`] : []),
    `Tanggal: ${new Date().toISOString()}`,
    '',
    'Simpan kode berikut di tempat aman. Setiap kode hanya dapat digunakan satu kali:',
    '',
    ...codes,
    '',
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeLabel = (accountLabel || 'user').replace(/[^a-zA-Z0-9@._-]/g, '_');
  const link = document.createElement('a');
  link.href = url;
  link.download = `recovery-codes-${safeLabel}-ebudgeting-kodein.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

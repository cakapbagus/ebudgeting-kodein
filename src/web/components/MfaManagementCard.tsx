import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  startRegistration,
} from '@simplewebauthn/browser';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import {
  downloadRecoveryCodesTxt,
  type FreshAuthRequirement,
  formatMfaTimestamp,
  formatWebAuthnError,
  type MfaSummary,
  parseFreshAuthRequirement,
} from '../lib/mfa';
import { MfaStepUpModal } from './MfaStepUpModal';

interface MfaManagementCardProps {
  accountLabel: string;
  mfa: MfaSummary;
  mfaVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  onStartGoogleReauth?: () => void;
  onChanged: () => Promise<void>;
}

export function MfaManagementCard({
  accountLabel,
  mfa,
  mfaVerified,
  hasPassword,
  googleLinked,
  onStartGoogleReauth,
  onChanged,
}: MfaManagementCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Passkey add/rename
  const [newPasskeyName, setNewPasskeyName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // TOTP enrollment
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauth_uri: string;
    recovery_codes: string[];
  } | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  // Newly generated recovery codes banner
  const [freshRecoveryCodes, setFreshRecoveryCodes] = useState<string[] | null>(null);
  const [copyStatus, setCopyStatus] = useState('');

  // Fresh reauth / step-up modal
  const [requirement, setRequirement] = useState<FreshAuthRequirement | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => Promise<void>) | null>(null);

  const supportsWebAuthn = browserSupportsWebAuthn();

  useEffect(() => {
    if (!totpSetup?.otpauth_uri) {
      setTotpQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(totpSetup.otpauth_uri, {
      width: 200,
      margin: 2,
      color: { dark: '#172D36', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setTotpQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setTotpQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [totpSetup?.otpauth_uri]);

  function promptFreshAuth(req: FreshAuthRequirement, retry: () => Promise<void>) {
    setRequirement(req);
    setPendingAction(() => retry);
  }

  async function handleAddPasskey(e?: React.FormEvent) {
    e?.preventDefault();
    if (!supportsWebAuthn) {
      setError('Browser atau perangkat ini tidak mendukung passkey (WebAuthn).');
      return;
    }
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const optRes = await fetch('/api/app/auth/mfa/passkeys/register/options', {
        method: 'POST',
        credentials: 'include',
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        const req = parseFreshAuthRequirement(optData);
        if (req) {
          promptFreshAuth(req, () => handleAddPasskey());
          return;
        }
        setError(optData.message ?? 'Gagal memulai pendaftaran passkey.');
        return;
      }

      const attestation = await startRegistration({
        optionsJSON: optData.options as PublicKeyCredentialCreationOptionsJSON,
      });

      const verRes = await fetch('/api/app/auth/mfa/passkeys/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          response: attestation,
          name: newPasskeyName.trim() || undefined,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (!verRes.ok) {
        const req = parseFreshAuthRequirement(verData);
        if (req) {
          promptFreshAuth(req, () => handleAddPasskey());
          return;
        }
        setError(verData.message ?? 'Gagal memverifikasi passkey.');
        return;
      }

      setNewPasskeyName('');
      if (Array.isArray(verData.recovery_codes) && verData.recovery_codes.length > 0) {
        setFreshRecoveryCodes(verData.recovery_codes);
      }
      setMessage('Passkey berhasil ditambahkan.');
      await onChanged();
    } catch (err) {
      setError(formatWebAuthnError(err, 'Gagal mendaftarkan passkey.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRenamePasskey(id: string) {
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch(`/api/app/auth/mfa/passkeys/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Gagal mengubah nama passkey.');
        return;
      }
      setRenamingId(null);
      setRenameValue('');
      setMessage('Nama passkey diperbarui.');
      await onChanged();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePasskey(id: string) {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch(`/api/app/auth/mfa/passkeys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const req = parseFreshAuthRequirement(data);
        if (req) {
          promptFreshAuth(req, () => handleDeletePasskey(id));
          return;
        }
        setError(data.message ?? 'Gagal menghapus passkey.');
        return;
      }
      setMessage('Passkey berhasil dihapus.');
      await onChanged();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartTotpSetup() {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/app/auth/totp/setup', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const req = parseFreshAuthRequirement(data);
        if (req) {
          promptFreshAuth(req, () => handleStartTotpSetup());
          return;
        }
        setError(data.message ?? 'Gagal memulai setup TOTP.');
        return;
      }
      setTotpSetup(data);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmTotp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Kode TOTP tidak valid.');
        return;
      }
      if (totpSetup?.recovery_codes?.length) {
        setFreshRecoveryCodes(totpSetup.recovery_codes);
      }
      setTotpCode('');
      setTotpSetup(null);
      setMessage('Authenticator (TOTP) berhasil diaktifkan.');
      await onChanged();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisableTotp() {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/app/auth/mfa/totp', {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const req = parseFreshAuthRequirement(data);
        if (req) {
          promptFreshAuth(req, () => handleDisableTotp());
          return;
        }
        setError(data.message ?? 'Gagal menonaktifkan TOTP.');
        return;
      }
      setMessage('Authenticator (TOTP) berhasil dinonaktifkan.');
      await onChanged();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerateRecoveryCodes() {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/app/auth/mfa/recovery-codes/regenerate', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const req = parseFreshAuthRequirement(data);
        if (req) {
          promptFreshAuth(req, () => handleRegenerateRecoveryCodes());
          return;
        }
        setError(data.message ?? 'Gagal membuat ulang kode pemulihan.');
        return;
      }
      setFreshRecoveryCodes(data.recovery_codes ?? []);
      setCopyStatus('');
      setMessage('Kode pemulihan baru berhasil dibuat. Kode lama tidak lagi berlaku.');
      await onChanged();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyRecoveryCodes(codes: string[]) {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopyStatus('Kode pemulihan disalin.');
    } catch {
      setCopyStatus('Gagal menyalin otomatis. Silakan salin manual atau unduh .txt.');
    }
  }

  return (
    <section className="rounded-xl border border-[#D8E2E7] bg-white p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#172D36]">Keamanan Multi-Faktor (MFA)</h2>
          <p className="text-xs text-[#52656D]">
            {mfa.required_for_account
              ? 'MFA wajib aktif untuk peran akun Anda. Gunakan Passkey sebagai metode utama dan/atau Authenticator (TOTP).'
              : 'Aktifkan Passkey atau Authenticator (TOTP) untuk melindungi akun Anda.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span
            className={`rounded px-2 py-0.5 font-medium ${
              mfa.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
            }`}
          >
            {mfa.enabled ? 'MFA Aktif' : 'MFA Nonaktif'}
          </span>
          {mfa.enabled && (
            <span
              className={`rounded px-2 py-0.5 font-medium ${
                mfaVerified ? 'bg-[#DCF5F0] text-[#00564F]' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {mfaVerified ? 'Sesi Terverifikasi' : 'Belum Verifikasi Sesi'}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {error}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
        >
          {message}
        </div>
      )}

      {freshRecoveryCodes && freshRecoveryCodes.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-amber-950">
              Simpan Kode Pemulihan (hanya ditampilkan sekali)
            </span>
            <button
              type="button"
              onClick={() => setFreshRecoveryCodes(null)}
              className="text-amber-900 hover:underline"
            >
              Tutup
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5 font-mono">
            {freshRecoveryCodes.map((code) => (
              <span
                key={code}
                className="rounded border border-amber-200 bg-white px-2 py-1 text-center text-[#172D36]"
              >
                {code}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopyRecoveryCodes(freshRecoveryCodes)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium text-amber-950 hover:bg-amber-100"
            >
              Salin Kode
            </button>
            <button
              type="button"
              onClick={() => downloadRecoveryCodesTxt(freshRecoveryCodes, accountLabel)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium text-amber-950 hover:bg-amber-100"
            >
              Unduh (.txt)
            </button>
          </div>
          {copyStatus && <p className="text-amber-900">{copyStatus}</p>}
        </div>
      )}

      {/* Passkeys */}
      <div className="space-y-3 border-t border-[#D8E2E7] pt-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[#172D36]">Passkey ({mfa.passkey_count})</h3>
            <p className="text-[11px] text-[#52656D]">
              Metode utama berbasis biometrik / kunci perangkat (WebAuthn).
            </p>
          </div>
        </div>

        {mfa.passkeys.length > 0 ? (
          <div className="space-y-2">
            {mfa.passkeys.map((pk) => (
              <div
                key={pk.id}
                className="rounded-lg border border-[#E6EEF1] bg-[#F4F7F8] p-3 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[#172D36]">{pk.name}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-[#475D68] border border-[#D8E2E7]">
                        {pk.backed_up ? 'Tersinkronisasi' : pk.device_type}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#52656D]">
                      Ditambahkan: {formatMfaTimestamp(pk.created_at)}
                    </div>
                    <div className="text-[11px] text-[#52656D]">
                      Terakhir dipakai: {formatMfaTimestamp(pk.last_used_at)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setRenamingId(pk.id);
                        setRenameValue(pk.name);
                      }}
                      className="rounded border border-[#C6D5DC] bg-white px-2.5 py-1 text-xs font-medium text-[#172D36] hover:bg-[#EAF0F2] disabled:opacity-50"
                    >
                      Ubah Nama
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeletePasskey(pk.id)}
                      className="rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Hapus
                    </button>
                  </div>
                </div>

                {renamingId === pk.id && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      maxLength={80}
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      aria-label="Nama passkey baru"
                      className="min-w-0 flex-1 rounded-lg border border-[#C6D5DC] bg-white px-2.5 py-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !renameValue.trim()}
                      onClick={() => void handleRenamePasskey(pk.id)}
                      className="rounded bg-[#00645C] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#004F48] disabled:opacity-50"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setRenamingId(null);
                        setRenameValue('');
                      }}
                      className="rounded border border-[#C6D5DC] bg-white px-2.5 py-1 text-xs text-[#172D36]"
                    >
                      Batal
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[#52656D]">Belum ada passkey terdaftar.</p>
        )}

        <form onSubmit={handleAddPasskey} className="flex flex-wrap gap-2">
          <input
            type="text"
            maxLength={80}
            value={newPasskeyName}
            onChange={(e) => setNewPasskeyName(e.target.value)}
            placeholder="Nama perangkat (mis. Laptop Kerja, HP Pribadi)"
            aria-label="Nama passkey baru"
            className="min-w-[200px] flex-1 rounded-lg border border-[#C6D5DC] px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={busy || !supportsWebAuthn}
            className="rounded-lg bg-[#00645C] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#004F48] disabled:opacity-50"
          >
            {busy ? 'Memproses...' : 'Tambah Passkey'}
          </button>
        </form>
        {!supportsWebAuthn && (
          <p className="text-[11px] text-amber-800">
            Browser ini tidak mendukung WebAuthn/Passkey. Gunakan Authenticator (TOTP).
          </p>
        )}
      </div>

      {/* TOTP Authenticator */}
      <div className="space-y-3 border-t border-[#D8E2E7] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[#172D36]">Authenticator (TOTP)</h3>
            <p className="text-[11px] text-[#52656D]">
              Kode 6 digit dari Google Authenticator, 1Password, Authy, atau aplikasi TOTP lain.
            </p>
          </div>
          {mfa.totp_enabled ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisableTotp()}
              className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              Nonaktifkan TOTP
            </button>
          ) : !totpSetup ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartTotpSetup()}
              className="rounded-lg border border-[#00645C] px-3 py-1.5 text-xs font-medium text-[#00645C] hover:bg-[#EBF3F2] disabled:opacity-50"
            >
              Aktifkan TOTP
            </button>
          ) : null}
        </div>

        {totpSetup && (
          <form
            onSubmit={handleConfirmTotp}
            className="space-y-3 rounded-lg bg-[#F4F7F8] p-3 text-xs"
          >
            <div className="font-semibold text-[#172D36]">
              1. Pindai QR Code dengan aplikasi Authenticator:
            </div>
            {totpQrDataUrl ? (
              <div className="flex justify-center rounded-lg border border-[#D8E2E7] bg-white p-3">
                <img
                  src={totpQrDataUrl}
                  alt="QR Code Setup MFA TOTP"
                  width={180}
                  height={180}
                  className="h-44 w-44"
                />
              </div>
            ) : (
              <div className="py-3 text-center text-[#52656D]">Membuat QR Code...</div>
            )}
            <div className="text-[11px] text-[#52656D]">
              Atau masukkan Secret Key secara manual:
            </div>
            <code className="block break-all rounded border border-[#D8E2E7] bg-white p-2 font-mono">
              {totpSetup.secret}
            </code>
            <div>
              <label htmlFor="account-totp-code" className="mb-1 block font-medium text-[#172D36]">
                2. Masukkan kode 6 digit untuk konfirmasi
              </label>
              <input
                id="account-totp-code"
                type="text"
                inputMode="numeric"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="w-full rounded-lg border border-[#C6D5DC] bg-white px-3 py-2 font-mono text-sm tracking-widest"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#00645C] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#004F48] disabled:opacity-50"
              >
                Konfirmasi & Aktifkan
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTotpSetup(null);
                  setTotpCode('');
                }}
                className="rounded-lg border border-[#C6D5DC] bg-white px-3.5 py-2 text-xs text-[#172D36]"
              >
                Batal
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Recovery Codes */}
      {mfa.enabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D8E2E7] pt-3">
          <div>
            <h3 className="text-xs font-semibold text-[#172D36]">
              Kode Pemulihan (Recovery Codes)
            </h3>
            <p className="text-[11px] text-[#52656D]">
              Sisa kode aktif: <strong>{mfa.recovery_codes_remaining}</strong>. Gunakan saat
              perangkat passkey/authenticator tidak tersedia.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRegenerateRecoveryCodes()}
            className="rounded-lg border border-[#C6D5DC] px-3 py-1.5 text-xs font-medium text-[#172D36] hover:bg-[#F4F7F8] disabled:opacity-50"
          >
            Buat Ulang Kode Pemulihan
          </button>
        </div>
      )}

      {requirement && (
        <MfaStepUpModal
          requirement={requirement}
          mfa={mfa}
          hasPassword={hasPassword}
          googleLinked={googleLinked}
          onStartGoogleReauth={onStartGoogleReauth}
          onClose={() => {
            setRequirement(null);
            setPendingAction(null);
          }}
          onVerified={async () => {
            const action = pendingAction;
            setRequirement(null);
            setPendingAction(null);
            if (action) {
              await action();
            }
          }}
        />
      )}
    </section>
  );
}

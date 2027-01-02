import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
} from '@simplewebauthn/browser';
import { useState } from 'react';
import { type FreshAuthRequirement, formatWebAuthnError, type MfaSummary } from '../lib/mfa';
import { PasswordInput } from './PasswordInput';

interface MfaStepUpModalProps {
  requirement: FreshAuthRequirement;
  mfa: MfaSummary | null;
  hasPassword: boolean;
  googleLinked: boolean;
  onStartGoogleReauth?: () => void;
  onVerified: () => Promise<void> | void;
  onClose: () => void;
}

export function MfaStepUpModal({
  requirement,
  mfa,
  hasPassword,
  googleLinked,
  onStartGoogleReauth,
  onVerified,
  onClose,
}: MfaStepUpModalProps) {
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const supportsWebAuthn = browserSupportsWebAuthn();
  const canPasskey = supportsWebAuthn && (mfa?.passkey_count ?? 0) > 0;
  const canTotp = Boolean(mfa?.totp_enabled);

  async function handlePasswordReauth(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/app/auth/mfa/reauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ method: 'password', password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Password tidak valid.');
        return;
      }
      setPassword('');
      await onVerified();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePasskeyStepUp() {
    setError('');
    setBusy(true);
    try {
      const optRes = await fetch('/api/app/auth/mfa/passkeys/authenticate/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ purpose: 'step_up' }),
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        setError(optData.message ?? 'Gagal memulai verifikasi passkey.');
        return;
      }
      const assertion = await startAuthentication({
        optionsJSON: optData.options as PublicKeyCredentialRequestOptionsJSON,
      });
      const verRes = await fetch('/api/app/auth/mfa/passkeys/authenticate/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ response: assertion, purpose: 'step_up' }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (!verRes.ok) {
        setError(verData.message ?? 'Verifikasi passkey gagal.');
        return;
      }
      await onVerified();
    } catch (err) {
      setError(formatWebAuthnError(err, 'Verifikasi passkey gagal.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleTotpStepUp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/app/auth/mfa/reauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ method: 'totp', code: totpCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Kode TOTP tidak valid.');
        return;
      }
      setTotpCode('');
      await onVerified();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verifikasi Keamanan Tambahan"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#D8E2E7] bg-white p-5 shadow-lg space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#172D36]">
              {requirement.requiredMethod === 'mfa'
                ? 'Verifikasi MFA Ulang (Step-Up)'
                : 'Konfirmasi Identitas Anda'}
            </h2>
            <p className="mt-1 text-xs text-[#52656D]">{requirement.message}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs text-[#52656D] hover:bg-[#F4F7F8]"
          >
            Tutup
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {error}
          </div>
        )}

        {requirement.requiredMethod === 'primary' ? (
          <div className="space-y-3">
            {hasPassword && (
              <form onSubmit={handlePasswordReauth} className="space-y-3">
                <div>
                  <label
                    htmlFor="reauth-password"
                    className="mb-1 block text-xs font-medium text-[#172D36]"
                  >
                    Password Akun
                  </label>
                  <PasswordInput
                    id="reauth-password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg bg-[#00645C] py-2 text-sm font-medium text-white hover:bg-[#004F48] disabled:opacity-60"
                >
                  {busy ? 'Memverifikasi...' : 'Verifikasi Password'}
                </button>
              </form>
            )}

            {googleLinked && onStartGoogleReauth && (
              <div className="space-y-2">
                {hasPassword && <div className="text-center text-[11px] text-[#52656D]">atau</div>}
                <button
                  type="button"
                  disabled={busy}
                  onClick={onStartGoogleReauth}
                  className="w-full rounded-lg border border-[#C6D5DC] bg-white py-2 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8] disabled:opacity-60"
                >
                  Verifikasi Ulang dengan Google SSO
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {canPasskey && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePasskeyStepUp()}
                className="w-full rounded-lg bg-[#00645C] py-2.5 text-sm font-medium text-white hover:bg-[#004F48] disabled:opacity-60"
              >
                {busy ? 'Menunggu Passkey...' : 'Verifikasi dengan Passkey'}
              </button>
            )}

            {canPasskey && canTotp && (
              <div className="text-center text-[11px] text-[#52656D]">atau gunakan kode TOTP</div>
            )}

            {canTotp && (
              <form onSubmit={handleTotpStepUp} className="space-y-3">
                <div>
                  <label
                    htmlFor="stepup-totp"
                    className="mb-1 block text-xs font-medium text-[#172D36]"
                  >
                    Kode Authenticator (6 digit)
                  </label>
                  <input
                    id="stepup-totp"
                    type="text"
                    inputMode="numeric"
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 font-mono text-sm tracking-widest"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg border border-[#00645C] bg-white py-2 text-sm font-medium text-[#00645C] hover:bg-[#EBF3F2] disabled:opacity-60"
                >
                  {busy ? 'Memverifikasi...' : 'Verifikasi Kode TOTP'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

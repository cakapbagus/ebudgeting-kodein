import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HoneypotField } from '../components/HoneypotField';
import { MfaStepUpModal } from '../components/MfaStepUpModal';
import { PasswordInput } from '../components/PasswordInput';
import {
  downloadRecoveryCodesTxt,
  formatWebAuthnError,
  type FreshAuthRequirement,
  type MfaSummary,
  parseFreshAuthRequirement,
} from '../lib/mfa';

export interface SessionInfo {
  authenticated: boolean;
  profile?: {
    id: string;
    username: string | null;
    email?: string | null;
    display_name: string;
    requires_display_name?: boolean;
    roles: string[];
    google_linked?: boolean;
    totp_enabled: boolean;
    passkey_count?: number;
    mfa_enabled?: boolean;
    mfa_required?: boolean;
    must_change_password: boolean;
  };
  active_role?: string;
  mfa_verified?: boolean;
  requires_totp_setup?: boolean;
  requires_totp_verify?: boolean;
  requires_mfa_setup?: boolean;
  requires_mfa_verify?: boolean;
  mfa?: MfaSummary;
  has_password?: boolean;
  requires_password_change?: boolean;
  storage_mode?: 'memory' | 'postgres';
}

interface LoginPageProps {
  session: SessionInfo | null;
  onAuthenticated: () => Promise<void>;
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const HAS_REAL_SUPABASE = Boolean(SUPABASE_URL && !SUPABASE_URL.includes('your-project'));

export function LoginPage({ session, onAuthenticated }: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [setupReauth, setSetupReauth] = useState<FreshAuthRequirement | null>(null);

  const [showDevGoogle, setShowDevGoogle] = useState(false);
  const [devGoogleEmail, setDevGoogleEmail] = useState('');
  const [devGoogleName, setDevGoogleName] = useState('');

  // Unified MFA setup & verify state
  const supportsWebAuthn = browserSupportsWebAuthn();
  const hasPasskey = (session?.mfa?.passkey_count ?? session?.profile?.passkey_count ?? 0) > 0;
  const hasTotp = Boolean(session?.mfa?.totp_enabled ?? session?.profile?.totp_enabled);

  const [setupMethod, setSetupMethod] = useState<'passkey' | 'totp'>(
    supportsWebAuthn ? 'passkey' : 'totp',
  );
  const [passkeyName, setPasskeyName] = useState('');
  const [passkeyRecoveryCodes, setPasskeyRecoveryCodes] = useState<string[] | null>(null);

  const [verifyMethod, setVerifyMethod] = useState<'passkey' | 'totp' | 'recovery'>(() => {
    if (supportsWebAuthn && hasPasskey) return 'passkey';
    if (hasTotp) return 'totp';
    return 'recovery';
  });

  useEffect(() => {
    if (supportsWebAuthn && hasPasskey) {
      setVerifyMethod('passkey');
    } else if (hasTotp) {
      setVerifyMethod('totp');
    } else {
      setVerifyMethod('recovery');
    }
  }, [supportsWebAuthn, hasPasskey, hasTotp]);

  // TOTP setup state
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauth_uri: string;
    recovery_codes: string[];
  } | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');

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

  // Change password state
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [firstLoginDisplayName, setFirstLoginDisplayName] = useState('');
  const needsDisplayName = session?.profile?.requires_display_name;

  // Handle Supabase OAuth callback hash (#access_token=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (!params.has('access_token') && !params.has('error')) return;
    const reauth = sessionStorage.getItem('kodein.google-mfa-setup') === 'pending';
    sessionStorage.removeItem('kodein.google-mfa-setup');
    const accessToken = params.get('access_token');
    const providerToken = params.get('provider_token');
    window.history.replaceState(null, '', window.location.pathname);
    if (window.location.pathname === '/akun') {
      sessionStorage.removeItem('kodein.google-link');
      setError('Sesi telah berakhir. Masuk kembali untuk menautkan Google.');
      return;
    }
    if (!accessToken || !providerToken) {
      setError('Token Google SSO tidak lengkap. Silakan coba lagi.');
      return;
    }

    void (async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(reauth ? '/api/app/auth/mfa/reauth' : '/api/app/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            ...(reauth ? { method: 'google' } : {}),
            access_token: accessToken,
            provider_token: providerToken,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.message ?? 'Verifikasi Google gagal.');
          return;
        }
        if (reauth) {
          setInfo('Verifikasi berhasil. Silakan lanjutkan aktivasi MFA.');
          return;
        }
        if (data.pending) {
          setInfo(data.message ?? 'Akun Google Anda menunggu persetujuan admin.');
          return;
        }
        await onAuthenticated();
      } catch {
        setError('Gagal memverifikasi sesi Google.');
      } finally {
        setLoading(false);
      }
    })();
  }, [onAuthenticated]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ username, password, website: honeypot }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal masuk.');
        return;
      }
      await onAuthenticated();
    } catch (error) {
      setError(
        error instanceof DOMException && error.name === 'TimeoutError'
          ? 'Server terlalu lama merespons. Silakan coba lagi.'
          : 'Tidak dapat terhubung ke server.',
      );
    } finally {
      setLoading(false);
    }
  }

  function handleGoogleClick() {
    setError('');
    setInfo('');
    sessionStorage.removeItem('kodein.google-mfa-setup');
    if (HAS_REAL_SUPABASE && SUPABASE_URL) {
      startGoogleOAuth();
      return;
    }
    setShowDevGoogle(true);
  }

  function startGoogleOAuth() {
    const redirectTo = encodeURIComponent(window.location.origin);
    window.location.href = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`;
  }

  function startSetupGoogleReauth() {
    sessionStorage.setItem('kodein.google-mfa-setup', 'pending');
    startGoogleOAuth();
  }

  async function handleDevGoogleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: devGoogleEmail,
          display_name: devGoogleName || undefined,
          dev_simulation: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal masuk dengan Google.');
        return;
      }
      setShowDevGoogle(false);
      setDevGoogleEmail('');
      setDevGoogleName('');
      if (data.pending) {
        setInfo(data.message ?? 'Akun Google Anda menunggu persetujuan admin.');
        return;
      }
      await onAuthenticated();
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  function handleSetupError(data: { message?: string }, fallback: string) {
    const requirement = parseFreshAuthRequirement(data);
    if (requirement) {
      setSetupReauth(requirement);
      return;
    }
    setError(data.message ?? fallback);
  }

  async function handleStartTotpSetup() {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/totp/setup', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        handleSetupError(data, 'Gagal memulai setup TOTP.');
        return;
      }
      setTotpSetup(data);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  function handleDownloadRecoveryCodes(codes?: string[]) {
    const list = codes ?? totpSetup?.recovery_codes ?? [];
    if (!list.length) return;
    const accountLabel = session?.profile?.username ?? session?.profile?.display_name ?? '';
    downloadRecoveryCodesTxt(list, accountLabel);
  }

  async function handleEnrollPasskey(e: React.FormEvent) {
    e.preventDefault();
    if (!supportsWebAuthn) {
      setError('Perangkat atau browser ini tidak mendukung passkey.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const optRes = await fetch('/api/app/auth/mfa/passkeys/register/options', {
        method: 'POST',
        credentials: 'include',
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        handleSetupError(optData, 'Gagal memulai pendaftaran passkey.');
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
          name: passkeyName.trim() || undefined,
        }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (!verRes.ok) {
        handleSetupError(verData, 'Gagal mendaftarkan passkey.');
        return;
      }
      setPasskeyName('');
      if (Array.isArray(verData.recovery_codes) && verData.recovery_codes.length > 0) {
        setPasskeyRecoveryCodes(verData.recovery_codes);
        return;
      }
      await onAuthenticated();
    } catch (err) {
      setError(formatWebAuthnError(err, 'Gagal mendaftarkan passkey.'));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyPasskey() {
    if (!supportsWebAuthn) {
      setError('Perangkat atau browser ini tidak mendukung passkey.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const optRes = await fetch('/api/app/auth/mfa/passkeys/authenticate/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ purpose: 'passkey_auth' }),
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
        body: JSON.stringify({ response: assertion, purpose: 'passkey_auth' }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (!verRes.ok) {
        setError(verData.message ?? 'Verifikasi passkey gagal.');
        return;
      }
      await onAuthenticated();
    } catch (err) {
      setError(formatWebAuthnError(err, 'Verifikasi passkey gagal.'));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyRecoveryCode(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/mfa/recovery-codes/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code: recoveryCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Kode pemulihan tidak valid.');
        return;
      }
      setRecoveryCode('');
      await onAuthenticated();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmTotp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Kode TOTP tidak valid.');
        return;
      }
      setTotpCode('');
      setTotpSetup(null);
      await onAuthenticated();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyTotp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/totp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ code: totpCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Kode TOTP tidak valid.');
        return;
      }
      setTotpCode('');
      await onAuthenticated();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      setError('Password baru dan konfirmasi harus sama.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          new_password: newPassword,
          display_name: needsDisplayName ? firstLoginDisplayName.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal mengganti password.');
        return;
      }
      setNewPassword('');
      setConfirmNewPassword('');
      setFirstLoginDisplayName('');
      await onAuthenticated();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/app/auth/logout', { method: 'POST', credentials: 'include' });
    setTotpSetup(null);
    await onAuthenticated();
  }

  const needsMfaSetup = Boolean(
    session?.authenticated && (session.requires_mfa_setup ?? session.requires_totp_setup),
  );
  const needsMfaVerify = Boolean(
    session?.authenticated && (session.requires_mfa_verify ?? session.requires_totp_verify),
  );
  const needsPasswordChange = Boolean(
    session?.authenticated && !needsMfaSetup && !needsMfaVerify && session.requires_password_change,
  );

  return (
    <div className="min-h-screen bg-[#F4F7F8] flex items-center justify-center p-4">
      {needsMfaSetup && setupReauth && (
        <MfaStepUpModal
          requirement={setupReauth}
          mfa={session?.mfa ?? null}
          hasPassword={Boolean(session?.has_password)}
          googleLinked={Boolean(session?.profile?.google_linked && HAS_REAL_SUPABASE)}
          onStartGoogleReauth={startSetupGoogleReauth}
          onVerified={() => {
            setSetupReauth(null);
            setInfo('Verifikasi berhasil. Silakan lanjutkan aktivasi MFA.');
          }}
          onClose={() => setSetupReauth(null)}
        />
      )}
      <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-[#D8E2E7] p-6 space-y-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[#00645C] font-semibold text-sm">
            <span className="w-2.5 h-2.5 rounded-full bg-[#00645C]" />
            Anggaran Sekolah KODEIN
          </div>
          <h1 className="text-xl font-bold text-[#172D36]">
            {needsMfaSetup
              ? 'Aktivasi MFA Akun Istimewa'
              : needsMfaVerify
                ? 'Verifikasi Keamanan (MFA)'
                : needsPasswordChange
                  ? 'Ganti Password Sementara'
                  : 'Masuk ke Sistem'}
          </h1>
          <p className="text-sm text-[#52656D]">
            {needsMfaSetup
              ? 'Aktifkan Passkey (direkomendasikan) atau Authenticator (TOTP) untuk melindungi akun istimewa Anda.'
              : needsMfaVerify
                ? 'Selesaikan verifikasi menggunakan Passkey, kode Authenticator (TOTP), atau kode pemulihan.'
                : needsPasswordChange
                  ? 'Buat password baru minimal 8 karakter sebelum melanjutkan.'
                  : 'Masuk dengan username & password atau gunakan Google SSO.'}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {info && (
          <div
            role="status"
            className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-800"
          >
            {info}
          </div>
        )}

        {!session?.authenticated && (
          <div className="space-y-4">
            <form onSubmit={handleLogin} className="space-y-4">
              <HoneypotField value={honeypot} onChange={setHoneypot} />
              <div>
                <label htmlFor="username" className="block text-sm font-medium text-[#172D36] mb-1">
                  Username
                </label>
                <input
                  id="username"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                  className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#00645C]"
                />
              </div>
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-[#172D36] mb-1">
                  Password
                </label>
                <PasswordInput
                  id="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm hover:bg-[#004F48] disabled:opacity-60"
              >
                {loading ? 'Memproses...' : 'Masuk'}
              </button>
            </form>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#D8E2E7]" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-2 text-[#52656D]">atau</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGoogleClick}
              disabled={loading}
              className="w-full rounded-lg border border-[#C6D5DC] bg-white py-2.5 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
            >
              Masuk / Daftar dengan Google SSO
            </button>

            {showDevGoogle && (
              <form
                onSubmit={handleDevGoogleSubmit}
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2.5"
              >
                <div className="text-xs font-semibold text-amber-900">
                  Simulasi Google SSO (Mode Lokal)
                </div>
                <input
                  type="email"
                  required
                  placeholder="Email Gmail (mis. guru@gmail.com)"
                  value={devGoogleEmail}
                  onChange={(e) => setDevGoogleEmail(e.target.value)}
                  className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  placeholder="Nama Tampilan (opsional)"
                  value={devGoogleName}
                  onChange={(e) => setDevGoogleName(e.target.value)}
                  className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 rounded-lg bg-[#00645C] text-white py-1.5 text-xs font-medium"
                  >
                    Lanjutkan dengan Gmail
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDevGoogle(false)}
                    className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs"
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {needsMfaSetup && (
          <div className="space-y-4">
            {passkeyRecoveryCodes ? (
              <div className="space-y-4">
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3.5 space-y-2.5 text-xs">
                  <div className="font-semibold text-amber-950">
                    Passkey aktif! Simpan 8 Kode Pemulihan (hanya ditampilkan sekali):
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono">
                    {passkeyRecoveryCodes.map((c) => (
                      <span key={c} className="bg-white px-2 py-1 rounded border border-amber-200">
                        {c}
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadRecoveryCodes(passkeyRecoveryCodes)}
                    className="w-full rounded-lg border border-amber-300 bg-white py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100"
                  >
                    Unduh Recovery Codes (.txt)
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPasskeyRecoveryCodes(null);
                    void onAuthenticated();
                  }}
                  className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm hover:bg-[#004F48]"
                >
                  Saya Sudah Menyimpan, Lanjutkan
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#F4F7F8] p-1 text-xs font-medium">
                  <button
                    type="button"
                    disabled={!supportsWebAuthn}
                    onClick={() => {
                      setError('');
                      setSetupMethod('passkey');
                    }}
                    className={`rounded-lg py-2 transition-colors disabled:opacity-50 ${
                      setupMethod === 'passkey'
                        ? 'bg-white text-[#00645C] shadow-xs'
                        : 'text-[#52656D] hover:text-[#172D36]'
                    }`}
                  >
                    Passkey (Utama)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setSetupMethod('totp');
                    }}
                    className={`rounded-lg py-2 transition-colors ${
                      setupMethod === 'totp'
                        ? 'bg-white text-[#00645C] shadow-xs'
                        : 'text-[#52656D] hover:text-[#172D36]'
                    }`}
                  >
                    Authenticator (TOTP)
                  </button>
                </div>

                {setupMethod === 'passkey' ? (
                  <form onSubmit={handleEnrollPasskey} className="space-y-3">
                    <div>
                      <label
                        htmlFor="setup-passkey-name"
                        className="block text-sm font-medium text-[#172D36] mb-1"
                      >
                        Nama Perangkat (opsional)
                      </label>
                      <input
                        id="setup-passkey-name"
                        type="text"
                        maxLength={80}
                        value={passkeyName}
                        onChange={(e) => setPasskeyName(e.target.value)}
                        placeholder="mis. Laptop Kerja / HP Utama"
                        className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading || !supportsWebAuthn}
                      className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm hover:bg-[#004F48] disabled:opacity-60"
                    >
                      {loading ? 'Menunggu Passkey...' : 'Daftarkan Passkey & Aktifkan MFA'}
                    </button>
                  </form>
                ) : !totpSetup ? (
                  <button
                    type="button"
                    onClick={handleStartTotpSetup}
                    disabled={loading}
                    className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm hover:bg-[#004F48]"
                  >
                    {loading ? 'Menyiapkan...' : 'Mulai Setup Authenticator (TOTP)'}
                  </button>
                ) : (
                  <form onSubmit={handleConfirmTotp} className="space-y-4">
                    <div className="rounded-lg bg-[#F4F7F8] p-3 space-y-3 text-xs">
                      <div className="space-y-2">
                        <div className="font-semibold text-[#172D36]">
                          1. Pindai QR Code dengan Authenticator:
                        </div>
                        {totpQrDataUrl ? (
                          <div className="flex justify-center bg-white p-3 rounded-lg border border-[#D8E2E7]">
                            <img
                              src={totpQrDataUrl}
                              alt="QR Code Setup MFA TOTP"
                              width={200}
                              height={200}
                              className="w-48 h-48"
                            />
                          </div>
                        ) : (
                          <div className="text-center py-4 text-[#52656D]">Membuat QR Code...</div>
                        )}
                        <div className="text-[11px] text-[#52656D]">
                          Atau masukkan Secret Key (Base32) secara manual:
                        </div>
                        <code className="block break-all bg-white p-2 rounded border border-[#D8E2E7] font-mono">
                          {totpSetup.secret}
                        </code>
                      </div>
                      <div className="font-semibold text-[#172D36] pt-1">
                        2. Simpan 8 Recovery Codes (sekali tampil):
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 font-mono">
                        {totpSetup.recovery_codes.map((c) => (
                          <span key={c} className="bg-white px-2 py-1 rounded border border-[#D8E2E7]">
                            {c}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadRecoveryCodes()}
                        className="w-full rounded-lg border border-[#C6D5DC] bg-white py-1.5 text-xs font-medium text-[#172D36] hover:bg-[#EAF0F2]"
                      >
                        Unduh Recovery Codes (.txt)
                      </button>
                    </div>
                    <div>
                      <label htmlFor="totp-confirm" className="block text-sm font-medium text-[#172D36] mb-1">
                        Kode 6 Digit dari Authenticator
                      </label>
                      <input
                        id="totp-confirm"
                        type="text"
                        inputMode="numeric"
                        required
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder="123456"
                        className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm font-mono tracking-widest"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm"
                    >
                      {loading ? 'Memverifikasi...' : 'Aktifkan MFA & Lanjutkan'}
                    </button>
                  </form>
                )}
              </>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="w-full text-xs text-[#52656D] hover:underline"
            >
              Keluar
            </button>
          </div>
        )}

        {needsMfaVerify && (
          <div className="space-y-4">
            <div className="flex gap-1.5 rounded-xl bg-[#F4F7F8] p-1 text-xs font-medium">
              {hasPasskey && supportsWebAuthn && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setVerifyMethod('passkey');
                  }}
                  className={`flex-1 rounded-lg py-2 transition-colors ${
                    verifyMethod === 'passkey'
                      ? 'bg-white text-[#00645C] shadow-xs'
                      : 'text-[#52656D] hover:text-[#172D36]'
                  }`}
                >
                  Passkey
                </button>
              )}
              {hasTotp && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setVerifyMethod('totp');
                  }}
                  className={`flex-1 rounded-lg py-2 transition-colors ${
                    verifyMethod === 'totp'
                      ? 'bg-white text-[#00645C] shadow-xs'
                      : 'text-[#52656D] hover:text-[#172D36]'
                  }`}
                >
                  Authenticator
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setVerifyMethod('recovery');
                }}
                className={`flex-1 rounded-lg py-2 transition-colors ${
                  verifyMethod === 'recovery'
                    ? 'bg-white text-[#00645C] shadow-xs'
                    : 'text-[#52656D] hover:text-[#172D36]'
                }`}
              >
                Kode Pemulihan
              </button>
            </div>

            {verifyMethod === 'passkey' && hasPasskey && supportsWebAuthn && (
              <div className="space-y-3">
                <p className="text-xs text-[#52656D]">
                  Gunakan sidik jari, wajah, atau kunci keamanan perangkat Anda untuk melanjutkan.
                </p>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleVerifyPasskey()}
                  className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm hover:bg-[#004F48] disabled:opacity-60"
                >
                  {loading ? 'Menunggu Passkey...' : 'Verifikasi dengan Passkey'}
                </button>
              </div>
            )}

            {verifyMethod === 'totp' && hasTotp && (
              <form onSubmit={handleVerifyTotp} className="space-y-4">
                <div>
                  <label htmlFor="totp-verify" className="block text-sm font-medium text-[#172D36] mb-1">
                    Kode Authenticator (6 digit)
                  </label>
                  <input
                    id="totp-verify"
                    type="text"
                    inputMode="numeric"
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm font-mono tracking-widest"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm"
                >
                  {loading ? 'Memverifikasi...' : 'Verifikasi TOTP'}
                </button>
              </form>
            )}

            {verifyMethod === 'recovery' && (
              <form onSubmit={handleVerifyRecoveryCode} className="space-y-4">
                <div>
                  <label
                    htmlFor="recovery-verify"
                    className="block text-sm font-medium text-[#172D36] mb-1"
                  >
                    Kode Pemulihan (Recovery Code)
                  </label>
                  <input
                    id="recovery-verify"
                    type="text"
                    required
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    placeholder="XXXXX-XXXXX"
                    className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm"
                >
                  {loading ? 'Memverifikasi...' : 'Gunakan Kode Pemulihan'}
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="w-full text-xs text-[#52656D] hover:underline"
            >
              Keluar
            </button>
          </div>
        )}

        {needsPasswordChange && (
          <form onSubmit={handleChangePassword} className="space-y-4">
            {needsDisplayName && (
              <div>
                <label
                  htmlFor="first-login-name"
                  className="block text-sm font-medium text-[#172D36] mb-1"
                >
                  Nama Tampilan
                </label>
                <input
                  id="first-login-name"
                  type="text"
                  required
                  maxLength={100}
                  autoComplete="name"
                  value={firstLoginDisplayName}
                  onChange={(e) => setFirstLoginDisplayName(e.target.value)}
                  className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
                />
              </div>
            )}
            <div>
              <label htmlFor="new-pass" className="block text-sm font-medium text-[#172D36] mb-1">
                Password Baru (min. 8 karakter)
              </label>
              <PasswordInput
                id="new-pass"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="confirm-new-pass" className="block text-sm font-medium text-[#172D36] mb-1">
                Ulangi Password Baru
              </label>
              <PasswordInput
                id="confirm-new-pass"
                required
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm"
            >
              {loading ? 'Menyimpan...' : 'Simpan Password Baru'}
            </button>
          </form>
        )}
        {!session?.authenticated && (
          <footer className="mt-4 border-t border-[#C6D5DC] pt-2 text-center">
            <Link
              to="/openapi"
              className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-medium text-[#00645C] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              Dokumentasi OpenAPI
            </Link>
          </footer>
        )}
      </div>
    </div>
  );
}

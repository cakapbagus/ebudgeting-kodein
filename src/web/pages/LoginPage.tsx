import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { HoneypotField } from '../components/HoneypotField';
import { PasswordInput } from '../components/PasswordInput';

export interface SessionInfo {
  authenticated: boolean;
  profile?: {
    id: string;
    email: string;
    username: string | null;
    display_name: string;
    requires_display_name?: boolean;
    roles: string[];
    google_linked?: boolean;
    totp_enabled: boolean;
    must_change_password: boolean;
  };
  active_role?: string;
  mfa_verified?: boolean;
  requires_totp_setup?: boolean;
  requires_totp_verify?: boolean;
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
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  const [regEmail, setRegEmail] = useState('');
  const [regName, setRegName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const [showDevGoogle, setShowDevGoogle] = useState(false);
  const [devGoogleEmail, setDevGoogleEmail] = useState('');
  const [devGoogleName, setDevGoogleName] = useState('');

  // TOTP setup state
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauth_uri: string;
    recovery_codes: string[];
  } | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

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
    if (!window.location.hash.includes('access_token=')) return;
    const params = new URLSearchParams(window.location.hash.slice(1));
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
        const res = await fetch('/api/app/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({ access_token: accessToken, provider_token: providerToken }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.message ?? 'Gagal masuk dengan Google.');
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
        body: JSON.stringify({ identifier, password, website: honeypot }),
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

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await fetch('/api/app/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: regEmail,
          display_name: regName,
          username: regUsername.trim() || undefined,
          password: regPassword,
          website: honeypot,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal mendaftar.');
        return;
      }
      setInfo(data.message ?? 'Pendaftaran berhasil. Menunggu persetujuan admin.');
      setRegEmail('');
      setRegName('');
      setRegUsername('');
      setRegPassword('');
      setMode('login');
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  function handleGoogleClick() {
    setError('');
    setInfo('');
    if (HAS_REAL_SUPABASE && SUPABASE_URL) {
      const redirectTo = encodeURIComponent(window.location.origin);
      window.location.href = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`;
      return;
    }
    setShowDevGoogle(true);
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
        setError(data.message ?? 'Gagal memulai setup TOTP.');
        return;
      }
      setTotpSetup(data);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }

  function handleDownloadRecoveryCodes() {
    if (!totpSetup?.recovery_codes.length) return;
    const email = session?.profile?.email ?? '';
    const lines = [
      'Anggaran Sekolah KODEIN - MFA Recovery Codes',
      ...(email ? [`Akun: ${email}`] : []),
      `Tanggal: ${new Date().toISOString()}`,
      '',
      'Simpan kode berikut di tempat aman. Setiap kode hanya dapat digunakan satu kali:',
      '',
      ...totpSetup.recovery_codes,
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const safeEmail = (email || 'user').replace(/[^a-zA-Z0-9@._-]/g, '_');
    const siteName = 'ebudgeting-kodein';
    const link = document.createElement('a');
    link.href = url;
    link.download = `recovery-codes-${safeEmail}-${siteName}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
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

  const needsTotpSetup = Boolean(session?.authenticated && session.requires_totp_setup);
  const needsTotpVerify = Boolean(session?.authenticated && session.requires_totp_verify);
  const needsPasswordChange = Boolean(
    session?.authenticated && !needsTotpSetup && !needsTotpVerify && session.requires_password_change,
  );

  return (
    <div className="min-h-screen bg-[#F4F7F8] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-[#D8E2E7] p-6 space-y-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[#00645C] font-semibold text-sm">
            <span className="w-2.5 h-2.5 rounded-full bg-[#00645C]" />
            Anggaran Sekolah KODEIN
          </div>
          <h1 className="text-xl font-bold text-[#172D36]">
            {needsTotpSetup
              ? 'Aktivasi MFA Akun Istimewa'
              : needsTotpVerify
                ? 'Verifikasi Kode TOTP'
                : needsPasswordChange
                  ? 'Ganti Password Sementara'
                  : 'Masuk ke Sistem'}
          </h1>
          <p className="text-sm text-[#52656D]">
            {needsTotpSetup
              ? 'MFA (TOTP) wajib diaktifkan saat pertama kali masuk untuk peran istimewa (Finance, Kepsek, Yayasan, Admin, Superadmin).'
              : needsTotpVerify
                ? 'Masukkan 6 digit kode dari aplikasi authenticator atau recovery code.'
                : needsPasswordChange
                  ? 'Buat password baru minimal 8 karakter sebelum melanjutkan.'
                  : 'Gunakan email atau username serta password Anda.'}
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
            <div className="grid grid-cols-2 rounded-lg bg-[#F4F7F8] p-1 text-sm font-medium">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`rounded-md py-1.5 ${
                  mode === 'login' ? 'bg-white text-[#172D36] shadow-xs' : 'text-[#52656D]'
                }`}
              >
                Masuk
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`rounded-md py-1.5 ${
                  mode === 'register' ? 'bg-white text-[#172D36] shadow-xs' : 'text-[#52656D]'
                }`}
              >
                Daftar
              </button>
            </div>

            {mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <HoneypotField value={honeypot} onChange={setHoneypot} />
                <div>
                  <label htmlFor="identifier" className="block text-sm font-medium text-[#172D36] mb-1">
                    Email atau Username
                  </label>
                  <input
                    id="identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="nama@gmail.com atau username"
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
            ) : (
              <form onSubmit={handleRegister} className="space-y-3">
                <HoneypotField value={honeypot} onChange={setHoneypot} />
                <div>
                  <label htmlFor="reg-name" className="block text-sm font-medium text-[#172D36] mb-1">
                    Nama Lengkap
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Budi Santoso"
                    className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="reg-email" className="block text-sm font-medium text-[#172D36] mb-1">
                    Email
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="budi@gmail.com"
                    className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="reg-username" className="block text-sm font-medium text-[#172D36] mb-1">
                    Username <span className="text-xs font-normal text-[#52656D]">(opsional)</span>
                  </label>
                  <input
                    id="reg-username"
                    type="text"
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    placeholder="Bisa diisi nanti di menu Akun"
                    className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="reg-password" className="block text-sm font-medium text-[#172D36] mb-1">
                    Password (min. 8 karakter)
                  </label>
                  <PasswordInput
                    id="reg-password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm hover:bg-[#004F48] disabled:opacity-60"
                >
                  {loading ? 'Mendaftarkan...' : 'Daftar (Menunggu Approval Admin)'}
                </button>
              </form>
            )}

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
              {mode === 'register' ? 'Daftar dengan Google SSO' : 'Masuk dengan Google SSO'}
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

        {needsTotpSetup && (
          <div className="space-y-4">
            {!totpSetup ? (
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
                    onClick={handleDownloadRecoveryCodes}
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
            <button
              type="button"
              onClick={handleLogout}
              className="w-full text-xs text-[#52656D] hover:underline"
            >
              Keluar
            </button>
          </div>
        )}

        {needsTotpVerify && (
          <form onSubmit={handleVerifyTotp} className="space-y-4">
            <div>
              <label htmlFor="totp-verify" className="block text-sm font-medium text-[#172D36] mb-1">
                Kode TOTP / Recovery Code
              </label>
              <input
                id="totp-verify"
                type="text"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456 atau XXXXX-XXXXX"
                className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#00645C] text-white font-medium py-2.5 text-sm"
            >
              {loading ? 'Memverifikasi...' : 'Verifikasi'}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full text-xs text-[#52656D] hover:underline"
            >
              Keluar
            </button>
          </form>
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
      </div>
    </div>
  );
}

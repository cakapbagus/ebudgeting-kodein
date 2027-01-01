import { useEffect, useState } from 'react';

interface AccountProfile {
  id: string;
  email: string;
  username: string | null;
  display_name: string;
  active_role: string;
  roles: string[];
  google_linked: boolean;
  google_manageable: boolean;
  google_can_unlink: boolean;
  mfa_verified: boolean;
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const googleLinkKey = 'kodein.google-link';

export function AccountPage() {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [username, setUsername] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [googleMessage, setGoogleMessage] = useState('');

  async function loadAccount() {
    const res = await fetch('/api/app/akun', { credentials: 'include' });
    if (res.ok) {
      const data = (await res.json()) as AccountProfile;
      setProfile(data);
      setUsername(data.username ?? '');
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (!params.has('access_token') && !params.has('error')) {
      void loadAccount();
      return;
    }

    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    const requested = sessionStorage.getItem(googleLinkKey) === 'pending';
    sessionStorage.removeItem(googleLinkKey);
    const accessToken = params.get('access_token');
    const providerToken = params.get('provider_token');
    if (!requested || !accessToken || !providerToken) {
      setGoogleError('Penautan Google tidak selesai. Silakan coba lagi.');
      void loadAccount();
      return;
    }
    void updateGoogleLink({ access_token: accessToken, provider_token: providerToken });
  }, []);

  async function updateGoogleLink(tokens?: { access_token: string; provider_token: string }) {
    setGoogleBusy(true);
    setGoogleError('');
    setGoogleMessage('');
    try {
      const res = await fetch('/api/app/akun/google', {
        method: tokens ? 'POST' : 'DELETE',
        credentials: 'include',
        headers: tokens ? { 'Content-Type': 'application/json' } : undefined,
        body: tokens ? JSON.stringify(tokens) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json();
      if (res.ok) {
        setProfile((current) => current && { ...current, google_linked: Boolean(tokens) });
        setGoogleMessage(tokens ? 'Google berhasil ditautkan.' : 'Tautan Google berhasil dilepas.');
      } else {
        setGoogleError(data.message ?? 'Gagal memperbarui tautan Google.');
      }
    } catch {
      setGoogleError('Gagal terhubung ke server. Silakan coba lagi.');
    } finally {
      if (tokens) {
        await loadAccount().catch(() => setGoogleError('Gagal memuat profil akun.'));
      }
      setGoogleBusy(false);
    }
  }

  function startGoogleLink() {
    if (!supabaseUrl || supabaseUrl.includes('your-project')) {
      setGoogleMessage('');
      setGoogleError('Google SSO belum dikonfigurasi.');
      return;
    }
    const authorizeUrl = new URL('/auth/v1/authorize', supabaseUrl);
    authorizeUrl.search = new URLSearchParams({
      provider: 'google',
      redirect_to: `${window.location.origin}/akun`,
      prompt: 'select_account',
    }).toString();
    sessionStorage.setItem(googleLinkKey, 'pending');
    window.location.assign(authorizeUrl);
  }

  async function handleSaveUsername(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const res = await fetch('/api/app/akun/username', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal menyimpan username.');
        return;
      }
      setMessage('Username berhasil disimpan. Anda kini bisa masuk menggunakan username ini.');
      await loadAccount();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  }

  if (!profile) {
    return <div role="status" className="text-sm text-[#52656D]">{googleError || (googleBusy ? 'Memverifikasi Google SSO...' : 'Memuat profil akun...')}</div>;
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-xl font-bold text-[#172D36]">Akun Saya</h1>
        <p className="text-sm text-[#52656D]">
          Kelola identitas masuk, username opsional, dan status tautan Google SSO.
        </p>
      </div>

      <div className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-[#52656D]">Nama</span>
          <span className="font-medium text-[#172D36]">{profile.display_name}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-[#52656D]">Email</span>
          <span className="min-w-0 break-all text-right font-mono text-[#172D36]">{profile.email}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#52656D]">Google SSO</span>
          <span
            className={`text-xs font-medium px-2 py-0.5 rounded ${
              profile.google_linked
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {profile.google_linked ? 'Tertaut' : 'Belum tertaut'}
          </span>
        </div>
        {profile.google_manageable && (
          <div className="space-y-2 border-t border-[#D8E2E7] pt-3">
            <p className="text-xs text-[#52656D]">
              {profile.google_linked
                ? profile.google_can_unlink
                  ? 'Setelah tautan dilepas, masuk dengan kata sandi akun Anda.'
                  : 'Akun memerlukan kata sandi sebelum tautan Google dapat dilepas.'
                : 'Pilih akun Google yang belum tertaut ke akun aplikasi lain.'}
            </p>
            <button
              type="button"
              disabled={googleBusy || (profile.google_linked && !profile.google_can_unlink)}
              onClick={() => profile.google_linked ? void updateGoogleLink() : startGoogleLink()}
              className="min-h-11 rounded-lg border border-[#C6D5DC] px-4 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8] focus-visible:outline-2 focus-visible:outline-[#00645C] disabled:opacity-60"
            >
              {googleBusy ? 'Memproses...' : profile.google_linked ? 'Lepas tautan Google' : 'Tautkan Google'}
            </button>
          </div>
        )}
        {googleError && <p role="alert" className="text-xs text-red-700">{googleError}</p>}
        {googleMessage && <p role="status" className="text-xs text-emerald-800">{googleMessage}</p>}
      </div>

      <form
        onSubmit={handleSaveUsername}
        className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3"
      >
        <h2 className="text-sm font-semibold text-[#172D36]">Username (Opsional)</h2>
        <p className="text-xs text-[#52656D]">
          Jika disetel, Anda dapat masuk menggunakan username selain email.
        </p>
        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        {message && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
            {message}
          </div>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            required
            minLength={3}
            maxLength={40}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="mis. budi.staf"
            className="flex-1 rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#00645C] text-white px-4 py-2 text-sm font-medium hover:bg-[#004F48]"
          >
            {saving ? 'Menyimpan...' : 'Simpan'}
          </button>
        </div>
      </form>
    </div>
  );
}

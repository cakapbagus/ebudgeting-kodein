import { useEffect, useState } from 'react';

interface AccountProfile {
  id: string;
  email: string;
  username: string | null;
  display_name: string;
  active_role: string;
  roles: string[];
  google_linked: boolean;
  mfa_verified: boolean;
}

export function AccountPage() {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [username, setUsername] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function loadAccount() {
    const res = await fetch('/api/app/akun', { credentials: 'include' });
    if (res.ok) {
      const data = (await res.json()) as AccountProfile;
      setProfile(data);
      setUsername(data.username ?? '');
    }
  }

  useEffect(() => {
    void loadAccount();
  }, []);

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
    return <div className="text-sm text-[#52656D]">Memuat profil akun...</div>;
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
        <div className="flex justify-between">
          <span className="text-[#52656D]">Email</span>
          <span className="font-mono text-[#172D36]">{profile.email}</span>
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

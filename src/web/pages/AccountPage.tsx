import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useEffect, useState } from 'react';
import { MfaManagementCard } from '../components/MfaManagementCard';
import { PasswordInput } from '../components/PasswordInput';
import { apiJson, formatRupiah } from '../lib/format';
import type { MfaSummary } from '../lib/mfa';
import { getRoleLabel } from '../role-labels';

interface DelegationRow {
  id: string;
  grantor_name: string;
  grantor_role: string;
  delegate_name: string;
  permission: string;
  limit_rp: number | null;
  reason: string;
  starts_at: string;
  ends_at: string;
  revoked_at: string | null;
}

interface DelegationCandidate {
  id: string;
  display_name: string;
  username: string | null;
  roles: string[];
}

interface AccountProfile {
  id: string;
  username: string | null;
  display_name: string;
  active_role: string;
  roles: string[];
  google_linked: boolean;
  google_manageable: boolean;
  google_can_unlink: boolean;
  has_password: boolean;
  discord_linked?: boolean;
  discord_id?: string | null;
  mfa_verified: boolean;
  mfa?: MfaSummary;
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const googleLinkKey = 'kodein.google-link';
const googleReauthKey = 'kodein.google-reauth';

export function AccountPage() {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [username, setUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [confirmSetupPassword, setConfirmSetupPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwMessage, setPwMessage] = useState('');
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [googleMessage, setGoogleMessage] = useState('');
  const [delegations, setDelegations] = useState<DelegationRow[]>([]);
  const [candidates, setCandidates] = useState<DelegationCandidate[]>([]);
  const [delegateId, setDelegateId] = useState('');
  const [delPermission, setDelPermission] = useState('operating.approve.school');
  const [delLimitRp, setDelLimitRp] = useState('');
  const [delStartsAt, setDelStartsAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [delEndsAt, setDelEndsAt] = useState(() =>
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16),
  );
  const [delReason, setDelReason] = useState('');
  const [delMsg, setDelMsg] = useState('');
  const [discordIdInput, setDiscordIdInput] = useState('');
  const [discordMsg, setDiscordMsg] = useState('');
  const [autoAllowed, setAutoAllowed] = useState(false);
  const [autoTech, setAutoTech] = useState(false);
  const [autoApproval, setAutoApproval] = useState(false);
  const [autoMsg, setAutoMsg] = useState('');
  const [pushCount, setPushCount] = useState(0);
  const [pushMsg, setPushMsg] = useState('');

  async function loadAccount() {
    const res = await fetch('/api/app/akun', { credentials: 'include' });
    if (res.ok) {
      const data = (await res.json()) as AccountProfile;
      setProfile(data);
      setUsername(data.username ?? '');
      setDiscordIdInput(data.discord_id ?? '');
      if (data.id === 'env-superadmin') return;
    }
    const delRes = await fetch('/api/app/delegasi', { credentials: 'include' });
    if (delRes.ok) {
      const delData = (await delRes.json()) as {
        items: DelegationRow[];
        candidates: DelegationCandidate[];
      };
      setDelegations(delData.items ?? []);
      setCandidates(delData.candidates ?? []);
      if (!delegateId && delData.candidates?.[0]) {
        setDelegateId(delData.candidates[0].id);
      }
    }
    const autoRes = await fetch('/api/app/akun/otomatisasi', { credentials: 'include' });
    if (autoRes.ok) {
      const a = (await autoRes.json()) as {
        allowed: boolean;
        technical_enabled: boolean;
        approval_enabled: boolean;
      };
      setAutoAllowed(a.allowed);
      setAutoTech(a.technical_enabled);
      setAutoApproval(a.approval_enabled);
    }
    const pushRes = await fetch('/api/app/notifikasi/push', { credentials: 'include' });
    if (pushRes.ok) {
      const p = (await pushRes.json()) as { subscriptions: unknown[] };
      setPushCount(p.subscriptions?.length ?? 0);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (!params.has('access_token') && !params.has('error')) {
      void loadAccount();
      return;
    }

    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    const requestedLink = sessionStorage.getItem(googleLinkKey) === 'pending';
    const requestedReauth = sessionStorage.getItem(googleReauthKey) === 'pending';
    sessionStorage.removeItem(googleLinkKey);
    sessionStorage.removeItem(googleReauthKey);
    const accessToken = params.get('access_token');
    const providerToken = params.get('provider_token');
    if (requestedReauth) {
      if (!accessToken || !providerToken) {
        setGoogleError('Verifikasi ulang Google tidak selesai. Silakan coba lagi.');
        void loadAccount();
        return;
      }
      void (async () => {
        setGoogleBusy(true);
        setGoogleError('');
        setGoogleMessage('');
        try {
          const res = await fetch('/api/app/auth/mfa/reauth', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'google',
              access_token: accessToken,
              provider_token: providerToken,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            setGoogleMessage('Verifikasi ulang Google berhasil. Silakan lanjutkan perubahan MFA Anda.');
          } else {
            setGoogleError(data.message ?? 'Verifikasi ulang Google gagal.');
          }
        } catch {
          setGoogleError('Gagal terhubung ke server.');
        } finally {
          await loadAccount().catch(() => {});
          setGoogleBusy(false);
        }
      })();
      return;
    }
    if (!requestedLink || !accessToken || !providerToken) {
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

  function startGoogleOAuth(storageKey: string) {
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
    sessionStorage.setItem(storageKey, 'pending');
    window.location.assign(authorizeUrl);
  }

  function startGoogleLink() {
    startGoogleOAuth(googleLinkKey);
  }

  function startGoogleReauth() {
    startGoogleOAuth(googleReauthKey);
  }

  async function handleSaveUsername(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    if (profile && !profile.has_password) {
      if (setupPassword.length < 8) {
        setError('Password minimal 8 karakter.');
        return;
      }
      if (setupPassword !== confirmSetupPassword) {
        setError('Password dan konfirmasi password harus sama.');
        return;
      }
    }
    setSaving(true);
    try {
      const payload: { username: string; password?: string } = { username };
      if (profile && !profile.has_password) {
        payload.password = setupPassword;
      }
      const res = await fetch('/api/app/akun/username', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal menyimpan username.');
        return;
      }
      setSetupPassword('');
      setConfirmSetupPassword('');
      setMessage(
        profile && !profile.has_password
          ? 'Username dan password berhasil disimpan. Anda kini bisa masuk menggunakan username ini.'
          : 'Username berhasil disimpan. Anda kini bisa masuk menggunakan username ini.',
      );
      await loadAccount();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    setPwMessage('');
    if (newPassword.length < 8) {
      setPwError('Password baru minimal 8 karakter.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('Password baru dan konfirmasi harus sama.');
      return;
    }
    setPwSaving(true);
    try {
      const res = await fetch('/api/app/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPwError(data.message ?? 'Gagal mengubah password.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwMessage('Password berhasil diperbarui.');
    } catch {
      setPwError('Gagal terhubung ke server.');
    } finally {
      setPwSaving(false);
    }
  }

  if (!profile) {
    return <div role="status" className="text-sm text-[#52656D]">{googleError || (googleBusy ? 'Memverifikasi Google SSO...' : 'Memuat profil akun...')}</div>;
  }

  const isSuperadmin = profile.id === 'env-superadmin';

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-xl font-bold text-[#172D36]">Akun Saya</h1>

      <div className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-[#52656D]">Nama</span>
          <span className="font-medium text-[#172D36]">{profile.display_name}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-[#52656D]">Peran aktif</span>
          <span className="font-medium text-[#172D36]">
            {isSuperadmin ? 'Superadmin' : getRoleLabel(profile.active_role)}
          </span>
        </div>
        <div className="flex justify-between gap-3" hidden={isSuperadmin && !profile.username}>
          <span className="text-[#52656D]">Username</span>
          <span className="min-w-0 break-all text-right font-mono text-[#172D36]">
            {profile.username ? `@${profile.username}` : 'Belum diatur'}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#52656D]">Status MFA (T14)</span>
          <span
            className={`text-xs font-medium px-2 py-0.5 rounded ${
              profile.mfa_verified
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-800'
            }`}
          >
            {profile.mfa_verified ? 'Terverifikasi' : 'Belum terverifikasi'}
          </span>
        </div>
        <div className="flex justify-between" hidden={isSuperadmin}>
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
                  ? 'Setelah tautan dilepas, masuk dengan username dan kata sandi akun Anda.'
                  : 'Akun memerlukan username dan kata sandi sebelum tautan Google dapat dilepas.'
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

      {profile.mfa && (
        <MfaManagementCard
          accountLabel={profile.username ?? profile.display_name}
          mfa={profile.mfa}
          mfaVerified={profile.mfa_verified}
          hasPassword={profile.has_password}
          googleLinked={profile.google_linked}
          onStartGoogleReauth={profile.google_linked ? startGoogleReauth : undefined}
          onChanged={loadAccount}
        />
      )}

      {profile.id !== 'env-superadmin' && (
      <form
        onSubmit={handleSaveUsername}
        className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3"
      >
        <h2 className="text-sm font-semibold text-[#172D36]">
          {profile.has_password ? 'Username Login' : 'Atur Username & Password Login'}
        </h2>
        <p className="text-xs text-[#52656D]">
          {profile.has_password
            ? 'Gunakan username ini bersama password untuk masuk tanpa Google SSO.'
            : 'Untuk masuk tanpa Google SSO, atur username sekaligus password (minimal 8 karakter).'}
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
        <div className="space-y-3">
          <div>
            <label htmlFor="account-username" className="block text-xs font-medium text-[#172D36] mb-1">
              Username
            </label>
            <input
              id="account-username"
              type="text"
              required
              minLength={3}
              maxLength={40}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="mis. budi.staf"
              className="w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
            />
          </div>
          {!profile.has_password && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="setup-password" className="block text-xs font-medium text-[#172D36] mb-1">
                  Password (min. 8 karakter)
                </label>
                <PasswordInput
                  id="setup-password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="confirm-setup-password" className="block text-xs font-medium text-[#172D36] mb-1">
                  Konfirmasi Password
                </label>
                <PasswordInput
                  id="confirm-setup-password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmSetupPassword}
                  onChange={(e) => setConfirmSetupPassword(e.target.value)}
                />
              </div>
            </div>
          )}
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#00645C] text-white px-4 py-2 text-sm font-medium hover:bg-[#004F48] disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : profile.has_password ? 'Simpan Username' : 'Simpan Username & Password'}
          </button>
        </div>
      </form>
      )}

      {profile.has_password && profile.id !== 'env-superadmin' && (
        <form
          onSubmit={handleChangePassword}
          className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3"
        >
          <h2 className="text-sm font-semibold text-[#172D36]">Ubah Password</h2>
          {pwError && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
              {pwError}
            </div>
          )}
          {pwMessage && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
              {pwMessage}
            </div>
          )}
          <div className="space-y-3">
            <div>
              <label htmlFor="current-password" className="block text-xs font-medium text-[#172D36] mb-1">
                Password Saat Ini
              </label>
              <PasswordInput
                id="current-password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="new-password" className="block text-xs font-medium text-[#172D36] mb-1">
                  Password Baru (min. 8 karakter)
                </label>
                <PasswordInput
                  id="new-password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="confirm-new-password" className="block text-xs font-medium text-[#172D36] mb-1">
                  Konfirmasi Password Baru
                </label>
                <PasswordInput
                  id="confirm-new-password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={pwSaving}
              className="rounded-lg bg-[#00645C] text-white px-4 py-2 text-sm font-medium hover:bg-[#004F48] disabled:opacity-60"
            >
              {pwSaving ? 'Menyimpan...' : 'Ubah Password'}
            </button>
          </div>
        </form>
      )}

      {hasRolePermission(profile.active_role as RoleCode, 'delegation.manage') && (
        <section className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#172D36]">Delegasi Sementara Saat Cuti (D14)</h2>
            <p className="text-xs text-[#52656D]">
              Tetapkan penerima berwenang, batas nominal, dan periode aktif. Hak berakhir otomatis saat periode selesai.
            </p>
          </div>
          {delMsg && (
            <div className="rounded-lg border border-[#D8E2E7] bg-[#F4F7F8] px-3 py-2 text-xs text-[#172D36]">
              {delMsg}
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setDelMsg('');
              try {
                await apiJson('/api/app/delegasi', {
                  method: 'POST',
                  body: JSON.stringify({
                    delegate_id: delegateId,
                    permission: delPermission,
                    limit_rp: delLimitRp.trim() ? String(Math.round(Number(delLimitRp))) : undefined,
                    starts_at: new Date(delStartsAt).toISOString(),
                    ends_at: new Date(delEndsAt).toISOString(),
                    reason: delReason.trim(),
                  }),
                });
                setDelMsg('Delegasi berhasil dibuat.');
                setDelReason('');
                await loadAccount();
              } catch (err) {
                setDelMsg((err as Error).message);
              }
            }}
            className="grid gap-3 sm:grid-cols-2 text-xs"
          >
            <label>
              Penerima delegasi
              <select
                value={delegateId}
                onChange={(e) => setDelegateId(e.target.value)}
                required
                className="mt-1 min-h-10 w-full rounded-lg border border-[#C6D5DC] px-2.5 text-sm"
              >
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.display_name} ({c.roles.join(', ')})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Izin yang didelegasikan
              <select
                value={delPermission}
                onChange={(e) => setDelPermission(e.target.value)}
                className="mt-1 min-h-10 w-full rounded-lg border border-[#C6D5DC] px-2.5 text-sm"
              >
                <option value="operating.approve.school">Persetujuan Operasional Sekolah</option>
                <option value="operating.approve.foundation">Persetujuan Operasional Yayasan</option>
                <option value="goods.technical.review">Pemeriksaan Teknis Sarpras</option>
                <option value="capex.approve">Persetujuan Belanja Modal (CapEx)</option>
                <option value="receipt.exception.approve">Pengecualian Nota Mikro</option>
              </select>
            </label>
            <label>
              Batas nominal Rp (opsional)
              <input
                type="number"
                min={0}
                value={delLimitRp}
                onChange={(e) => setDelLimitRp(e.target.value)}
                placeholder="Kosongkan jika tanpa batas"
                className="mt-1 min-h-10 w-full rounded-lg border border-[#C6D5DC] px-2.5 text-sm"
              />
            </label>
            <label>
              Alasan delegasi (wajib)
              <input
                type="text"
                required
                value={delReason}
                onChange={(e) => setDelReason(e.target.value)}
                placeholder="Mis. Cuti tahunan"
                className="mt-1 min-h-10 w-full rounded-lg border border-[#C6D5DC] px-2.5 text-sm"
              />
            </label>
            <label>
              Mulai
              <input
                type="datetime-local"
                required
                value={delStartsAt}
                onChange={(e) => setDelStartsAt(e.target.value)}
                className="mt-1 min-h-10 w-full rounded-lg border border-[#C6D5DC] px-2.5 text-sm"
              />
            </label>
            <label>
              Berakhir
              <input
                type="datetime-local"
                required
                value={delEndsAt}
                onChange={(e) => setDelEndsAt(e.target.value)}
                className="mt-1 min-h-10 w-full rounded-lg border border-[#C6D5DC] px-2.5 text-sm"
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004F48]"
              >
                Aktifkan Delegasi
              </button>
            </div>
          </form>

          {delegations.length > 0 && (
            <div className="space-y-2 border-t border-[#D8E2E7] pt-3">
              <h3 className="text-xs font-semibold text-[#52656D]">Riwayat Delegasi</h3>
              {delegations.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F4F7F8] p-2.5 text-xs"
                >
                  <div>
                    <p className="font-medium text-[#172D36]">
                      {d.grantor_name} → {d.delegate_name} ({d.permission})
                    </p>
                    <p className="text-[#52656D]">
                      {d.reason} • Batas: {d.limit_rp ? formatRupiah(d.limit_rp) : 'Tanpa batas'} •{' '}
                      {d.revoked_at ? 'Dicabut' : `s/d ${d.ends_at.slice(0, 10)}`}
                    </p>
                  </div>
                  {!d.revoked_at && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/app/delegasi/${d.id}`, {
                          method: 'DELETE',
                          credentials: 'include',
                        });
                        setDelMsg('Delegasi dicabut.');
                        await loadAccount();
                      }}
                      className="rounded border border-[#96252A] px-2.5 py-1 text-xs font-medium text-[#96252A] hover:bg-red-50"
                    >
                      Cabut
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {autoAllowed && (
        <section className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3">
          <h2 className="text-sm font-semibold text-[#172D36]">
            Persetujuan Otomatis Pengajuan Berulang (F07/D5)
          </h2>
          <p className="text-xs text-[#52656D]">
            Hanya berlaku untuk templat berulang yang sudah disahkan, nominal/rekening tidak berubah, pagu cukup, dan lolos pemeriksaan anti-splitting 7 hari.
          </p>
          {autoMsg && <p className="text-xs text-emerald-800">{autoMsg}</p>}
          <div className="space-y-2 text-sm">
            {profile.active_role === 'sarpras' && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={autoTech}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setAutoTech(next);
                    await apiJson('/api/app/akun/otomatisasi', {
                      method: 'PATCH',
                      body: JSON.stringify({ technical_enabled: next }),
                    });
                    setAutoMsg('Pengaturan otomatisasi tahap teknis diperbarui.');
                  }}
                />
                Aktifkan pemeriksaan teknis otomatis untuk templat berulang
              </label>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoApproval}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setAutoApproval(next);
                  await apiJson('/api/app/akun/otomatisasi', {
                    method: 'PATCH',
                    body: JSON.stringify({ approval_enabled: next }),
                  });
                  setAutoMsg('Pengaturan persetujuan otomatis diperbarui.');
                }}
              />
              Aktifkan persetujuan otomatis tahap keputusan untuk peran aktif
            </label>
          </div>
        </section>
      )}

      <section hidden={isSuperadmin} className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3">
        <h2 className="text-sm font-semibold text-[#172D36]">Notifikasi Discord DM (F11)</h2>
        <p className="text-xs text-[#52656D]">
          Tautkan Discord User ID Anda untuk menerima pemberitahuan status pengajuan satu arah lewat DM.
        </p>
        {discordMsg && <p className="text-xs text-[#172D36]">{discordMsg}</p>}
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={discordIdInput}
            onChange={(e) => setDiscordIdInput(e.target.value)}
            placeholder="Discord User ID (17–22 digit)"
            className="flex-1 min-h-10 rounded-lg border border-[#C6D5DC] px-3 text-sm"
          />
          <button
            type="button"
            onClick={async () => {
              setDiscordMsg('');
              try {
                await apiJson('/api/app/akun/discord', {
                  method: 'POST',
                  body: JSON.stringify({ discord_id: discordIdInput }),
                });
                setDiscordMsg('Akun Discord berhasil ditautkan.');
                await loadAccount();
              } catch (err) {
                setDiscordMsg((err as Error).message);
              }
            }}
            className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004F48]"
          >
            Tautkan Discord
          </button>
          {profile.discord_linked && (
            <button
              type="button"
              onClick={async () => {
                await apiJson('/api/app/akun/discord', { method: 'DELETE' });
                setDiscordMsg('Tautan Discord dilepas.');
                await loadAccount();
              }}
              className="min-h-10 rounded-lg border border-[#96252A] px-3 text-sm font-medium text-[#96252A]"
            >
              Putus Tautan
            </button>
          )}
        </div>
      </section>

      <section hidden={isSuperadmin} className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3">
        <h2 className="text-sm font-semibold text-[#172D36]">Notifikasi Perangkat / Web Push (F10)</h2>
        <p className="text-xs text-[#52656D]">
          Perangkat terdaftar: <strong>{pushCount}</strong>. Pada iPhone/iPad, tambahkan aplikasi ke Layar Utama terlebih dahulu lalu buka dari Layar Utama sebelum mengaktifkan notifikasi.
        </p>
        {pushMsg && <p className="text-xs text-[#172D36]">{pushMsg}</p>}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              setPushMsg('');
              if (typeof Notification === 'undefined') {
                setPushMsg('Browser ini tidak mendukung Web Push.');
                return;
              }
              const perm = await Notification.requestPermission();
              if (perm !== 'granted') {
                setPushMsg('Izin notifikasi ditolak. Pusat notifikasi di aplikasi tetap aktif.');
                return;
              }
              await apiJson('/api/app/notifikasi/push', {
                method: 'POST',
                body: JSON.stringify({
                  endpoint: `browser://${window.location.origin}/${crypto.randomUUID()}`,
                  p256dh: 'local-browser-key',
                  auth: 'local-browser-auth',
                }),
              });
              setPushMsg('Notifikasi perangkat diaktifkan.');
              await loadAccount();
            }}
            className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004F48]"
          >
            Aktifkan Notifikasi
          </button>
          {pushCount > 0 && (
            <button
              type="button"
              onClick={async () => {
                await apiJson('/api/app/notifikasi/push', { method: 'DELETE', body: JSON.stringify({}) });
                setPushMsg('Notifikasi perangkat dinonaktifkan.');
                await loadAccount();
              }}
              className="min-h-10 rounded-lg border border-[#C6D5DC] px-4 text-sm font-medium text-[#172D36]"
            >
              Nonaktifkan Notifikasi
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

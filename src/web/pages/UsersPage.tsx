import {
  ADDON_ROLES,
  type AllRoleCode,
  PRIMARY_ROLES,
  type PrimaryRoleCode,
  type RoleCode,
  SUPERADMIN_ROLE,
  validateRoleSelection,
} from '@shared/permissions';
import { useCallback, useEffect, useState } from 'react';
import { MfaStepUpModal } from '../components/MfaStepUpModal';
import {
  type FreshAuthRequirement,
  type MfaSummary,
  parseFreshAuthRequirement,
} from '../lib/mfa';
import { ROLE_LABELS } from '../role-labels';

interface ManagedUser {
  id: string;
  username: string | null;
  display_name: string;
  status: 'active' | 'inactive' | 'pending' | 'rejected';
  roles: RoleCode[];
  google_linked?: boolean;
  totp_enabled: boolean;
  passkey_count?: number;
  mfa_enabled?: boolean;
  mfa_required?: boolean;
  must_change_password: boolean;
  active_sessions: number;
}

const USER_STATUS_LABELS: Record<ManagedUser['status'], string> = {
  active: 'Aktif',
  inactive: 'Inaktif',
  pending: 'Menunggu Persetujuan',
  rejected: 'Ditolak',
};

interface UsersPageProps {
  currentUserId?: string;
  canEditPrivilegedUsers?: boolean;
  canResetMfa?: boolean;
  actorMfa?: MfaSummary | null;
}

function RoleChoices({ user, defaultRoles }: { user: ManagedUser; defaultRoles: RoleCode[] }) {
  const defaultPrimary =
    PRIMARY_ROLES.find((role) => defaultRoles.includes(role)) ?? 'staff';

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-xs font-medium text-[#172D36]">Peran untuk {user.display_name}</legend>
      <div className="space-y-1">
        <div className="text-[11px] font-medium text-[#52656D]">
          Peran Utama (wajib pilih salah satu)
        </div>
        <div className="flex flex-wrap gap-2">
          {PRIMARY_ROLES.map((role) => (
            <label
              key={role}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#D8E2E7] bg-[#F4F7F8] px-2.5 py-1.5 text-xs"
            >
              <input
                type="radio"
                name="primary_role"
                value={role}
                defaultChecked={defaultPrimary === role}
              />
              {ROLE_LABELS[role]}
            </label>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <div className="text-[11px] font-medium text-[#52656D]">
          Peran Tambahan (opsional, bebas)
        </div>
        <div className="flex flex-wrap gap-2">
          {ADDON_ROLES.map((role) => (
            <label
              key={role}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs text-violet-800"
            >
              <input
                type="checkbox"
                name="addon_roles"
                value={role}
                defaultChecked={defaultRoles.includes(role)}
              />
              {ROLE_LABELS[role]}
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}

export function UsersPage({
  currentUserId,
  canEditPrivilegedUsers = false,
  canResetMfa = false,
  actorMfa = null,
}: UsersPageProps = {}) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [editingUserId, setEditingUserId] = useState<string>();
  const [resetMfaUserId, setResetMfaUserId] = useState<string | null>(null);
  const [resetMfaReason, setResetMfaReason] = useState('');
  const [stepUpReq, setStepUpReq] = useState<FreshAuthRequirement | null>(null);
  const [pendingReset, setPendingReset] = useState<{ user: ManagedUser; reason: string } | null>(
    null,
  );
  const [savingUser, setSavingUser] = useState(false);
  const [tempPasswordBanner, setTempPasswordBanner] = useState<{
    label: string;
    password: string;
    copyMessage?: string;
  } | null>(null);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [selectedPrimaryRole, setSelectedPrimaryRole] = useState<PrimaryRoleCode>('staff');
  const [selectedAddonRoles, setSelectedAddonRoles] = useState<RoleCode[]>([]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/app/pengguna', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? 'Gagal memuat daftar pengguna.');
        return;
      }
      setUsers(data.items ?? []);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  function toggleAddonRole(role: RoleCode) {
    setSelectedAddonRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    const roles: RoleCode[] = [selectedPrimaryRole, ...selectedAddonRoles];
    const check = validateRoleSelection(roles);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    setError('');
    const res = await fetch('/api/app/pengguna', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        username,
        display_name: displayName,
        roles,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? 'Gagal membuat pengguna.');
      return;
    }
    setTempPasswordBanner({
      label: `Password sementara untuk ${data.user.username ?? data.user.display_name} (wajib diganti saat login pertama):`,
      password: data.temp_password,
    });
    setUsername('');
    setDisplayName('');
    setSelectedPrimaryRole('staff');
    setSelectedAddonRoles([]);
    await loadUsers();
  }

  function canEditUser({ roles }: { roles: readonly AllRoleCode[] }) {
    return canEditPrivilegedUsers || (!roles.includes('admin') && !roles.includes(SUPERADMIN_ROLE));
  }

  async function handleToggleStatus(user: ManagedUser) {
    const nextStatus = user.status === 'active' ? 'inactive' : 'active';
    await fetch(`/api/app/pengguna/${user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadUsers();
  }

  async function handleResetPassword(user: ManagedUser) {
    const res = await fetch(`/api/app/pengguna/${user.id}/reset-password`, {
      method: 'POST',
      credentials: 'include',
    });
    const data = await res.json();
    if (res.ok) {
      setTempPasswordBanner({
        label: `Password sementara baru untuk ${user.username ?? user.display_name} (${data.revoked_sessions} sesi dicabut):`,
        password: data.temp_password,
      });
      await loadUsers();
    }
  }

  async function copyTempPassword() {
    if (!tempPasswordBanner) return;

    let copyMessage = 'Password disalin.';
    try {
      await navigator.clipboard.writeText(tempPasswordBanner.password);
    } catch {
      copyMessage = 'Gagal menyalin. Salin password secara manual.';
    }
    setTempPasswordBanner((banner) =>
      banner?.password === tempPasswordBanner.password ? { ...banner, copyMessage } : banner,
    );
  }

  async function handleRevokeSessions(user: ManagedUser) {
    await fetch(`/api/app/pengguna/${user.id}/cabut-sesi`, {
      method: 'POST',
      credentials: 'include',
    });
    await loadUsers();
  }

  async function executeResetMfa(user: ManagedUser, reason: string) {
    setSavingUser(true);
    setError('');
    setInfoMessage('');
    try {
      const res = await fetch(`/api/app/pengguna/${user.id}/reset-mfa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const req = parseFreshAuthRequirement(data);
        if (req) {
          setPendingReset({ user, reason });
          setStepUpReq(req);
          return;
        }
        setError(data.message ?? 'Gagal mereset MFA pengguna.');
        return;
      }
      setResetMfaUserId(null);
      setResetMfaReason('');
      setInfoMessage(
        `MFA untuk ${user.display_name} berhasil direset (${data.removed_passkeys ?? 0} passkey dihapus, ${data.revoked_sessions ?? 0} sesi dicabut).`,
      );
      await loadUsers();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setSavingUser(false);
    }
  }

  async function saveUserAction(path: string, method: 'POST' | 'PATCH', roles?: RoleCode[]) {
    setSavingUser(true);
    setError('');
    try {
      const res = await fetch(`/api/app/pengguna/${path}`, {
        method,
        credentials: 'include',
        ...(roles && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roles }),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.message ?? 'Gagal menyimpan perubahan pengguna.');
        return;
      }
      setEditingUserId(undefined);
      await loadUsers();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setSavingUser(false);
    }
  }

  function submitRoles(e: React.FormEvent<HTMLFormElement>, user: ManagedUser, approve: boolean) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const primaryValue = formData.get('primary_role');
    const addonValues = formData.getAll('addon_roles');
    const roles: RoleCode[] = [
      ...PRIMARY_ROLES.filter((role) => role === primaryValue),
      ...ADDON_ROLES.filter((role) => addonValues.includes(role)),
    ];
    const check = validateRoleSelection(roles);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    void saveUserAction(approve ? `${user.id}/approve` : user.id, approve ? 'POST' : 'PATCH', roles);
  }

  async function handleReject(user: ManagedUser) {
    await fetch(`/api/app/pengguna/${user.id}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ reason: 'Ditolak oleh administrator.' }),
    });
    await loadUsers();
  }

  const visibleUsers = users.filter((user) => user.id !== currentUserId);
  const pendingUsers = visibleUsers.filter((u) => u.status === 'pending');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-[#172D36]">Manajemen Pengguna</h1>
        <p className="text-sm text-[#52656D]">
          Kelola akun, persetujuan pendaftaran, peran, status aktif, reset password, dan sesi.
        </p>
      </div>

      {pendingUsers.length > 0 && (
        <div className="bg-amber-50 rounded-xl border border-amber-200 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-amber-900">
            Menunggu Persetujuan ({pendingUsers.length})
          </h2>
          <div className="space-y-2">
            {pendingUsers.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg border border-amber-200 p-3"
              >
                <div className="text-xs">
                  <div className="font-medium text-[#172D36]">
                    {u.display_name}{' '}
                    {u.google_linked && (
                      <span className="ml-1 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">
                        Google SSO
                      </span>
                    )}
                  </div>
                  <div className="text-[#52656D]">
                    {u.username ? `@${u.username}` : 'Belum atur username'}
                  </div>
                </div>
                <form className="w-full space-y-2" onSubmit={(e) => submitRoles(e, u, true)}>
                  <RoleChoices user={u} defaultRoles={u.roles.length ? u.roles : ['staff']} />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={savingUser}
                      className="rounded-lg bg-[#00645C] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#004F48] disabled:opacity-50"
                    >
                      Setujui
                    </button>
                    <button
                      type="button"
                      disabled={savingUser}
                      onClick={() => void handleReject(u)}
                      className="rounded-lg border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Tolak
                    </button>
                  </div>
                </form>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {infoMessage && (
        <div role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-800">
          {infoMessage}
        </div>
      )}

      {tempPasswordBanner && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 space-y-1">
          <div className="text-sm font-medium text-amber-900">{tempPasswordBanner.label}</div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="bg-white px-3 py-1.5 rounded border border-amber-200 font-mono text-sm font-bold">
              {tempPasswordBanner.password}
            </code>
            <button
              type="button"
              onClick={() => void copyTempPassword()}
              className="rounded border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-amber-900 hover:bg-amber-100"
            >
              Salin
            </button>
          </div>
          <div role="status" className="text-xs text-amber-800">
            {tempPasswordBanner.copyMessage ?? 'Salin sekarang — password ini hanya ditampilkan sekali.'}
          </div>
        </div>
      )}

      <form
        onSubmit={handleCreateUser}
        className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3"
      >
        <h2 className="text-sm font-semibold text-[#172D36]">Tambah Pengguna Baru</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="text"
            required
            aria-label="Username"
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
          />
          <input
            type="text"
            aria-label="Nama tampilan (opsional)"
            placeholder="Nama tampilan (opsional)"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-2">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[#52656D]">
              Peran Utama (wajib pilih salah satu)
            </div>
            <div className="flex flex-wrap gap-2">
              {PRIMARY_ROLES.map((role) => (
                <label
                  key={role}
                  className="inline-flex items-center gap-1.5 text-xs bg-[#F4F7F8] px-2.5 py-1.5 rounded-lg border border-[#D8E2E7] cursor-pointer"
                >
                  <input
                    type="radio"
                    name="create_primary_role"
                    checked={selectedPrimaryRole === role}
                    onChange={() => setSelectedPrimaryRole(role)}
                  />
                  {ROLE_LABELS[role]}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-[#52656D]">
              Peran Tambahan (opsional, bebas)
            </div>
            <div className="flex flex-wrap gap-2">
              {ADDON_ROLES.map((role) => (
                <label
                  key={role}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs text-violet-800"
                >
                  <input
                    type="checkbox"
                    checked={selectedAddonRoles.includes(role)}
                    onChange={() => toggleAddonRole(role)}
                  />
                  {ROLE_LABELS[role]}
                </label>
              ))}
            </div>
          </div>
        </div>
        <button
          type="submit"
          className="rounded-lg bg-[#00645C] text-white px-4 py-2 text-sm font-medium hover:bg-[#004F48]"
        >
          Buat Pengguna
        </button>
      </form>

      <div className="bg-white rounded-xl border border-[#D8E2E7] overflow-x-auto">
        {loading ? (
          <div className="p-4 text-sm text-[#52656D]">Memuat pengguna...</div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F4F7F8] text-[#52656D] text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Pengguna</th>
                <th className="px-4 py-3">Peran</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">MFA</th>
                <th className="px-4 py-3">Sesi</th>
                <th className="px-4 py-3">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EEF1]">
              {visibleUsers.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#172D36]">{u.display_name}</div>
                    <div className="text-xs text-[#52656D]">
                      {u.username ? `@${u.username}` : 'Google SSO'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {u.roles.map((role) => (
                        <span
                          key={role}
                          className={`text-xs px-2 py-0.5 rounded ${
                            ADDON_ROLES.some((addonRole) => addonRole === role)
                              ? 'bg-violet-50 text-violet-800'
                              : 'bg-[#EBF3F2] text-[#00645C]'
                          }`}
                        >
                          {ROLE_LABELS[role]}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded ${
                        u.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {USER_STATUS_LABELS[u.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {(u.passkey_count ?? 0) > 0 && (
                        <span className="text-xs px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">
                          Passkey ({u.passkey_count})
                        </span>
                      )}
                      {u.totp_enabled && (
                        <span className="text-xs px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">
                          TOTP
                        </span>
                      )}
                      {!(u.mfa_enabled ?? (u.totp_enabled || (u.passkey_count ?? 0) > 0)) && (
                        <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          Nonaktif
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-[#52656D]">{u.active_sessions} aktif</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {canEditUser(u) && u.status !== 'pending' && (
                        <button
                          type="button"
                          disabled={savingUser}
                          onClick={() => setEditingUserId(u.id)}
                          className="rounded border border-[#C6D5DC] px-2.5 py-1 text-xs hover:bg-[#F4F7F8] disabled:opacity-50"
                        >
                          Edit Peran
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleResetPassword(u)}
                        className="text-xs px-2.5 py-1 rounded border border-[#C6D5DC] hover:bg-[#F4F7F8]"
                      >
                        Reset Password
                      </button>
                      {canResetMfa &&
                        u.id !== currentUserId &&
                        (u.mfa_enabled ?? (u.totp_enabled || (u.passkey_count ?? 0) > 0)) && (
                          <button
                            type="button"
                            disabled={savingUser}
                            onClick={() => {
                              setResetMfaUserId(u.id);
                              setResetMfaReason('');
                            }}
                            className="text-xs px-2.5 py-1 rounded border border-amber-300 text-amber-900 hover:bg-amber-50 disabled:opacity-50"
                          >
                            Reset MFA
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => void handleRevokeSessions(u)}
                        className="text-xs px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        Cabut Sesi
                      </button>
                      {canEditUser(u) && (
                        <button
                          type="button"
                          onClick={() => void handleToggleStatus(u)}
                          className={`text-xs px-2.5 py-1 rounded border ${
                            u.status === 'active'
                              ? 'border-red-200 text-red-700 hover:bg-red-50'
                              : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          {u.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      )}
                    </div>
                    {resetMfaUserId === u.id && (
                      <form
                        className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void executeResetMfa(u, resetMfaReason);
                        }}
                      >
                        <div className="font-medium text-amber-950">
                          Reset semua Passkey, TOTP, recovery codes, dan sesi aktif untuk{' '}
                          {u.display_name}?
                        </div>
                        <input
                          type="text"
                          maxLength={300}
                          value={resetMfaReason}
                          onChange={(e) => setResetMfaReason(e.target.value)}
                          placeholder="Alasan reset MFA (opsional)"
                          aria-label="Alasan reset MFA"
                          className="w-full rounded border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="submit"
                            disabled={savingUser}
                            className="rounded bg-amber-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                          >
                            Konfirmasi Reset MFA
                          </button>
                          <button
                            type="button"
                            disabled={savingUser}
                            onClick={() => {
                              setResetMfaUserId(null);
                              setResetMfaReason('');
                            }}
                            className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs text-amber-950"
                          >
                            Batal
                          </button>
                        </div>
                      </form>
                    )}
                    {editingUserId === u.id && (
                      <form className="mt-3 space-y-2" onSubmit={(e) => submitRoles(e, u, false)}>
                        <RoleChoices user={u} defaultRoles={u.roles} />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="submit"
                            disabled={savingUser}
                            className="rounded bg-[#00645C] px-2.5 py-1 text-xs text-white hover:bg-[#004F48] disabled:opacity-50"
                          >
                            Simpan Peran
                          </button>
                          <button
                            type="button"
                            disabled={savingUser}
                            onClick={() => setEditingUserId(undefined)}
                            className="rounded border border-[#C6D5DC] px-2.5 py-1 text-xs hover:bg-[#F4F7F8] disabled:opacity-50"
                          >
                            Batal
                          </button>
                        </div>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {stepUpReq && (
        <MfaStepUpModal
          requirement={stepUpReq}
          mfa={actorMfa}
          hasPassword={true}
          googleLinked={false}
          onClose={() => {
            setStepUpReq(null);
            setPendingReset(null);
          }}
          onVerified={async () => {
            const target = pendingReset;
            setStepUpReq(null);
            setPendingReset(null);
            if (target) {
              await executeResetMfa(target.user, target.reason);
            }
          }}
        />
      )}
    </div>
  );
}

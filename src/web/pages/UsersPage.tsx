import { ROLES, type RoleCode } from '@shared/permissions';
import { useCallback, useEffect, useState } from 'react';

interface ManagedUser {
  id: string;
  email: string;
  username: string | null;
  display_name: string;
  status: 'active' | 'inactive' | 'pending' | 'rejected';
  roles: RoleCode[];
  google_linked?: boolean;
  totp_enabled: boolean;
  must_change_password: boolean;
  active_sessions: number;
}

export function UsersPage() {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tempPasswordBanner, setTempPasswordBanner] = useState<{
    label: string;
    password: string;
  } | null>(null);

  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<RoleCode[]>(['staff']);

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

  function toggleRole(role: RoleCode) {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (selectedRoles.length === 0) {
      setError('Pilih minimal satu peran.');
      return;
    }
    setError('');
    const res = await fetch('/api/app/pengguna', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        email,
        username,
        display_name: displayName,
        roles: selectedRoles,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? 'Gagal membuat pengguna.');
      return;
    }
    setTempPasswordBanner({
      label: `Password sementara untuk ${data.user.username} (wajib diganti saat login pertama):`,
      password: data.temp_password,
    });
    setEmail('');
    setUsername('');
    setDisplayName('');
    setSelectedRoles(['staff']);
    await loadUsers();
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
        label: `Password sementara baru untuk ${user.username} (${data.revoked_sessions} sesi dicabut):`,
        password: data.temp_password,
      });
      await loadUsers();
    }
  }

  async function handleRevokeSessions(user: ManagedUser) {
    await fetch(`/api/app/pengguna/${user.id}/cabut-sesi`, {
      method: 'POST',
      credentials: 'include',
    });
    await loadUsers();
  }

  async function handleApprove(user: ManagedUser, role: RoleCode) {
    await fetch(`/api/app/pengguna/${user.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ roles: [role] }),
    });
    await loadUsers();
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

  const pendingUsers = users.filter((u) => u.status === 'pending');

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
                    {u.email} {u.username ? `· @${u.username}` : '· (tanpa username)'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Peran untuk ${u.email}`}
                    defaultValue={u.roles[0] ?? 'staff'}
                    id={`approve-role-${u.id}`}
                    className="rounded border border-[#C6D5DC] px-2 py-1 text-xs"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const sel = document.getElementById(
                        `approve-role-${u.id}`,
                      ) as HTMLSelectElement | null;
                      void handleApprove(u, (sel?.value as RoleCode) ?? 'staff');
                    }}
                    className="rounded-lg bg-[#00645C] text-white px-3 py-1 text-xs font-medium hover:bg-[#004F48]"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleReject(u)}
                    className="rounded-lg border border-red-200 text-red-700 px-3 py-1 text-xs hover:bg-red-50"
                  >
                    Tolak
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {tempPasswordBanner && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 space-y-1">
          <div className="text-sm font-medium text-amber-900">{tempPasswordBanner.label}</div>
          <code className="inline-block bg-white px-3 py-1.5 rounded border border-amber-200 font-mono text-sm font-bold">
            {tempPasswordBanner.password}
          </code>
          <div className="text-xs text-amber-800">
            Salin sekarang — password ini hanya ditampilkan sekali.
          </div>
        </div>
      )}

      <form
        onSubmit={handleCreateUser}
        className="bg-white rounded-xl border border-[#D8E2E7] p-4 space-y-3"
      >
        <h2 className="text-sm font-semibold text-[#172D36]">Tambah Pengguna Baru</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="email"
            required
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
          />
          <input
            type="text"
            required
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
          />
          <input
            type="text"
            required
            placeholder="Nama Tampilan"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {ROLES.map((role) => (
            <label
              key={role}
              className="inline-flex items-center gap-1.5 text-xs bg-[#F4F7F8] px-2.5 py-1.5 rounded-lg border border-[#D8E2E7] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={selectedRoles.includes(role)}
                onChange={() => toggleRole(role)}
              />
              {role}
            </label>
          ))}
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
                <th className="px-4 py-3">Sesi</th>
                <th className="px-4 py-3">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EEF1]">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#172D36]">{u.display_name}</div>
                    <div className="text-xs text-[#52656D]">
                      {u.username} · {u.email}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {u.roles.map((r) => (
                        <span
                          key={r}
                          className="text-xs px-2 py-0.5 rounded bg-[#EBF3F2] text-[#00645C]"
                        >
                          {r}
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
                      {u.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[#52656D]">{u.active_sessions} aktif</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleStatus(u)}
                        className="text-xs px-2.5 py-1 rounded border border-[#C6D5DC] hover:bg-[#F4F7F8]"
                      >
                        {u.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResetPassword(u)}
                        className="text-xs px-2.5 py-1 rounded border border-[#C6D5DC] hover:bg-[#F4F7F8]"
                      >
                        Reset Password
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevokeSessions(u)}
                        className="text-xs px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        Cabut Sesi
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

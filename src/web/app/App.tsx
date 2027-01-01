import { healthResponseSchema } from '@shared/health';
import { hasRolePermission, ROLES, type RoleCode, SUPERADMIN_ROLE } from '@shared/permissions';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AccountPage } from '../pages/AccountPage';
import { AuditPage } from '../pages/AuditPage';
import { LoginPage, type SessionInfo } from '../pages/LoginPage';
import { UsersPage } from '../pages/UsersPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const ROLE_LABELS: Record<RoleCode, string> = {
  staff: 'Staf',
  sarpras: 'Kabid Sarpras',
  finance: 'Finance',
  kepsek: 'Kepala Sekolah',
  yayasan: 'Yayasan',
  pic_project: 'PIC Proyek',
  admin: 'Administrator',
  api_manager: 'Pengelola Integrasi',
};

const NAV_ITEMS = [
  { path: '/', label: 'Beranda', check: () => true },
  { path: '/tugas', label: 'Tugas saya', check: () => true },
  {
    path: '/pengajuan',
    label: 'Pengajuan saya',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'request.goods.create') ||
      hasRolePermission(r, 'request.funds.create') ||
      hasRolePermission(r, 'budget.increase.request'),
  },
  {
    path: '/penerimaan',
    label: 'Penerimaan & LPJ',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'receipt.confirm') || hasRolePermission(r, 'capex.physical.confirm'),
  },
  {
    path: '/anggaran',
    label: 'Anggaran',
    check: (r: RoleCode) => hasRolePermission(r, 'budget.read'),
  },
  {
    path: '/pembayaran',
    label: 'Pembayaran',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'payment.execute') || hasRolePermission(r, 'purchase.execute'),
  },
  {
    path: '/kas',
    label: 'Rekening & kas',
    check: (r: RoleCode) => hasRolePermission(r, 'cash.manage'),
  },
  {
    path: '/inventori',
    label: 'Inventori',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'inventory.manage') || hasRolePermission(r, 'inventory.lookup'),
  },
  {
    path: '/rekonsiliasi',
    label: 'Rekonsiliasi',
    check: (r: RoleCode) => hasRolePermission(r, 'period.close'),
  },
  {
    path: '/laporan',
    label: 'Laporan',
    check: (r: RoleCode) => hasRolePermission(r, 'report.read'),
  },
  { path: '/notifikasi', label: 'Notifikasi', check: () => true },
  { path: '/akun', label: 'Akun', check: () => true },
  {
    path: '/admin',
    label: 'Administrasi',
    check: (r: RoleCode) => hasRolePermission(r, 'identity.manage'),
  },
  {
    path: '/integrasi',
    label: 'Integrasi',
    check: (r: RoleCode) => hasRolePermission(r, 'api.keys.manage'),
  },
  { path: '/audit', label: 'Audit', check: (r: RoleCode) => hasRolePermission(r, 'audit.read') },
] as const;

async function fetchHealth() {
  const response = await fetch('/api/app/health', {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data: unknown = await response.json();
  return healthResponseSchema.parse(data);
}

function ModuleView({
  title,
  subtitle,
  role,
  online = true,
}: {
  title: string;
  subtitle: string;
  role: RoleCode;
  online?: boolean;
}) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['app-health'],
    queryFn: fetchHealth,
  });
  const showBudget = hasRolePermission(role, 'budget.read');

  return (
    <div className="space-y-4 sm:space-y-6">
      <header className="border-b border-[#D9E2E5] pb-3 sm:pb-4">
        <p className="text-xs font-medium text-[#475D68] sm:text-sm">
          Peran aktif: {ROLE_LABELS[role]}
        </p>
        <h1 className="mt-1 break-words text-2xl font-semibold leading-8 text-[#172D36] sm:text-[28px] sm:leading-9">
          {title}
        </h1>
        <p className="mt-1 text-sm leading-5 text-[#475D68]">{subtitle}</p>
      </header>

      {showBudget && (
        <section
          aria-label="Ringkasan anggaran bulan berjalan"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
            <p className="text-xs font-medium text-[#475D68]">Sisa buku</p>
            <p className="tabular-nums mt-1 text-xl font-semibold text-[#172D36]">Rp10.900.000</p>
          </div>
          <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
            <p className="text-xs font-medium text-[#475D68]">Dicadangkan (Siap bayar)</p>
            <p className="tabular-nums mt-1 text-xl font-semibold text-[#784000]">Rp950.000</p>
          </div>
          <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
            <p className="text-xs font-medium text-[#475D68]">Anggaran tersedia</p>
            <p className="tabular-nums mt-1 text-xl font-semibold text-[#145B37]">Rp9.950.000</p>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#172D36] sm:text-lg">
              Status Layanan API
            </h2>
            <p className="mt-1 break-all text-sm text-[#475D68]">
              Terhubung ke{' '}
              <code className="rounded bg-[#F4F7F8] px-1.5 py-0.5">/api/app/health</code>
            </p>
          </div>
          <button
            type="button"
            disabled={!online}
            onClick={() => void refetch()}
            className="min-h-11 w-full rounded-lg bg-[#00645C] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#004D47] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#2055B2] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            Periksa ulang
          </button>
        </div>

        <div className="mt-4 rounded-lg border border-[#D9E2E5] bg-[#F4F7F8] p-3.5 text-sm sm:p-4">
          {isLoading && <p className="text-[#475D68]">Memeriksa status API...</p>}
          {isError && (
            <p role="alert" className="font-medium text-[#96252A]">
              API belum dapat dihubungi. Pastikan server Hono berjalan.
            </p>
          )}
          {data && (
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-[#475D68]">Status</dt>
                <dd className="font-semibold text-[#145B37]">{data.status.toUpperCase()}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#475D68]">Lingkungan</dt>
                <dd className="font-medium text-[#172D36]">{data.environment}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-[#475D68]">Waktu Server</dt>
                <dd className="tabular-nums break-all font-medium text-[#172D36]">
                  {data.timestamp}
                </dd>
              </div>
            </dl>
          )}
        </div>
      </section>
    </div>
  );
}

function AppShell() {
  const [role, setRole] = useState<RoleCode>('finance');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const visibleNav = NAV_ITEMS.filter((item) => item.check(role));
  const canCreateRequest = visibleNav.some((item) => item.path === '/pengajuan');

  const handleRoleChange = (nextRole: RoleCode) => {
    setRole(nextRole);
    setDrawerOpen(false);
    const allowedPaths = NAV_ITEMS.filter((item) => item.check(nextRole)).map((i) => i.path);
    const isAllowed =
      allowedPaths.includes(location.pathname as (typeof allowedPaths)[number]) ||
      location.pathname.startsWith('/pengajuan/');
    if (!isAllowed) {
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F4F7F8] text-[#172D36]">
      {!online && (
        <div
          role="alert"
          className="bg-[#FFF2D6] px-4 py-2 text-center text-xs font-medium text-[#784000] sm:text-sm"
        >
          Koneksi terputus. Sambungkan kembali untuk memeriksa status dan melanjutkan tindakan
          keuangan.
        </div>
      )}

      {/* Header Mobile-First (360px+) */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-[#D9E2E5] bg-white px-4 py-2.5 lg:hidden">
        <Link to="/" className="truncate text-sm font-semibold text-[#00645C]">
          Anggaran Sekolah
        </Link>
        <select
          aria-label="Pilih peran aktif"
          value={role}
          onChange={(e) => handleRoleChange(e.target.value as RoleCode)}
          className="min-h-11 max-w-[170px] rounded-lg border border-[#667D87] bg-white px-2 text-sm text-[#172D36]"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </header>

      <div className="mx-auto flex w-full max-w-[1440px]">
        <aside className="hidden min-h-screen w-[232px] shrink-0 border-r border-[#D9E2E5] bg-white p-4 lg:block">
          <div className="mb-4">
            <p className="text-base font-semibold text-[#00645C]">Anggaran Sekolah</p>
            <label className="mt-3 block text-xs font-medium text-[#475D68]">
              Peran aktif
              <select
                aria-label="Pilih peran aktif desktop"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as RoleCode)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <nav aria-label="Navigasi utama" className="space-y-1">
            {visibleNav.map((item) => {
              const active = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={`block min-h-11 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                    active ? 'bg-[#DCF5F0] text-[#00564F]' : 'text-[#172D36] hover:bg-[#F4F7F8]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-4 pb-24 sm:px-6 sm:py-6 lg:px-8 lg:pb-8">
          <Routes>
            <Route
              path="/"
              element={
                <ModuleView
                  title="Beranda"
                  subtitle="Ringkasan tugas aktif, urgensi, dan tenggat sesuai peran."
                  role={role}
                />
              }
            />
            <Route
              path="/tugas"
              element={
                <ModuleView
                  title="Tugas saya"
                  subtitle="Daftar perlu tindakan, delegasi, tembusan, dan persetujuan cepat/massal."
                  role={role}
                />
              }
            />
            <Route
              path="/pengajuan"
              element={
                <ModuleView
                  title="Pengajuan saya"
                  subtitle="Formulir dinamis, draf otomatis, revisi, dan templat rutin."
                  role={role}
                />
              }
            />
            <Route
              path="/pengajuan/:id"
              element={
                <ModuleView
                  title="Detail pengajuan"
                  subtitle="Rincian, bukti, timeline, dan tindakan berizin."
                  role={role}
                />
              }
            />
            <Route
              path="/penerimaan"
              element={
                <ModuleView
                  title="Penerimaan & LPJ"
                  subtitle="Konfirmasi barang lengkap/parsial, LPJ H+2, dan refund."
                  role={role}
                />
              }
            />
            <Route
              path="/anggaran"
              element={
                <ModuleView
                  title="Anggaran"
                  subtitle="Sisa buku, cadangan aktif, anggaran tersedia, RAB, dan tambahan pagu."
                  role={role}
                />
              }
            />
            <Route
              path="/pembayaran"
              element={
                <ModuleView
                  title="Pembayaran"
                  subtitle="Menunggu anggaran, siap dibayarkan, dalam proses, dan perlu rekonsiliasi."
                  role={role}
                />
              }
            />
            <Route
              path="/kas"
              element={
                <ModuleView
                  title="Rekening & kas"
                  subtitle="Saldo internal, kas tunai, impor mutasi CSV/Excel, dan pencocokan."
                  role={role}
                />
              }
            />
            <Route
              path="/inventori"
              element={
                <ModuleView
                  title="Inventori"
                  subtitle="Stok, lokasi, aset tetap, alokasi, serah terima, dan opname."
                  role={role}
                />
              }
            />
            <Route
              path="/rekonsiliasi"
              element={
                <ModuleView
                  title="Rekonsiliasi"
                  subtitle="Selisih, jurnal koreksi D17, dan tutup buku bulanan."
                  role={role}
                />
              }
            />
            <Route
              path="/laporan"
              element={
                <ModuleView
                  title="Laporan"
                  subtitle="Realisasi kegiatan, histori periode, dan ekspor PDF/Excel."
                  role={role}
                />
              }
            />
            <Route
              path="/notifikasi"
              element={
                <ModuleView
                  title="Notifikasi"
                  subtitle="Riwayat pemberitahuan pribadi dan status baca."
                  role={role}
                />
              }
            />
            <Route path="/akun" element={<AccountPage />} />
            <Route path="/admin" element={<UsersPage />} />
            <Route
              path="/integrasi"
              element={
                <ModuleView
                  title="Integrasi"
                  subtitle="Manajemen API key, scope CRUD, rotasi, dan dokumentasi OpenAPI."
                  role={role}
                />
              }
            />
            <Route path="/audit" element={<AuditPage />} />
          </Routes>
        </main>
      </div>

      {/* Drawer Menu Lainnya untuk Mobile */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu lainnya"
          className="fixed inset-0 z-30 flex flex-col justify-end bg-black/40 lg:hidden"
        >
          <div className="max-h-[80vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-8">
            <div className="mb-3 flex items-center justify-between border-b border-[#D9E2E5] pb-3">
              <h2 className="text-base font-semibold text-[#172D36]">
                Menu • {ROLE_LABELS[role]}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="min-h-11 rounded-lg px-3 text-sm font-medium text-[#475D68] hover:bg-[#F4F7F8]"
              >
                Tutup
              </button>
            </div>
            <nav aria-label="Menu lengkap ponsel" className="grid grid-cols-1 gap-1">
              {visibleNav.map((item) => (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setDrawerOpen(false)}
                  className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-medium ${
                    location.pathname === item.path
                      ? 'bg-[#DCF5F0] text-[#00564F]'
                      : 'text-[#172D36] hover:bg-[#F4F7F8]'
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </div>
      )}

      <nav
        aria-label="Navigasi ponsel"
        className={`fixed inset-x-0 bottom-0 z-20 grid border-t border-[#D9E2E5] bg-white pb-[env(safe-area-inset-bottom)] text-center text-xs lg:hidden ${
          canCreateRequest ? 'grid-cols-5' : 'grid-cols-4'
        }`}
      >
        <Link
          to="/"
          className="flex min-h-12 items-center justify-center px-1 font-medium text-[#172D36]"
        >
          Beranda
        </Link>
        <Link
          to="/tugas"
          className="flex min-h-12 items-center justify-center px-1 font-medium text-[#172D36]"
        >
          Tugas
        </Link>
        {canCreateRequest && (
          <Link
            to="/pengajuan"
            className="flex min-h-12 items-center justify-center px-1 font-semibold text-[#00645C]"
          >
            Buat
          </Link>
        )}
        <Link
          to="/notifikasi"
          className="flex min-h-12 items-center justify-center px-1 font-medium text-[#172D36]"
        >
          Info
        </Link>
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-h-12 items-center justify-center px-1 font-medium text-[#172D36]"
        >
          Lainnya
        </button>
      </nav>
    </div>
  );
}

function SuperadminShell({
  session,
  onLogout,
}: {
  session: SessionInfo;
  onLogout: () => Promise<void>;
}) {
  const location = useLocation();
  const nav = [
    { path: '/pengguna', label: 'Pengguna' },
    { path: '/audit', label: 'Audit' },
  ];

  return (
    <div className="min-h-screen bg-[#F4F7F8] text-[#172D36]">
      <header className="sticky top-0 z-20 border-b border-[#D9E2E5] bg-white px-4 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="font-bold text-[#00645C]">Superadmin KODEIN</span>
            <nav className="flex gap-1">
              {nav.map((item) => (
                <Link
                  key={item.path}
                  to={item.path}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                    location.pathname === item.path
                      ? 'bg-[#DCF5F0] text-[#00564F]'
                      : 'text-[#475D68] hover:bg-[#F4F7F8]'
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="hidden sm:inline text-[#52656D]">{session.profile?.email}</span>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="rounded-lg border border-[#C6D5DC] px-3 py-1.5 font-medium hover:bg-[#F4F7F8]"
            >
              Keluar
            </button>
          </div>
        </div>
      </header>

      {session.storage_mode === 'memory' && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-xs text-amber-900">
          Mode in-memory aktif (belum terhubung ke PostgreSQL). Jalankan migrasi & hubungkan
          DATABASE_URL untuk penyimpanan persisten.
        </div>
      )}

      <main className="mx-auto max-w-6xl p-4 sm:p-6">
        <Routes>
          <Route path="/pengguna" element={<UsersPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="*" element={<Navigate to="/pengguna" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function AuthGate() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState(false);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    setSessionError(false);
    try {
      const res = await fetch('/api/app/auth/session', {
        credentials: 'include',
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error('Pemeriksaan sesi gagal.');
      const data = (await res.json()) as SessionInfo;
      setSession(data);
    } catch {
      setSessionError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  async function handleLogout() {
    await fetch('/api/app/auth/logout', { method: 'POST', credentials: 'include' });
    await refreshSession();
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4F7F8] flex items-center justify-center text-sm text-[#52656D]">
        Memeriksa sesi...
      </div>
    );
  }

  if (sessionError) {
    return (
      <div className="min-h-screen bg-[#F4F7F8] flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-[#52656D]">
        <p role="alert">Sesi belum dapat diperiksa. Coba lagi dalam beberapa saat.</p>
        <button
          type="button"
          className="rounded-lg bg-[#00645E] px-4 py-2 text-white"
          onClick={() => void refreshSession()}
        >
          Coba lagi
        </button>
      </div>
    );
  }

  const needsAuthFlow =
    !session?.authenticated ||
    session.requires_totp_setup ||
    session.requires_totp_verify ||
    session.requires_password_change;

  if (needsAuthFlow) {
    return <LoginPage session={session} onAuthenticated={refreshSession} />;
  }

  if (session.active_role === SUPERADMIN_ROLE) {
    return <SuperadminShell session={session} onLogout={handleLogout} />;
  }

  return <AppShell />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthGate />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

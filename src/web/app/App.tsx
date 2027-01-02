import { hasRolePermission, ROLES, type RoleCode, SUPERADMIN_ROLE } from '@shared/permissions';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AccountPage } from '../pages/AccountPage';
import { AuditPage } from '../pages/AuditPage';
import { BudgetPage } from '../pages/BudgetPage';
import { CashPage } from '../pages/CashPage';
import { DashboardPage } from '../pages/DashboardPage';
import { IntegrationsPage } from '../pages/IntegrationsPage';
import { InventoryPage } from '../pages/InventoryPage';
import { LoginPage, type SessionInfo } from '../pages/LoginPage';
import { NotificationsPage } from '../pages/NotificationsPage';
import { PaymentsPage } from '../pages/PaymentsPage';
import { ReceiptsPage } from '../pages/ReceiptsPage';
import { ReconciliationPage } from '../pages/ReconciliationPage';
import { ReportsPage } from '../pages/ReportsPage';
import { RequestDetailPage } from '../pages/RequestDetailPage';
import { RequestsPage } from '../pages/RequestsPage';
import { TasksPage } from '../pages/TasksPage';
import { UsersPage } from '../pages/UsersPage';
import { ROLE_LABELS } from '../role-labels';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const NAV_ITEMS = [
  { path: '/', label: 'Beranda', check: () => true },
  {
    path: '/tugas',
    label: 'Tugas saya',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'goods.technical.review') ||
      hasRolePermission(r, 'operating.approve.school') ||
      hasRolePermission(r, 'operating.approve.foundation') ||
      hasRolePermission(r, 'capex.approve') ||
      hasRolePermission(r, 'budget.increase.approve') ||
      hasRolePermission(r, 'delegation.manage'),
  },
  {
    path: '/pengajuan',
    label: 'Pengajuan saya',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'request.goods.create') ||
      hasRolePermission(r, 'request.funds.create') ||
      hasRolePermission(r, 'request.capex.create') ||
      hasRolePermission(r, 'budget.increase.request'),
  },
  {
    path: '/penerimaan',
    label: 'Penerimaan & LPJ',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'receipt.confirm') ||
      hasRolePermission(r, 'capex.physical.confirm') ||
      hasRolePermission(r, 'refund.verify'),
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
      hasRolePermission(r, 'payment.execute') ||
      hasRolePermission(r, 'purchase.execute') ||
      hasRolePermission(r, 'payment.personal.verify'),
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

function GuardedRoute({
  allowed,
  children,
}: {
  allowed: boolean;
  children: React.ReactNode;
}) {
  if (!allowed) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function AppShell({
  session,
  onLogout,
  onRefreshSession,
}: {
  session: SessionInfo;
  onLogout: () => Promise<void>;
  onRefreshSession: () => Promise<void>;
}) {
  const userRoles = (session.profile?.roles ?? []).filter((r): r is RoleCode =>
    ROLES.includes(r as RoleCode),
  );
  const initialRole: RoleCode =
    session.active_role && userRoles.includes(session.active_role as RoleCode)
      ? (session.active_role as RoleCode)
      : (userRoles[0] ?? 'staff');

  const [role, setRole] = useState<RoleCode>(initialRole);
  const [switchingRole, setSwitchingRole] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setRole(initialRole);
  }, [initialRole]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void queryClient.invalidateQueries();
    };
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

  const handleRoleChange = async (nextRole: RoleCode) => {
    if (!userRoles.includes(nextRole) || nextRole === role) return;
    setSwitchingRole(true);
    try {
      const res = await fetch('/api/app/akun/peran-aktif', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ role: nextRole }),
      });
      if (res.ok) {
        setRole(nextRole);
        setDrawerOpen(false);
        queryClient.clear();
        await onRefreshSession();
        const allowedPaths = NAV_ITEMS.filter((item) => item.check(nextRole)).map((i) => i.path);
        const isAllowed =
          allowedPaths.includes(location.pathname as (typeof allowedPaths)[number]) ||
          location.pathname.startsWith('/pengajuan/');
        if (!isAllowed) {
          navigate('/', { replace: true });
        }
      }
    } finally {
      setSwitchingRole(false);
    }
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F4F7F8] text-[#172D36]">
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
        {userRoles.length > 1 ? (
          <select
            aria-label="Pilih peran aktif"
            value={role}
            disabled={switchingRole}
            onChange={(e) => void handleRoleChange(e.target.value as RoleCode)}
            className="min-h-11 max-w-[170px] rounded-lg border border-[#667D87] bg-white px-2 text-sm text-[#172D36]"
          >
            {userRoles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        ) : (
          <span className="rounded-lg bg-[#DCF5F0] px-2.5 py-1 text-xs font-medium text-[#00564F]">
            {ROLE_LABELS[role]}
          </span>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-[1440px]">
        <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col justify-between overflow-y-auto border-r border-[#D9E2E5] bg-white p-4 lg:flex">
          <div>
            <div className="mb-4">
              <p className="text-base font-semibold text-[#00645C]">Anggaran Sekolah</p>
              {userRoles.length > 1 ? (
                <label className="mt-3 block text-xs font-medium text-[#475D68]">
                  Peran aktif
                  <select
                    aria-label="Pilih peran aktif desktop"
                    value={role}
                    disabled={switchingRole}
                    onChange={(e) => void handleRoleChange(e.target.value as RoleCode)}
                    className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
                  >
                    {userRoles.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="mt-2 inline-block rounded-lg bg-[#DCF5F0] px-2.5 py-1 text-xs font-medium text-[#00564F]">
                  Peran: {ROLE_LABELS[role]}
                </p>
              )}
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
          </div>

          <div className="mt-6 border-t border-[#D9E2E5] pt-4 text-xs">
            <p className="truncate font-semibold text-[#172D36]">
              {session.profile?.display_name ?? 'Pengguna'}
            </p>
            <p className="truncate text-[#475D68]">
              {session.profile?.username ? `@${session.profile.username}` : 'Google SSO'}
            </p>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="mt-3 min-h-11 w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
            >
              Keluar
            </button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-4 pb-24 sm:px-6 sm:py-6 lg:px-8 lg:pb-8">
          <fieldset disabled={!online} className="m-0 min-w-0 border-0 p-0">
          <Routes>
            <Route path="/" element={<DashboardPage role={role} />} />
            <Route path="/tugas" element={<TasksPage />} />
            <Route
              path="/pengajuan"
              element={
                <GuardedRoute allowed={canCreateRequest}>
                  <RequestsPage />
                </GuardedRoute>
              }
            />
            <Route path="/pengajuan/:id" element={<RequestDetailPage />} />
            <Route
              path="/penerimaan"
              element={
                <GuardedRoute
                  allowed={
                    hasRolePermission(role, 'receipt.confirm') ||
                    hasRolePermission(role, 'capex.physical.confirm') ||
                    hasRolePermission(role, 'refund.verify')
                  }
                >
                  <ReceiptsPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/anggaran"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'budget.read')}>
                  <BudgetPage role={role} />
                </GuardedRoute>
              }
            />
            <Route
              path="/pembayaran"
              element={
                <GuardedRoute
                  allowed={
                    hasRolePermission(role, 'payment.execute') ||
                    hasRolePermission(role, 'purchase.execute') ||
                    hasRolePermission(role, 'payment.personal.verify')
                  }
                >
                  <PaymentsPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/kas"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'cash.manage')}>
                  <CashPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/inventori"
              element={
                <GuardedRoute
                  allowed={
                    hasRolePermission(role, 'inventory.manage') ||
                    hasRolePermission(role, 'inventory.lookup')
                  }
                >
                  <InventoryPage role={role} />
                </GuardedRoute>
              }
            />
            <Route
              path="/rekonsiliasi"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'period.close')}>
                  <ReconciliationPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/laporan"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'report.read')}>
                  <ReportsPage />
                </GuardedRoute>
              }
            />
            <Route path="/notifikasi" element={<NotificationsPage />} />
            <Route path="/akun" element={<AccountPage />} />
            <Route
              path="/admin"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'identity.manage')}>
                  <UsersPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/integrasi"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'api.keys.manage')}>
                  <IntegrationsPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/audit"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'audit.read')}>
                  <AuditPage />
                </GuardedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </fieldset>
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
            <div className="mt-4 border-t border-[#D9E2E5] pt-3 text-xs">
              <p className="truncate font-semibold text-[#172D36]">
                {session.profile?.display_name ?? 'Pengguna'}
              </p>
              <p className="truncate text-[#475D68]">
                {session.profile?.username ? `@${session.profile.username}` : 'Google SSO'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  void onLogout();
                }}
                className="mt-2 min-h-11 w-full rounded-lg border border-[#C6D5DC] px-3 py-2 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
              >
                Keluar
              </button>
            </div>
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
            <span className="hidden sm:inline text-[#52656D]">superadmin</span>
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

  return (
    <AppShell
      session={session}
      onLogout={handleLogout}
      onRefreshSession={refreshSession}
    />
  );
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

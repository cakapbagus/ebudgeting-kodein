import { hasRolePermission, ROLES, type RoleCode, SUPERADMIN_ROLE } from '@shared/permissions';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Settings } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MfaStepUpModal } from '../components/MfaStepUpModal';
import { apiJson } from '../lib/format';
import type { FreshAuthRequirement } from '../lib/mfa';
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
import { RecurringRequestsPage } from '../pages/RecurringRequestsPage';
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
    path: '/notifikasi',
    label: 'Notifikasi',
    check: (r: RoleCode) => r !== 'admin' && r !== 'api_manager',
  },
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
    path: '/pengajuan-berulang',
    label: 'Pengajuan berulang',
    check: (r: RoleCode) =>
      hasRolePermission(r, 'request.goods.create') ||
      hasRolePermission(r, 'request.funds.create') ||
      hasRolePermission(r, 'request.capex.create'),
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

function AccountShortcut({ name, onOpen }: { name: string; onOpen?: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="truncate text-xs font-semibold text-[#172D36]">{name}</span>
      <NavLink
        to="/akun"
        end
        onClick={onOpen}
        aria-label="Akun Saya"
        title="Akun Saya"
        className={({ isActive }) =>
          `grid size-11 shrink-0 place-items-center rounded-lg focus-visible:outline-2 focus-visible:outline-[#00645C] ${
            isActive ? 'bg-[#DCF5F0] text-[#00564F]' : 'text-[#475D68] hover:bg-[#F4F7F8]'
          }`
        }
      >
        <Settings aria-hidden="true" size={18} />
      </NavLink>
    </div>
  );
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
  const [roleSwitchNotice, setRoleSwitchNotice] = useState<{
    message: string;
    needsSetup: boolean;
  } | null>(null);
  const [roleSwitchStepUp, setRoleSwitchStepUp] = useState<{
    nextRole: RoleCode;
    requirement: FreshAuthRequirement;
  } | null>(null);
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
  const canCreateRecurring = visibleNav.some((item) => item.path === '/pengajuan-berulang');
  const canViewNotifications = visibleNav.some((item) => item.path === '/notifikasi');
  const { data: notificationsData } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiJson<{ items: Array<{ read: boolean }> }>('/api/app/notifikasi'),
    enabled: canViewNotifications && online,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const unreadNotificationsCount =
    notificationsData?.items.reduce((count, item) => (item.read ? count : count + 1), 0) ?? 0;
  const mobileNavColsClass =
    canCreateRequest && canViewNotifications
      ? 'grid-cols-5'
      : canCreateRequest || canViewNotifications
        ? 'grid-cols-4'
        : 'grid-cols-3';

  const handleRoleChange = async (nextRole: RoleCode) => {
    if (!userRoles.includes(nextRole) || nextRole === role) return;
    setSwitchingRole(true);
    setRoleSwitchNotice(null);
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
          location.pathname === '/akun' ||
          allowedPaths.includes(location.pathname as (typeof allowedPaths)[number]) ||
          location.pathname.startsWith('/pengajuan/');
        if (!isAllowed) {
          navigate('/', { replace: true });
        }
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        code?: string;
        message?: string;
      };
      if (res.status === 403 && data.code === 'MFA_SETUP_REQUIRED') {
        setRoleSwitchNotice({
          message:
            data.message ??
            `Aktifkan MFA terlebih dahulu sebelum beralih ke peran ${ROLE_LABELS[nextRole]}.`,
          needsSetup: true,
        });
      } else if (res.status === 403 && data.code === 'MFA_REQUIRED') {
        setRoleSwitchStepUp({
          nextRole,
          requirement: {
            code: 'STEP_UP_REQUIRED',
            requiredMethod: 'mfa',
            message:
              data.message ??
              `Verifikasi MFA diperlukan sebelum beralih ke peran ${ROLE_LABELS[nextRole]}.`,
          },
        });
      } else if (data.message) {
        setRoleSwitchNotice({ message: data.message, needsSetup: false });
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

      {roleSwitchNotice && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950"
        >
          <span>{roleSwitchNotice.message}</span>
          {roleSwitchNotice.needsSetup && (
            <button
              type="button"
              onClick={() => {
                setRoleSwitchNotice(null);
                navigate('/akun');
              }}
              className="rounded-lg bg-[#00645C] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#004F48]"
            >
              Aktifkan MFA di Akun Saya
            </button>
          )}
          <button
            type="button"
            onClick={() => setRoleSwitchNotice(null)}
            className="text-amber-900 hover:underline"
          >
            Tutup
          </button>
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
                const showUnreadBadge = item.path === '/notifikasi' && unreadNotificationsCount > 0;
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                      active ? 'bg-[#DCF5F0] text-[#00564F]' : 'text-[#172D36] hover:bg-[#F4F7F8]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {showUnreadBadge && (
                      <span
                        aria-label={`${unreadNotificationsCount} notifikasi belum dibaca`}
                        className="inline-flex min-w-5 items-center justify-center rounded-full bg-[#A1252C] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums"
                      >
                        {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="mt-6 border-t border-[#D9E2E5] pt-4 text-xs">
            <AccountShortcut name={session.profile?.display_name ?? 'Pengguna'} />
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
            <Route
              path="/pengajuan-berulang"
              element={
                <GuardedRoute allowed={canCreateRecurring}>
                  <RecurringRequestsPage />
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
            <Route
              path="/notifikasi"
              element={
                <GuardedRoute allowed={canViewNotifications}>
                  <NotificationsPage />
                </GuardedRoute>
              }
            />
            <Route path="/akun" element={<AccountPage />} />
            <Route
              path="/admin"
              element={
                <GuardedRoute allowed={hasRolePermission(role, 'identity.manage')}>
                  <UsersPage
                    currentUserId={session.profile?.id}
                    canResetMfa={role === 'admin'}
                    actorMfa={session.mfa ?? null}
                  />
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
              {visibleNav.map((item) => {
                const showUnreadBadge = item.path === '/notifikasi' && unreadNotificationsCount > 0;
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={() => setDrawerOpen(false)}
                    className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 text-sm font-medium ${
                      location.pathname === item.path
                        ? 'bg-[#DCF5F0] text-[#00564F]'
                        : 'text-[#172D36] hover:bg-[#F4F7F8]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {showUnreadBadge && (
                      <span
                        aria-label={`${unreadNotificationsCount} notifikasi belum dibaca`}
                        className="inline-flex min-w-5 items-center justify-center rounded-full bg-[#A1252C] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums"
                      >
                        {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
            <div className="mt-4 border-t border-[#D9E2E5] pt-3 text-xs">
              <AccountShortcut
                name={session.profile?.display_name ?? 'Pengguna'}
                onOpen={() => setDrawerOpen(false)}
              />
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
        className={`fixed inset-x-0 bottom-0 z-20 grid border-t border-[#D9E2E5] bg-white pb-[env(safe-area-inset-bottom)] text-center text-xs lg:hidden ${mobileNavColsClass}`}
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
        {canViewNotifications && (
          <Link
            to="/notifikasi"
            aria-label={
              unreadNotificationsCount > 0
                ? `Notifikasi (${unreadNotificationsCount} belum dibaca)`
                : 'Notifikasi'
            }
            className="flex min-h-12 items-center justify-center gap-1 px-1 font-medium text-[#172D36]"
          >
            <span>Info</span>
            {unreadNotificationsCount > 0 && (
              <span
                aria-hidden="true"
                className="inline-flex min-w-4 items-center justify-center rounded-full bg-[#A1252C] px-1 py-0.5 text-[10px] font-semibold leading-none text-white tabular-nums"
              >
                {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
              </span>
            )}
          </Link>
        )}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-h-12 items-center justify-center px-1 font-medium text-[#172D36]"
        >
          Lainnya
        </button>
      </nav>

      {roleSwitchStepUp && (
        <MfaStepUpModal
          requirement={roleSwitchStepUp.requirement}
          mfa={session.mfa ?? null}
          hasPassword={false}
          googleLinked={false}
          onClose={() => setRoleSwitchStepUp(null)}
          onVerified={async () => {
            const targetRole = roleSwitchStepUp.nextRole;
            setRoleSwitchStepUp(null);
            await handleRoleChange(targetRole);
          }}
        />
      )}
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
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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
          <div className="flex min-w-0 items-center gap-3 text-xs">
            <AccountShortcut name={session.profile?.display_name ?? 'Superadmin'} />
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
          <Route
            path="/pengguna"
            element={
              <UsersPage
                currentUserId={session.profile?.id}
                canEditPrivilegedUsers
                canResetMfa
                actorMfa={session.mfa ?? null}
              />
            }
          />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/akun" element={<AccountPage />} />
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
    session.requires_mfa_setup ||
    session.requires_mfa_verify ||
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

const OpenApiPage = lazy(() => import('../pages/OpenApiPage'));

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route
            path="/openapi"
            element={
              <Suspense fallback={<p role="status" className="p-4">Memuat dokumentasi…</p>}>
                <OpenApiPage />
              </Suspense>
            }
          />
          <Route path="*" element={<AuthGate />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

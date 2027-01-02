import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  apiJson,
  formatRupiah,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from '../lib/format';
import { ROLE_LABELS } from '../role-labels';
import type { RoleCode } from '@shared/permissions';

interface DashboardData {
  active_role: RoleCode;
  counts: {
    open_tasks: number;
    my_requests_active: number;
    my_requests_total: number;
    unread_notifications: number;
  };
  budget: {
    month_start: string;
    state: string;
    book_balance_rp: number;
    held_rp: number;
    available_rp: number;
  } | null;
  recent_requests: Array<{
    id: string;
    number: string | null;
    kind: string;
    title: string;
    status: string;
    total_rp: number;
  }>;
}

export function DashboardPage({ role }: { role: RoleCode }) {
  const showNotifications = role !== 'admin' && role !== 'api_manager';
  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard', role],
    queryFn: () => apiJson<DashboardData>('/api/app/dashboard'),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <p className="text-xs font-medium text-[#475D68]">Peran aktif: {ROLE_LABELS[role]}</p>
        <h1 className="mt-1 text-2xl font-semibold text-[#172D36]">Beranda</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Ringkasan tugas aktif, pengajuan berjalan, dan anggaran periode ini.
        </p>
      </header>

      {isLoading && <p className="text-sm text-[#475D68]">Memuat ringkasan beranda...</p>}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-[#96252A]">
          {(error as Error).message}
        </p>
      )}

      {data && (
        <>
          <section
            className={`grid grid-cols-1 gap-3 ${showNotifications ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}
          >
            <Link
              to="/tugas"
              className="rounded-xl border border-[#D9E2E5] bg-white p-4 transition-colors hover:border-[#00645C]"
            >
              <p className="text-xs font-medium text-[#475D68]">Tugas perlu tindakan</p>
              <p className="tabular-nums mt-1 text-2xl font-semibold text-[#172D36]">
                {data.counts.open_tasks}
              </p>
            </Link>
            <Link
              to="/pengajuan"
              className="rounded-xl border border-[#D9E2E5] bg-white p-4 transition-colors hover:border-[#00645C]"
            >
              <p className="text-xs font-medium text-[#475D68]">Pengajuan aktif saya</p>
              <p className="tabular-nums mt-1 text-2xl font-semibold text-[#172D36]">
                {data.counts.my_requests_active}
              </p>
            </Link>
            {showNotifications && (
              <Link
                to="/notifikasi"
                className="rounded-xl border border-[#D9E2E5] bg-white p-4 transition-colors hover:border-[#00645C]"
              >
                <p className="text-xs font-medium text-[#475D68]">Notifikasi belum dibaca</p>
                <p className="tabular-nums mt-1 text-2xl font-semibold text-[#172D36]">
                  {data.counts.unread_notifications}
                </p>
              </Link>
            )}
          </section>

          {data.budget && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-[#172D36]">
                Anggaran Periode {data.budget.month_start}
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
                  <p className="text-xs font-medium text-[#475D68]">Sisa buku</p>
                  <p className="tabular-nums mt-1 text-xl font-semibold text-[#172D36]">
                    {formatRupiah(data.budget.book_balance_rp)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
                  <p className="text-xs font-medium text-[#475D68]">Dicadangkan</p>
                  <p className="tabular-nums mt-1 text-xl font-semibold text-[#784000]">
                    {formatRupiah(data.budget.held_rp)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
                  <p className="text-xs font-medium text-[#475D68]">Anggaran tersedia</p>
                  <p className="tabular-nums mt-1 text-xl font-semibold text-[#145B37]">
                    {formatRupiah(data.budget.available_rp)}
                  </p>
                </div>
              </div>
            </section>
          )}

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#172D36]">Pengajuan Terbaru Anda</h2>
              <Link to="/pengajuan" className="text-xs font-medium text-[#00645C] hover:underline">
                Lihat semua
              </Link>
            </div>
            {data.recent_requests.length === 0 ? (
              <p className="mt-3 text-sm text-[#475D68]">
                Belum ada pengajuan yang Anda buat pada sesi ini.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[#D9E2E5]">
                {data.recent_requests.map((req) => (
                  <li key={req.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0">
                      <Link
                        to={`/pengajuan/${req.id}`}
                        className="font-medium text-[#00645C] hover:underline"
                      >
                        {req.title}
                      </Link>
                      <p className="text-xs text-[#475D68]">
                        {req.number ?? 'Draf'} • {REQUEST_KIND_LABELS[req.kind] ?? req.kind}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="tabular-nums font-semibold text-[#172D36]">
                        {formatRupiah(req.total_rp)}
                      </p>
                      <span className="text-xs text-[#475D68]">
                        {REQUEST_STATUS_LABELS[req.status] ?? req.status}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

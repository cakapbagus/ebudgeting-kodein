import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useQuery } from '@tanstack/react-query';
import { apiJson, formatRupiah, REQUEST_STATUS_LABELS } from '../lib/format';

interface ReportData {
  total_requests: number;
  by_status: Record<string, number>;
  total_paid_rp: number;
  periods: Array<{
    month_start: string;
    state: string;
    book_balance_rp: number;
    held_rp: number;
    available_rp: number;
  }>;
}

export function ReportsPage() {
  const { data: account } = useQuery({
    queryKey: ['account-lite'],
    queryFn: () => apiJson<{ active_role: RoleCode }>('/api/app/akun'),
  });
  const canExport = account ? hasRolePermission(account.active_role, 'report.export') : false;

  const { data, isLoading, error } = useQuery({
    queryKey: ['reports'],
    queryFn: () => apiJson<ReportData>('/api/app/laporan'),
  });

  async function exportAudited(format: 'csv' | 'json') {
    const res = await fetch(`/api/app/laporan/ekspor?format=${format}`, { credentials: 'include' });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-anggaran-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#172D36]">Laporan</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Realisasi pengajuan, total pembayaran selesai, dan ringkasan periode anggaran.
          </p>
        </div>
        {data && canExport && (
          <div className="flex flex-wrap gap-2 print:hidden">
            <button
              type="button"
              onClick={() => void exportAudited('csv')}
              className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47]"
            >
              Ekspor CSV (Excel)
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-11 rounded-lg border border-[#00645C] px-4 text-sm font-medium text-[#00645C] hover:bg-[#DCF5F0]"
            >
              Cetak / PDF
            </button>
          </div>
        )}
      </header>

      {isLoading && <p className="text-sm text-[#475D68]">Memuat laporan...</p>}
      {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}

      {data && (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
              <p className="text-xs text-[#475D68]">Total Pengajuan</p>
              <p className="tabular-nums mt-1 text-2xl font-semibold text-[#172D36]">
                {data.total_requests}
              </p>
            </div>
            <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
              <p className="text-xs text-[#475D68]">Total Pembayaran Selesai</p>
              <p className="tabular-nums mt-1 text-2xl font-semibold text-[#145B37]">
                {formatRupiah(data.total_paid_rp)}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
            <h2 className="text-base font-semibold text-[#172D36]">Distribusi Status Pengajuan</h2>
            {Object.keys(data.by_status).length === 0 ? (
              <p className="mt-2 text-sm text-[#475D68]">Belum ada data pengajuan.</p>
            ) : (
              <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
                {Object.entries(data.by_status).map(([status, count]) => (
                  <li key={status} className="flex justify-between py-2">
                    <span>{REQUEST_STATUS_LABELS[status] ?? status}</span>
                    <span className="tabular-nums font-semibold">{count}</span>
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

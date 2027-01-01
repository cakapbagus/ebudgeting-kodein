import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiJson, formatRupiah } from '../lib/format';

interface BudgetPeriodItem {
  month_start: string;
  state: string;
  book_balance_rp: number;
  held_rp: number;
  available_rp: number;
  entries: Array<{
    id: string;
    kind: string;
    delta_rp: number;
    business_on: string;
    reason: string | null;
  }>;
}

export function BudgetPage({ role }: { role: RoleCode }) {
  const qc = useQueryClient();
  const canManage = hasRolePermission(role, 'budget.plan.manage');
  const canAdjust = hasRolePermission(role, 'budget.adjust');
  const canRequestIncrease = hasRolePermission(role, 'budget.increase.request');
  const [monthStart, setMonthStart] = useState('2027-02-01');
  const [topupRp, setTopupRp] = useState('10000000');
  const [adjMonth, setAdjMonth] = useState('');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['budget'],
    queryFn: () => apiJson<{ periods: BudgetPeriodItem[] }>('/api/app/anggaran'),
  });

  const openPeriodMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/anggaran/periode', {
        method: 'POST',
        body: JSON.stringify({
          month_start: monthStart,
          topup_rp: Number(topupRp) || 0,
        }),
      }),
    onSuccess: () => {
      setFeedback(`Periode ${monthStart} berhasil dibuka dengan rollover + re-validasi (D7).`);
      void qc.invalidateQueries({ queryKey: ['budget'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/anggaran/penyesuaian', {
        method: 'POST',
        body: JSON.stringify({
          month_start: adjMonth || data?.periods[0]?.month_start,
          delta_rp: Number(adjDelta) || 0,
          reason: adjReason.trim(),
        }),
      }),
    onSuccess: () => {
      setFeedback('Penyesuaian pagu Yayasan berhasil dicatat ke buku anggaran & audit (F08).');
      setAdjDelta('');
      setAdjReason('');
      void qc.invalidateQueries({ queryKey: ['budget'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#172D36]">Anggaran</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Pantau sisa buku, dana dicadangkan, anggaran tersedia, dan mutasi periode bulanan (WIB).
          </p>
        </div>
        {canRequestIncrease && (
          <Link
            to="/pengajuan"
            className="min-h-11 inline-flex items-center rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47]"
          >
            Ajukan Tambah Anggaran (F06)
          </Link>
        )}
      </header>

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm text-[#172D36]">
          {feedback}
        </div>
      )}

      {canManage && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#172D36]">
            Buka Periode Anggaran Baru (Rollover + Auto Top-Up)
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs font-medium text-[#475D68]">
              Awal Bulan (YYYY-MM-01)
              <input
                type="text"
                value={monthStart}
                onChange={(e) => setMonthStart(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
              />
            </label>
            <label className="text-xs font-medium text-[#475D68]">
              Top-up Awal (Rp)
              <input
                type="number"
                min={0}
                value={topupRp}
                onChange={(e) => setTopupRp(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                disabled={openPeriodMutation.isPending}
                onClick={() => openPeriodMutation.mutate()}
                className="min-h-11 w-full rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
              >
                Buka Periode
              </button>
            </div>
          </div>
        </section>
      )}

      {canAdjust && data && data.periods.length > 0 && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#172D36]">
            Penyesuaian Manual Pagu / Top-Up Yayasan (F08)
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <select
              value={adjMonth || data.periods[0]?.month_start || ''}
              onChange={(e) => setAdjMonth(e.target.value)}
              className="min-h-11 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            >
              {data.periods
                .filter((p) => p.state === 'open')
                .map((p) => (
                  <option key={p.month_start} value={p.month_start}>
                    {p.month_start}
                  </option>
                ))}
            </select>
            <input
              type="number"
              value={adjDelta}
              onChange={(e) => setAdjDelta(e.target.value)}
              placeholder="Nominal (+/- Rp)"
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <input
              type="text"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Alasan penyesuaian (wajib)"
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <button
              type="button"
              disabled={!adjDelta || !adjReason.trim() || adjustMutation.isPending}
              onClick={() => adjustMutation.mutate()}
              className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Terapkan Penyesuaian
            </button>
          </div>
        </section>
      )}

      {isLoading && <p className="text-sm text-[#475D68]">Memuat data anggaran...</p>}
      {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}

      {data &&
        data.periods.map((period) => (
          <section
            key={period.month_start}
            className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#172D36]">
                Periode {period.month_start}
              </h2>
              <span className="rounded bg-[#F4F7F8] px-2.5 py-1 text-xs font-medium text-[#475D68]">
                {period.state === 'open' ? 'Terbuka' : 'Ditutup'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-[#F4F7F8] p-3">
                <p className="text-xs text-[#475D68]">Sisa buku</p>
                <p className="tabular-nums mt-1 text-lg font-semibold text-[#172D36]">
                  {formatRupiah(period.book_balance_rp)}
                </p>
              </div>
              <div className="rounded-lg bg-[#F4F7F8] p-3">
                <p className="text-xs text-[#475D68]">Dicadangkan</p>
                <p className="tabular-nums mt-1 text-lg font-semibold text-[#784000]">
                  {formatRupiah(period.held_rp)}
                </p>
              </div>
              <div className="rounded-lg bg-[#F4F7F8] p-3">
                <p className="text-xs text-[#475D68]">Anggaran tersedia</p>
                <p className="tabular-nums mt-1 text-lg font-semibold text-[#145B37]">
                  {formatRupiah(period.available_rp)}
                </p>
              </div>
            </div>
            {period.entries.length > 0 && (
              <ul className="divide-y divide-[#D9E2E5] text-xs">
                {period.entries.map((entry) => (
                  <li key={entry.id} className="flex justify-between py-2">
                    <span>
                      {entry.business_on} • {entry.kind}
                      {entry.reason ? ` — ${entry.reason}` : ''}
                    </span>
                    <span className="tabular-nums font-medium">
                      {formatRupiah(entry.delta_rp)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
    </div>
  );
}

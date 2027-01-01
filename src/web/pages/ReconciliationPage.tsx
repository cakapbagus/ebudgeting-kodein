import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiJson, formatRupiah } from '../lib/format';

interface ReconciliationData {
  journals: Array<{
    id: string;
    period_month_start: string;
    posted_on: string;
    kind: string;
    reason: string | null;
  }>;
  closures: Array<{
    period_month_start: string;
    closed_at: string;
    book_balance_rp: number;
    held_rp: number;
  }>;
  open_periods: string[];
}

export function ReconciliationPage() {
  const qc = useQueryClient();
  const [selectedPeriod, setSelectedPeriod] = useState('');
  const [jPeriod, setJPeriod] = useState('2027-01-01');
  const [jKind, setJKind] = useState<'standard' | 'correction'>('standard');
  const [jCorrectsId, setJCorrectsId] = useState('');
  const [jReason, setJReason] = useState('');
  const [jDebitCode, setJDebitCode] = useState('5101-OPS');
  const [jCreditCode, setJCreditCode] = useState('1101-KAS');
  const [jAmount, setJAmount] = useState('');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['reconciliation'],
    queryFn: () => apiJson<ReconciliationData>('/api/app/rekonsiliasi'),
  });

  const journalMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/rekonsiliasi/jurnal', {
        method: 'POST',
        body: JSON.stringify({
          period_month_start: jPeriod,
          kind: jKind,
          corrects_id: jKind === 'correction' ? jCorrectsId : undefined,
          reason: jReason.trim() || undefined,
          lines: [
            { ledger_code: jDebitCode, debit_rp: Number(jAmount) || 0, credit_rp: 0 },
            { ledger_code: jCreditCode, debit_rp: 0, credit_rp: Number(jAmount) || 0 },
          ],
        }),
      }),
    onSuccess: () => {
      setFeedback('Jurnal berhasil dicatat (D17).');
      setJReason('');
      setJAmount('');
      void qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const closeMutation = useMutation({
    mutationFn: (monthStart: string) =>
      apiJson('/api/app/rekonsiliasi/tutup-periode', {
        method: 'POST',
        body: JSON.stringify({ month_start: monthStart }),
      }),
    onSuccess: () => {
      setFeedback('Periode berhasil ditutup.');
      setSelectedPeriod('');
      void qc.invalidateQueries({ queryKey: ['reconciliation'] });
      void qc.invalidateQueries({ queryKey: ['budget'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Rekonsiliasi</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Pantau jurnal akuntansi, tutup buku bulanan, dan arsip snapshot periode.
        </p>
      </header>

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm">{feedback}</div>
      )}

      {isLoading && <p className="text-sm text-[#475D68]">Memuat data rekonsiliasi...</p>}
      {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}

      {data && (
        <>
          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#172D36]">Tutup Buku Bulanan</h2>
            {data.open_periods.length === 0 ? (
              <p className="text-sm text-[#475D68]">Tidak ada periode terbuka.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <select
                  value={selectedPeriod}
                  onChange={(e) => setSelectedPeriod(e.target.value)}
                  className="min-h-11 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
                >
                  <option value="">-- Pilih periode terbuka --</option>
                  {data.open_periods.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedPeriod || closeMutation.isPending}
                  onClick={() => closeMutation.mutate(selectedPeriod)}
                  className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                >
                  Tutup Periode
                </button>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
            <h2 className="text-base font-semibold text-[#172D36]">Riwayat Tutup Buku</h2>
            {data.closures.length === 0 ? (
              <p className="mt-2 text-sm text-[#475D68]">Belum ada periode yang ditutup.</p>
            ) : (
              <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
                {data.closures.map((cl) => (
                  <li key={cl.period_month_start} className="flex justify-between py-2.5">
                    <span>
                      <strong>{cl.period_month_start}</strong> • Ditutup{' '}
                      {new Date(cl.closed_at).toLocaleDateString('id-ID')}
                    </span>
                    <span className="tabular-nums font-semibold">
                      Sisa buku: {formatRupiah(cl.book_balance_rp)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#172D36]">
              Catat Jurnal / Jurnal Koreksi Tertaut (D17)
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
              <input
                type="text"
                value={jPeriod}
                onChange={(e) => setJPeriod(e.target.value)}
                placeholder="Periode (YYYY-MM-01)"
                className="min-h-10 rounded-lg border border-[#667D87] px-3 text-sm"
              />
              <select
                value={jKind}
                onChange={(e) => setJKind(e.target.value as 'standard' | 'correction')}
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
              >
                <option value="standard">Jurnal Standar</option>
                <option value="correction">Jurnal Koreksi Tertaut (D17)</option>
              </select>
              {jKind === 'correction' && (
                <select
                  value={jCorrectsId}
                  onChange={(e) => setJCorrectsId(e.target.value)}
                  className="min-h-10 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
                >
                  <option value="">-- Pilih jurnal asal --</option>
                  {data.journals.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.id.slice(0, 8)} ({j.period_month_start})
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={jDebitCode}
                onChange={(e) => setJDebitCode(e.target.value)}
                placeholder="Akun Debit"
                className="min-h-10 rounded-lg border border-[#667D87] px-3 text-sm"
              />
              <input
                type="text"
                value={jCreditCode}
                onChange={(e) => setJCreditCode(e.target.value)}
                placeholder="Akun Kredit"
                className="min-h-10 rounded-lg border border-[#667D87] px-3 text-sm"
              />
              <input
                type="number"
                min={1}
                value={jAmount}
                onChange={(e) => setJAmount(e.target.value)}
                placeholder="Nominal (Rp)"
                className="min-h-10 rounded-lg border border-[#667D87] px-3 text-sm"
              />
            </div>
            <input
              type="text"
              value={jReason}
              onChange={(e) => setJReason(e.target.value)}
              placeholder="Alasan / keterangan jurnal (wajib untuk koreksi D17)"
              className="min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <button
              type="button"
              disabled={!jAmount || journalMutation.isPending}
              onClick={() => journalMutation.mutate()}
              className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Simpan Jurnal
            </button>
          </section>

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
            <h2 className="text-base font-semibold text-[#172D36]">Daftar Jurnal ({data.journals.length})</h2>
            {data.journals.length === 0 ? (
              <p className="mt-2 text-sm text-[#475D68]">Belum ada jurnal tercatat.</p>
            ) : (
              <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
                {data.journals.map((j) => (
                  <li key={j.id} className="py-2.5">
                    <p className="font-medium text-[#172D36]">
                      {j.id.slice(0, 8)} • {j.kind === 'correction' ? 'Koreksi D17' : 'Standar'} •{' '}
                      {j.period_month_start} ({j.posted_on})
                    </p>
                    {j.reason && <p className="text-xs text-[#475D68]">{j.reason}</p>}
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

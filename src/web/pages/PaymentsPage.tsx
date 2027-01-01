import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiJson, formatRupiah, PAYMENT_STATE_LABELS } from '../lib/format';

interface PaymentsData {
  payments: Array<{
    id: string;
    request_id: string;
    kind: string;
    approved_rp: number;
    actual_rp: number | null;
    state: string;
    paid_on: string | null;
  }>;
  approved_requests: Array<{
    id: string;
    number: string | null;
    title: string;
    total_rp: number;
  }>;
  accounts: Array<{
    id: string;
    code: string;
    label: string;
    kind: string;
    balance_rp: number;
  }>;
}

export function PaymentsPage() {
  const qc = useQueryClient();
  const [sourceAcc, setSourceAcc] = useState('acc-school-main');
  const [destAcc, setDestAcc] = useState('acc-vendor-1');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['payments'],
    queryFn: () => apiJson<PaymentsData>('/api/app/pembayaran'),
  });

  const prepareMutation = useMutation({
    mutationFn: (requestId: string) =>
      apiJson('/api/app/pembayaran/siapkan', {
        method: 'POST',
        body: JSON.stringify({
          request_id: requestId,
          source_account_id: sourceAcc,
          destination_account_id: destAcc,
        }),
      }),
    onSuccess: () => {
      setFeedback('Pembayaran berhasil disiapkan.');
      void qc.invalidateQueries({ queryKey: ['payments'] });
      void qc.invalidateQueries({ queryKey: ['budget'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const payMutation = useMutation({
    mutationFn: (paymentId: string) =>
      apiJson(`/api/app/pembayaran/${paymentId}/selesai`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Pembayaran ditandai selesai dibayar.');
      void qc.invalidateQueries({ queryKey: ['payments'] });
      void qc.invalidateQueries({ queryKey: ['budget'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Pembayaran</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Siapkan pembayaran dari pengajuan disetujui dan eksekusi pembayaran ke rekening tujuan.
        </p>
      </header>

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm">{feedback}</div>
      )}

      {isLoading && <p className="text-sm text-[#475D68]">Memuat data pembayaran...</p>}
      {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}

      {data && (
        <>
          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#172D36]">
              Pengajuan Disetujui (Siap Disiapkan)
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-[#475D68]">
                Rekening sumber
                <select
                  value={sourceAcc}
                  onChange={(e) => setSourceAcc(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm"
                >
                  {data.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} ({formatRupiah(a.balance_rp)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium text-[#475D68]">
                Rekening tujuan
                <select
                  value={destAcc}
                  onChange={(e) => setDestAcc(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm"
                >
                  {data.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {data.approved_requests.length === 0 ? (
              <p className="text-sm text-[#475D68]">Belum ada pengajuan berstatus disetujui.</p>
            ) : (
              <ul className="divide-y divide-[#D9E2E5] text-sm">
                {data.approved_requests.map((req) => (
                  <li key={req.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-medium text-[#172D36]">{req.title}</p>
                      <p className="tabular-nums text-xs text-[#475D68]">
                        {req.number ?? req.id.slice(0, 8)} • {formatRupiah(req.total_rp)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={prepareMutation.isPending}
                      onClick={() => prepareMutation.mutate(req.id)}
                      className="min-h-11 rounded-lg bg-[#00645C] px-3.5 text-sm font-medium text-white hover:bg-[#004D47]"
                    >
                      Siapkan Bayar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
            <h2 className="text-base font-semibold text-[#172D36]">Daftar Pembayaran</h2>
            {data.payments.length === 0 ? (
              <p className="mt-2 text-sm text-[#475D68]">Belum ada transaksi pembayaran.</p>
            ) : (
              <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
                {data.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-medium text-[#172D36]">
                        {p.id.slice(0, 8)} • {PAYMENT_STATE_LABELS[p.state] ?? p.state}
                      </p>
                      <p className="tabular-nums text-xs text-[#475D68]">
                        {formatRupiah(p.actual_rp ?? p.approved_rp)}
                        {p.paid_on ? ` • Dibayar ${p.paid_on}` : ''}
                      </p>
                    </div>
                    {p.state === 'ready' && (
                      <button
                        type="button"
                        disabled={payMutation.isPending}
                        onClick={() => payMutation.mutate(p.id)}
                        className="min-h-11 rounded-lg bg-[#145B37] px-3.5 text-sm font-medium text-white hover:opacity-90"
                      >
                        Eksekusi Bayar
                      </button>
                    )}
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

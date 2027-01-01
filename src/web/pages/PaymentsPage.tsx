import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AttachmentUploader, type UploadedAttachment } from '../components/AttachmentUploader';
import { apiJson, formatRupiah, PAYMENT_STATE_LABELS } from '../lib/format';

interface PaymentsData {
  payments: Array<{
    id: string;
    request_id: string;
    kind: string;
    source_account_id: string;
    destination_account_id: string;
    approved_rp: number;
    actual_rp: number | null;
    state: string;
    paid_on: string | null;
    proof_id: string | null;
    is_personal_finance: boolean;
    personal_verified_by: string | null;
  }>;
  approved_requests: Array<{
    id: string;
    number: string | null;
    title: string;
    status: string;
    total_rp: number;
  }>;
  accounts: Array<{
    id: string;
    code: string;
    label: string;
    kind: string;
    balance_rp: number;
  }>;
  is_single_finance: boolean;
}

export function PaymentsPage() {
  const qc = useQueryClient();
  const [sourceAcc, setSourceAcc] = useState('acc-school-main');
  const [destAcc, setDestAcc] = useState('acc-vendor-1');
  const [actualByPayment, setActualByPayment] = useState<Record<string, string>>({});
  const [proofByPayment, setProofByPayment] = useState<Record<string, UploadedAttachment[]>>({});
  const [escalateReason, setEscalateReason] = useState('');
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
    mutationFn: (vars: { paymentId: string; actualRp: number; proofId: string }) =>
      apiJson(`/api/app/pembayaran/${vars.paymentId}/selesai`, {
        method: 'POST',
        body: JSON.stringify({ actual_rp: vars.actualRp, proof_id: vars.proofId }),
      }),
    onSuccess: () => {
      setFeedback('Pembayaran selesai dibayar dan realisasi tercatat (D2/D8).');
      void qc.invalidateQueries({ queryKey: ['payments'] });
      void qc.invalidateQueries({ queryKey: ['budget'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const escalateMutation = useMutation({
    mutationFn: (vars: { paymentId: string; newTotalRp: number; reason: string }) =>
      apiJson(`/api/app/pembayaran/${vars.paymentId}/eskalasi-harga`, {
        method: 'POST',
        body: JSON.stringify({ new_total_rp: vars.newTotalRp, reason: vars.reason }),
      }),
    onSuccess: () => {
      setFeedback('Pengajuan dikembalikan ke jalur persetujuan sesuai nilai baru (D8).');
      setEscalateReason('');
      void qc.invalidateQueries({ queryKey: ['payments'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const verifyPersonalMutation = useMutation({
    mutationFn: (paymentId: string) =>
      apiJson(`/api/app/pembayaran/${paymentId}/verifikasi-pribadi`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Bukti reimburse pribadi Finance tunggal berhasil diverifikasi (D19).');
      void qc.invalidateQueries({ queryKey: ['payments'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Pembayaran & Pembelian</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Unggah bukti transfer/nota wajib sebelum eksekusi. Harga aktual lebih rendah otomatis melepas selisih cadangan (D8).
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
              Pengajuan Disetujui / Menunggu Dana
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
              <p className="text-sm text-[#475D68]">Tidak ada pengajuan menunggu penyiapan manual.</p>
            ) : (
              <ul className="divide-y divide-[#D9E2E5] text-sm">
                {data.approved_requests.map((req) => (
                  <li key={req.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-medium text-[#172D36]">{req.title}</p>
                      <p className="tabular-nums text-xs text-[#475D68]">
                        {req.number ?? req.id.slice(0, 8)} • {formatRupiah(req.total_rp)} • Status:{' '}
                        {req.status}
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
            <h2 className="text-base font-semibold text-[#172D36]">Daftar Eksekusi Pembayaran</h2>
            {data.payments.length === 0 ? (
              <p className="mt-2 text-sm text-[#475D68]">Belum ada transaksi pembayaran.</p>
            ) : (
              <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
                {data.payments.map((p) => {
                  const actualVal = Number(actualByPayment[p.id] ?? p.approved_rp);
                  const isPriceHigher = actualVal > p.approved_rp;
                  const proofs = proofByPayment[p.id] ?? [];
                  return (
                    <li key={p.id} className="space-y-3 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-medium text-[#172D36]">
                            {p.id.slice(0, 8)} • {PAYMENT_STATE_LABELS[p.state] ?? p.state}
                            {p.is_personal_finance && (
                              <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                                Transaksi Pribadi Finance
                              </span>
                            )}
                          </p>
                          <p className="tabular-nums text-xs text-[#475D68]">
                            Disetujui: {formatRupiah(p.approved_rp)}
                            {p.actual_rp !== null ? ` • Aktual: ${formatRupiah(p.actual_rp)}` : ''}
                            {p.paid_on ? ` • Dibayar ${p.paid_on}` : ''}
                          </p>
                        </div>
                        {p.state === 'paid' && p.is_personal_finance && !p.personal_verified_by && (
                          <button
                            type="button"
                            disabled={verifyPersonalMutation.isPending}
                            onClick={() => verifyPersonalMutation.mutate(p.id)}
                            className="min-h-10 rounded-lg bg-amber-700 px-3.5 text-xs font-medium text-white hover:opacity-90"
                          >
                            Verifikasi Bukti Pribadi (Approver D19)
                          </button>
                        )}
                      </div>

                      {p.state === 'ready' && (
                        <div className="space-y-3 rounded-lg bg-[#F4F7F8] p-3">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="text-xs font-medium text-[#475D68]">
                              Nominal bayar aktual (Rp) — D8
                              <input
                                type="number"
                                min={0}
                                value={actualByPayment[p.id] ?? String(p.approved_rp)}
                                onChange={(e) =>
                                  setActualByPayment((prev) => ({ ...prev, [p.id]: e.target.value }))
                                }
                                className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm"
                              />
                            </label>
                            <AttachmentUploader
                              category="transfer_proof"
                              requestId={p.request_id}
                              label="Bukti transfer / nota belanja (wajib)"
                              uploaded={proofs}
                              onUploaded={(att) =>
                                setProofByPayment((prev) => ({
                                  ...prev,
                                  [p.id]: [...(prev[p.id] ?? []), att],
                                }))
                              }
                            />
                          </div>

                          {isPriceHigher ? (
                            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs">
                              <p className="font-medium text-amber-900">
                                Nominal aktual melebihi nilai disetujui ({formatRupiah(p.approved_rp)}). Pembayaran ditahan — ajukan ulang persetujuan (D8).
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <input
                                  type="text"
                                  value={escalateReason}
                                  onChange={(e) => setEscalateReason(e.target.value)}
                                  placeholder="Alasan kenaikan harga..."
                                  className="min-h-10 flex-1 rounded border border-amber-400 bg-white px-2.5 text-sm"
                                />
                                <button
                                  type="button"
                                  disabled={!escalateReason.trim() || escalateMutation.isPending}
                                  onClick={() =>
                                    escalateMutation.mutate({
                                      paymentId: p.id,
                                      newTotalRp: actualVal,
                                      reason: escalateReason.trim(),
                                    })
                                  }
                                  className="min-h-10 rounded-lg bg-amber-700 px-3.5 text-xs font-medium text-white disabled:opacity-50"
                                >
                                  Ajukan Ulang Nilai Baru
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={proofs.length === 0 || payMutation.isPending}
                              onClick={() =>
                                payMutation.mutate({
                                  paymentId: p.id,
                                  actualRp: actualVal,
                                  proofId: proofs[0]?.id ?? '',
                                })
                              }
                              className="min-h-10 rounded-lg bg-[#145B37] px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                            >
                              Eksekusi Bayar
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

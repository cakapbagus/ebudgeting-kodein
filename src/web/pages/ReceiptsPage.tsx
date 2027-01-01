import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AttachmentUploader, type UploadedAttachment } from '../components/AttachmentUploader';
import { apiJson, formatRupiah } from '../lib/format';

interface ReceiptsData {
  paid_payments: Array<{
    id: string;
    request_id: string;
    kind: string;
    approved_rp: number;
    actual_rp: number;
    paid_on: string | null;
  }>;
  refunds: Array<{
    id: string;
    origin_payment_id: string;
    is_budget_eligible: boolean;
    expected_rp: number;
    verified_rp: number;
    state: string;
    receipts: Array<{
      id: string;
      method: 'cash' | 'transfer';
      amount_rp: number;
      returned_on: string;
      reference: string;
      submitted_by: string;
      verified_by: string | null;
      verified_on: string | null;
    }>;
  }>;
  is_single_finance: boolean;
}

export function ReceiptsPage() {
  const qc = useQueryClient();
  const [paymentId, setPaymentId] = useState('');
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('GUDANG-UTAMA');
  const [paidQty, setPaidQty] = useState('1');
  const [receivedQty, setReceivedQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('0');
  const [handover, setHandover] = useState(true);
  const [proofFiles, setProofFiles] = useState<UploadedAttachment[]>([]);
  const [refundMethod, setRefundMethod] = useState<'transfer' | 'cash'>('transfer');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundDate, setRefundDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [refundRef, setRefundRef] = useState('');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['receipts'],
    queryFn: () => apiJson<ReceiptsData>('/api/app/penerimaan'),
  });

  const mutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/penerimaan', {
        method: 'POST',
        body: JSON.stringify({
          payment_id: paymentId,
          item_id: itemId,
          location_id: locationId,
          paid_qty: Number(paidQty) || 1,
          received_qty: Number(receivedQty) || 1,
          unit_price_rp: Number(unitPrice) || 0,
          handover_to_applicant: handover,
          proof_attachment_ids: proofFiles.map((f) => f.id),
        }),
      }),
    onSuccess: () => {
      setFeedback('Penerimaan berhasil dicatat (F02/D11/D12).');
      setItemId('');
      setProofFiles([]);
      void qc.invalidateQueries({ queryKey: ['receipts'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const submitRefundMutation = useMutation({
    mutationFn: (refundId: string) =>
      apiJson(`/api/app/refund/${refundId}/bukti`, {
        method: 'POST',
        body: JSON.stringify({
          method: refundMethod,
          amount_rp: Number(refundAmount) || 0,
          returned_on: refundDate,
          reference: refundRef.trim(),
        }),
      }),
    onSuccess: () => {
      setFeedback('Bukti pengembalian dana berhasil dikirim untuk verifikasi (F05).');
      setRefundAmount('');
      setRefundRef('');
      void qc.invalidateQueries({ queryKey: ['receipts'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const verifyRefundMutation = useMutation({
    mutationFn: (receiptId: string) =>
      apiJson(`/api/app/refund/bukti/${receiptId}/verifikasi`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Refund terverifikasi dan pagu dipulihkan sesuai bulan pengembalian (D1/D11).');
      void qc.invalidateQueries({ queryKey: ['receipts'] });
      void qc.invalidateQueries({ queryKey: ['budget'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Penerimaan, LPJ & Refund</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Konfirmasi penerimaan barang (wajib nota + foto), kirim bukti refund tunai/transfer, dan verifikasi pengembalian dana.
        </p>
      </header>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#172D36]">Catat Penerimaan Barang (User Sign-Off)</h2>
        {feedback && <p className="rounded-lg bg-[#F4F7F8] p-3 text-sm">{feedback}</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-[#475D68]">
            Pembayaran selesai
            <select
              value={paymentId}
              onChange={(e) => setPaymentId(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            >
              <option value="">-- Pilih pembayaran --</option>
              {data?.paid_payments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id.slice(0, 8)} • {formatRupiah(p.actual_rp)} ({p.paid_on ?? '-'})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-[#475D68]">
            Kode / Nama Barang
            <input
              type="text"
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              placeholder="Contoh: ATK-A4"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-[#475D68]">
            Lokasi Simpan
            <input
              type="text"
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
            />
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs font-medium text-[#475D68]">
              Qty Beli
              <input
                type="number"
                min={1}
                value={paidQty}
                onChange={(e) => setPaidQty(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-2 text-sm"
              />
            </label>
            <label className="text-xs font-medium text-[#475D68]">
              Qty Terima
              <input
                type="number"
                min={1}
                value={receivedQty}
                onChange={(e) => setReceivedQty(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-2 text-sm"
              />
            </label>
            <label className="text-xs font-medium text-[#475D68]">
              Harga (Rp)
              <input
                type="number"
                min={0}
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-2 text-sm"
              />
            </label>
          </div>
        </div>
        <AttachmentUploader
          category="goods_photo"
          label="Nota pembelian & foto barang (wajib sebelum Sign-Off, F02)"
          uploaded={proofFiles}
          onUploaded={(f) => setProofFiles((prev) => [...prev, f])}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={handover}
            onChange={(e) => setHandover(e.target.checked)}
          />
          Langsung serah terima ke pemohon (stok keluar otomatis D12)
        </label>
        <button
          type="button"
          disabled={!paymentId || !itemId.trim() || proofFiles.length === 0 || mutation.isPending}
          onClick={() => mutation.mutate()}
          className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
        >
          Simpan Penerimaan
        </button>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#172D36]">Daftar & Verifikasi Refund (F05/D11)</h2>
        {isLoading && <p className="text-sm text-[#475D68]">Memuat data...</p>}
        {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && data.refunds.length === 0 && (
          <p className="text-sm text-[#475D68]">Belum ada kewajiban refund.</p>
        )}
        {data && data.refunds.length > 0 && (
          <div className="space-y-4">
            {data.refunds.map((r) => (
              <div key={r.id} className="rounded-lg border border-[#D9E2E5] p-3.5 space-y-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#172D36]">
                      Pembayaran {r.origin_payment_id.slice(0, 8)} • Status: {r.state}
                    </p>
                    <p className="text-xs text-[#475D68]">
                      Terverifikasi: {formatRupiah(r.verified_rp)} • Sisa: {formatRupiah(r.expected_rp)} •{' '}
                      {r.is_budget_eligible ? 'Memulihkan pagu (D1)' : 'Netral pagu (CapEx/Internal)'}
                    </p>
                  </div>
                </div>

                {r.expected_rp > 0 && (
                  <div className="grid gap-2 rounded-lg bg-[#F4F7F8] p-3 text-xs sm:grid-cols-5">
                    <select
                      value={refundMethod}
                      onChange={(e) => setRefundMethod(e.target.value as 'transfer' | 'cash')}
                      className="min-h-10 rounded border border-[#667D87] bg-white px-2 text-sm"
                    >
                      <option value="transfer">Transfer Bank</option>
                      <option value="cash">Tunai (Kuitansi)</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(e.target.value)}
                      placeholder={`Nominal (maks ${r.expected_rp})`}
                      className="min-h-10 rounded border border-[#667D87] bg-white px-2 text-sm"
                    />
                    <input
                      type="date"
                      value={refundDate}
                      onChange={(e) => setRefundDate(e.target.value)}
                      className="min-h-10 rounded border border-[#667D87] bg-white px-2 text-sm"
                    />
                    <input
                      type="text"
                      value={refundRef}
                      onChange={(e) => setRefundRef(e.target.value)}
                      placeholder="No. Mutasi / Kuitansi"
                      className="min-h-10 rounded border border-[#667D87] bg-white px-2 text-sm"
                    />
                    <button
                      type="button"
                      disabled={!refundAmount || !refundRef.trim() || submitRefundMutation.isPending}
                      onClick={() => submitRefundMutation.mutate(r.id)}
                      className="min-h-10 rounded-lg bg-[#00645C] px-3 text-xs font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                    >
                      Kirim Bukti Refund
                    </button>
                  </div>
                )}

                {r.receipts.length > 0 && (
                  <ul className="divide-y divide-[#D9E2E5] text-xs">
                    {r.receipts.map((rc) => (
                      <li key={rc.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span>
                          [{rc.method}] {formatRupiah(rc.amount_rp)} • Tgl kembali: {rc.returned_on} • Ref:{' '}
                          {rc.reference}
                        </span>
                        {rc.verified_by ? (
                          <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                            Terverifikasi ({rc.verified_on})
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={verifyRefundMutation.isPending}
                            onClick={() => verifyRefundMutation.mutate(rc.id)}
                            className="rounded bg-[#145B37] px-2.5 py-1 text-white hover:opacity-90"
                          >
                            Verifikasi Refund
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

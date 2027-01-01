import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
    expected_rp: number;
    verified_rp: number;
    state: string;
  }>;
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
        }),
      }),
    onSuccess: () => {
      setFeedback('Penerimaan berhasil dicatat.');
      setItemId('');
      void qc.invalidateQueries({ queryKey: ['receipts'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Penerimaan & LPJ</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Konfirmasi penerimaan barang/jasa dari pembayaran selesai dan pantau status refund.
        </p>
      </header>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#172D36]">Catat Penerimaan Barang</h2>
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
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={handover}
            onChange={(e) => setHandover(e.target.checked)}
          />
          Langsung serah terima ke pemohon
        </label>
        <button
          type="button"
          disabled={!paymentId || !itemId.trim() || mutation.isPending}
          onClick={() => mutation.mutate()}
          className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
        >
          Simpan Penerimaan
        </button>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
        <h2 className="text-base font-semibold text-[#172D36]">Daftar Refund Aktif</h2>
        {isLoading && <p className="mt-2 text-sm text-[#475D68]">Memuat data...</p>}
        {error && <p className="mt-2 text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && data.refunds.length === 0 && (
          <p className="mt-2 text-sm text-[#475D68]">Belum ada kewajiban refund.</p>
        )}
        {data && data.refunds.length > 0 && (
          <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
            {data.refunds.map((r) => (
              <li key={r.id} className="flex justify-between py-2.5">
                <span>Pembayaran {r.origin_payment_id.slice(0, 8)}</span>
                <span className="tabular-nums">
                  {formatRupiah(r.verified_rp)} / {formatRupiah(r.expected_rp)} ({r.state})
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

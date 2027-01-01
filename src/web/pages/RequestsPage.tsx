import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  apiJson,
  formatRupiah,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from '../lib/format';

interface RequestSummary {
  id: string;
  number: string | null;
  kind: string;
  title: string;
  status: string;
  total_rp: number;
  urgent: boolean;
}

export function RequestsPage() {
  const qc = useQueryClient();
  const [kind, setKind] = useState('goods');
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('50000');
  const [urgent, setUrgent] = useState(false);
  const [message, setMessage] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['requests'],
    queryFn: () => apiJson<{ items: RequestSummary[] }>('/api/app/pengajuan'),
  });

  const createMutation = useMutation({
    mutationFn: (submitNow: boolean) =>
      apiJson('/api/app/pengajuan', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          title,
          reason,
          urgent,
          submit_now: submitNow,
          lines: [
            {
              description: itemDesc || title,
              requested_qty: Number(qty) || 1,
              unit_price_rp: Number(unitPrice) || 0,
            },
          ],
        }),
      }),
    onSuccess: (_res, submitNow) => {
      setMessage(submitNow ? 'Pengajuan berhasil dikirim.' : 'Draf pengajuan berhasil disimpan.');
      setTitle('');
      setReason('');
      setItemDesc('');
      setQty('1');
      setUnitPrice('50000');
      setUrgent(false);
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Pengajuan Saya</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Buat pengajuan barang, uang muka, reimbursement, atau pantau status pengajuan.
        </p>
      </header>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#172D36]">Buat Pengajuan Baru</h2>
        {message && (
          <p className="rounded-lg bg-[#F4F7F8] p-3 text-sm text-[#172D36]">{message}</p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-[#475D68]">
            Jenis pengajuan
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
            >
              {Object.entries(REQUEST_KIND_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-[#475D68]">
            Judul pengajuan
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Pembelian ATK Semester Ganjil"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>
          <label className="text-xs font-medium text-[#475D68]">
            Rincian item utama
            <input
              type="text"
              value={itemDesc}
              onChange={(e) => setItemDesc(e.target.value)}
              placeholder="Contoh: Kertas A4 80gsm"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-medium text-[#475D68]">
              Jumlah
              <input
                type="number"
                min={1}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
              />
            </label>
            <label className="text-xs font-medium text-[#475D68]">
              Harga satuan (Rp)
              <input
                type="number"
                min={0}
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
              />
            </label>
          </div>
        </div>
        <label className="block text-xs font-medium text-[#475D68]">
          Alasan / keperluan
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Jelaskan kebutuhan secara singkat"
            className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-[#172D36]">
          <input
            type="checkbox"
            checked={urgent}
            onChange={(e) => setUrgent(e.target.checked)}
          />
          Tandai sebagai mendesak
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!title.trim() || createMutation.isPending}
            onClick={() => createMutation.mutate(true)}
            className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            Kirim Pengajuan
          </button>
          <button
            type="button"
            disabled={!title.trim() || createMutation.isPending}
            onClick={() => createMutation.mutate(false)}
            className="min-h-11 rounded-lg border border-[#667D87] px-4 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8] disabled:opacity-50"
          >
            Simpan Draf
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
        <h2 className="text-base font-semibold text-[#172D36]">Daftar Pengajuan</h2>
        {isLoading && <p className="mt-3 text-sm text-[#475D68]">Memuat pengajuan...</p>}
        {error && <p className="mt-3 text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && data.items.length === 0 && (
          <p className="mt-3 text-sm text-[#475D68]">Belum ada pengajuan.</p>
        )}
        {data && data.items.length > 0 && (
          <ul className="mt-3 divide-y divide-[#D9E2E5]">
            {data.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <Link
                    to={`/pengajuan/${item.id}`}
                    className="font-medium text-[#00645C] hover:underline"
                  >
                    {item.title}
                  </Link>
                  <p className="text-xs text-[#475D68]">
                    {item.number ?? 'Draf'} • {REQUEST_KIND_LABELS[item.kind] ?? item.kind}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="tabular-nums font-semibold text-[#172D36]">
                    {formatRupiah(item.total_rp)}
                  </p>
                  <span className="text-xs text-[#475D68]">
                    {REQUEST_STATUS_LABELS[item.status] ?? item.status}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

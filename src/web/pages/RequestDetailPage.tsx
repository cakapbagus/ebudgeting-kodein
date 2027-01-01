import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  apiJson,
  formatRupiah,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from '../lib/format';

interface RequestDetail {
  id: string;
  number: string | null;
  kind: string;
  title: string;
  reason: string | null;
  status: string;
  total_rp: number;
  urgent: boolean;
  lines: Array<{
    line_no: number;
    description: string;
    requested_qty: number;
    unit_price_rp: number;
    subtotal_rp: number;
  }>;
  status_events: Array<{
    seq: number;
    to_state: string;
    reason: string | null;
    occurred_at: string;
  }>;
}

export function RequestDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['request', id],
    queryFn: () => apiJson<{ request: RequestDetail }>(`/api/app/pengajuan/${id}`),
    enabled: Boolean(id),
  });

  const submitMutation = useMutation({
    mutationFn: () => apiJson(`/api/app/pengajuan/${id}/kirim`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['request', id] }),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/app/pengajuan/${id}/batal`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Dibatalkan oleh pengguna' }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['request', id] }),
  });

  if (isLoading) return <p className="text-sm text-[#475D68]">Memuat detail pengajuan...</p>;
  if (error || !data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-[#96252A]">
          {(error as Error)?.message ?? 'Pengajuan tidak ditemukan.'}
        </p>
        <Link to="/pengajuan" className="text-sm font-medium text-[#00645C] hover:underline">
          Kembali ke daftar pengajuan
        </Link>
      </div>
    );
  }

  const req = data.request;

  return (
    <div className="space-y-5">
      <header className="border-b border-[#D9E2E5] pb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-[#475D68]">
            {req.number ?? 'Draf'} • {REQUEST_KIND_LABELS[req.kind] ?? req.kind}
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-[#172D36]">{req.title}</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Status: <strong>{REQUEST_STATUS_LABELS[req.status] ?? req.status}</strong> • Total:{' '}
            <strong className="tabular-nums">{formatRupiah(req.total_rp)}</strong>
          </p>
        </div>
        <div className="flex gap-2">
          {req.status === 'draft' && (
            <button
              type="button"
              onClick={() => submitMutation.mutate()}
              className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47]"
            >
              Kirim Sekarang
            </button>
          )}
          {!['cancelled', 'completed', 'rejected'].includes(req.status) && (
            <button
              type="button"
              onClick={() => cancelMutation.mutate()}
              className="min-h-11 rounded-lg border border-[#96252A] px-4 text-sm font-medium text-[#96252A] hover:bg-red-50"
            >
              Batalkan
            </button>
          )}
        </div>
      </header>

      {req.reason && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 text-sm">
          <h2 className="font-semibold text-[#172D36]">Alasan Pengajuan</h2>
          <p className="mt-1 text-[#475D68]">{req.reason}</p>
        </section>
      )}

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4">
        <h2 className="text-base font-semibold text-[#172D36]">Rincian Item</h2>
        <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
          {req.lines.map((line) => (
            <li key={line.line_no} className="flex justify-between gap-2 py-2.5">
              <span>
                {line.description} ({line.requested_qty} × {formatRupiah(line.unit_price_rp)})
              </span>
              <span className="tabular-nums font-semibold">{formatRupiah(line.subtotal_rp)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4">
        <h2 className="text-base font-semibold text-[#172D36]">Riwayat Status</h2>
        <ol className="mt-3 space-y-2 text-sm">
          {req.status_events.map((ev) => (
            <li key={ev.seq} className="flex justify-between gap-2 border-l-2 border-[#00645C] pl-3">
              <span>
                <strong>{REQUEST_STATUS_LABELS[ev.to_state] ?? ev.to_state}</strong>
                {ev.reason ? ` — ${ev.reason}` : ''}
              </span>
              <span className="tabular-nums text-xs text-[#475D68]">
                {new Date(ev.occurred_at).toLocaleString('id-ID')}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

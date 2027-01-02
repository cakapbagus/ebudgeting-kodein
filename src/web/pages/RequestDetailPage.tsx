import type { RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AttachmentUploader, type UploadedAttachment } from '../components/AttachmentUploader';
import {
  DeleteRequestModal,
  type EditableRequestData,
  EditRequestModal,
} from '../components/RequestActionModals';
import { RequestRoadmap } from '../components/RequestRoadmap';
import {
  apiJson,
  formatRupiah,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from '../lib/format';

interface RequestDetail extends EditableRequestData {
  revision: number;
  full_stock_only: boolean;
  lpj_due_on: string | null;
  lpj_late_escalated: boolean;
  reimburse_due_on: string | null;
  remaining_budget_at_creation_rp: number | null;
  attachments: Array<{ id: string; file_name: string; category: string }>;
  decisions: Array<{
    id: string;
    stage: string;
    result: string;
    mode: string;
    actor_role: string;
    reason: string | null;
    decided_at: string;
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
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [feedback, setFeedback] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [reviseReason, setReviseReason] = useState('');
  const [revisePrice, setRevisePrice] = useState('');
  const [lpjFiles, setLpjFiles] = useState<UploadedAttachment[]>([]);
  const [lpjSurplus, setLpjSurplus] = useState('0');
  const [auditFiles, setAuditFiles] = useState<UploadedAttachment[]>([]);
  const [handoverFiles, setHandoverFiles] = useState<UploadedAttachment[]>([]);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const { data: account } = useQuery({
    queryKey: ['account-lite'],
    queryFn: () => apiJson<{ id: string; active_role: RoleCode }>('/api/app/akun'),
  });
  const activeRole: RoleCode = account?.active_role ?? 'staff';
  const currentUserId = account?.id ?? '';

  const { data, isLoading, error } = useQuery({
    queryKey: ['request', id],
    queryFn: () =>
      apiJson<{ request: RequestDetail; current_available_budget_rp: number }>(
        `/api/app/pengajuan/${id}`,
      ),
    enabled: Boolean(id),
  });

  const submitMutation = useMutation({
    mutationFn: () => apiJson(`/api/app/pengajuan/${id}/kirim`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Pengajuan berhasil dikirim.');
      void qc.invalidateQueries({ queryKey: ['request', id] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/app/pengajuan/${id}/batal`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      }),
    onSuccess: () => {
      setFeedback('Pengajuan dibatalkan dan cadangan terkait dilepaskan (D9).');
      setCancelReason('');
      void qc.invalidateQueries({ queryKey: ['request', id] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const reviseMutation = useMutation({
    mutationFn: (req: RequestDetail) =>
      apiJson(`/api/app/pengajuan/${id}/revisi`, {
        method: 'POST',
        body: JSON.stringify({
          reason: reviseReason.trim(),
          lines: req.lines.map((l, idx) => ({
            description: l.description,
            requested_qty: l.requested_qty,
            unit_price_rp: idx === 0 && revisePrice ? Number(revisePrice) : l.unit_price_rp,
            target_location_id: l.target_location_id ?? undefined,
          })),
        }),
      }),
    onSuccess: () => {
      setFeedback('Revisi berhasil dikirim ulang.');
      setReviseReason('');
      setRevisePrice('');
      void qc.invalidateQueries({ queryKey: ['request', id] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const lpjMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/app/pengajuan/${id}/lpj`, {
        method: 'POST',
        body: JSON.stringify({
          attachment_ids: lpjFiles.map((f) => f.id),
          surplus_rp: Number(lpjSurplus) || 0,
        }),
      }),
    onSuccess: () => {
      setFeedback('LPJ berhasil dikirim.');
      setLpjFiles([]);
      void qc.invalidateQueries({ queryKey: ['request', id] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const auditMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/app/pengajuan/${id}/audit-fisik`, {
        method: 'POST',
        body: JSON.stringify({ attachment_ids: auditFiles.map((f) => f.id) }),
      }),
    onSuccess: () => {
      setFeedback('Audit fisik CapEx terkonfirmasi.');
      setAuditFiles([]);
      void qc.invalidateQueries({ queryKey: ['request', id] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const handoverMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/app/pengajuan/${id}/serah-terima-stok`, {
        method: 'POST',
        body: JSON.stringify({ attachment_ids: handoverFiles.map((f) => f.id) }),
      }),
    onSuccess: () => {
      setFeedback('Serah terima stok penuh selesai dan stok keluar tercatat.');
      setHandoverFiles([]);
      void qc.invalidateQueries({ queryKey: ['request', id] });
    },
    onError: (err) => setFeedback((err as Error).message),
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
            {req.number ?? 'Draf'} • Revisi #{req.revision} • {REQUEST_KIND_LABELS[req.kind] ?? req.kind}
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-[#172D36]">{req.title}</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Status: <strong>{REQUEST_STATUS_LABELS[req.status] ?? req.status}</strong> • Total:{' '}
            <strong className="tabular-nums">{formatRupiah(req.total_rp)}</strong>
          </p>
          {req.lpj_due_on && (
            <p className="mt-1 text-xs text-amber-800">
              Batas LPJ (D3 H+2 hari kerja): <strong>{req.lpj_due_on}</strong>
              {req.lpj_late_escalated ? ' • Terlambat (dieskalasi ke Finance)' : ''}
            </p>
          )}
          {req.reimburse_due_on && (
            <p className="mt-1 text-xs text-[#475D68]">
              Batas Klaim Reimburse (D3 H+5 hari kerja): <strong>{req.reimburse_due_on}</strong>
            </p>
          )}
          {req.kind === 'budget_increase' && (
            <p className="mt-1 text-xs text-[#475D68]">
              Sisa pagu saat dibuat:{' '}
              <strong>
                {req.remaining_budget_at_creation_rp !== null
                  ? formatRupiah(req.remaining_budget_at_creation_rp)
                  : '-'}
              </strong>{' '}
              • Sisa pagu terkini:{' '}
              <strong>{formatRupiah(data.current_available_budget_rp)}</strong>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {req.status === 'draft' && (
            <button
              type="button"
              onClick={() => submitMutation.mutate()}
              className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47]"
            >
              Kirim Sekarang
            </button>
          )}
          {req.is_unprocessed && Boolean(currentUserId) && req.applicant_id === currentUserId && (
            <>
              <button
                type="button"
                onClick={() => setShowEditModal(true)}
                className="min-h-11 rounded-lg border border-[#00645C] px-4 text-sm font-medium text-[#00645C] hover:bg-teal-50"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteModal(true)}
                className="min-h-11 rounded-lg border border-[#96252A] px-4 text-sm font-medium text-[#96252A] hover:bg-red-50"
              >
                Hapus
              </button>
            </>
          )}
        </div>
      </header>

      <RequestRoadmap request={req} />

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm text-[#172D36]">
          {feedback}
        </div>
      )}

      {req.status === 'draft' &&
        (req.kind === 'reimbursement' || req.kind === 'funding') &&
        req.attachments.length === 0 && (
          <section className="rounded-xl border border-amber-300 bg-amber-50/50 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-[#172D36]">
              Lampiran Pendukung Wajib Sebelum Mengirim
            </h2>
            <AttachmentUploader
              category={req.kind === 'reimbursement' ? 'receipt_note' : 'rab'}
              requestId={req.id}
              label={
                req.kind === 'reimbursement'
                  ? 'Unggah Struk / Nota (wajib)'
                  : 'Unggah Invoice / Tagihan (wajib)'
              }
              uploaded={[]}
              onUploaded={() => {
                setFeedback('Lampiran berhasil diunggah. Anda dapat mengirim pengajuan sekarang.');
                void qc.invalidateQueries({ queryKey: ['request', id] });
              }}
            />
          </section>
        )}

      {req.status === 'revision' && (
        <section className="rounded-xl border border-amber-300 bg-amber-50/50 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-[#172D36]">Revisi & Kirim Ulang</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={reviseReason}
              onChange={(e) => setReviseReason(e.target.value)}
              placeholder="Alasan / rincian revisi (wajib)"
              className="min-h-10 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            />
            <input
              type="number"
              min={0}
              value={revisePrice}
              onChange={(e) => setRevisePrice(e.target.value)}
              placeholder="Harga satuan baru item #1 (opsional)"
              className="min-h-10 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            />
          </div>
          <button
            type="button"
            disabled={!reviseReason.trim() || reviseMutation.isPending}
            onClick={() => reviseMutation.mutate(req)}
            className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            Kirim Ulang Revisi
          </button>
        </section>
      )}

      {req.status === 'awaiting_report' && req.kind === 'advance' && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold text-[#172D36]">Kirim Nota LPJ Uang Muka</h2>
          <AttachmentUploader
            category="lpj_note"
            requestId={req.id}
            label="Unggah Nota LPJ (wajib)"
            uploaded={lpjFiles}
            onUploaded={(f) => setLpjFiles((prev) => [...prev, f])}
          />
          <label className="block text-xs font-medium text-[#475D68]">
            Sisa dana lebih untuk refund (Rp, isi 0 jika tidak ada sisa)
            <input
              type="number"
              min={0}
              value={lpjSurplus}
              onChange={(e) => setLpjSurplus(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm"
            />
          </label>
          <button
            type="button"
            disabled={lpjFiles.length === 0 || lpjMutation.isPending}
            onClick={() => lpjMutation.mutate()}
            className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            Kirim LPJ
          </button>
        </section>
      )}

      {req.status === 'awaiting_receipt' && req.full_stock_only && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold text-[#172D36]">
            Konfirmasi Serah Terima Stok Penuh
          </h2>
          <AttachmentUploader
            category="handover_proof"
            requestId={req.id}
            label="Foto / Berita Acara Serah Terima (wajib)"
            uploaded={handoverFiles}
            onUploaded={(f) => setHandoverFiles((prev) => [...prev, f])}
          />
          <button
            type="button"
            disabled={handoverFiles.length === 0 || handoverMutation.isPending}
            onClick={() => handoverMutation.mutate()}
            className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            Konfirmasi Barang Diterima
          </button>
        </section>
      )}

      {req.status === 'awaiting_receipt' &&
        (req.kind === 'capex_goods' || req.kind === 'capex_service') && (
          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-[#172D36]">
              Audit Fisik Belanja Modal / CapEx
            </h2>
            <AttachmentUploader
              category={req.kind === 'capex_service' ? 'capex_bast' : 'capex_delivery_note'}
              requestId={req.id}
              label={
                req.kind === 'capex_service'
                  ? 'Unggah BAST / Laporan Progres + Foto Hasil Pekerjaan (wajib)'
                  : 'Unggah Surat Jalan + Foto Fisik Material (wajib)'
              }
              uploaded={auditFiles}
              onUploaded={(f) => setAuditFiles((prev) => [...prev, f])}
            />
            <button
              type="button"
              disabled={auditFiles.length === 0 || auditMutation.isPending}
              onClick={() => auditMutation.mutate()}
              className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Konfirmasi Audit Fisik CapEx
            </button>
          </section>
        )}

      {!['cancelled', 'completed', 'rejected', 'paying', 'reconciling'].includes(req.status) && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-2">
          <h2 className="text-sm font-semibold text-[#172D36]">Pembatalan Sebelum Pembayaran</h2>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Wajib isi alasan pembatalan..."
              className="min-h-10 flex-1 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <button
              type="button"
              disabled={!cancelReason.trim() || cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
              className="min-h-10 rounded-lg border border-[#96252A] px-4 text-sm font-medium text-[#96252A] hover:bg-red-50 disabled:opacity-50"
            >
              Batalkan Pengajuan
            </button>
          </div>
        </section>
      )}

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
                {line.description} (Minta: {line.requested_qty}, Alokasi: {line.allocated_qty}, Beli:{' '}
                {line.buy_qty} × {formatRupiah(line.unit_price_rp)})
                {line.target_location_id ? ` • Target: ${line.target_location_id}` : ''}
              </span>
              <span className="tabular-nums font-semibold">{formatRupiah(line.subtotal_rp)}</span>
            </li>
          ))}
        </ul>
      </section>

      {req.attachments.length > 0 && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4">
          <h2 className="text-base font-semibold text-[#172D36]">Lampiran ({req.attachments.length})</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {req.attachments.map((att) => (
              <li key={att.id} className="text-[#475D68]">
                {att.file_name} <span className="text-xs uppercase text-slate-400">({att.category})</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {req.decisions.length > 0 && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4">
          <h2 className="text-base font-semibold text-[#172D36]">Riwayat Keputusan</h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {req.decisions.map((d) => (
              <li key={d.id} className="text-[#475D68]">
                <strong>{d.stage}</strong> • {d.result} ({d.mode}) oleh {d.actor_role}
                {d.reason ? ` — ${d.reason}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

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

      {showEditModal && (
        <EditRequestModal
          request={req}
          activeRole={activeRole}
          onClose={() => setShowEditModal(false)}
          onSaved={() => {
            setShowEditModal(false);
            setFeedback('Pengajuan berhasil diperbarui.');
          }}
        />
      )}

      {showDeleteModal && (
        <DeleteRequestModal
          request={req}
          onClose={() => setShowDeleteModal(false)}
          onDeleted={() => {
            setShowDeleteModal(false);
            navigate('/pengajuan');
          }}
        />
      )}
    </div>
  );
}

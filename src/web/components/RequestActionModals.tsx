import type { RoleCode } from '@shared/permissions';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  apiJson,
  formatRupiah,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from '../lib/format';

export interface EditableRequestLine {
  line_no: number;
  description: string;
  requested_qty: number;
  allocated_qty: number;
  buy_qty: number;
  unit_price_rp: number;
  subtotal_rp: number;
  target_location_id: string | null;
  vendor_id?: string | null;
}

export interface EditableRequestData {
  id: string;
  number: string | null;
  kind: string;
  applicant_id: string;
  title: string;
  reason: string | null;
  status: string;
  is_unprocessed: boolean;
  total_rp: number;
  urgent: boolean;
  urgency_reason: string | null;
  activity_end_ymd: string | null;
  manual_bank_account: string | null;
  is_micro_emergency: boolean;
  budget_cause: string | null;
  budget_allocation: string | null;
  template_id?: string | null;
  lines: EditableRequestLine[];
}

interface LineEditState {
  description: string;
  requested_qty: string;
  allocated_qty: string;
  unit_price_rp: string;
  target_location_id: string;
  vendor_id: string;
}

interface EditRequestModalProps {
  request: EditableRequestData;
  activeRole: RoleCode;
  onClose: () => void;
  onSaved: (updatedTitle: string) => void;
}

export function EditRequestModal({
  request,
  activeRole,
  onClose,
  onSaved,
}: EditRequestModalProps) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(request.title);
  const [reason, setReason] = useState(request.reason ?? '');
  const [urgent, setUrgent] = useState(request.urgent);
  const [urgencyReason, setUrgencyReason] = useState(request.urgency_reason ?? '');
  const [activityEndYmd, setActivityEndYmd] = useState(request.activity_end_ymd ?? '');
  const [manualBankAccount, setManualBankAccount] = useState(request.manual_bank_account ?? '');
  const [isMicroEmergency, setIsMicroEmergency] = useState(request.is_micro_emergency);
  const [budgetCause, setBudgetCause] = useState(request.budget_cause ?? '');
  const [budgetAllocation, setBudgetAllocation] = useState(request.budget_allocation ?? '');
  const [lines, setLines] = useState<LineEditState[]>(() =>
    request.lines.length > 0
      ? request.lines.map((l) => ({
          description: l.description,
          requested_qty: String(l.requested_qty),
          allocated_qty: String(l.allocated_qty),
          unit_price_rp: String(l.unit_price_rp),
          target_location_id: l.target_location_id ?? '',
          vendor_id: l.vendor_id ?? '',
        }))
      : [
          {
            description: '',
            requested_qty: '1',
            allocated_qty: '0',
            unit_price_rp: '0',
            target_location_id: '',
            vendor_id: '',
          },
        ],
  );
  const [error, setError] = useState('');

  const isCombinedTech =
    (request.kind === 'goods' && activeRole === 'sarpras') ||
    (request.kind === 'capex_goods' && activeRole === 'finance');
  const isFundsKind =
    request.kind === 'advance' ||
    request.kind === 'reimbursement' ||
    request.kind === 'funding' ||
    request.kind === 'internal_transfer';

  const totalPreview = lines.reduce((sum, l) => {
    const reqQty = Math.max(1, Number(l.requested_qty) || 1);
    const alloc = isCombinedTech ? Math.max(0, Number(l.allocated_qty) || 0) : 0;
    const buy = Math.max(0, reqQty - alloc);
    return sum + buy * Math.max(0, Number(l.unit_price_rp) || 0);
  }, 0);

  const routePreview =
    request.kind === 'capex_goods' || request.kind === 'capex_service'
      ? 'Yayasan (Tembusan Kepsek opsional)'
      : request.kind === 'budget_increase'
        ? 'Yayasan (Manual wajib)'
        : totalPreview <= 1_000_000
          ? 'Kepala Sekolah (≤ Rp1.000.000)'
          : 'Yayasan + Tembusan Kepsek (> Rp1.000.000)';

  const saveMutation = useMutation({
    mutationFn: () =>
      apiJson(`/api/app/pengajuan/${request.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: title.trim(),
          reason: reason.trim(),
          urgent,
          urgency_reason: urgent ? urgencyReason.trim() : '',
          activity_end_ymd: isFundsKind ? activityEndYmd : undefined,
          manual_bank_account: isFundsKind ? manualBankAccount.trim() : undefined,
          is_micro_emergency: request.kind === 'reimbursement' ? isMicroEmergency : undefined,
          budget_cause: request.kind === 'budget_increase' ? budgetCause.trim() : undefined,
          budget_allocation: request.kind === 'budget_increase' ? budgetAllocation.trim() : undefined,
          lines: lines.map((l) => ({
            description: l.description.trim() || title.trim(),
            requested_qty: Math.max(1, Number(l.requested_qty) || 1),
            allocated_qty: isCombinedTech ? Math.max(0, Number(l.allocated_qty) || 0) : 0,
            unit_price_rp: Math.max(0, Number(l.unit_price_rp) || 0),
            target_location_id: isCombinedTech ? l.target_location_id.trim() || undefined : undefined,
            vendor_id: l.vendor_id.trim() || undefined,
          })),
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['request', request.id] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      onSaved(title.trim());
    },
    onError: (err) => setError((err as Error).message),
  });

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saveMutation.isPending) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, saveMutation.isPending]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Pengajuan"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saveMutation.isPending) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D8E2E7] bg-white p-4 sm:p-5 shadow-lg space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-[#D9E2E5] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[#172D36]">Edit Pengajuan</h2>
            <p className="mt-0.5 text-xs text-[#475D68]">
              {request.number ?? 'Draf'} • {REQUEST_KIND_LABELS[request.kind] ?? request.kind} •{' '}
              {REQUEST_STATUS_LABELS[request.status] ?? request.status}
            </p>
          </div>
          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-xs font-medium text-[#475D68] hover:bg-[#F4F7F8]"
          >
            Tutup
          </button>
        </div>

        <div className="rounded-lg bg-[#F4F7F8] px-3 py-2 text-xs text-[#172D36]">
          Estimasi: <strong className="tabular-nums">{formatRupiah(totalPreview)}</strong> • Jalur:{' '}
          {routePreview}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#96252A]"
          >
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          <label className="block text-xs font-medium text-[#475D68]">
            Judul pengajuan
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#172D36]">Rincian Item</span>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    {
                      description: '',
                      requested_qty: '1',
                      allocated_qty: '0',
                      unit_price_rp: '0',
                      target_location_id: '',
                      vendor_id: '',
                    },
                  ])
                }
                className="rounded border border-[#00645C] px-2.5 py-1 text-xs font-medium text-[#00645C] hover:bg-teal-50"
              >
                + Tambah Baris
              </button>
            </div>
            {lines.map((line, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded-lg bg-[#F4F7F8] p-3 text-xs sm:grid-cols-6"
              >
                <label className="sm:col-span-2">
                  Deskripsi item #{idx + 1}
                  <input
                    type="text"
                    value={line.description}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l)),
                      )
                    }
                    placeholder="Contoh: Kertas A4 80gsm"
                    className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-sm"
                  />
                </label>
                <label>
                  Qty Diminta
                  <input
                    type="number"
                    min={1}
                    value={line.requested_qty}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, requested_qty: e.target.value } : l,
                        ),
                      )
                    }
                    className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-sm"
                  />
                </label>
                {isCombinedTech && (
                  <label>
                    Alokasi Stok
                    <input
                      type="number"
                      min={0}
                      value={line.allocated_qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, allocated_qty: e.target.value } : l,
                          ),
                        )
                      }
                      className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-sm"
                    />
                  </label>
                )}
                <label>
                  Harga Satuan (Rp)
                  <input
                    type="number"
                    min={0}
                    value={line.unit_price_rp}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, unit_price_rp: e.target.value } : l,
                        ),
                      )
                    }
                    className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-sm"
                  />
                </label>
                {isCombinedTech && (
                  <label>
                    Target Inventori *
                    <input
                      type="text"
                      value={line.target_location_id}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, target_location_id: e.target.value } : l,
                          ),
                        )
                      }
                      placeholder="gudang-utama"
                      className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-sm"
                    />
                  </label>
                )}
                {lines.length > 1 && (
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="min-h-10 rounded border border-[#96252A] px-2.5 text-xs text-[#96252A] hover:bg-red-50"
                    >
                      Hapus
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {isFundsKind && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-[#475D68]">
                {request.kind === 'reimbursement'
                  ? 'Tanggal transaksi / akhir kegiatan (H+5)'
                  : 'Tanggal selesai kegiatan (LPJ H+2)'}
                <input
                  type="date"
                  value={activityEndYmd}
                  onChange={(e) => setActivityEndYmd(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-[#475D68]">
                Rekening tujuan (manual / catatan audit)
                <input
                  type="text"
                  value={manualBankAccount}
                  onChange={(e) => setManualBankAccount(e.target.value)}
                  placeholder="Contoh: BCA 1234567890 a.n. Budi"
                  className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
                />
              </label>
            </div>
          )}

          {request.kind === 'reimbursement' && (
            <label className="flex items-center gap-2 text-sm text-[#172D36]">
              <input
                type="checkbox"
                checked={isMicroEmergency}
                onChange={(e) => setIsMicroEmergency(e.target.checked)}
              />
              Nota tulisan tangan tanpa stempel (kebutuhan mikro darurat — pengecualian Kepsek)
            </label>
          )}

          {request.kind === 'budget_increase' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-[#475D68]">
                Penyebab kekurangan pagu
                <input
                  type="text"
                  value={budgetCause}
                  onChange={(e) => setBudgetCause(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-[#475D68]">
                Peruntukan dana tambahan
                <input
                  type="text"
                  value={budgetAllocation}
                  onChange={(e) => setBudgetAllocation(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
                />
              </label>
            </div>
          )}

          <label className="block text-xs font-medium text-[#475D68]">
            Alasan / keperluan {request.kind === 'budget_increase' ? '(wajib)' : ''}
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-[#172D36]">
              <input
                type="checkbox"
                checked={urgent}
                onChange={(e) => setUrgent(e.target.checked)}
              />
              Tandai sebagai mendesak
            </label>
            {urgent && (
              <input
                type="text"
                value={urgencyReason}
                onChange={(e) => setUrgencyReason(e.target.value)}
                placeholder="Wajib isi alasan urgensi..."
                className="min-h-11 w-full rounded-lg border border-amber-500 px-3 text-sm text-[#172D36]"
              />
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-[#D9E2E5] pt-3">
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={onClose}
              className="min-h-11 rounded-lg border border-[#C6D5DC] px-4 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!title.trim() || saveMutation.isPending}
              className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface DeleteRequestModalProps {
  request: Pick<EditableRequestData, 'id' | 'number' | 'title' | 'kind' | 'total_rp' | 'status'>;
  onClose: () => void;
  onDeleted: () => void;
}

export function DeleteRequestModal({
  request,
  onClose,
  onDeleted,
}: DeleteRequestModalProps) {
  const qc = useQueryClient();
  const [error, setError] = useState('');

  const deleteMutation = useMutation({
    mutationFn: () => apiJson(`/api/app/pengajuan/${request.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['request', request.id] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      onDeleted();
    },
    onError: (err) => setError((err as Error).message),
  });

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !deleteMutation.isPending) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, deleteMutation.isPending]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Konfirmasi Hapus Pengajuan"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleteMutation.isPending) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#D8E2E7] bg-white p-5 shadow-lg space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#172D36]">Hapus Pengajuan?</h2>
            <p className="mt-1 text-xs text-[#475D68]">
              Pengajuan ini belum diproses dan akan dihapus secara permanen dari daftar pengajuan.
              {request.status !== 'draft'
                ? ' Tugas pemeriksaan atau persetujuan yang masih menunggu juga akan dibatalkan.'
                : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={deleteMutation.isPending}
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs text-[#475D68] hover:bg-[#F4F7F8]"
          >
            Tutup
          </button>
        </div>

        <div className="rounded-xl border border-[#D9E2E5] bg-[#F4F7F8] p-3 text-xs space-y-1">
          <p className="font-semibold text-[#172D36]">{request.title}</p>
          <p className="text-[#475D68]">
            {request.number ?? 'Draf'} • {REQUEST_KIND_LABELS[request.kind] ?? request.kind}
          </p>
          <p className="text-[#475D68]">
            Status: <strong>{REQUEST_STATUS_LABELS[request.status] ?? request.status}</strong> •
            Total: <strong className="tabular-nums">{formatRupiah(request.total_rp)}</strong>
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#96252A]"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deleteMutation.isPending}
            onClick={onClose}
            className="min-h-10 rounded-lg border border-[#C6D5DC] px-4 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={deleteMutation.isPending}
            onClick={() => {
              setError('');
              deleteMutation.mutate();
            }}
            className="min-h-10 rounded-lg bg-[#96252A] px-4 text-sm font-medium text-white hover:bg-[#7A1D21] disabled:opacity-50"
          >
            {deleteMutation.isPending ? 'Menghapus...' : 'Ya, Hapus'}
          </button>
        </div>
      </div>
    </div>
  );
}

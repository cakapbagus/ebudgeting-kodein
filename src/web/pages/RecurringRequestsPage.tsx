import { REQUEST_KIND_CREATE_PERMISSION, type RequestKind } from '@shared/domain';
import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiJson, formatRupiah, REQUEST_KIND_LABELS } from '../lib/format';

interface LineDraft {
  description: string;
  requested_qty: string;
  unit_price_rp: string;
  target_location_id: string;
  vendor_id: string;
}

export interface RecurringTemplateItem {
  id: string;
  owner_id: string;
  owner_name: string;
  kind: RequestKind;
  title: string;
  reason: string | null;
  frequency: 'once' | 'weekly' | 'monthly';
  trigger_mode: 'manual' | 'auto';
  schedule_day_of_week: number | null;
  schedule_day_of_month: number | null;
  active: boolean;
  favorite: boolean;
  approved: boolean;
  approval_status: 'pending_approval' | 'approved' | 'rejected';
  approver_role: RoleCode;
  rejection_reason: string | null;
  last_run_ymd: string | null;
  version: number;
  total_rp: number;
  manual_bank_account: string | null;
  lines: Array<{
    description: string;
    requested_qty: number;
    unit_price_rp: number;
    target_location_id: string | null;
    vendor_id: string | null;
  }>;
}

const RECURRING_KINDS: RequestKind[] = [
  'goods',
  'advance',
  'reimbursement',
  'funding',
  'internal_transfer',
  'capex_goods',
  'capex_service',
];

const DAY_OF_WEEK_LABELS: Record<number, string> = {
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
  6: 'Sabtu',
  7: 'Minggu',
};

export function formatRecurringSchedule(tpl: {
  trigger_mode: 'manual' | 'auto';
  frequency: string;
  schedule_day_of_week: number | null;
  schedule_day_of_month: number | null;
}): string {
  const freqLabel = tpl.frequency === 'weekly' ? 'Mingguan' : 'Bulanan';
  if (tpl.trigger_mode !== 'auto') {
    return `Manual (${freqLabel})`;
  }
  if (tpl.frequency === 'weekly') {
    const dayName = DAY_OF_WEEK_LABELS[tpl.schedule_day_of_week ?? 1] ?? 'Senin';
    return `Otomatis • Setiap ${dayName}`;
  }
  return `Otomatis • Setiap tanggal ${tpl.schedule_day_of_month ?? 1}`;
}

export function RecurringRequestsPage() {
  const qc = useQueryClient();
  const formRef = useRef<HTMLElement | null>(null);

  const { data: account } = useQuery({
    queryKey: ['account-lite'],
    queryFn: () => apiJson<{ id: string; active_role: RoleCode }>('/api/app/akun'),
  });
  const activeRole: RoleCode = account?.active_role ?? 'staff';
  const allowedKinds = RECURRING_KINDS.filter((k) =>
    hasRolePermission(activeRole, REQUEST_KIND_CREATE_PERMISSION[k]),
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingWasApproved, setEditingWasApproved] = useState(false);
  const [kind, setKind] = useState<RequestKind>('funding');
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [triggerMode, setTriggerMode] = useState<'manual' | 'auto'>('manual');
  const [frequency, setFrequency] = useState<'weekly' | 'monthly'>('monthly');
  const [scheduleDayOfWeek, setScheduleDayOfWeek] = useState('1');
  const [scheduleDayOfMonth, setScheduleDayOfMonth] = useState('1');
  const [manualBankAccount, setManualBankAccount] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([
    {
      description: '',
      requested_qty: '1',
      unit_price_rp: '50000',
      target_location_id: '',
      vendor_id: '',
    },
  ]);
  const [message, setMessage] = useState('');
  const [lastCreatedRequestId, setLastCreatedRequestId] = useState<string | null>(null);
  const [deletingTemplate, setDeletingTemplate] = useState<RecurringTemplateItem | null>(null);

  useEffect(() => {
    const firstAllowed = allowedKinds[0];
    if (!editingId && firstAllowed && !allowedKinds.includes(kind)) {
      setKind(firstAllowed);
    }
  }, [activeRole, editingId]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['templates'],
    queryFn: () => apiJson<{ items: RecurringTemplateItem[] }>('/api/app/templat'),
  });

  const isFundsKind =
    kind === 'advance' ||
    kind === 'reimbursement' ||
    kind === 'funding' ||
    kind === 'internal_transfer';

  const totalPreview = lines.reduce((sum, l) => {
    const qty = Math.max(1, Number(l.requested_qty) || 1);
    const price = Math.max(0, Number(l.unit_price_rp) || 0);
    return sum + qty * price;
  }, 0);

  const approverPreview =
    kind === 'capex_goods' || kind === 'capex_service'
      ? 'Yayasan'
      : totalPreview <= 1_000_000
        ? 'Kepala Sekolah (≤ Rp1.000.000)'
        : 'Yayasan (> Rp1.000.000)';

  function resetForm() {
    setEditingId(null);
    setEditingWasApproved(false);
    setKind(allowedKinds[0] ?? 'funding');
    setTitle('');
    setReason('');
    setTriggerMode('manual');
    setFrequency('monthly');
    setScheduleDayOfWeek('1');
    setScheduleDayOfMonth('1');
    setManualBankAccount('');
    setLines([
      {
        description: '',
        requested_qty: '1',
        unit_price_rp: '50000',
        target_location_id: '',
        vendor_id: '',
      },
    ]);
  }

  function startEdit(tpl: RecurringTemplateItem) {
    setEditingId(tpl.id);
    setEditingWasApproved(tpl.approved);
    setKind(tpl.kind);
    setTitle(tpl.title);
    setReason(tpl.reason ?? '');
    setTriggerMode(tpl.trigger_mode ?? 'manual');
    setFrequency(tpl.frequency === 'weekly' ? 'weekly' : 'monthly');
    setScheduleDayOfWeek(String(tpl.schedule_day_of_week ?? 1));
    setScheduleDayOfMonth(String(tpl.schedule_day_of_month ?? 1));
    setManualBankAccount(tpl.manual_bank_account ?? '');
    setLines(
      tpl.lines.length > 0
        ? tpl.lines.map((l) => ({
            description: l.description,
            requested_qty: String(l.requested_qty),
            unit_price_rp: String(l.unit_price_rp),
            target_location_id: l.target_location_id ?? '',
            vendor_id: l.vendor_id ?? '',
          }))
        : [
            {
              description: '',
              requested_qty: '1',
              unit_price_rp: '0',
              target_location_id: '',
              vendor_id: '',
            },
          ],
    );
    setMessage('');
    setLastCreatedRequestId(null);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        kind,
        title: title.trim(),
        reason: reason.trim() || undefined,
        frequency,
        trigger_mode: triggerMode,
        schedule_day_of_week:
          triggerMode === 'auto' && frequency === 'weekly' ? Number(scheduleDayOfWeek) || 1 : undefined,
        schedule_day_of_month:
          triggerMode === 'auto' && frequency === 'monthly' ? Number(scheduleDayOfMonth) || 1 : undefined,
        manual_bank_account: manualBankAccount.trim() || undefined,
        lines: lines.map((l) => ({
          description: l.description.trim() || title.trim(),
          requested_qty: Math.max(1, Number(l.requested_qty) || 1),
          unit_price_rp: Math.max(0, Number(l.unit_price_rp) || 0),
          target_location_id: l.target_location_id.trim() || undefined,
          vendor_id: l.vendor_id.trim() || undefined,
        })),
      };
      if (editingId) {
        return apiJson(`/api/app/templat/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiJson('/api/app/templat', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      const wasEditing = Boolean(editingId);
      resetForm();
      setLastCreatedRequestId(null);
      setMessage(
        wasEditing
          ? 'Pengajuan berulang diperbarui dan dikirim ke antrean pengesahan pemutus.'
          : 'Pengajuan berulang disimpan dan masuk ke antrean pengesahan pemutus.',
      );
      void qc.invalidateQueries({ queryKey: ['templates'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (vars: { id: string; active: boolean }) =>
      apiJson(`/api/app/templat/${vars.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: vars.active }),
      }),
    onSuccess: (_res, vars) => {
      setMessage(
        vars.active ? 'Jadwal otomatis diaktifkan kembali.' : 'Jadwal otomatis dijeda sementara.',
      );
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  const submitNowMutation = useMutation({
    mutationFn: (tplId: string) =>
      apiJson<{ request: { id: string; title: string; status: string } }>(
        `/api/app/templat/${tplId}/ajukan`,
        { method: 'POST' },
      ),
    onSuccess: (res) => {
      setLastCreatedRequestId(res.request.id);
      setMessage(`Pengajuan "${res.request.title}" berhasil dibuat dan dikirim.`);
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  const favMutation = useMutation({
    mutationFn: (tplId: string) => apiJson(`/api/app/templat/${tplId}/favorit`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['templates'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (tplId: string) => apiJson(`/api/app/templat/${tplId}`, { method: 'DELETE' }),
    onSuccess: () => {
      const deletedTitle = deletingTemplate?.title ?? 'Pengajuan Berulang';
      if (editingId && deletingTemplate?.id === editingId) resetForm();
      setDeletingTemplate(null);
      setMessage(`Pengajuan berulang "${deletedTitle}" berhasil dihapus.`);
      void qc.invalidateQueries({ queryKey: ['templates'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => {
      setDeletingTemplate(null);
      setMessage((err as Error).message);
    },
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Pengajuan Berulang</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Kelola pengajuan rutin Anda secara manual maupun terjadwal otomatis. Setiap pengajuan
          berulang baru atau perubahan rincian akan masuk ke antrean pengesahan pemutus berwenang.
        </p>
      </header>

      <section
        ref={formRef}
        className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#172D36]">
            {editingId ? 'Edit Pengajuan Berulang' : 'Buat Pengajuan Berulang'}
          </h2>
          <span className="rounded-lg bg-[#F4F7F8] px-3 py-1 text-xs font-medium text-[#172D36]">
            Estimasi: <strong className="tabular-nums">{formatRupiah(totalPreview)}</strong> •
            Pengesahan: {approverPreview}
          </span>
        </div>

        {editingId && editingWasApproved && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Pengajuan berulang ini sudah disahkan. Mengubah rincian, nominal, rekening, atau jadwal
            akan mengembalikan status ke <strong>Menunggu Pengesahan</strong> sampai disahkan ulang.
          </p>
        )}

        {message && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F4F7F8] p-3 text-sm text-[#172D36]">
            <span>{message}</span>
            {lastCreatedRequestId && (
              <Link
                to={`/pengajuan/${lastCreatedRequestId}`}
                className="text-xs font-semibold text-[#00645C] hover:underline"
              >
                Lihat Detail Pengajuan →
              </Link>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-[#475D68]">
            Jenis pengajuan
            <select
              value={kind}
              disabled={Boolean(editingId)}
              onChange={(e) => setKind(e.target.value as RequestKind)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36] disabled:bg-[#F4F7F8]"
            >
              {allowedKinds.map((k) => (
                <option key={k} value={k}>
                  {REQUEST_KIND_LABELS[k] ?? k}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-medium text-[#475D68]">
            Judul pengajuan berulang
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Langganan Internet Bulanan"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>

          <label className="text-xs font-medium text-[#475D68]">
            Mode pengajuan
            <select
              value={triggerMode}
              onChange={(e) => setTriggerMode(e.target.value as 'manual' | 'auto')}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
            >
              <option value="manual">Manual (klik Ajukan Sekarang saat diperlukan)</option>
              <option value="auto">Otomatis (diajukan sistem sesuai jadwal setelah disahkan)</option>
            </select>
          </label>

          <label className="text-xs font-medium text-[#475D68]">
            Frekuensi
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as 'weekly' | 'monthly')}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
            >
              <option value="monthly">Bulanan</option>
              <option value="weekly">Mingguan</option>
            </select>
          </label>

          {triggerMode === 'auto' && frequency === 'weekly' && (
            <label className="text-xs font-medium text-[#475D68]">
              Hari pengiriman otomatis
              <select
                value={scheduleDayOfWeek}
                onChange={(e) => setScheduleDayOfWeek(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
              >
                {Object.entries(DAY_OF_WEEK_LABELS).map(([num, label]) => (
                  <option key={num} value={num}>
                    Setiap {label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {triggerMode === 'auto' && frequency === 'monthly' && (
            <label className="text-xs font-medium text-[#475D68]">
              Tanggal pengiriman otomatis (1–28)
              <input
                type="number"
                min={1}
                max={28}
                value={scheduleDayOfMonth}
                onChange={(e) => setScheduleDayOfMonth(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
              />
            </label>
          )}

          {isFundsKind && (
            <label className="text-xs font-medium text-[#475D68]">
              Rekening tujuan (opsional)
              <input
                type="text"
                value={manualBankAccount}
                onChange={(e) => setManualBankAccount(e.target.value)}
                placeholder="Bank / No. Rekening / Atas Nama"
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
              />
            </label>
          )}

          <label className="text-xs font-medium text-[#475D68] sm:col-span-2">
            Alasan / keterangan rutin (opsional)
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Biaya operasional rutin bulanan sekolah"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#475D68]">Rincian Item</span>
            <button
              type="button"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  {
                    description: '',
                    requested_qty: '1',
                    unit_price_rp: '0',
                    target_location_id: '',
                    vendor_id: '',
                  },
                ])
              }
              className="text-xs font-medium text-[#00645C] hover:underline"
            >
              + Tambah Baris
            </button>
          </div>
          {lines.map((line, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 gap-2 rounded-lg bg-[#F4F7F8] p-3 sm:grid-cols-12"
            >
              <input
                type="text"
                placeholder="Deskripsi item"
                value={line.description}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l)),
                  )
                }
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm sm:col-span-5"
              />
              <input
                type="number"
                min={1}
                placeholder="Qty"
                value={line.requested_qty}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, i) => (i === idx ? { ...l, requested_qty: e.target.value } : l)),
                  )
                }
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm sm:col-span-2"
              />
              <input
                type="number"
                min={0}
                placeholder="Harga satuan (Rp)"
                value={line.unit_price_rp}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, i) => (i === idx ? { ...l, unit_price_rp: e.target.value } : l)),
                  )
                }
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm sm:col-span-3"
              />
              <div className="flex items-center justify-end sm:col-span-2">
                {lines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-xs font-medium text-[#96252A] hover:underline"
                  >
                    Hapus
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={!title.trim() || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            {saveMutation.isPending
              ? 'Menyimpan...'
              : editingId
                ? 'Simpan Perubahan & Ajukan Pengesahan'
                : 'Simpan & Ajukan Pengesahan'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-11 rounded-lg border border-[#667D87] px-4 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
            >
              Batal Edit
            </button>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
        <h2 className="text-base font-semibold text-[#172D36]">Daftar Pengajuan Berulang Saya</h2>
        {isLoading && <p className="text-sm text-[#475D68]">Memuat pengajuan berulang...</p>}
        {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && data.items.length === 0 && (
          <p className="text-sm text-[#475D68]">
            Belum ada pengajuan berulang milik Anda. Buat di formulir atas untuk memulai.
          </p>
        )}
        {data && data.items.length > 0 && (
          <ul className="divide-y divide-[#D9E2E5] text-sm">
            {[...data.items]
              .sort((a, b) => Number(b.favorite) - Number(a.favorite))
              .map((tpl) => {
                const approverLabel = tpl.approver_role === 'kepsek' ? 'Kepala Sekolah' : 'Yayasan';
                return (
                  <li
                    key={tpl.id}
                    className={`flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between ${
                      tpl.favorite ? 'rounded-lg bg-amber-50/40 px-2 -mx-2' : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {tpl.favorite && (
                          <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                            ★ Disematkan
                          </span>
                        )}
                        <span className="font-semibold text-[#172D36]">{tpl.title}</span>
                        <span className="rounded bg-[#F4F7F8] px-2 py-0.5 text-[11px] font-medium text-[#475D68]">
                          v{tpl.version}
                        </span>
                        {tpl.approval_status === 'approved' && (
                          <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            Disahkan
                          </span>
                        )}
                        {tpl.approval_status === 'pending_approval' && (
                          <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                            Menunggu Pengesahan {approverLabel}
                          </span>
                        )}
                        {tpl.approval_status === 'rejected' && (
                          <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-[#96252A]">
                            Ditolak {approverLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#475D68]">
                        {REQUEST_KIND_LABELS[tpl.kind] ?? tpl.kind} •{' '}
                        <strong>{formatRecurringSchedule(tpl)}</strong>
                        {tpl.trigger_mode === 'auto' && (
                          <>
                            {' '}
                            •{' '}
                            <span
                              className={
                                tpl.active ? 'font-medium text-emerald-700' : 'font-medium text-amber-800'
                              }
                            >
                              {tpl.active ? 'Aktif' : 'Dijeda'}
                            </span>
                          </>
                        )}
                        {tpl.last_run_ymd && ` • Terakhir jalan: ${tpl.last_run_ymd}`}
                      </p>
                      {tpl.approval_status === 'rejected' && tpl.rejection_reason && (
                        <p className="text-xs text-[#96252A]">
                          Alasan penolakan: {tpl.rejection_reason}
                        </p>
                      )}
                      <p className="tabular-nums text-sm font-semibold text-[#172D36]">
                        {formatRupiah(tpl.total_rp)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={submitNowMutation.isPending}
                        onClick={() => submitNowMutation.mutate(tpl.id)}
                        className="cursor-pointer rounded-lg bg-[#00645C] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                      >
                        Ajukan Sekarang
                      </button>
                      {tpl.trigger_mode === 'auto' && (
                        <button
                          type="button"
                          disabled={toggleActiveMutation.isPending}
                          onClick={() =>
                            toggleActiveMutation.mutate({ id: tpl.id, active: !tpl.active })
                          }
                          className="cursor-pointer rounded-lg border border-[#667D87] px-2.5 py-1.5 text-xs font-medium text-[#172D36] hover:bg-[#F4F7F8] disabled:opacity-50"
                        >
                          {tpl.active ? 'Jeda Otomatis' : 'Aktifkan Otomatis'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEdit(tpl)}
                        className="cursor-pointer rounded-lg border border-[#00645C] px-2.5 py-1.5 text-xs font-medium text-[#00645C] hover:bg-teal-50"
                      >
                        {tpl.approval_status === 'rejected' ? 'Revisi' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        aria-pressed={tpl.favorite}
                        disabled={favMutation.isPending}
                        onClick={() => favMutation.mutate(tpl.id)}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
                          tpl.favorite
                            ? 'border-amber-500 bg-amber-100 text-amber-900'
                            : 'border-[#C6D5DC] bg-white text-[#172D36] hover:bg-amber-50'
                        }`}
                      >
                        {tpl.favorite ? '★ Favorit' : '☆ Favorit'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingTemplate(tpl)}
                        className="cursor-pointer rounded-lg border border-[#96252A] px-2.5 py-1.5 text-xs font-medium text-[#96252A] hover:bg-red-50"
                      >
                        Hapus
                      </button>
                    </div>
                  </li>
                );
              })}
          </ul>
        )}
      </section>

      {deletingTemplate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi Hapus Pengajuan Berulang"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteMutation.isPending) {
              setDeletingTemplate(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#D8E2E7] bg-white p-5 shadow-lg space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#172D36]">
                  Hapus Pengajuan Berulang?
                </h2>
                <p className="mt-1 text-xs text-[#475D68]">
                  Item ini akan dihapus dari daftar Pengajuan Berulang Anda. Pengajuan yang sudah
                  dibuat sebelumnya tidak akan terpengaruh.
                </p>
              </div>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => setDeletingTemplate(null)}
                className="rounded-lg px-2 py-1 text-xs text-[#475D68] hover:bg-[#F4F7F8]"
              >
                Tutup
              </button>
            </div>
            <div className="rounded-xl border border-[#D9E2E5] bg-[#F4F7F8] p-3 text-xs space-y-1">
              <p className="font-semibold text-[#172D36]">{deletingTemplate.title}</p>
              <p className="text-[#475D68]">
                {REQUEST_KIND_LABELS[deletingTemplate.kind] ?? deletingTemplate.kind} •{' '}
                <strong className="tabular-nums">{formatRupiah(deletingTemplate.total_rp)}</strong>
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => setDeletingTemplate(null)}
                className="min-h-10 rounded-lg border border-[#C6D5DC] px-4 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deletingTemplate.id)}
                className="min-h-10 rounded-lg bg-[#96252A] px-4 text-sm font-medium text-white hover:bg-[#7A1D21] disabled:opacity-50"
              >
                {deleteMutation.isPending ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

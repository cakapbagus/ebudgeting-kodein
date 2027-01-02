import { REQUEST_KIND_CREATE_PERMISSION, type RequestKind } from '@shared/domain';
import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AttachmentUploader, type UploadedAttachment } from '../components/AttachmentUploader';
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

interface LineDraft {
  description: string;
  requested_qty: string;
  allocated_qty: string;
  unit_price_rp: string;
  target_location_id: string;
  vendor_id: string;
}

interface TemplateItem {
  id: string;
  kind: RequestKind;
  title: string;
  frequency: 'once' | 'weekly' | 'monthly';
  favorite: boolean;
  approved: boolean;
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

const CREATABLE_KINDS: RequestKind[] = [
  'goods',
  'advance',
  'reimbursement',
  'funding',
  'internal_transfer',
  'capex_goods',
  'capex_service',
  'budget_increase',
];

export function RequestsPage() {
  const qc = useQueryClient();
  const { data: account } = useQuery({
    queryKey: ['account-lite'],
    queryFn: () => apiJson<{ active_role: RoleCode }>('/api/app/akun'),
  });
  const activeRole: RoleCode = account?.active_role ?? 'staff';
  const allowedKinds = CREATABLE_KINDS.filter((k) =>
    hasRolePermission(activeRole, REQUEST_KIND_CREATE_PERMISSION[k]),
  );

  const [kind, setKind] = useState<RequestKind>('goods');
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([
    {
      description: '',
      requested_qty: '1',
      allocated_qty: '0',
      unit_price_rp: '50000',
      target_location_id: '',
      vendor_id: '',
    },
  ]);
  const [urgent, setUrgent] = useState(false);
  const [urgencyReason, setUrgencyReason] = useState('');
  const [activityEndYmd, setActivityEndYmd] = useState('');
  const [manualBankAccount, setManualBankAccount] = useState('');
  const [isMicroEmergency, setIsMicroEmergency] = useState(false);
  const [budgetCause, setBudgetCause] = useState('');
  const [budgetAllocation, setBudgetAllocation] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [uploaded, setUploaded] = useState<UploadedAttachment[]>([]);
  const [message, setMessage] = useState('');

  const canApproveTemplate = hasRolePermission(activeRole, 'approval.automation.configure');

  const { data: tplData, error: tplError } = useQuery({
    queryKey: ['templates'],
    queryFn: () => apiJson<{ items: TemplateItem[] }>('/api/app/templat'),
  });

  const saveTplMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/templat', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          title: title.trim(),
          frequency: 'monthly',
          favorite: true,
          manual_bank_account: manualBankAccount || undefined,
          lines: lines.map((l) => ({
            description: l.description.trim() || title.trim(),
            requested_qty: Math.max(1, Number(l.requested_qty) || 1),
            unit_price_rp: Math.max(0, Number(l.unit_price_rp) || 0),
            target_location_id: l.target_location_id.trim() || undefined,
            vendor_id: l.vendor_id.trim() || undefined,
          })),
        }),
      }),
    onSuccess: () => {
      setMessage('Templat berulang berhasil disimpan (F07/F17).');
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  const approveTplMutation = useMutation({
    mutationFn: (tplId: string) => apiJson(`/api/app/templat/${tplId}/sahkan`, { method: 'POST' }),
    onSuccess: () => {
      setMessage('Templat disahkan untuk persetujuan otomatis (F07/D5).');
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  const favTplMutation = useMutation({
    mutationFn: (tplId: string) => apiJson(`/api/app/templat/${tplId}/favorit`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['templates'] }),
  });

  const duplicateMutation = useMutation({
    mutationFn: (reqId: string) => apiJson(`/api/app/pengajuan/${reqId}/duplikasi`, { method: 'POST' }),
    onSuccess: () => {
      setMessage('Pengajuan berhasil diduplikasi ke draf baru tanpa bukti lama (F17).');
      void qc.invalidateQueries({ queryKey: ['requests'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  function applyTemplate(tpl: TemplateItem) {
    setSelectedTemplateId(tpl.id);
    if (allowedKinds.includes(tpl.kind)) setKind(tpl.kind);
    setTitle(tpl.title);
    setManualBankAccount(tpl.manual_bank_account ?? '');
    setLines(
      tpl.lines.map((l) => ({
        description: l.description,
        requested_qty: String(l.requested_qty),
        allocated_qty: '0',
        unit_price_rp: String(l.unit_price_rp),
        target_location_id: l.target_location_id ?? '',
        vendor_id: l.vendor_id ?? '',
      })),
    );
    setMessage(`Templat "${tpl.title}" diterapkan ke formulir.`);
  }

  useEffect(() => {
    const firstAllowed = allowedKinds[0];
    if (firstAllowed && !allowedKinds.includes(kind)) {
      setKind(firstAllowed);
    }
  }, [activeRole]);

  const isCombinedTech =
    (kind === 'goods' && activeRole === 'sarpras') ||
    (kind === 'capex_goods' && activeRole === 'finance');
  const isFundsKind =
    kind === 'advance' ||
    kind === 'reimbursement' ||
    kind === 'funding' ||
    kind === 'internal_transfer';

  const totalPreview = lines.reduce((sum, l) => {
    const req = Math.max(1, Number(l.requested_qty) || 1);
    const alloc = isCombinedTech ? Math.max(0, Number(l.allocated_qty) || 0) : 0;
    const buy = Math.max(0, req - alloc);
    return sum + buy * Math.max(0, Number(l.unit_price_rp) || 0);
  }, 0);

  const routePreview =
    kind === 'capex_goods' || kind === 'capex_service'
      ? 'Yayasan (Tembusan Kepsek opsional)'
      : kind === 'budget_increase'
        ? 'Yayasan (Manual wajib)'
        : totalPreview <= 1_000_000
          ? 'Kepala Sekolah (≤ Rp1.000.000)'
          : 'Yayasan + Tembusan Kepsek (> Rp1.000.000)';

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
          urgency_reason: urgent ? urgencyReason : undefined,
          activity_end_ymd: activityEndYmd || undefined,
          manual_bank_account: manualBankAccount || undefined,
          is_micro_emergency: kind === 'reimbursement' ? isMicroEmergency : false,
          budget_cause: kind === 'budget_increase' ? budgetCause : undefined,
          budget_allocation: kind === 'budget_increase' ? budgetAllocation : undefined,
          template_id: selectedTemplateId || undefined,
          attachment_ids: uploaded.map((u) => u.id),
          submit_now: submitNow,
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
    onSuccess: (_res, submitNow) => {
      setMessage(submitNow ? 'Pengajuan berhasil dikirim.' : 'Draf pengajuan berhasil disimpan.');
      setTitle('');
      setReason('');
      setUrgent(false);
      setUrgencyReason('');
      setActivityEndYmd('');
      setManualBankAccount('');
      setIsMicroEmergency(false);
      setBudgetCause('');
      setBudgetAllocation('');
      setSelectedTemplateId('');
      setUploaded([]);
      setLines([
        {
          description: '',
          requested_qty: '1',
          allocated_qty: '0',
          unit_price_rp: '50000',
          target_location_id: '',
          vendor_id: '',
        },
      ]);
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
          Jenis formulir menyesuaikan kewenangan peran aktif Anda. Pratinjau jalur otomatis ditampilkan sebelum kirim.
        </p>
      </header>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#172D36]">Buat Pengajuan Baru</h2>
          <span className="rounded-lg bg-[#F4F7F8] px-3 py-1 text-xs font-medium text-[#172D36]">
            Estimasi: <strong className="tabular-nums">{formatRupiah(totalPreview)}</strong> • Jalur:{' '}
            {routePreview}
          </span>
        </div>

        {message && (
          <p className="rounded-lg bg-[#F4F7F8] p-3 text-sm text-[#172D36]">{message}</p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-[#475D68]">
            Jenis pengajuan
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as RequestKind)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
            >
              {allowedKinds.map((k) => (
                <option key={k} value={k}>
                  {REQUEST_KIND_LABELS[k] ?? k}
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
              placeholder={
                kind === 'budget_increase'
                  ? 'Contoh: Tambahan Pagu Ujian Akhir Semester'
                  : 'Contoh: Pembelian ATK Semester Ganjil'
              }
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>
        </div>

        {isCombinedTech && (
          <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-900">
            <strong>Formulir Gabungan Teknis (D4/F04):</strong> Isi Target Inventori/Aset pada setiap item yang dibeli. Persetujuan teknis tercatat otomatis saat dikirim.
          </div>
        )}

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
                      prev.map((l, i) => (i === idx ? { ...l, requested_qty: e.target.value } : l)),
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
                      prev.map((l, i) => (i === idx ? { ...l, unit_price_rp: e.target.value } : l)),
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
              {kind === 'reimbursement'
                ? 'Tanggal transaksi / akhir kegiatan (batas klaim H+5 hari kerja)'
                : 'Tanggal selesai kegiatan (acuan LPJ H+2 hari kerja)'}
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

        {kind === 'reimbursement' && (
          <label className="flex items-center gap-2 text-sm text-[#172D36]">
            <input
              type="checkbox"
              checked={isMicroEmergency}
              onChange={(e) => setIsMicroEmergency(e.target.checked)}
            />
            Nota tulisan tangan tanpa stempel (kebutuhan mikro darurat — memerlukan pengecualian Kepsek, F03)
          </label>
        )}

        {kind === 'budget_increase' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-[#475D68]">
              Penyebab kekurangan pagu (F06)
              <input
                type="text"
                value={budgetCause}
                onChange={(e) => setBudgetCause(e.target.value)}
                placeholder="Contoh: Kegiatan mendadak akreditasi"
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
              />
            </label>
            <label className="text-xs font-medium text-[#475D68]">
              Peruntukan dana tambahan (F06)
              <input
                type="text"
                value={budgetAllocation}
                onChange={(e) => setBudgetAllocation(e.target.value)}
                placeholder="Contoh: Konsumsi dan cetak berkas"
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
              />
            </label>
          </div>
        )}

        <label className="block text-xs font-medium text-[#475D68]">
          Alasan / keperluan {kind === 'budget_increase' ? '(wajib)' : ''}
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Jelaskan kebutuhan secara singkat"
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

        <AttachmentUploader
          category={kind === 'reimbursement' ? 'receipt_note' : 'rab'}
          label={
            kind === 'reimbursement'
              ? 'Lampiran pendukung — Struk / Nota (wajib)'
              : kind === 'funding'
                ? 'Lampiran pendukung — Invoice / Tagihan (wajib)'
                : 'Lampiran pendukung (RAB / Invoice / Struk)'
          }
          uploaded={uploaded}
          onUploaded={(item) => setUploaded((prev) => [...prev, item])}
        />
        {(kind === 'reimbursement' || kind === 'funding') && uploaded.length === 0 && (
          <p className="text-xs text-amber-800">
            Wajib unggah minimal 1 lampiran pendukung sebelum mengirim pengajuan (draf tetap bisa disimpan).
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={
              !title.trim() ||
              createMutation.isPending ||
              ((kind === 'reimbursement' || kind === 'funding') && uploaded.length === 0)
            }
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
          <button
            type="button"
            disabled={!title.trim() || saveTplMutation.isPending}
            onClick={() => saveTplMutation.mutate()}
            className="min-h-11 rounded-lg border border-[#00645C] px-4 text-sm font-medium text-[#00645C] hover:bg-[#DCF5F0] disabled:opacity-50"
          >
            Simpan sebagai Templat
          </button>
        </div>
      </section>

      {(tplError || (tplData && tplData.items.length > 0)) && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#172D36]">Templat Berulang & Favorit</h2>
          {tplError && (
            <p className="text-sm text-[#96252A]">{(tplError as Error).message}</p>
          )}
          {tplData && tplData.items.length > 0 && (
          <ul className="divide-y divide-[#D9E2E5] text-sm">
            {tplData.items.map((tpl) => (
              <li key={tpl.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <p className="font-medium text-[#172D36]">
                    {tpl.favorite ? '★ ' : ''}
                    {tpl.title}{' '}
                    <span className="text-xs font-normal text-[#475D68]">
                      ({tpl.frequency} • v{tpl.version} • {tpl.approved ? 'Disahkan' : 'Menunggu Pengesahan'})
                    </span>
                  </p>
                  <p className="tabular-nums text-xs text-[#475D68]">{formatRupiah(tpl.total_rp)}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="rounded-lg bg-[#00645C] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#004D47]"
                  >
                    Pakai
                  </button>
                  <button
                    type="button"
                    onClick={() => favTplMutation.mutate(tpl.id)}
                    className="rounded-lg border border-[#667D87] px-2.5 py-1.5 text-xs text-[#172D36]"
                  >
                    {tpl.favorite ? 'Hapus Favorit' : 'Favorit'}
                  </button>
                  {canApproveTemplate && !tpl.approved && (
                    <button
                      type="button"
                      onClick={() => approveTplMutation.mutate(tpl.id)}
                      className="rounded-lg border border-emerald-700 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                    >
                      Sahkan Templat
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          )}
        </section>
      )}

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
                <div className="flex items-center gap-3 shrink-0 text-right">
                  <button
                    type="button"
                    disabled={duplicateMutation.isPending}
                    onClick={() => duplicateMutation.mutate(item.id)}
                    className="rounded border border-[#C6D5DC] px-2.5 py-1 text-xs font-medium text-[#172D36] hover:bg-[#F4F7F8]"
                  >
                    Duplikasi
                  </button>
                  <div>
                    <p className="tabular-nums font-semibold text-[#172D36]">
                      {formatRupiah(item.total_rp)}
                    </p>
                    <span className="text-xs text-[#475D68]">
                      {REQUEST_STATUS_LABELS[item.status] ?? item.status}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

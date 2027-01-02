import { REQUEST_KIND_CREATE_PERMISSION, type RequestKind } from '@shared/domain';
import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AttachmentUploader, type UploadedAttachment } from '../components/AttachmentUploader';
import {
  DeleteRequestModal,
  type EditableRequestData,
  EditRequestModal,
} from '../components/RequestActionModals';
import {
  apiJson,
  formatRupiah,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from '../lib/format';

type RequestSummary = EditableRequestData;

interface LineDraft {
  item_id: string;
  description: string;
  requested_qty: string;
  allocated_qty: string;
  unit_price_rp: string;
  target_location_id: string;
  vendor_id: string;
}

interface InventoryCatalogLite {
  items: Array<{
    id: string;
    code: string;
    name: string;
    category: string;
    unit: string;
    minStock: number;
    archived?: boolean;
  }>;
  locations: Array<{
    id: string;
    code: string;
    name: string;
    kind: string;
    archived?: boolean;
  }>;
  balances: Array<{
    itemId: string;
    locationId: string;
    onHand: number;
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
  const [searchParams, setSearchParams] = useSearchParams();
  const formSectionRef = useRef<HTMLElement | null>(null);
  const { data: account } = useQuery({
    queryKey: ['account-lite'],
    queryFn: () => apiJson<{ id: string; active_role: RoleCode }>('/api/app/akun'),
  });
  const activeRole: RoleCode = account?.active_role ?? 'staff';
  const currentUserId = account?.id ?? '';
  const allowedKinds = CREATABLE_KINDS.filter((k) =>
    hasRolePermission(activeRole, REQUEST_KIND_CREATE_PERMISSION[k]),
  );
  const canLookupInventory =
    hasRolePermission(activeRole, 'inventory.lookup') ||
    hasRolePermission(activeRole, 'inventory.manage');

  const { data: invCatalog } = useQuery({
    queryKey: ['inventory-catalog-lite'],
    queryFn: () => apiJson<InventoryCatalogLite>('/api/app/inventori'),
    enabled: canLookupInventory,
  });

  const activeInvItems = (invCatalog?.items ?? []).filter((i) => !i.archived);
  const activeInvLocations = (invCatalog?.locations ?? []).filter((l) => !l.archived);

  function getInvTotalStock(itemCode: string): number {
    return (invCatalog?.balances ?? [])
      .filter((b) => b.itemId.toUpperCase() === itemCode.toUpperCase())
      .reduce((s, b) => s + b.onHand, 0);
  }

  const [kind, setKind] = useState<RequestKind>('goods');
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([
    {
      item_id: '',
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
  const [uploaded, setUploaded] = useState<UploadedAttachment[]>([]);
  const [message, setMessage] = useState('');
  const [editingRequest, setEditingRequest] = useState<RequestSummary | null>(null);
  const [deletingRequest, setDeletingRequest] = useState<RequestSummary | null>(null);

  const canCreateRecurring =
    hasRolePermission(activeRole, 'request.goods.create') ||
    hasRolePermission(activeRole, 'request.funds.create') ||
    hasRolePermission(activeRole, 'request.capex.create');

  function applyRequestToForm(item: RequestSummary) {
    if (!allowedKinds.includes(item.kind as RequestKind)) {
      setMessage(
        `Peran aktif Anda tidak memiliki izin untuk membuat pengajuan jenis ${REQUEST_KIND_LABELS[item.kind] ?? item.kind}.`,
      );
      return;
    }
    setKind(item.kind as RequestKind);
    setTitle(item.title);
    setReason(item.reason ?? '');
    setUrgent(Boolean(item.urgent));
    setUrgencyReason(item.urgency_reason ?? '');
    setActivityEndYmd(item.activity_end_ymd ?? '');
    setManualBankAccount(item.manual_bank_account ?? '');
    setIsMicroEmergency(Boolean(item.is_micro_emergency));
    setBudgetCause(item.budget_cause ?? '');
    setBudgetAllocation(item.budget_allocation ?? '');
    setUploaded([]);
    setLines(
      item.lines.length > 0
        ? item.lines.map((l) => ({
            item_id: '',
            description: l.description,
            requested_qty: String(l.requested_qty),
            allocated_qty: String(l.allocated_qty),
            unit_price_rp: String(l.unit_price_rp),
            target_location_id: l.target_location_id ?? '',
            vendor_id: l.vendor_id ?? '',
          }))
        : [
            {
              item_id: '',
              description: '',
              requested_qty: '1',
              allocated_qty: '0',
              unit_price_rp: '0',
              target_location_id: '',
              vendor_id: '',
            },
          ],
    );
    setMessage(
      `Formulir "Buat Pengajuan Baru" diisi otomatis dari "${item.title}". Silakan periksa sebelum mengirim.`,
    );
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  useEffect(() => {
    const firstAllowed = allowedKinds[0];
    if (firstAllowed && !allowedKinds.includes(kind)) {
      setKind(firstAllowed);
    }
  }, [activeRole]);

  useEffect(() => {
    const prefillCode = searchParams.get('prefill_item');
    if (!prefillCode || !invCatalog) return;
    const found = activeInvItems.find(
      (it) => it.code.toUpperCase() === prefillCode.trim().toUpperCase(),
    );
    if (!found) return;
    const currentTotal = getInvTotalStock(found.code);
    const suggestedQty = Math.max(1, found.minStock - currentTotal);
    if (allowedKinds.includes('goods')) {
      setKind('goods');
    }
    setTitle(`Pengadaan ${found.name}`);
    setReason(
      found.minStock > 0 && currentTotal < found.minStock
        ? `Restock karena stok (${currentTotal} ${found.unit}) di bawah batas minimum (${found.minStock} ${found.unit}).`
        : '',
    );
    setLines([
      {
        item_id: found.code,
        description: found.name,
        requested_qty: String(suggestedQty),
        allocated_qty: '0',
        unit_price_rp: '0',
        target_location_id: activeInvLocations[0]?.code ?? '',
        vendor_id: '',
      },
    ]);
    setMessage(
      `Formulir diisi otomatis dari katalog inventori: "${found.name}" (${found.code}). Silakan lengkapi harga satuan sebelum mengirim.`,
    );
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('prefill_item');
    setSearchParams(nextParams, { replace: true });
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [searchParams, invCatalog]);

  const isGoodsKind = kind === 'goods' || kind === 'capex_goods';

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

  function resetForm(showNotice = false) {
    setKind(allowedKinds[0] ?? 'goods');
    setTitle('');
    setReason('');
    setUrgent(false);
    setUrgencyReason('');
    setActivityEndYmd('');
    setManualBankAccount('');
    setIsMicroEmergency(false);
    setBudgetCause('');
    setBudgetAllocation('');
    setUploaded([]);
    setLines([
      {
        item_id: '',
        description: '',
        requested_qty: '1',
        allocated_qty: '0',
        unit_price_rp: '50000',
        target_location_id: '',
        vendor_id: '',
      },
    ]);
    if (showNotice) {
      setMessage('Formulir pengajuan telah direset.');
    }
  }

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
          attachment_ids: uploaded.map((u) => u.id),
          submit_now: submitNow,
          lines: lines.map((l) => ({
            item_id: l.item_id.trim() || undefined,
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
      resetForm(false);
      setMessage(submitNow ? 'Pengajuan berhasil dikirim.' : 'Draf pengajuan berhasil disimpan.');
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setMessage((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#D9E2E5] pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#172D36]">Pengajuan Saya</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Jenis formulir menyesuaikan kewenangan peran aktif Anda. Daftar di bawah hanya menampilkan pengajuan milik Anda.
          </p>
        </div>
        {canCreateRecurring && (
          <Link
            to="/pengajuan-berulang"
            className="inline-flex min-h-10 items-center rounded-lg border border-[#00645C] px-3.5 text-xs font-medium text-[#00645C] hover:bg-[#DCF5F0]"
          >
            Kelola Pengajuan Berulang →
          </Link>
        )}
      </header>

      <section
        ref={formSectionRef}
        className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-4"
      >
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
            <strong>Formulir Gabungan Teknis :</strong> Isi Target Inventori/Aset pada setiap item yang dibeli. Persetujuan teknis tercatat otomatis saat dikirim.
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
                    item_id: '',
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
              <div className="sm:col-span-2 space-y-1.5">
                {isGoodsKind && activeInvItems.length > 0 && (
                  <label className="block">
                    Pilih dari Inventori (opsional)
                    <select
                      value={line.item_id}
                      onChange={(e) => {
                        const code = e.target.value;
                        const picked = activeInvItems.find((it) => it.code === code);
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  item_id: code,
                                  description: picked ? picked.name : l.description,
                                }
                              : l,
                          ),
                        );
                      }}
                      className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-xs text-[#172D36]"
                    >
                      <option value="">— Barang baru / ketik manual —</option>
                      {activeInvItems.map((it) => (
                        <option key={it.code} value={it.code}>
                          {it.name} ({it.code}) • Stok: {getInvTotalStock(it.code)} {it.unit}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block">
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
              </div>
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
                  {activeInvLocations.length > 0 ? (
                    <select
                      value={line.target_location_id}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, target_location_id: e.target.value } : l,
                          ),
                        )
                      }
                      className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-xs text-[#172D36]"
                    >
                      <option value="">— Pilih lokasi —</option>
                      {activeInvLocations.map((loc) => (
                        <option key={loc.code} value={loc.code}>
                          {loc.name} ({loc.code})
                        </option>
                      ))}
                    </select>
                  ) : (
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
                      placeholder="GUDANG-UTAMA"
                      className="mt-0.5 min-h-10 w-full rounded border border-[#667D87] bg-white px-2 text-sm"
                    />
                  )}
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
            Nota tulisan tangan tanpa stempel (kebutuhan mikro darurat — memerlukan pengecualian Kepsek)
          </label>
        )}

        {kind === 'budget_increase' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-[#475D68]">
              Penyebab kekurangan pagu
              <input
                type="text"
                value={budgetCause}
                onChange={(e) => setBudgetCause(e.target.value)}
                placeholder="Contoh: Kegiatan mendadak akreditasi"
                className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm"
              />
            </label>
            <label className="text-xs font-medium text-[#475D68]">
              Peruntukan dana tambahan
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
            disabled={createMutation.isPending}
            onClick={() => resetForm(true)}
            className="min-h-11 rounded-lg border border-[#96252A] px-4 text-sm font-medium text-[#96252A] hover:bg-red-50 disabled:opacity-50"
          >
            Reset Pengajuan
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
            {data.items.map((item) => {
              const canModify =
                item.is_unprocessed && Boolean(currentUserId) && item.applicant_id === currentUserId;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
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
                  <div className="flex flex-wrap items-center gap-3 shrink-0 text-right">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyRequestToForm(item)}
                        className="rounded border border-[#C6D5DC] px-2.5 py-1 text-xs font-medium text-[#172D36] hover:bg-[#F4F7F8]"
                      >
                        Ajukan Lagi
                      </button>
                      {canModify && (
                        <>
                          <button
                            type="button"
                            onClick={() => setEditingRequest(item)}
                            className="rounded border border-[#00645C] px-2.5 py-1 text-xs font-medium text-[#00645C] hover:bg-teal-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingRequest(item)}
                            className="rounded border border-[#96252A] px-2.5 py-1 text-xs font-medium text-[#96252A] hover:bg-red-50"
                          >
                            Hapus
                          </button>
                        </>
                      )}
                    </div>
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
              );
            })}
          </ul>
        )}
      </section>

      {editingRequest && (
        <EditRequestModal
          request={editingRequest}
          activeRole={activeRole}
          onClose={() => setEditingRequest(null)}
          onSaved={(updatedTitle) => {
            setEditingRequest(null);
            setMessage(`Pengajuan "${updatedTitle}" berhasil diperbarui.`);
          }}
        />
      )}

      {deletingRequest && (
        <DeleteRequestModal
          request={deletingRequest}
          onClose={() => setDeletingRequest(null)}
          onDeleted={() => {
            const deletedTitle = deletingRequest.title;
            setDeletingRequest(null);
            setMessage(`Pengajuan "${deletedTitle}" berhasil dihapus.`);
          }}
        />
      )}
    </div>
  );
}

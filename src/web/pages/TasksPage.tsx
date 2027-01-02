import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiJson, formatRupiah, REQUEST_KIND_LABELS } from '../lib/format';
import {
  formatRecurringSchedule,
  type RecurringTemplateItem,
} from './RecurringRequestsPage';

interface TaskLine {
  line_no: number;
  description: string;
  requested_qty: number;
  allocated_qty: number;
  buy_qty: number;
  unit_price_rp: number;
  target_location_id: string | null;
  vendor_id: string | null;
}

interface TaskRow {
  id: string;
  request_id: string;
  request_number: string | null;
  request_title: string;
  request_kind: string;
  request_total_rp: number;
  urgent: boolean;
  urgency_reason: string | null;
  stage: 'technical' | 'approval' | 'cc' | 'micro_exception';
  assigned_at: string;
  delegated_from_name: string | null;
  lines: TaskLine[];
}

interface TechLineDraft {
  line_no: number;
  allocated_qty: number;
  buy_qty: number;
  unit_price_rp: number;
  vendor_id: string;
  target_location_id: string;
  change_reason: string;
}

export function TasksPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'action' | 'cc'>('action');
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkResults, setBulkResults] = useState<
    Array<{ request_id: string; ok: boolean; status?: string; error?: string }>
  >([]);
  const [editingTechId, setEditingTechId] = useState<string | null>(null);
  const [techDrafts, setTechDrafts] = useState<TechLineDraft[]>([]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['tasks'],
    queryFn: () =>
      apiJson<{
        items: TaskRow[];
        action_items: TaskRow[];
        cc_items: TaskRow[];
        template_items?: RecurringTemplateItem[];
      }>('/api/app/tugas'),
  });

  const approveTemplateMutation = useMutation({
    mutationFn: (templateId: string) =>
      apiJson(`/api/app/templat/${templateId}/sahkan`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Pengajuan berulang berhasil disahkan.');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['templates'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const rejectTemplateMutation = useMutation({
    mutationFn: (vars: { templateId: string; reason: string }) =>
      apiJson(`/api/app/templat/${vars.templateId}/tolak`, {
        method: 'POST',
        body: JSON.stringify({ reason: vars.reason }),
      }),
    onSuccess: () => {
      setFeedback('Pengajuan berulang ditolak dan dikembalikan ke pengaju untuk direvisi.');
      setReason('');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['templates'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const decideMutation = useMutation({
    mutationFn: (vars: {
      requestId: string;
      result: 'approve' | 'reject' | 'revise';
      stage?: 'approval' | 'micro_exception';
    }) =>
      apiJson(`/api/app/tugas/${vars.requestId}/keputusan`, {
        method: 'POST',
        body: JSON.stringify({
          result: vars.result,
          reason: reason || undefined,
          stage: vars.stage,
        }),
      }),
    onSuccess: () => {
      setFeedback('Keputusan berhasil dicatat.');
      setReason('');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const techMutation = useMutation({
    mutationFn: (vars: { requestId: string; lines: TechLineDraft[] }) =>
      apiJson(`/api/app/tugas/${vars.requestId}/teknis`, {
        method: 'POST',
        body: JSON.stringify({ lines: vars.lines, reason: reason || undefined }),
      }),
    onSuccess: () => {
      setFeedback('Pemeriksaan teknis Sarpras selesai dan diteruskan ke tahap berikutnya.');
      setEditingTechId(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const bulkApproveMutation = useMutation({
    mutationFn: (requestIds: string[]) =>
      apiJson<{
        results: Array<{ request_id: string; ok: boolean; status?: string; error?: string }>;
      }>('/api/app/tugas/keputusan-massal', {
        method: 'POST',
        body: JSON.stringify({
          request_ids: requestIds,
          result: 'approve',
          reason: reason || 'Persetujuan massal',
        }),
      }),
    onSuccess: (res) => {
      setBulkResults(res.results);
      setSelectedIds([]);
      setFeedback(
        `Persetujuan massal selesai: ${res.results.filter((r) => r.ok).length}/${res.results.length} berhasil.`,
      );
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const actionItems = data?.action_items ?? [];
  const ccItems = data?.cc_items ?? [];
  const templateItems = data?.template_items ?? [];
  const totalActionCount = actionItems.length + templateItems.length;
  const visibleItems = tab === 'action' ? actionItems : ccItems;

  function openTechReview(task: TaskRow) {
    setEditingTechId(task.request_id);
    setTechDrafts(
      task.lines.map((l) => ({
        line_no: l.line_no,
        allocated_qty: l.allocated_qty,
        buy_qty: l.buy_qty,
        unit_price_rp: l.unit_price_rp,
        vendor_id: l.vendor_id ?? '',
        target_location_id: l.target_location_id ?? 'gudang-utama',
        change_reason: '',
      })),
    );
  }

  return (
    <div className="space-y-5">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Tugas Saya</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Pisahkan antrean yang membutuhkan tindakan Anda (termasuk delegasi aktif) dari tembusan (CC).
        </p>
      </header>

      <div className="flex gap-2 border-b border-[#D9E2E5]">
        <button
          type="button"
          onClick={() => setTab('action')}
          className={`min-h-11 border-b-2 px-4 text-sm font-medium ${
            tab === 'action'
              ? 'border-[#00645C] text-[#00645C]'
              : 'border-transparent text-[#475D68]'
          }`}
        >
          Perlu Tindakan ({totalActionCount})
        </button>
        <button
          type="button"
          onClick={() => setTab('cc')}
          className={`min-h-11 border-b-2 px-4 text-sm font-medium ${
            tab === 'cc'
              ? 'border-[#00645C] text-[#00645C]'
              : 'border-transparent text-[#475D68]'
          }`}
        >
          Tembusan / CC ({ccItems.length})
        </button>
      </div>

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm text-[#172D36]">
          {feedback}
        </div>
      )}

      {tab === 'action' && (
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
          <label className="block text-xs font-medium text-[#475D68]">
            Catatan keputusan / pemeriksaan teknis
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Sesuai RAB bulan berjalan"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
            />
          </label>
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#DCF5F0]/50 p-2.5 text-xs">
              <span className="font-medium text-[#00564F]">
                {selectedIds.length} pengajuan dipilih untuk persetujuan massal
              </span>
              <button
                type="button"
                disabled={bulkApproveMutation.isPending}
                onClick={() => bulkApproveMutation.mutate(selectedIds)}
                className="min-h-9 rounded-lg bg-[#00645C] px-3.5 text-xs font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
              >
                Setujui Massal ({selectedIds.length})
              </button>
            </div>
          )}
          {bulkResults.length > 0 && (
            <ul className="space-y-1 text-xs">
              {bulkResults.map((r) => (
                <li
                  key={r.request_id}
                  className={r.ok ? 'text-emerald-800' : 'text-[#96252A]'}
                >
                  {r.request_id.slice(0, 8)}: {r.ok ? `Berhasil (${r.status})` : r.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {isLoading && <p className="text-sm text-[#475D68]">Memuat daftar tugas...</p>}
      {error && (
        <p role="alert" className="text-sm text-[#96252A]">
          {(error as Error).message}
        </p>
      )}

      {data && visibleItems.length === 0 && (tab === 'cc' || templateItems.length === 0) && (
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-6 text-center text-sm text-[#475D68]">
          {tab === 'action'
            ? 'Tidak ada tugas aktif yang menunggu tindakan Anda saat ini.'
            : 'Tidak ada pengajuan tembusan (CC) saat ini.'}
        </div>
      )}

      {tab === 'action' && templateItems.length > 0 && (
        <div className="space-y-3">
          {templateItems.map((tpl) => (
            <div
              key={`tpl-${tpl.id}`}
              className="rounded-xl border border-[#B8DFD8] bg-white p-4 space-y-2.5"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#DCF5F0] px-2 py-0.5 text-xs font-semibold text-[#00564F]">
                      Pengesahan Berulang
                    </span>
                    <span className="font-semibold text-[#172D36]">{tpl.title}</span>
                    <span className="rounded bg-[#F4F7F8] px-2 py-0.5 text-xs font-medium text-[#475D68]">
                      v{tpl.version}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#475D68]">
                    Pengaju: <strong>{tpl.owner_name}</strong> •{' '}
                    {REQUEST_KIND_LABELS[tpl.kind] ?? tpl.kind} •{' '}
                    <strong>{formatRecurringSchedule(tpl)}</strong>
                  </p>
                  {tpl.reason && (
                    <p className="mt-0.5 text-xs text-[#475D68]">Keterangan: {tpl.reason}</p>
                  )}
                  <p className="tabular-nums mt-1 text-sm font-semibold text-[#172D36]">
                    {formatRupiah(tpl.total_rp)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#475D68]">
                    Tinjauan individual wajib (tidak termasuk persetujuan massal).
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={approveTemplateMutation.isPending || rejectTemplateMutation.isPending}
                    onClick={() => approveTemplateMutation.mutate(tpl.id)}
                    className="min-h-11 rounded-lg bg-[#00645C] px-3.5 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                  >
                    Sahkan
                  </button>
                  <button
                    type="button"
                    disabled={approveTemplateMutation.isPending || rejectTemplateMutation.isPending}
                    onClick={() => {
                      if (!reason.trim()) {
                        setFeedback('Isi catatan/alasan penolakan terlebih dahulu pada kolom di atas.');
                        return;
                      }
                      rejectTemplateMutation.mutate({ templateId: tpl.id, reason: reason.trim() });
                    }}
                    className="min-h-11 rounded-lg border border-[#96252A] px-3.5 text-sm font-medium text-[#96252A] hover:bg-red-50 disabled:opacity-50"
                  >
                    Tolak
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {visibleItems.length > 0 && (
        <div className="space-y-3">
          {visibleItems.map((task) => (
            <div key={task.id} className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5 min-w-0">
                  {tab === 'action' && task.stage === 'approval' && (
                    <input
                      type="checkbox"
                      aria-label={`Pilih ${task.request_title}`}
                      checked={selectedIds.includes(task.request_id)}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked
                            ? [...prev, task.request_id]
                            : prev.filter((id) => id !== task.request_id),
                        )
                      }
                      className="mt-1.5 h-4 w-4"
                    />
                  )}
                  <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/pengajuan/${task.request_id}`}
                      className="font-semibold text-[#00645C] hover:underline"
                    >
                      {task.request_title}
                    </Link>
                    {task.urgent && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                        Mendesak
                      </span>
                    )}
                    {task.delegated_from_name && (
                      <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800">
                        Delegasi dari {task.delegated_from_name}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[#475D68]">
                    {task.request_number ?? task.request_id.slice(0, 8)} •{' '}
                    {REQUEST_KIND_LABELS[task.request_kind] ?? task.request_kind} • Tahap:{' '}
                    {task.stage === 'micro_exception'
                      ? 'Pengecualian Nota Mikro'
                      : task.stage === 'technical'
                        ? 'Checker Teknis Sarpras'
                        : task.stage === 'cc'
                          ? 'Tembusan (Mengetahui)'
                          : 'Persetujuan'}
                  </p>
                  {task.urgency_reason && (
                    <p className="mt-1 text-xs text-amber-900">Alasan mendesak: {task.urgency_reason}</p>
                  )}
                  <p className="tabular-nums mt-1 text-sm font-semibold text-[#172D36]">
                    {formatRupiah(task.request_total_rp)}
                  </p>
                  </div>
                </div>

                {tab === 'action' && task.stage === 'technical' && (
                  <button
                    type="button"
                    onClick={() =>
                      editingTechId === task.request_id ? setEditingTechId(null) : openTechReview(task)
                    }
                    className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47]"
                  >
                    {editingTechId === task.request_id ? 'Tutup Form Teknis' : 'Periksa Teknis'}
                  </button>
                )}

                {tab === 'action' && (task.stage === 'approval' || task.stage === 'micro_exception') && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          requestId: task.request_id,
                          result: 'approve',
                          stage: task.stage === 'micro_exception' ? 'micro_exception' : 'approval',
                        })
                      }
                      className="min-h-11 rounded-lg bg-[#00645C] px-3.5 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                    >
                      Setujui
                    </button>
                    <button
                      type="button"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          requestId: task.request_id,
                          result: 'revise',
                          stage: task.stage === 'micro_exception' ? 'micro_exception' : 'approval',
                        })
                      }
                      className="min-h-11 rounded-lg border border-[#667D87] px-3.5 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8] disabled:opacity-50"
                    >
                      Revisi
                    </button>
                    <button
                      type="button"
                      disabled={decideMutation.isPending}
                      onClick={() =>
                        decideMutation.mutate({
                          requestId: task.request_id,
                          result: 'reject',
                          stage: task.stage === 'micro_exception' ? 'micro_exception' : 'approval',
                        })
                      }
                      className="min-h-11 rounded-lg border border-[#96252A] px-3.5 text-sm font-medium text-[#96252A] hover:bg-red-50 disabled:opacity-50"
                    >
                      Tolak
                    </button>
                  </div>
                )}

                {tab === 'cc' && (
                  <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600">
                    Tembusan (tidak menahan proses)
                  </span>
                )}
              </div>

              {editingTechId === task.request_id && (
                <div className="space-y-3 border-t border-[#D9E2E5] pt-3">
                  <p className="text-xs font-medium text-[#172D36]">
                    Alokasi Stok Gudang, Jumlah Beli & Target Inventori (set Beli = 0 jika stok penuh)
                  </p>
                  {techDrafts.map((line, idx) => (
                    <div
                      key={line.line_no}
                      className="grid gap-2 rounded-lg bg-[#F4F7F8] p-3 text-xs sm:grid-cols-6"
                    >
                      <div className="sm:col-span-6 font-medium text-[#172D36]">
                        #{line.line_no} {task.lines[idx]?.description} (Diminta: {task.lines[idx]?.requested_qty})
                      </div>
                      <label>
                        Alokasi Stok
                        <input
                          type="number"
                          min={0}
                          value={line.allocated_qty}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            const reqQty = task.lines[idx]?.requested_qty ?? 0;
                            setTechDrafts((prev) =>
                              prev.map((d, i) =>
                                i === idx
                                  ? { ...d, allocated_qty: val, buy_qty: Math.max(0, reqQty - val) }
                                  : d,
                              ),
                            );
                          }}
                          className="mt-0.5 w-full rounded border border-[#667D87] bg-white px-2 py-1.5"
                        />
                      </label>
                      <label>
                        Jumlah Beli
                        <input
                          type="number"
                          min={0}
                          value={line.buy_qty}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setTechDrafts((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, buy_qty: val } : d)),
                            );
                          }}
                          className="mt-0.5 w-full rounded border border-[#667D87] bg-white px-2 py-1.5"
                        />
                      </label>
                      <label>
                        Harga Satuan (Rp)
                        <input
                          type="number"
                          min={0}
                          value={line.unit_price_rp}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setTechDrafts((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, unit_price_rp: val } : d)),
                            );
                          }}
                          className="mt-0.5 w-full rounded border border-[#667D87] bg-white px-2 py-1.5"
                        />
                      </label>
                      <label>
                        Target Inventori
                        <input
                          type="text"
                          value={line.target_location_id}
                          onChange={(e) =>
                            setTechDrafts((prev) =>
                              prev.map((d, i) =>
                                i === idx ? { ...d, target_location_id: e.target.value } : d,
                              ),
                            )
                          }
                          placeholder="gudang-utama"
                          className="mt-0.5 w-full rounded border border-[#667D87] bg-white px-2 py-1.5"
                        />
                      </label>
                      <label>
                        Vendor / Tautan
                        <input
                          type="text"
                          value={line.vendor_id}
                          onChange={(e) =>
                            setTechDrafts((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, vendor_id: e.target.value } : d)),
                            )
                          }
                          placeholder="opsional"
                          className="mt-0.5 w-full rounded border border-[#667D87] bg-white px-2 py-1.5"
                        />
                      </label>
                      <label>
                        Alasan ubah qty
                        <input
                          type="text"
                          value={line.change_reason}
                          onChange={(e) =>
                            setTechDrafts((prev) =>
                              prev.map((d, i) =>
                                i === idx ? { ...d, change_reason: e.target.value } : d,
                              ),
                            )
                          }
                          placeholder="wajib jika ubah"
                          className="mt-0.5 w-full rounded border border-[#667D87] bg-white px-2 py-1.5"
                        />
                      </label>
                    </div>
                  ))}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={techMutation.isPending}
                      onClick={() =>
                        techMutation.mutate({ requestId: task.request_id, lines: techDrafts })
                      }
                      className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                    >
                      {techMutation.isPending ? 'Menyimpan...' : 'Selesaikan Pemeriksaan Teknis'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

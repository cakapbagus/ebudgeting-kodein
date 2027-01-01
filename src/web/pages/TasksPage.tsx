import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiJson, formatRupiah, REQUEST_KIND_LABELS } from '../lib/format';

interface TaskRow {
  id: string;
  request_id: string;
  request_number: string | null;
  request_title: string;
  request_kind: string;
  request_total_rp: number;
  urgent: boolean;
  stage: string;
  assigned_at: string;
}

export function TasksPage() {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiJson<{ items: TaskRow[] }>('/api/app/tugas'),
  });

  const decideMutation = useMutation({
    mutationFn: (vars: { requestId: string; result: 'approve' | 'reject' | 'revise' }) =>
      apiJson(`/api/app/tugas/${vars.requestId}/keputusan`, {
        method: 'POST',
        body: JSON.stringify({ result: vars.result, reason: reason || undefined }),
      }),
    onSuccess: () => {
      setFeedback('Keputusan berhasil dicatat.');
      setReason('');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-5">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Tugas Saya</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Antrean pengajuan yang menunggu tinjauan teknis atau persetujuan dari peran Anda.
        </p>
      </header>

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm text-[#172D36]">
          {feedback}
        </div>
      )}

      <div className="rounded-xl border border-[#D9E2E5] bg-white p-4">
        <label className="block text-xs font-medium text-[#475D68]">
          Catatan keputusan (opsional untuk setuju, disarankan untuk revisi/tolak)
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Contoh: Sesuai RAB bulan berjalan"
            className="mt-1 min-h-11 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
          />
        </label>
      </div>

      {isLoading && <p className="text-sm text-[#475D68]">Memuat daftar tugas...</p>}
      {error && (
        <p role="alert" className="text-sm text-[#96252A]">
          {(error as Error).message}
        </p>
      )}

      {data && data.items.length === 0 && (
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-6 text-center text-sm text-[#475D68]">
          Tidak ada tugas aktif yang menunggu tindakan Anda saat ini.
        </div>
      )}

      {data && data.items.length > 0 && (
        <div className="space-y-3">
          {data.items.map((task) => (
            <div
              key={task.id}
              className="rounded-xl border border-[#D9E2E5] bg-white p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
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
                </div>
                <p className="mt-0.5 text-xs text-[#475D68]">
                  {task.request_number ?? task.request_id.slice(0, 8)} •{' '}
                  {REQUEST_KIND_LABELS[task.request_kind] ?? task.request_kind} • Tahap:{' '}
                  {task.stage}
                </p>
                <p className="tabular-nums mt-1 text-sm font-semibold text-[#172D36]">
                  {formatRupiah(task.request_total_rp)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={decideMutation.isPending}
                  onClick={() =>
                    decideMutation.mutate({ requestId: task.request_id, result: 'approve' })
                  }
                  className="min-h-11 rounded-lg bg-[#00645C] px-3.5 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                >
                  Setujui
                </button>
                <button
                  type="button"
                  disabled={decideMutation.isPending}
                  onClick={() =>
                    decideMutation.mutate({ requestId: task.request_id, result: 'revise' })
                  }
                  className="min-h-11 rounded-lg border border-[#667D87] px-3.5 text-sm font-medium text-[#172D36] hover:bg-[#F4F7F8] disabled:opacity-50"
                >
                  Revisi
                </button>
                <button
                  type="button"
                  disabled={decideMutation.isPending}
                  onClick={() =>
                    decideMutation.mutate({ requestId: task.request_id, result: 'reject' })
                  }
                  className="min-h-11 rounded-lg border border-[#96252A] px-3.5 text-sm font-medium text-[#96252A] hover:bg-red-50 disabled:opacity-50"
                >
                  Tolak
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

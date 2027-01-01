import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiJson } from '../lib/format';

interface NotificationItem {
  userId: string;
  eventId: string;
  requestId?: string;
  summary: string;
  read: boolean;
}

export function NotificationsPage() {
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiJson<{ items: NotificationItem[] }>('/api/app/notifikasi'),
  });

  const markReadMutation = useMutation({
    mutationFn: () => apiJson('/api/app/notifikasi/baca', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  return (
    <div className="space-y-5">
      <header className="border-b border-[#D9E2E5] pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#172D36]">Notifikasi</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Riwayat pemberitahuan pribadi terkait status pengajuan dan tugas Anda.
          </p>
        </div>
        {data && data.items.some((i) => !i.read) && (
          <button
            type="button"
            disabled={markReadMutation.isPending}
            onClick={() => markReadMutation.mutate()}
            className="min-h-11 rounded-lg border border-[#00645C] px-4 text-sm font-medium text-[#00645C] hover:bg-[#DCF5F0]"
          >
            Tandai semua dibaca
          </button>
        )}
      </header>

      {isLoading && <p className="text-sm text-[#475D68]">Memuat notifikasi...</p>}
      {error && <p className="text-sm text-[#96252A]">{(error as Error).message}</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-6 text-center text-sm text-[#475D68]">
          Belum ada notifikasi untuk Anda.
        </div>
      )}

      {data && data.items.length > 0 && (
        <ul className="space-y-2">
          {data.items.map((item) => (
            <li
              key={item.eventId}
              className={`rounded-xl border p-4 text-sm flex flex-wrap items-center justify-between gap-2 ${
                item.read
                  ? 'border-[#D9E2E5] bg-white text-[#475D68]'
                  : 'border-[#00645C] bg-[#DCF5F0]/40 text-[#172D36] font-medium'
              }`}
            >
              <span>{item.summary}</span>
              {item.requestId && (
                <Link
                  to={`/pengajuan/${item.requestId}`}
                  className="shrink-0 text-xs font-semibold text-[#00645C] hover:underline"
                >
                  Buka Detail →
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

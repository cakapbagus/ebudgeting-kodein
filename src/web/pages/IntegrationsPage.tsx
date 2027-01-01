import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiJson } from '../lib/format';

interface ApiKeyItem {
  id: string;
  client_name: string;
  prefix: string;
  scopes: string[];
  expires_at: string;
  revoked_at: string | null;
}

export function IntegrationsPage() {
  const qc = useQueryClient();
  const [clientName, setClientName] = useState('');
  const [scopes, setScopes] = useState('requests:read,budgets:read');
  const [newSecret, setNewSecret] = useState('');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => apiJson<{ keys: ApiKeyItem[] }>('/api/app/integrasi/keys'),
  });

  const issueMutation = useMutation({
    mutationFn: () =>
      apiJson<{ raw_secret: string }>('/api/app/integrasi/keys', {
        method: 'POST',
        body: JSON.stringify({
          client_name: clientName,
          scopes: scopes
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          expires_in_days: 90,
        }),
      }),
    onSuccess: (res) => {
      setNewSecret(res.raw_secret);
      setClientName('');
      setFeedback('API key baru berhasil dibuat. Salin sekarang karena hanya ditampilkan sekali.');
      void qc.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiJson(`/api/app/integrasi/keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setFeedback('API key berhasil dicabut.');
      void qc.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Integrasi & API Key</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Terbitkan dan cabut API key untuk integrasi eksternal pada endpoint <code>/api/v1</code>.
        </p>
      </header>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
        <h2 className="text-base font-semibold text-[#172D36]">Terbitkan API Key Baru</h2>
        {feedback && <p className="rounded-lg bg-[#F4F7F8] p-3 text-sm">{feedback}</p>}
        {newSecret && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-mono break-all text-amber-950">
            {newSecret}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            placeholder="Nama klien (mis. ERP Yayasan)"
            value={clientName}
            onChange={(e) => setClientName(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          />
          <input
            type="text"
            placeholder="Scope dipisah koma"
            value={scopes}
            onChange={(e) => setScopes(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          />
          <button
            type="button"
            disabled={!clientName.trim() || issueMutation.isPending}
            onClick={() => issueMutation.mutate()}
            className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            Buat API Key
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
        <h2 className="text-base font-semibold text-[#172D36]">Daftar API Key</h2>
        {isLoading && <p className="mt-2 text-sm text-[#475D68]">Memuat API key...</p>}
        {error && <p className="mt-2 text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && data.keys.length === 0 && (
          <p className="mt-2 text-sm text-[#475D68]">Belum ada API key terdaftar.</p>
        )}
        {data && data.keys.length > 0 && (
          <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
            {data.keys.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium text-[#172D36]">
                    {k.client_name} <code className="text-xs text-[#475D68]">({k.prefix}…)</code>
                  </p>
                  <p className="text-xs text-[#475D68]">
                    Scope: {k.scopes.join(', ')} •{' '}
                    {k.revoked_at ? 'Dicabut' : `Kedaluwarsa ${k.expires_at.slice(0, 10)}`}
                  </p>
                </div>
                {!k.revoked_at && (
                  <button
                    type="button"
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(k.id)}
                    className="min-h-11 rounded-lg border border-[#96252A] px-3 text-xs font-medium text-[#96252A] hover:bg-red-50"
                  >
                    Cabut
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

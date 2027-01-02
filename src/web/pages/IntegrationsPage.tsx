import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiJson } from '../lib/format';

interface ApiKeyItem {
  id: string;
  client_name: string;
  prefix: string;
  scopes: string[];
  access: 'read' | 'read_write' | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export function IntegrationsPage() {
  const qc = useQueryClient();
  const [clientName, setClientName] = useState('');
  const [access, setAccess] = useState('read');
  const [expiry, setExpiry] = useState('forever');
  const [newSecret, setNewSecret] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');

  async function copyNewSecret() {
    setCopyStatus('copying');
    try {
      await navigator.clipboard.writeText(newSecret);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  }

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
          access,
          expires_in_days: expiry === 'forever' ? null : Number(expiry),
        }),
      }),
    onSuccess: (res) => {
      setNewSecret(res.raw_secret);
      setCopyStatus('idle');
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
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <code className="min-w-0 break-all text-xs">{newSecret}</code>
              <button
                type="button"
                disabled={copyStatus === 'copying' || issueMutation.isPending}
                onClick={() => void copyNewSecret()}
                className="min-h-11 rounded-lg border border-amber-700 px-3 text-sm font-medium hover:bg-amber-100 disabled:opacity-50"
              >
                {copyStatus === 'copying' ? 'Menyalin…' : 'Salin API key'}
              </button>
            </div>
            <p role="status" className="text-sm">
              {copyStatus === 'copied' && 'API key disalin.'}
              {copyStatus === 'failed' && 'Gagal menyalin. Pilih teks API key dan salin secara manual.'}
            </p>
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
          <select
            aria-label="Akses API key"
            value={access}
            onChange={(e) => setAccess(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          >
            <option value="read">Read</option>
            <option value="read_write">Read &amp; Write</option>
          </select>
          <select
            aria-label="Masa berlaku API key"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          >
            <option value="forever">Selamanya</option>
            {[1, 7, 15, 30].map((days) => (
              <option key={days} value={days}>{days} hari</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!clientName.trim() || issueMutation.isPending || copyStatus === 'copying'}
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
                    {k.access === 'read' ? 'Read' : k.access === 'read_write' ? 'Read & Write' : 'Khusus (lama)'} •{' '}
                    {k.revoked_at ? 'Dicabut' : k.expires_at ? `Kedaluwarsa ${k.expires_at.slice(0, 10)}` : 'Selamanya'}
                  </p>
                  {!k.access && <p className="text-xs text-[#475D68]">{k.scopes.join(', ')}</p>}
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

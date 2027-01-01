import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiJson, formatRupiah } from '../lib/format';

interface CashAccountRow {
  id: string;
  code: string;
  kind: string;
  label: string;
  balance_rp: number;
  reserved_rp: number;
}

export function CashPage() {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState('school_cash');
  const [balance, setBalance] = useState('0');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['cash-accounts'],
    queryFn: () => apiJson<{ accounts: CashAccountRow[] }>('/api/app/kas'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/kas', {
        method: 'POST',
        body: JSON.stringify({
          code,
          label,
          kind,
          balance_rp: Number(balance) || 0,
        }),
      }),
    onSuccess: () => {
      setFeedback('Rekening / kas berhasil ditambahkan.');
      setCode('');
      setLabel('');
      setBalance('0');
      void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Rekening & Kas</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Daftar saldo rekening internal, kas tunai sekolah, dan rekening eksternal.
        </p>
      </header>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
        <h2 className="text-base font-semibold text-[#172D36]">Tambah Rekening / Kas</h2>
        {feedback && <p className="rounded-lg bg-[#F4F7F8] p-3 text-sm">{feedback}</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <input
            type="text"
            placeholder="Kode (mis. KAS-2)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          />
          <input
            type="text"
            placeholder="Nama rekening"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          />
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
          >
            <option value="school_main">Rekening Sekolah Utama</option>
            <option value="sarpras">Rekening Sarpras</option>
            <option value="foundation">Rekening Yayasan</option>
            <option value="school_cash">Kas Tunai Sekolah</option>
            <option value="external">Eksternal / Vendor</option>
          </select>
          <input
            type="number"
            min={0}
            placeholder="Saldo awal (Rp)"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
          />
        </div>
        <button
          type="button"
          disabled={!code.trim() || !label.trim() || createMutation.isPending}
          onClick={() => createMutation.mutate()}
          className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
        >
          Simpan Rekening
        </button>
      </section>

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
        <h2 className="text-base font-semibold text-[#172D36]">Daftar Rekening</h2>
        {isLoading && <p className="mt-2 text-sm text-[#475D68]">Memuat rekening...</p>}
        {error && <p className="mt-2 text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && (
          <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
            {data.accounts.map((acc) => (
              <li key={acc.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium text-[#172D36]">{acc.label}</p>
                  <p className="text-xs text-[#475D68]">
                    {acc.code} • {acc.kind}
                  </p>
                </div>
                <div className="text-right">
                  <p className="tabular-nums font-semibold text-[#172D36]">
                    {formatRupiah(acc.balance_rp)}
                  </p>
                  {acc.reserved_rp > 0 && (
                    <p className="tabular-nums text-xs text-[#784000]">
                      Dicadangkan: {formatRupiah(acc.reserved_rp)}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

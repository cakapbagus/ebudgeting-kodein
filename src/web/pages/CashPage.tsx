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

interface BankMutationRow {
  id: string;
  account_id: string;
  tx_date: string;
  reference: string;
  description: string;
  debit_rp: number;
  credit_rp: number;
  matched_payment_id: string | null;
  status: 'matched' | 'unmatched';
}

export function CashPage() {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState('school_cash');
  const [balance, setBalance] = useState('0');
  const [txSource, setTxSource] = useState('acc-school-main');
  const [txDest, setTxDest] = useState('acc-sarpras');
  const [txAmount, setTxAmount] = useState('');
  const [txReason, setTxReason] = useState('');
  const [csvAccountId, setCsvAccountId] = useState('acc-school-main');
  const [csvContent, setCsvContent] = useState('date,reference,debit,credit,description\n');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['cash-accounts'],
    queryFn: () => apiJson<{ accounts: CashAccountRow[] }>('/api/app/kas'),
  });

  const { data: mutData } = useQuery({
    queryKey: ['bank-mutations'],
    queryFn: () => apiJson<{ mutations: BankMutationRow[] }>('/api/app/kas/mutasi'),
  });

  const importCsvMutation = useMutation({
    mutationFn: () =>
      apiJson<{ duplicate: boolean; importedCount: number; matchedCount?: number; unmatchedCount?: number }>(
        '/api/app/kas/impor-mutasi',
        {
          method: 'POST',
          body: JSON.stringify({ account_id: csvAccountId, csv_content: csvContent }),
        },
      ),
    onSuccess: (res) => {
      setFeedback(
        res.duplicate
          ? 'File CSV mutasi ini sudah pernah diimpor sebelumnya (duplikat ditolak, F14).'
          : `Impor CSV berhasil: ${res.importedCount} baris (${res.matchedCount ?? 0} cocok, ${res.unmatchedCount ?? 0} belum cocok).`,
      );
      void qc.invalidateQueries({ queryKey: ['bank-mutations'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/kas/transfer-internal', {
        method: 'POST',
        body: JSON.stringify({
          source_account_id: txSource,
          destination_account_id: txDest,
          amount_rp: Number(txAmount) || 0,
          reason: txReason.trim(),
        }),
      }),
    onSuccess: () => {
      setFeedback('Transfer internal dua sisi berhasil dicatat (netral pagu, F02/F14).');
      setTxAmount('');
      setTxReason('');
      void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
      void qc.invalidateQueries({ queryKey: ['payments'] });
    },
    onError: (err) => setFeedback((err as Error).message),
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

      {data && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#172D36]">
            Transfer Internal Dua Sisi (Netral Pagu — F02/F14)
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <select
              value={txSource}
              onChange={(e) => setTxSource(e.target.value)}
              className="min-h-11 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            >
              {data.accounts
                .filter((a) => a.kind !== 'external')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    Dari: {a.label} ({formatRupiah(a.balance_rp)})
                  </option>
                ))}
            </select>
            <select
              value={txDest}
              onChange={(e) => setTxDest(e.target.value)}
              className="min-h-11 rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            >
              {data.accounts
                .filter((a) => a.kind !== 'external')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    Ke: {a.label}
                  </option>
                ))}
            </select>
            <input
              type="number"
              min={1}
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              placeholder="Nominal (Rp)"
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <input
              type="text"
              value={txReason}
              onChange={(e) => setTxReason(e.target.value)}
              placeholder="Alasan transfer"
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
          </div>
          <button
            type="button"
            disabled={!txAmount || !txReason.trim() || transferMutation.isPending}
            onClick={() => transferMutation.mutate()}
            className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
          >
            Eksekusi Transfer Internal
          </button>
        </section>
      )}

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
        <h2 className="text-base font-semibold text-[#172D36]">
          Impor Mutasi Bank CSV & Pencocokan (F14)
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-[#475D68]">
            Rekening tujuan impor
            <select
              value={csvAccountId}
              onChange={(e) => setCsvAccountId(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm"
            >
              {(data?.accounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.code})
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="button"
              disabled={!csvContent.trim() || importCsvMutation.isPending}
              onClick={() => importCsvMutation.mutate()}
              className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Impor & Cocokkan CSV
            </button>
          </div>
        </div>
        <textarea
          rows={3}
          value={csvContent}
          onChange={(e) => setCsvContent(e.target.value)}
          placeholder="date,reference,debit,credit,description"
          className="w-full rounded-lg border border-[#667D87] p-2.5 font-mono text-xs"
        />
        {mutData && mutData.mutations.length > 0 && (
          <ul className="divide-y divide-[#D9E2E5] text-xs">
            {mutData.mutations.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {m.tx_date} • <strong>{m.reference}</strong> • {m.description || '-'}
                </span>
                <span className="tabular-nums">
                  {m.debit_rp > 0 ? `Debit ${formatRupiah(m.debit_rp)}` : `Kredit ${formatRupiah(m.credit_rp)}`}{' '}
                  •{' '}
                  <strong className={m.status === 'matched' ? 'text-emerald-700' : 'text-amber-700'}>
                    {m.status === 'matched' ? 'Cocok' : 'Selisih / Belum Cocok'}
                  </strong>
                </span>
              </li>
            ))}
          </ul>
        )}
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

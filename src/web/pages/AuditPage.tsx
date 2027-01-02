import { useCallback, useEffect, useState } from 'react';
import { getRoleLabel } from '../role-labels';

interface ForensicEntry {
  seq: number;
  id: string;
  occurredAt: string;
  actorId: string;
  actorUsername: string;
  actorRole: string;
  action: string;
  targetId: string;
  outcome: 'success' | 'failure';
  ip: string;
  userAgent: string;
  beforeSummary?: Record<string, unknown> | null;
  afterSummary?: Record<string, unknown> | null;
  prevHash: string;
  entryHash: string;
}

const auditDateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  dateStyle: 'medium',
});
const auditTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  timeStyle: 'medium',
  hourCycle: 'h23',
});

function formatAuditTimestamp(timestamp: string) {
  const date = new Date(timestamp);
  return `${auditDateFormatter.format(date)}, ${auditTimeFormatter.format(date)}`;
}

export function AuditPage() {
  const [entries, setEntries] = useState<ForensicEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [refresh, setRefresh] = useState(0);
  const [copyResult, setCopyResult] = useState<{ id: string; message: string } | null>(null);
  const [verifyResult, setVerifyResult] = useState<{
    valid: boolean;
    totalEntries: number;
    brokenAtSeq?: number;
    reason?: string;
  } | null>(null);

  const [actor, setActor] = useState('');
  const [action, setAction] = useState('');
  const [outcome, setOutcome] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  function resetFilters() {
    setActor('');
    setAction('');
    setOutcome('');
    setQ('');
    setFrom('');
    setTo('');
    setPage(1);
  }

  const buildQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (actor) params.set('actor', actor);
    if (action) params.set('action', action);
    if (outcome) params.set('outcome', outcome);
    if (q) params.set('q', q);
    if (from) params.set('from', new Date(`${from}+07:00`).toISOString());
    if (to) params.set('to', new Date(`${to}+07:00`).toISOString());
    return params.toString();
  }, [actor, action, outcome, q, from, to]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadAudit() {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams(buildQuery());
        params.set('page', String(page));
        params.set('limit', '25');
        const res = await fetch(`/api/app/audit?${params}`, { credentials: 'include', signal });
        const data = await res.json();
        if (signal.aborted) return;
        if (!res.ok) {
          setError(data.message ?? 'Gagal memuat audit trail.');
          return;
        }
        setEntries(data.items);
        setPagination(data.pagination);
      } catch {
        if (!signal.aborted) setError('Gagal terhubung ke server.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }

    void loadAudit();
    return () => controller.abort();
  }, [buildQuery, page, refresh]);

  async function handleVerifyChain() {
    const res = await fetch('/api/app/audit/verify', {
      method: 'POST',
      credentials: 'include',
    });
    if (res.ok) {
      setVerifyResult(await res.json());
      setRefresh((value) => value + 1);
    }
  }

  function handleExport(format: 'csv' | 'json') {
    const qs = buildQuery();
    window.open(`/api/app/audit/export?format=${format}${qs ? `&${qs}` : ''}`, '_blank');
  }

  async function copyHash(entry: ForensicEntry) {
    try {
      await navigator.clipboard.writeText(entry.entryHash);
      setCopyResult({ id: entry.id, message: 'Tersalin' });
    } catch {
      setCopyResult({ id: entry.id, message: 'Gagal menyalin' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#172D36]">Audit Trail Forensik</h1>
          <p className="text-sm text-[#52656D]">
            Catatan append-only berantai (hash chain) dengan waktu kejadian dalam WIB.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleVerifyChain()}
            className="rounded-lg bg-[#00645C] text-white px-3 py-2 text-xs font-medium hover:bg-[#004F48]"
          >
            Verifikasi Integritas Chain
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="rounded-lg border border-[#C6D5DC] bg-white px-3 py-2 text-xs font-medium hover:bg-[#F4F7F8]"
          >
            Ekspor CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            className="rounded-lg border border-[#C6D5DC] bg-white px-3 py-2 text-xs font-medium hover:bg-[#F4F7F8]"
          >
            Ekspor JSON
          </button>
        </div>
      </div>

      {verifyResult && (
        <div
          className={`rounded-xl border p-3 text-sm ${
            verifyResult.valid
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {verifyResult.valid
            ? `Integritas hash chain VALID (${verifyResult.totalEntries} entri terverifikasi tanpa manipulasi).`
            : `PERINGATAN INTEGRITAS: ${verifyResult.reason ?? 'Hash chain terputus.'}`}
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <form
        aria-label="Filter audit"
        onChange={() => setPage(1)}
        onSubmit={(event) => event.preventDefault()}
        className="bg-white rounded-xl border border-[#D8E2E7] p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
      >
        <input
          type="text"
          placeholder="Cari bebas..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="rounded-lg border border-[#C6D5DC] px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          placeholder="Pelaku (username/id)"
          value={actor}
          onChange={(e) => setActor(e.target.value)}
          className="rounded-lg border border-[#C6D5DC] px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          placeholder="Aksi (mis. auth.login)"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="rounded-lg border border-[#C6D5DC] px-2.5 py-1.5 text-xs"
        />
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          className="rounded-lg border border-[#C6D5DC] px-2.5 py-1.5 text-xs"
        >
          <option value="">Semua Hasil</option>
          <option value="success">Sukses</option>
          <option value="failure">Gagal</option>
        </select>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-[#52656D]">
          Dari (WIB)
          <input
            type="datetime-local"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="min-w-0 rounded-lg border border-[#C6D5DC] px-2.5 py-1.5 text-xs"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-[#52656D]">
          Sampai (WIB)
          <input
            type="datetime-local"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="min-w-0 rounded-lg border border-[#C6D5DC] px-2.5 py-1.5 text-xs"
          />
        </label>
        <button
          type="button"
          onClick={resetFilters}
          disabled={!(actor || action || outcome || q || from || to)}
          className="col-span-full min-h-11 justify-self-end rounded-lg border border-[#C6D5DC] bg-white px-3 text-xs font-medium enabled:hover:bg-[#F4F7F8] disabled:opacity-50"
        >
          Reset Filter
        </button>
      </form>

      <div className="bg-white rounded-xl border border-[#D8E2E7] overflow-x-auto" aria-busy={loading}>
        {loading ? (
          <div className="p-4 text-sm text-[#52656D]">Memuat catatan audit...</div>
        ) : error ? null : entries.length === 0 ? (
          <div className="p-4 text-sm text-[#52656D]">Belum ada catatan audit yang cocok.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F4F7F8] text-[#52656D] uppercase">
              <tr>
                <th className="px-3 py-2.5">#</th>
                <th className="px-3 py-2.5">Waktu (WIB)</th>
                <th className="px-3 py-2.5">Siapa</th>
                <th className="px-3 py-2.5">Aksi & Target</th>
                <th className="px-3 py-2.5">Hasil</th>
                <th className="px-3 py-2.5">IP & Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EEF1]">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="px-3 py-2.5 font-mono text-[#52656D]">{e.seq}</td>
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                    <time dateTime={e.occurredAt}>{formatAuditTimestamp(e.occurredAt)}</time>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-[#172D36]">{e.actorUsername}</div>
                      <div className="text-[#52656D]">{getRoleLabel(e.actorRole)}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-mono font-medium text-[#172D36]">{e.action}</div>
                    <div className="text-[#52656D]">target: {e.targetId}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded font-medium ${
                        e.outcome === 'success'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {e.outcome === 'success' ? 'Sukses' : 'Gagal'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[#52656D]">
                    <div>{e.ip}</div>
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      <span title={e.entryHash}>{e.entryHash.slice(0, 12)}…</span>
                      <button
                        type="button"
                        aria-label={`Salin hash entri ${e.seq}`}
                        onClick={() => void copyHash(e)}
                        className="min-h-11 min-w-11 rounded-lg px-2 font-sans hover:bg-[#F4F7F8]"
                      >
                        <span aria-hidden="true">
                          {copyResult?.id === e.id && copyResult.message === 'Tersalin' ? '✔' : '⧉'}
                        </span>
                        <span aria-live="polite" className="sr-only">
                          {copyResult?.id === e.id ? copyResult.message : ''}
                        </span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {!error && pagination.total > 0 && (
        <nav aria-label="Halaman audit" className="flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="text-xs tabular-nums text-[#52656D]">
            Halaman {pagination.page} dari {pagination.totalPages} · {pagination.total} entri
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={loading || pagination.page <= 1}
              onClick={() => setPage(pagination.page - 1)}
              className="min-h-11 rounded-lg border border-[#C6D5DC] bg-white px-3 text-xs font-medium enabled:hover:bg-[#F4F7F8] disabled:opacity-50"
            >
              Sebelumnya
            </button>
            <button
              type="button"
              disabled={loading || pagination.page >= pagination.totalPages}
              onClick={() => setPage(pagination.page + 1)}
              className="min-h-11 rounded-lg border border-[#C6D5DC] bg-white px-3 text-xs font-medium enabled:hover:bg-[#F4F7F8] disabled:opacity-50"
            >
              Berikutnya
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}

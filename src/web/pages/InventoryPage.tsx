import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiJson } from '../lib/format';

interface InventoryData {
  balances: Array<{
    key: string;
    itemId: string;
    locationId: string;
    onHand: number;
    reserved: number;
  }>;
  moves: Array<{
    id: string;
    itemId: string;
    locationId: string;
    kind: string;
    deltaQty: number;
  }>;
}

export function InventoryPage({ role }: { role: RoleCode }) {
  const qc = useQueryClient();
  const canManage = hasRolePermission(role, 'inventory.manage');
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('GUDANG-UTAMA');
  const [deltaQty, setDeltaQty] = useState('1');
  const [feedback, setFeedback] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['inventory'],
    queryFn: () => apiJson<InventoryData>('/api/app/inventori'),
  });

  const opnameMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/inventori/opname', {
        method: 'POST',
        body: JSON.stringify({
          item_id: itemId,
          location_id: locationId,
          delta_qty: Number(deltaQty) || 0,
        }),
      }),
    onSuccess: () => {
      setFeedback('Stok opname berhasil dicatat.');
      setItemId('');
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Inventori</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Pantau saldo stok per lokasi dan riwayat pergerakan barang.
        </p>
      </header>

      {canManage && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#172D36]">Catat Opname / Penyesuaian Stok</h2>
          {feedback && <p className="rounded-lg bg-[#F4F7F8] p-3 text-sm">{feedback}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <input
              type="text"
              placeholder="Kode / Nama Barang"
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <input
              type="text"
              placeholder="Lokasi"
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <input
              type="number"
              placeholder="Selisih (+/-)"
              value={deltaQty}
              onChange={(e) => setDeltaQty(e.target.value)}
              className="min-h-11 rounded-lg border border-[#667D87] px-3 text-sm"
            />
            <button
              type="button"
              disabled={!itemId.trim() || opnameMutation.isPending}
              onClick={() => opnameMutation.mutate()}
              className="min-h-11 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Simpan Opname
            </button>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
        <h2 className="text-base font-semibold text-[#172D36]">Saldo Stok</h2>
        {isLoading && <p className="mt-2 text-sm text-[#475D68]">Memuat inventori...</p>}
        {error && <p className="mt-2 text-sm text-[#96252A]">{(error as Error).message}</p>}
        {data && data.balances.length === 0 && (
          <p className="mt-2 text-sm text-[#475D68]">Belum ada saldo stok tercatat.</p>
        )}
        {data && data.balances.length > 0 && (
          <ul className="mt-3 divide-y divide-[#D9E2E5] text-sm">
            {data.balances.map((b) => (
              <li key={b.key} className="flex justify-between py-2.5">
                <span>
                  <strong>{b.itemId}</strong> • {b.locationId}
                </span>
                <span className="tabular-nums font-semibold">Tersedia: {b.onHand}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

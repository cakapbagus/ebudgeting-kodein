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
  items: Array<{
    id: string;
    code: string;
    name: string;
    category: string;
    unit: string;
    kind: 'consumable' | 'asset';
    minStock: number;
    qrCode: string;
  }>;
  locations: Array<{
    id: string;
    code: string;
    name: string;
    kind: 'warehouse' | 'room';
  }>;
  low_stock_alerts: Array<{
    item_code: string;
    item_name: string;
    min_stock: number;
    total_on_hand: number;
  }>;
}

export function InventoryPage({ role }: { role: RoleCode }) {
  const qc = useQueryClient();
  const canManage = hasRolePermission(role, 'inventory.manage');
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('GUDANG-UTAMA');
  const [deltaQty, setDeltaQty] = useState('1');
  const [mCode, setMCode] = useState('');
  const [mName, setMName] = useState('');
  const [mCategory, setMCategory] = useState('ATK');
  const [mUnit, setMUnit] = useState('pcs');
  const [mKind, setMKind] = useState<'consumable' | 'asset'>('consumable');
  const [mMinStock, setMMinStock] = useState('5');
  const [locCode, setLocCode] = useState('');
  const [locName, setLocName] = useState('');
  const [locKind, setLocKind] = useState<'warehouse' | 'room'>('warehouse');
  const [xferItem, setXferItem] = useState('');
  const [xferFrom, setXferFrom] = useState('GUDANG-UTAMA');
  const [xferTo, setXferTo] = useState('RUANG-KELAS');
  const [xferQty, setXferQty] = useState('1');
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

  const addItemMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/inventori/barang', {
        method: 'POST',
        body: JSON.stringify({
          code: mCode,
          name: mName,
          category: mCategory,
          unit: mUnit,
          kind: mKind,
          min_stock: Number(mMinStock) || 0,
        }),
      }),
    onSuccess: () => {
      setFeedback('Master barang & kode QR berhasil disimpan (F13).');
      setMCode('');
      setMName('');
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const addLocationMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/inventori/lokasi', {
        method: 'POST',
        body: JSON.stringify({ code: locCode, name: locName, kind: locKind }),
      }),
    onSuccess: () => {
      setFeedback('Master gudang/ruang berhasil disimpan (F13).');
      setLocCode('');
      setLocName('');
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiJson('/api/app/inventori/mutasi', {
        method: 'POST',
        body: JSON.stringify({
          item_id: xferItem,
          from_location_id: xferFrom,
          to_location_id: xferTo,
          qty: Number(xferQty) || 1,
        }),
      }),
    onSuccess: () => {
      setFeedback('Mutasi stok antarlokasi berhasil dicatat (F13).');
      setXferItem('');
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-[#D9E2E5] pb-4">
        <h1 className="text-2xl font-semibold text-[#172D36]">Inventori & Aset</h1>
        <p className="mt-1 text-sm text-[#475D68]">
          Kelola master barang/aset, gudang/ruang, peringatan stok minimum, mutasi antarlokasi, dan opname (F13).
        </p>
      </header>

      {feedback && (
        <div className="rounded-lg border border-[#D9E2E5] bg-white p-3 text-sm text-[#172D36]">
          {feedback}
        </div>
      )}

      {data && data.low_stock_alerts.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-1.5 text-sm">
          <h2 className="font-semibold text-amber-900">Peringatan Stok Menipis ({data.low_stock_alerts.length})</h2>
          {data.low_stock_alerts.map((a) => (
            <p key={a.item_code} className="text-xs text-amber-900">
              <strong>{a.item_name}</strong> ({a.item_code}): tersedia {a.total_on_hand} (batas min: {a.min_stock})
            </p>
          ))}
        </section>
      )}

      {canManage && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-[#172D36]">Master Barang / Aset (QR)</h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                type="text"
                placeholder="Kode (mis. ATK-A4)"
                value={mCode}
                onChange={(e) => setMCode(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
              <input
                type="text"
                placeholder="Nama barang"
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
              <input
                type="text"
                placeholder="Kategori"
                value={mCategory}
                onChange={(e) => setMCategory(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
              <input
                type="text"
                placeholder="Satuan"
                value={mUnit}
                onChange={(e) => setMUnit(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
              <select
                value={mKind}
                onChange={(e) => setMKind(e.target.value as 'consumable' | 'asset')}
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm"
              >
                <option value="consumable">Habis Pakai</option>
                <option value="asset">Aset Tetap</option>
              </select>
              <input
                type="number"
                min={0}
                placeholder="Min stok"
                value={mMinStock}
                onChange={(e) => setMMinStock(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={!mCode.trim() || !mName.trim() || addItemMutation.isPending}
              onClick={() => addItemMutation.mutate()}
              className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Simpan Master Barang
            </button>
          </section>

          <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-[#172D36]">Master Gudang / Ruang</h2>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <input
                type="text"
                placeholder="Kode"
                value={locCode}
                onChange={(e) => setLocCode(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
              <input
                type="text"
                placeholder="Nama lokasi"
                value={locName}
                onChange={(e) => setLocName(e.target.value)}
                className="min-h-10 rounded-lg border border-[#667D87] px-2.5 text-sm"
              />
              <select
                value={locKind}
                onChange={(e) => setLocKind(e.target.value as 'warehouse' | 'room')}
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm"
              >
                <option value="warehouse">Gudang</option>
                <option value="room">Ruang</option>
              </select>
            </div>
            <button
              type="button"
              disabled={!locCode.trim() || !locName.trim() || addLocationMutation.isPending}
              onClick={() => addLocationMutation.mutate()}
              className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
            >
              Simpan Lokasi
            </button>

            <div className="border-t border-[#D9E2E5] pt-3 space-y-2">
              <h3 className="text-xs font-semibold text-[#172D36]">Mutasi Stok Antarlokasi</h3>
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <input
                  type="text"
                  placeholder="Kode barang"
                  value={xferItem}
                  onChange={(e) => setXferItem(e.target.value)}
                  className="min-h-10 rounded border border-[#667D87] px-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Dari lokasi"
                  value={xferFrom}
                  onChange={(e) => setXferFrom(e.target.value)}
                  className="min-h-10 rounded border border-[#667D87] px-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Ke lokasi"
                  value={xferTo}
                  onChange={(e) => setXferTo(e.target.value)}
                  className="min-h-10 rounded border border-[#667D87] px-2 text-sm"
                />
                <input
                  type="number"
                  min={1}
                  value={xferQty}
                  onChange={(e) => setXferQty(e.target.value)}
                  className="min-h-10 rounded border border-[#667D87] px-2 text-sm"
                />
              </div>
              <button
                type="button"
                disabled={!xferItem.trim() || transferMutation.isPending}
                onClick={() => transferMutation.mutate()}
                className="min-h-10 rounded-lg border border-[#00645C] px-3.5 text-xs font-medium text-[#00645C] hover:bg-[#DCF5F0] disabled:opacity-50"
              >
                Pindahkan Stok
              </button>
            </div>
          </section>
        </div>
      )}

      {canManage && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#172D36]">Catat Opname / Penyesuaian Stok</h2>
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

      {data && data.items.length > 0 && (
        <section className="rounded-xl border border-[#D9E2E5] bg-white p-4 sm:p-5">
          <h2 className="text-base font-semibold text-[#172D36]">Katalog Master Barang & Kode QR</h2>
          <ul className="mt-3 divide-y divide-[#D9E2E5] text-xs">
            {data.items.map((it) => (
              <li key={it.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  <strong>{it.name}</strong> ({it.code}) • {it.category} • {it.kind} • min {it.minStock} {it.unit}
                </span>
                <span className="font-mono text-slate-600">QR: {it.qrCode}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

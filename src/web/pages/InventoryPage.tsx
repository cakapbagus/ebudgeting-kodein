import { hasRolePermission, type RoleCode } from '@shared/permissions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Building2,
  ClipboardCheck,
  History,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  UserCheck,
  Warehouse,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiJson } from '../lib/format';

type LocationKind = 'warehouse' | 'room' | 'staff_custody';

interface InventoryBalance {
  key: string;
  itemId: string;
  locationId: string;
  onHand: number;
  reserved: number;
}

interface InventoryMove {
  id: string;
  itemId: string;
  locationId: string;
  kind: 'purchase_in' | 'handover_out' | 'transfer_in' | 'transfer_out' | 'opname';
  deltaQty: number;
  reason?: string;
  actorId?: string;
  actorName?: string;
  createdAt?: string;
}

interface InventoryItem {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  kind: 'consumable' | 'asset';
  minStock: number;
  condition?: string;
  pic?: string;
  qrCode: string;
  archived?: boolean;
}

interface InventoryLocation {
  id: string;
  code: string;
  name: string;
  kind: LocationKind;
  pic?: string;
  notes?: string;
  archived?: boolean;
}

interface StaffOption {
  id: string;
  full_name: string;
  roles: string[];
}

interface InventoryData {
  balances: InventoryBalance[];
  moves: InventoryMove[];
  items: InventoryItem[];
  locations: InventoryLocation[];
  low_stock_alerts: Array<{
    item_code: string;
    item_name: string;
    unit?: string;
    category?: string;
    min_stock: number;
    total_on_hand: number;
  }>;
  staff_options?: StaffOption[];
}

const DEFAULT_CATEGORIES = [
  'ATK',
  'Kebersihan',
  'Elektronik',
  'Furnitur',
  'Konsumsi',
  'Sarana Kelas',
  'Umum',
];

const DEFAULT_UNITS = ['pcs', 'unit', 'rim', 'box', 'pack', 'set', 'botol', 'lembar'];

const LOCATION_KIND_LABELS: Record<LocationKind, string> = {
  warehouse: 'Gudang',
  room: 'Ruang',
  staff_custody: 'Dipegang Staf',
};

const MOVE_KIND_LABELS: Record<InventoryMove['kind'], string> = {
  purchase_in: 'Pembelian Masuk',
  handover_out: 'Serah Terima',
  transfer_in: 'Mutasi Masuk',
  transfer_out: 'Mutasi Keluar',
  opname: 'Opname / Penyesuaian',
};

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function InventoryPage({ role }: { role: RoleCode }) {
  const qc = useQueryClient();
  const canManage = hasRolePermission(role, 'inventory.manage');
  const canRequestGoods = hasRolePermission(role, 'request.goods.create');

  const [activeTab, setActiveTab] = useState<'items' | 'locations' | 'history'>('items');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters: Tab 1 (Stok & Barang)
  const [searchItem, setSearchItem] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterItemKind, setFilterItemKind] = useState<'all' | 'consumable' | 'asset'>('all');
  const [filterLocation, setFilterLocation] = useState('all');
  const [filterStatus, setFilterStatus] = useState<
    'active' | 'low' | 'near_min' | 'empty' | 'archived'
  >('active');

  // Filters: Tab 2 (Lokasi & Pemegang)
  const [searchLoc, setSearchLoc] = useState('');
  const [filterLocKind, setFilterLocKind] = useState<'all' | LocationKind>('all');
  const [showArchivedLocs, setShowArchivedLocs] = useState(false);
  const [expandedLocCode, setExpandedLocCode] = useState<string | null>(null);

  // Filters: Tab 3 (Riwayat)
  const [searchMove, setSearchMove] = useState('');
  const [filterMoveLoc, setFilterMoveLoc] = useState('all');
  const [filterMoveKind, setFilterMoveKind] = useState<'all' | InventoryMove['kind']>('all');

  // Modal: Add / Edit Item
  const [itemModal, setItemModal] = useState<{
    mode: 'create' | 'edit';
    item?: InventoryItem;
    prefillCode?: string;
  } | null>(null);
  const [fCode, setFCode] = useState('');
  const [fName, setFName] = useState('');
  const [fCategory, setFCategory] = useState('ATK');
  const [fUnit, setFUnit] = useState('pcs');
  const [fKind, setFKind] = useState<'consumable' | 'asset'>('consumable');
  const [fMinStock, setFMinStock] = useState('0');
  const [fCondition, setFCondition] = useState('Baik');
  const [fPic, setFPic] = useState('');
  const [fInitStock, setFInitStock] = useState('0');
  const [fInitLoc, setFInitLoc] = useState('');

  // Modal: Add / Edit Location
  const [locModal, setLocModal] = useState<{
    mode: 'create' | 'edit';
    location?: InventoryLocation;
  } | null>(null);
  const [lCode, setLCode] = useState('');
  const [lName, setLName] = useState('');
  const [lKind, setLKind] = useState<LocationKind>('warehouse');
  const [lPic, setLPic] = useState('');
  const [lNotes, setLNotes] = useState('');

  // Modal: Adjust Stock (Opname)
  const [adjustModal, setAdjustModal] = useState<{
    itemCode: string;
    itemName: string;
    unit: string;
    minStock: number;
  } | null>(null);
  const [adjLocation, setAdjLocation] = useState('');
  const [adjMode, setAdjMode] = useState<'set' | 'delta'>('set');
  const [adjQty, setAdjQty] = useState('0');
  const [adjReason, setAdjReason] = useState('');

  // Modal: Transfer Stock (Mutasi)
  const [transferModal, setTransferModal] = useState<{
    itemCode: string;
    itemName: string;
    unit: string;
  } | null>(null);
  const [xferFrom, setXferFrom] = useState('');
  const [xferTo, setXferTo] = useState('');
  const [xferQty, setXferQty] = useState('1');
  const [xferReason, setXferReason] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['inventory'],
    queryFn: () => apiJson<InventoryData>('/api/app/inventori'),
  });

  const items = data?.items ?? [];
  const locations = data?.locations ?? [];
  const balances = data?.balances ?? [];
  const moves = data?.moves ?? [];
  const lowStockAlerts = data?.low_stock_alerts ?? [];
  const staffOptions = data?.staff_options ?? [];

  const activeLocations = useMemo(
    () => locations.filter((l) => !l.archived).sort((a, b) => a.name.localeCompare(b.name)),
    [locations],
  );

  const locationMap = useMemo(() => {
    const map = new Map<string, InventoryLocation>();
    for (const loc of locations) {
      map.set(loc.code.toUpperCase(), loc);
      map.set(loc.id, loc);
    }
    return map;
  }, [locations]);

  const itemMap = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    for (const it of items) {
      map.set(it.code.toUpperCase(), it);
      map.set(it.id, it);
    }
    return map;
  }, [items]);

  const balancesByItem = useMemo(() => {
    const map = new Map<string, InventoryBalance[]>();
    for (const b of balances) {
      const key = b.itemId.toUpperCase();
      const arr = map.get(key) ?? [];
      arr.push(b);
      map.set(key, arr);
    }
    return map;
  }, [balances]);

  const balancesByLocation = useMemo(() => {
    const map = new Map<string, InventoryBalance[]>();
    for (const b of balances) {
      if (b.onHand <= 0) continue;
      const key = b.locationId.toUpperCase();
      const arr = map.get(key) ?? [];
      arr.push(b);
      map.set(key, arr);
    }
    return map;
  }, [balances]);

  const allCategories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const it of items) {
      if (it.category.trim()) set.add(it.category.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [items]);

  const usedCategories = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      if (it.category.trim()) set.add(it.category.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [items]);

  function getItemTotal(code: string): number {
    return (balancesByItem.get(code.toUpperCase()) ?? []).reduce((s, b) => s + b.onHand, 0);
  }

  function getBalanceAt(itemCode: string, locCode: string): number {
    const list = balancesByItem.get(itemCode.toUpperCase()) ?? [];
    const found = list.find((b) => b.locationId.toUpperCase() === locCode.toUpperCase());
    return found?.onHand ?? 0;
  }

  const orphanBalances = useMemo(() => {
    return balances.filter((b) => b.onHand > 0 && !itemMap.has(b.itemId.toUpperCase()));
  }, [balances, itemMap]);

  const kpi = useMemo(() => {
    const activeItems = items.filter((i) => !i.archived);
    const totalUnits = balances.reduce((sum, b) => sum + b.onHand, 0);
    return {
      activeItems: activeItems.length,
      activeLocations: activeLocations.length,
      lowStockCount: lowStockAlerts.length,
      totalUnits,
    };
  }, [items, activeLocations, lowStockAlerts, balances]);

  const filteredItems = useMemo(() => {
    const q = searchItem.trim().toLowerCase();
    return items
      .filter((it) => {
        const total = getItemTotal(it.code);
        if (filterStatus === 'archived') {
          if (!it.archived) return false;
        } else {
          if (it.archived) return false;
          if (filterStatus === 'low' && !(it.minStock > 0 && total < it.minStock)) return false;
          if (filterStatus === 'near_min' && !(it.minStock > 0 && total === it.minStock))
            return false;
          if (filterStatus === 'empty' && total !== 0) return false;
        }
        if (filterCategory !== 'all' && it.category !== filterCategory) return false;
        if (filterItemKind !== 'all' && it.kind !== filterItemKind) return false;
        if (filterLocation !== 'all') {
          const atLoc = getBalanceAt(it.code, filterLocation);
          if (atLoc <= 0) return false;
        }
        if (q) {
          const hay = `${it.code} ${it.name} ${it.category} ${it.pic ?? ''} ${it.qrCode}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aLow = a.minStock > 0 && getItemTotal(a.code) < a.minStock ? 0 : 1;
        const bLow = b.minStock > 0 && getItemTotal(b.code) < b.minStock ? 0 : 1;
        if (aLow !== bLow) return aLow - bLow;
        return a.name.localeCompare(b.name);
      });
  }, [
    items,
    balancesByItem,
    searchItem,
    filterCategory,
    filterItemKind,
    filterLocation,
    filterStatus,
  ]);

  const filteredLocations = useMemo(() => {
    const q = searchLoc.trim().toLowerCase();
    return locations
      .filter((loc) => {
        if (!showArchivedLocs && loc.archived) return false;
        if (filterLocKind !== 'all' && loc.kind !== filterLocKind) return false;
        if (q) {
          const hay = `${loc.code} ${loc.name} ${loc.pic ?? ''} ${loc.notes ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [locations, searchLoc, filterLocKind, showArchivedLocs]);

  const filteredMoves = useMemo(() => {
    const q = searchMove.trim().toLowerCase();
    return moves.filter((m) => {
      if (filterMoveLoc !== 'all' && m.locationId.toUpperCase() !== filterMoveLoc.toUpperCase()) {
        return false;
      }
      if (filterMoveKind !== 'all' && m.kind !== filterMoveKind) return false;
      if (q) {
        const it = itemMap.get(m.itemId.toUpperCase());
        const loc = locationMap.get(m.locationId.toUpperCase());
        const hay = `${m.itemId} ${it?.name ?? ''} ${m.locationId} ${loc?.name ?? ''} ${m.reason ?? ''} ${m.actorName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [moves, searchMove, filterMoveLoc, filterMoveKind, itemMap, locationMap]);

  function openCreateItemModal(prefillCode?: string) {
    setItemModal({ mode: 'create', prefillCode });
    setFCode(prefillCode ?? '');
    setFName('');
    setFCategory('ATK');
    setFUnit('pcs');
    setFKind('consumable');
    setFMinStock('0');
    setFCondition('Baik');
    setFPic('');
    setFInitStock('0');
    setFInitLoc(activeLocations[0]?.code ?? '');
  }

  function openEditItemModal(item: InventoryItem) {
    setItemModal({ mode: 'edit', item });
    setFCode(item.code);
    setFName(item.name);
    setFCategory(item.category);
    setFUnit(item.unit);
    setFKind(item.kind);
    setFMinStock(String(item.minStock));
    setFCondition(item.condition ?? 'Baik');
    setFPic(item.pic ?? '');
    setFInitStock('0');
    setFInitLoc('');
  }

  function openCreateLocModal(defaultKind: LocationKind = 'warehouse') {
    setLocModal({ mode: 'create' });
    setLCode('');
    setLName('');
    setLKind(defaultKind);
    setLPic('');
    setLNotes('');
  }

  function openEditLocModal(loc: InventoryLocation) {
    setLocModal({ mode: 'edit', location: loc });
    setLCode(loc.code);
    setLName(loc.name);
    setLKind(loc.kind);
    setLPic(loc.pic ?? '');
    setLNotes(loc.notes ?? '');
  }

  function openAdjustModal(item: InventoryItem, preferredLocCode?: string) {
    const itemBals = (balancesByItem.get(item.code.toUpperCase()) ?? []).filter((b) => b.onHand > 0);
    const defaultLoc =
      preferredLocCode ||
      itemBals[0]?.locationId ||
      activeLocations[0]?.code ||
      'GUDANG-UTAMA';
    const currentAtLoc = getBalanceAt(item.code, defaultLoc);
    setAdjustModal({
      itemCode: item.code,
      itemName: item.name,
      unit: item.unit,
      minStock: item.minStock,
    });
    setAdjLocation(defaultLoc);
    setAdjMode('set');
    setAdjQty(String(currentAtLoc));
    setAdjReason('');
  }

  function openTransferModal(item: InventoryItem, preferredFromLoc?: string) {
    const sources = (balancesByItem.get(item.code.toUpperCase()) ?? []).filter((b) => b.onHand > 0);
    const fromCode = preferredFromLoc || sources[0]?.locationId || '';
    const toCode =
      activeLocations.find((l) => l.code.toUpperCase() !== fromCode.toUpperCase())?.code ?? '';
    setTransferModal({
      itemCode: item.code,
      itemName: item.name,
      unit: item.unit,
    });
    setXferFrom(fromCode);
    setXferTo(toCode);
    setXferQty('1');
    setXferReason('');
  }

  const saveItemMutation = useMutation({
    mutationFn: async () => {
      if (!itemModal) return;
      if (itemModal.mode === 'create') {
        return apiJson<{ low_stock_notified?: number }>('/api/app/inventori/barang', {
          method: 'POST',
          body: JSON.stringify({
            code: fCode.trim(),
            name: fName.trim(),
            category: fCategory.trim() || 'Umum',
            unit: fUnit.trim() || 'unit',
            kind: fKind,
            min_stock: Math.max(0, Math.trunc(Number(fMinStock) || 0)),
            condition: fKind === 'asset' ? fCondition.trim() || undefined : undefined,
            pic: fKind === 'asset' ? fPic.trim() || undefined : undefined,
            initial_stock: Math.max(0, Math.trunc(Number(fInitStock) || 0)),
            initial_location_id: fInitLoc || undefined,
          }),
        });
      }
      return apiJson<{ low_stock_notified?: number }>(
        `/api/app/inventori/barang/${encodeURIComponent(itemModal.item!.code)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: fName.trim(),
            category: fCategory.trim() || 'Umum',
            unit: fUnit.trim() || 'unit',
            kind: fKind,
            min_stock: Math.max(0, Math.trunc(Number(fMinStock) || 0)),
            condition: fKind === 'asset' ? fCondition.trim() : '',
            pic: fKind === 'asset' ? fPic.trim() : '',
          }),
        },
      );
    },
    onSuccess: (res) => {
      const notifNote =
        res?.low_stock_notified && res.low_stock_notified > 0
          ? ' Notifikasi stok menipis dikirim ke Sarpras & Kepsek.'
          : '';
      setFeedback({
        kind: 'success',
        text: `Master barang berhasil disimpan.${notifNote}`,
      });
      setItemModal(null);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: (err as Error).message }),
  });

  const toggleArchiveItemMutation = useMutation({
    mutationFn: (payload: { code: string; archived: boolean }) =>
      apiJson(`/api/app/inventori/barang/${encodeURIComponent(payload.code)}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: payload.archived }),
      }),
    onSuccess: (_res, vars) => {
      setFeedback({
        kind: 'success',
        text: vars.archived ? 'Barang berhasil diarsipkan.' : 'Barang berhasil diaktifkan kembali.',
      });
      setItemModal(null);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: (err as Error).message }),
  });

  const saveLocMutation = useMutation({
    mutationFn: async () => {
      if (!locModal) return;
      if (locModal.mode === 'create') {
        return apiJson('/api/app/inventori/lokasi', {
          method: 'POST',
          body: JSON.stringify({
            code: lCode.trim(),
            name: lName.trim(),
            kind: lKind,
            pic: lPic.trim() || undefined,
            notes: lNotes.trim() || undefined,
          }),
        });
      }
      return apiJson(
        `/api/app/inventori/lokasi/${encodeURIComponent(locModal.location!.code)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: lName.trim(),
            kind: lKind,
            pic: lPic.trim(),
            notes: lNotes.trim(),
          }),
        },
      );
    },
    onSuccess: () => {
      setFeedback({ kind: 'success', text: 'Master lokasi berhasil disimpan.' });
      setLocModal(null);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: (err as Error).message }),
  });

  const toggleArchiveLocMutation = useMutation({
    mutationFn: (payload: { code: string; archived: boolean }) =>
      apiJson(`/api/app/inventori/lokasi/${encodeURIComponent(payload.code)}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: payload.archived }),
      }),
    onSuccess: (_res, vars) => {
      setFeedback({
        kind: 'success',
        text: vars.archived ? 'Lokasi berhasil diarsipkan.' : 'Lokasi berhasil diaktifkan kembali.',
      });
      setLocModal(null);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: (err as Error).message }),
  });

  const adjustMutation = useMutation({
    mutationFn: () => {
      if (!adjustModal) throw new Error('Barang belum dipilih.');
      return apiJson<{ low_stock_notified?: number }>('/api/app/inventori/opname', {
        method: 'POST',
        body: JSON.stringify({
          item_id: adjustModal.itemCode,
          location_id: adjLocation,
          mode: adjMode,
          target_qty: adjMode === 'set' ? Math.max(0, Math.trunc(Number(adjQty) || 0)) : undefined,
          delta_qty: adjMode === 'delta' ? Math.trunc(Number(adjQty) || 0) : undefined,
          reason: adjReason.trim(),
        }),
      });
    },
    onSuccess: (res) => {
      const notifNote =
        res?.low_stock_notified && res.low_stock_notified > 0
          ? ' Notifikasi stok menipis dikirim ke Sarpras & Kepsek.'
          : '';
      setFeedback({
        kind: 'success',
        text: `Penyesuaian stok berhasil dicatat.${notifNote}`,
      });
      setAdjustModal(null);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: (err as Error).message }),
  });

  const transferMutation = useMutation({
    mutationFn: () => {
      if (!transferModal) throw new Error('Barang belum dipilih.');
      return apiJson('/api/app/inventori/mutasi', {
        method: 'POST',
        body: JSON.stringify({
          item_id: transferModal.itemCode,
          from_location_id: xferFrom,
          to_location_id: xferTo,
          qty: Math.max(1, Math.trunc(Number(xferQty) || 1)),
          reason: xferReason.trim() || undefined,
        }),
      });
    },
    onSuccess: () => {
      setFeedback({ kind: 'success', text: 'Mutasi stok antarlokasi berhasil dicatat.' });
      setTransferModal(null);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => setFeedback({ kind: 'error', text: (err as Error).message }),
  });

  const adjustPreview = useMemo(() => {
    if (!adjustModal || !adjLocation) return null;
    const currentAtLoc = getBalanceAt(adjustModal.itemCode, adjLocation);
    const currentTotal = getItemTotal(adjustModal.itemCode);
    const rawNum = Number(adjQty);
    const safeNum = Number.isFinite(rawNum) ? Math.trunc(rawNum) : 0;
    const nextAtLoc =
      adjMode === 'set' ? Math.max(0, safeNum) : Math.max(0, currentAtLoc + safeNum);
    const delta = nextAtLoc - currentAtLoc;
    const nextTotal = currentTotal + delta;
    const willBeLow = adjustModal.minStock > 0 && nextTotal < adjustModal.minStock;
    return { currentAtLoc, nextAtLoc, delta, currentTotal, nextTotal, willBeLow };
  }, [adjustModal, adjLocation, adjMode, adjQty, balancesByItem]);

  const transferSources = useMemo(() => {
    if (!transferModal) return [];
    return (balancesByItem.get(transferModal.itemCode.toUpperCase()) ?? []).filter(
      (b) => b.onHand > 0,
    );
  }, [transferModal, balancesByItem]);

  const maxTransferQty = useMemo(() => {
    const src = transferSources.find((s) => s.locationId.toUpperCase() === xferFrom.toUpperCase());
    return src?.onHand ?? 0;
  }, [transferSources, xferFrom]);

  function renderLocationIcon(kind: LocationKind) {
    if (kind === 'warehouse') return <Warehouse className="h-4 w-4 text-[#00645C]" />;
    if (kind === 'staff_custody') return <UserCheck className="h-4 w-4 text-indigo-700" />;
    return <Building2 className="h-4 w-4 text-sky-700" />;
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#D9E2E5] pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#172D36]">Inventori & Aset</h1>
          <p className="mt-1 text-sm text-[#475D68]">
            Pantau stok barang, lokasi penyimpanan (gudang, ruang, & aset dipegang staf), penyesuaian stok, dan riwayat pergerakan.
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openCreateLocModal('warehouse')}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#00645C] bg-white px-3.5 text-sm font-medium text-[#00645C] hover:bg-[#DCF5F0]"
            >
              <Plus className="h-4 w-4" />
              Tambah Lokasi
            </button>
            <button
              type="button"
              onClick={() => openCreateItemModal()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47]"
            >
              <Plus className="h-4 w-4" />
              Tambah Barang
            </button>
          </div>
        )}
      </header>

      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
            feedback.kind === 'error'
              ? 'border-red-300 bg-red-50 text-[#96252A]'
              : 'border-teal-300 bg-[#DCF5F0] text-[#004D47]'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded p-1 hover:bg-black/5"
            aria-label="Tutup pesan"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-3.5">
          <p className="text-xs text-[#475D68]">Barang Aktif</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[#172D36]">{kpi.activeItems}</p>
        </div>
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-3.5">
          <p className="text-xs text-[#475D68]">Lokasi & Pemegang</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[#172D36]">
            {kpi.activeLocations}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setActiveTab('items');
            setFilterStatus(kpi.lowStockCount > 0 ? 'low' : 'active');
          }}
          className={`rounded-xl border p-3.5 text-left transition ${
            kpi.lowStockCount > 0
              ? 'border-amber-300 bg-amber-50 hover:bg-amber-100/70'
              : 'border-[#D9E2E5] bg-white hover:bg-[#F4F7F8]'
          }`}
        >
          <p className="text-xs text-[#475D68]">Stok Menipis (&lt; min)</p>
          <p
            className={`mt-1 text-xl font-semibold tabular-nums ${
              kpi.lowStockCount > 0 ? 'text-amber-800' : 'text-[#172D36]'
            }`}
          >
            {kpi.lowStockCount}
          </p>
        </button>
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-3.5">
          <p className="text-xs text-[#475D68]">Total Unit Tersimpan</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-[#172D36]">{kpi.totalUnits}</p>
        </div>
      </div>

      {lowStockAlerts.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <h2 className="text-sm font-semibold">
                {lowStockAlerts.length} Barang di Bawah Stok Minimum
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTab('items');
                setFilterStatus('low');
              }}
              className="text-xs font-medium text-amber-900 underline hover:text-amber-700"
            >
              Filter stok menipis
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {lowStockAlerts.slice(0, 6).map((a) => (
              <div
                key={a.item_code}
                className="flex items-center gap-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs text-[#172D36]"
              >
                <span>
                  <strong>{a.item_name}</strong> ({a.item_code}):{' '}
                  <span className="font-semibold text-[#96252A]">
                    {a.total_on_hand} {a.unit ?? ''}
                  </span>{' '}
                  / min {a.min_stock}
                </span>
                {canRequestGoods && (
                  <Link
                    to={`/pengajuan?prefill_item=${encodeURIComponent(a.item_code)}`}
                    className="inline-flex items-center gap-1 rounded bg-[#00645C] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#004D47]"
                  >
                    <ShoppingCart className="h-3 w-3" />
                    Ajukan
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex gap-1 overflow-x-auto border-b border-[#D9E2E5]">
        <button
          type="button"
          onClick={() => setActiveTab('items')}
          className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium transition ${
            activeTab === 'items'
              ? 'border-[#00645C] text-[#00645C]'
              : 'border-transparent text-[#475D68] hover:text-[#172D36]'
          }`}
        >
          <Package className="h-4 w-4" />
          Stok & Barang
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('locations')}
          className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium transition ${
            activeTab === 'locations'
              ? 'border-[#00645C] text-[#00645C]'
              : 'border-transparent text-[#475D68] hover:text-[#172D36]'
          }`}
        >
          <Warehouse className="h-4 w-4" />
          Lokasi & Pemegang
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium transition ${
            activeTab === 'history'
              ? 'border-[#00645C] text-[#00645C]'
              : 'border-transparent text-[#475D68] hover:text-[#172D36]'
          }`}
        >
          <History className="h-4 w-4" />
          Riwayat Pergerakan
        </button>
      </div>

      {isLoading && (
        <div className="rounded-xl border border-[#D9E2E5] bg-white p-6 text-sm text-[#475D68]">
          Memuat data inventori...
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-[#96252A]">
          {(error as Error).message}
        </div>
      )}

      {!isLoading && !error && activeTab === 'items' && (
        <section className="space-y-4">
          <div className="rounded-xl border border-[#D9E2E5] bg-white p-3.5 space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <div className="relative lg:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667D87]" />
                <input
                  type="search"
                  value={searchItem}
                  onChange={(e) => setSearchItem(e.target.value)}
                  placeholder="Cari nama barang, kode, kategori, atau PIC..."
                  className="min-h-10 w-full rounded-lg border border-[#667D87] pl-9 pr-3 text-sm text-[#172D36]"
                />
              </div>
              <select
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                aria-label="Filter kategori"
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
              >
                <option value="all">Semua Kategori</option>
                {usedCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <select
                value={filterLocation}
                onChange={(e) => setFilterLocation(e.target.value)}
                aria-label="Filter lokasi"
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
              >
                <option value="all">Semua Lokasi</option>
                {activeLocations.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.name} ({LOCATION_KIND_LABELS[loc.kind]})
                  </option>
                ))}
              </select>
              <select
                value={filterItemKind}
                onChange={(e) =>
                  setFilterItemKind(e.target.value as 'all' | 'consumable' | 'asset')
                }
                aria-label="Filter jenis barang"
                className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
              >
                <option value="all">Semua Jenis</option>
                <option value="consumable">Habis Pakai</option>
                <option value="asset">Aset Tetap</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['active', 'Semua Aktif'],
                    ['low', 'Stok Menipis'],
                    ['near_min', 'Pas Minimum'],
                    ['empty', 'Stok Kosong (0)'],
                    ['archived', 'Arsip'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setFilterStatus(val)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      filterStatus === val
                        ? 'bg-[#00645C] text-white'
                        : 'bg-[#F4F7F8] text-[#475D68] hover:bg-[#D9E2E5]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-[#475D68]">
                Menampilkan <strong>{filteredItems.length}</strong> barang
              </span>
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D9E2E5] bg-white p-8 text-center space-y-2">
              <p className="text-sm font-medium text-[#172D36]">
                Tidak ada barang yang cocok dengan filter saat ini.
              </p>
              <p className="text-xs text-[#475D68]">
                Coba ubah kata kunci pencarian/filter atau tambahkan master barang baru.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredItems.map((it) => {
                const total = getItemTotal(it.code);
                const itemBals = (balancesByItem.get(it.code.toUpperCase()) ?? []).filter(
                  (b) => b.onHand > 0,
                );
                const isLow = !it.archived && it.minStock > 0 && total < it.minStock;
                const isAtMin = !it.archived && it.minStock > 0 && total === it.minStock;
                return (
                  <article
                    key={it.id}
                    className={`rounded-xl border bg-white p-4 transition ${
                      isLow ? 'border-amber-300 bg-amber-50/30' : 'border-[#D9E2E5]'
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-[#172D36]">{it.name}</h3>
                          <span className="rounded bg-[#F4F7F8] px-2 py-0.5 font-mono text-xs text-[#475D68]">
                            {it.code}
                          </span>
                          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-[#00645C]">
                            {it.category}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                            {it.kind === 'asset' ? 'Aset Tetap' : 'Habis Pakai'}
                          </span>
                          {it.archived && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
                              Diarsipkan
                            </span>
                          )}
                          {isLow && (
                            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-[#96252A]">
                              Stok Menipis
                            </span>
                          )}
                          {isAtMin && (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-900">
                              Pas Minimum
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#475D68]">
                          {itemBals.length === 0 ? (
                            <span className="italic text-slate-400">Belum ada stok di lokasi mana pun</span>
                          ) : (
                            itemBals.map((b) => {
                              const loc = locationMap.get(b.locationId.toUpperCase());
                              return (
                                <span
                                  key={b.key}
                                  className="inline-flex items-center gap-1 rounded-md border border-[#D9E2E5] bg-[#F4F7F8] px-2 py-0.5 text-xs text-[#172D36]"
                                >
                                  {loc ? loc.name : b.locationId}:{' '}
                                  <strong className="tabular-nums">{b.onHand}</strong>
                                </span>
                              );
                            })
                          )}
                        </div>

                        {it.kind === 'asset' && (it.condition || it.pic) && (
                          <p className="text-xs text-[#475D68]">
                            {it.condition && <span>Kondisi: <strong>{it.condition}</strong></span>}
                            {it.condition && it.pic && ' • '}
                            {it.pic && <span>PIC: <strong>{it.pic}</strong></span>}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col items-start gap-2 sm:items-end shrink-0">
                        <div className="flex items-baseline gap-1.5">
                          <span
                            className={`text-2xl font-bold tabular-nums ${
                              isLow ? 'text-[#96252A]' : 'text-[#172D36]'
                            }`}
                          >
                            {total}
                          </span>
                          <span className="text-xs text-[#475D68]">{it.unit}</span>
                          <span className="ml-2 text-xs text-[#667D87]">
                            {it.minStock > 0 ? `(min: ${it.minStock})` : '(tanpa batas min)'}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {canManage && !it.archived && (
                            <>
                              <button
                                type="button"
                                onClick={() => openAdjustModal(it)}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#00645C] px-3 text-xs font-medium text-white hover:bg-[#004D47]"
                              >
                                <ClipboardCheck className="h-3.5 w-3.5" />
                                Sesuaikan Stok
                              </button>
                              <button
                                type="button"
                                disabled={total <= 0 || activeLocations.length < 2}
                                onClick={() => openTransferModal(it)}
                                title={
                                  total <= 0
                                    ? 'Belum ada stok untuk dimutasi'
                                    : activeLocations.length < 2
                                      ? 'Tambahkan minimal 2 lokasi aktif untuk mutasi'
                                      : 'Pindahkan stok ke lokasi lain'
                                }
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#00645C] bg-white px-3 text-xs font-medium text-[#00645C] hover:bg-[#DCF5F0] disabled:opacity-40"
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                Mutasi
                              </button>
                            </>
                          )}
                          {isLow && canRequestGoods && (
                            <Link
                              to={`/pengajuan?prefill_item=${encodeURIComponent(it.code)}`}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 text-xs font-medium text-amber-900 hover:bg-amber-100"
                            >
                              <ShoppingCart className="h-3.5 w-3.5" />
                              Ajukan Pembelian
                            </Link>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEditItemModal(it)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#D9E2E5] bg-white px-2.5 text-xs font-medium text-[#475D68] hover:bg-[#F4F7F8]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {orphanBalances.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <h3 className="text-xs font-semibold text-[#172D36]">
                Saldo Stok Belum Terdaftar di Master Barang ({orphanBalances.length})
              </h3>
              <ul className="divide-y divide-slate-200 text-xs">
                {orphanBalances.map((b) => (
                  <li key={b.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <strong>{b.itemId}</strong> • Lokasi: {b.locationId} • Tersedia:{' '}
                      <strong className="tabular-nums">{b.onHand}</strong>
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openCreateItemModal(b.itemId)}
                        className="rounded border border-[#00645C] px-2.5 py-1 text-xs font-medium text-[#00645C] hover:bg-[#DCF5F0]"
                      >
                        Daftarkan ke Master
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {!isLoading && !error && activeTab === 'locations' && (
        <section className="space-y-4">
          <div className="rounded-xl border border-[#D9E2E5] bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667D87]" />
                <input
                  type="search"
                  value={searchLoc}
                  onChange={(e) => setSearchLoc(e.target.value)}
                  placeholder="Cari nama lokasi, kode, atau nama staf pemegang..."
                  className="min-h-10 w-full rounded-lg border border-[#667D87] pl-9 pr-3 text-sm text-[#172D36]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['all', 'Semua'],
                    ['warehouse', 'Gudang'],
                    ['room', 'Ruang'],
                    ['staff_custody', 'Dipegang Staf'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setFilterLocKind(val)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      filterLocKind === val
                        ? 'bg-[#00645C] text-white'
                        : 'bg-[#F4F7F8] text-[#475D68] hover:bg-[#D9E2E5]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#475D68]">
              <input
                type="checkbox"
                checked={showArchivedLocs}
                onChange={(e) => setShowArchivedLocs(e.target.checked)}
              />
              Tampilkan arsip
            </label>
          </div>

          {filteredLocations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D9E2E5] bg-white p-8 text-center space-y-2">
              <p className="text-sm font-medium text-[#172D36]">Belum ada lokasi yang sesuai.</p>
              {canManage && (
                <button
                  type="button"
                  onClick={() => openCreateLocModal('warehouse')}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#00645C] px-3.5 text-xs font-medium text-white hover:bg-[#004D47]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Lokasi Pertama
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {filteredLocations.map((loc) => {
                const stored = balancesByLocation.get(loc.code.toUpperCase()) ?? [];
                const totalUnits = stored.reduce((s, b) => s + b.onHand, 0);
                const isExpanded = expandedLocCode === loc.code;
                return (
                  <article
                    key={loc.id}
                    className={`rounded-xl border bg-white p-4 space-y-3 ${
                      loc.archived ? 'border-slate-200 opacity-75' : 'border-[#D9E2E5]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedLocCode(isExpanded ? null : loc.code)}
                        className="text-left space-y-1 flex-1"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {renderLocationIcon(loc.kind)}
                          <h3 className="text-base font-semibold text-[#172D36]">{loc.name}</h3>
                          <span className="rounded bg-[#F4F7F8] px-2 py-0.5 font-mono text-xs text-[#475D68]">
                            {loc.code}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              loc.kind === 'staff_custody'
                                ? 'bg-indigo-50 text-indigo-800'
                                : loc.kind === 'room'
                                  ? 'bg-sky-50 text-sky-800'
                                  : 'bg-teal-50 text-[#00645C]'
                            }`}
                          >
                            {LOCATION_KIND_LABELS[loc.kind]}
                          </span>
                          {loc.archived && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] text-slate-700">
                              Arsip
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#475D68]">
                          {loc.pic && (
                            <span>
                              {loc.kind === 'staff_custody' ? 'Pemegang' : 'PIC'}:{' '}
                              <strong>{loc.pic}</strong>
                            </span>
                          )}
                          {loc.pic && loc.notes && ' • '}
                          {loc.notes && <span>{loc.notes}</span>}
                        </p>
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => openEditLocModal(loc)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#D9E2E5] px-2.5 text-xs text-[#475D68] hover:bg-[#F4F7F8]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-[#D9E2E5] pt-2.5 text-xs">
                      <span className="text-[#475D68]">
                        <strong className="tabular-nums text-[#172D36]">{stored.length}</strong> jenis
                        barang •{' '}
                        <strong className="tabular-nums text-[#172D36]">{totalUnits}</strong> total
                        unit
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpandedLocCode(isExpanded ? null : loc.code)}
                        className="font-medium text-[#00645C] hover:underline"
                      >
                        {isExpanded ? 'Tutup rincian ▲' : 'Lihat isi lokasi ▼'}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="rounded-lg bg-[#F4F7F8] p-3 space-y-2">
                        {stored.length === 0 ? (
                          <p className="text-xs text-[#475D68]">
                            Tidak ada barang tersimpan di lokasi ini.
                          </p>
                        ) : (
                          <ul className="divide-y divide-[#D9E2E5] text-xs">
                            {stored.map((b) => {
                              const it = itemMap.get(b.itemId.toUpperCase());
                              return (
                                <li
                                  key={b.key}
                                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                                >
                                  <div>
                                    <span className="font-semibold text-[#172D36]">
                                      {it ? it.name : b.itemId}
                                    </span>{' '}
                                    <span className="text-[#667D87]">({b.itemId})</span>
                                    <span className="ml-2 font-semibold tabular-nums text-[#00645C]">
                                      {b.onHand} {it?.unit ?? 'unit'}
                                    </span>
                                  </div>
                                  {canManage && it && !it.archived && !loc.archived && (
                                    <div className="flex gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openAdjustModal(it, loc.code)}
                                        className="rounded border border-[#00645C] bg-white px-2 py-1 text-[11px] font-medium text-[#00645C] hover:bg-[#DCF5F0]"
                                      >
                                        Sesuaikan
                                      </button>
                                      <button
                                        type="button"
                                        disabled={activeLocations.length < 2}
                                        onClick={() => openTransferModal(it, loc.code)}
                                        className="rounded border border-[#667D87] bg-white px-2 py-1 text-[11px] font-medium text-[#172D36] hover:bg-slate-100 disabled:opacity-40"
                                      >
                                        Mutasi Keluar
                                      </button>
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {!isLoading && !error && activeTab === 'history' && (
        <section className="space-y-4">
          <div className="rounded-xl border border-[#D9E2E5] bg-white p-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667D87]" />
              <input
                type="search"
                value={searchMove}
                onChange={(e) => setSearchMove(e.target.value)}
                placeholder="Cari barang, alasan, atau pelaku..."
                className="min-h-10 w-full rounded-lg border border-[#667D87] pl-9 pr-3 text-sm text-[#172D36]"
              />
            </div>
            <select
              value={filterMoveLoc}
              onChange={(e) => setFilterMoveLoc(e.target.value)}
              className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
            >
              <option value="all">Semua Lokasi</option>
              {locations.map((loc) => (
                <option key={loc.code} value={loc.code}>
                  {loc.name} ({loc.code})
                </option>
              ))}
            </select>
            <select
              value={filterMoveKind}
              onChange={(e) =>
                setFilterMoveKind(e.target.value as 'all' | InventoryMove['kind'])
              }
              className="min-h-10 rounded-lg border border-[#667D87] bg-white px-2.5 text-sm text-[#172D36]"
            >
              <option value="all">Semua Jenis Pergerakan</option>
              <option value="opname">Opname / Penyesuaian</option>
              <option value="purchase_in">Pembelian Masuk</option>
              <option value="handover_out">Serah Terima</option>
              <option value="transfer_in">Mutasi Masuk</option>
              <option value="transfer_out">Mutasi Keluar</option>
            </select>
          </div>

          <div className="rounded-xl border border-[#D9E2E5] bg-white overflow-hidden">
            {filteredMoves.length === 0 ? (
              <p className="p-6 text-center text-sm text-[#475D68]">
                Belum ada riwayat pergerakan stok yang cocok.
              </p>
            ) : (
              <ul className="divide-y divide-[#D9E2E5]">
                {filteredMoves.map((m) => {
                  const it = itemMap.get(m.itemId.toUpperCase());
                  const loc = locationMap.get(m.locationId.toUpperCase());
                  const isPositive = m.deltaQty > 0;
                  return (
                    <li
                      key={m.id}
                      className="flex flex-col gap-1.5 p-3.5 text-sm sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#172D36]">
                            {it ? it.name : m.itemId}
                          </span>
                          <span className="rounded bg-[#F4F7F8] px-1.5 py-0.5 font-mono text-[11px] text-[#475D68]">
                            {m.itemId}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            {MOVE_KIND_LABELS[m.kind] ?? m.kind}
                          </span>
                        </div>
                        <p className="text-xs text-[#475D68]">
                          Lokasi: <strong>{loc ? loc.name : m.locationId}</strong>
                          {m.reason && <> • Alasan: {m.reason}</>}
                          {m.actorName && <> • Oleh: {m.actorName}</>}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end shrink-0">
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            isPositive
                              ? 'text-[#00645C]'
                              : m.deltaQty < 0
                                ? 'text-[#96252A]'
                                : 'text-[#475D68]'
                          }`}
                        >
                          {isPositive ? `+${m.deltaQty}` : m.deltaQty} {it?.unit ?? ''}
                        </span>
                        <span className="text-[11px] text-[#667D87]">
                          {formatDateTime(m.createdAt)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}

      {itemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#D9E2E5] pb-3">
              <h2 className="text-base font-semibold text-[#172D36]">
                {itemModal.mode === 'create' ? 'Tambah Master Barang / Aset' : 'Edit Master Barang'}
              </h2>
              <button
                type="button"
                onClick={() => setItemModal(null)}
                className="rounded p-1 text-[#475D68] hover:bg-[#F4F7F8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <label className="font-medium text-[#475D68]">
                Kode Barang *
                <input
                  type="text"
                  disabled={itemModal.mode === 'edit'}
                  value={fCode}
                  onChange={(e) => setFCode(e.target.value)}
                  placeholder="Contoh: ATK-A4"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36] disabled:bg-slate-100"
                />
              </label>
              <label className="font-medium text-[#475D68]">
                Nama Barang *
                <input
                  type="text"
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  placeholder="Contoh: Kertas A4 80gsm"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>
              <label className="font-medium text-[#475D68]">
                Kategori
                <input
                  type="text"
                  list="inv-category-list"
                  value={fCategory}
                  onChange={(e) => setFCategory(e.target.value)}
                  placeholder="Pilih atau ketik kategori"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
                <datalist id="inv-category-list">
                  {allCategories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <label className="font-medium text-[#475D68]">
                Satuan
                <input
                  type="text"
                  list="inv-unit-list"
                  value={fUnit}
                  onChange={(e) => setFUnit(e.target.value)}
                  placeholder="pcs / rim / unit"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
                <datalist id="inv-unit-list">
                  {DEFAULT_UNITS.map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </label>
              <label className="font-medium text-[#475D68]">
                Jenis Barang
                <select
                  value={fKind}
                  onChange={(e) => setFKind(e.target.value as 'consumable' | 'asset')}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                >
                  <option value="consumable">Habis Pakai</option>
                  <option value="asset">Aset Tetap</option>
                </select>
              </label>
              <label className="font-medium text-[#475D68]">
                Stok Minimum
                <input
                  type="number"
                  min={0}
                  value={fMinStock}
                  onChange={(e) => setFMinStock(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
                <span className="mt-0.5 block text-[11px] font-normal text-[#667D87]">
                  0 = tidak ada batas minimum (tanpa notifikasi).
                </span>
              </label>

              {fKind === 'asset' && (
                <>
                  <label className="font-medium text-[#475D68]">
                    Kondisi Aset
                    <select
                      value={fCondition}
                      onChange={(e) => setFCondition(e.target.value)}
                      className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                    >
                      <option value="Baik">Baik</option>
                      <option value="Perlu Perawatan">Perlu Perawatan</option>
                      <option value="Rusak Ringan">Rusak Ringan</option>
                      <option value="Rusak Berat">Rusak Berat</option>
                    </select>
                  </label>
                  <label className="font-medium text-[#475D68]">
                    Penanggung Jawab (PIC)
                    <input
                      type="text"
                      list="inv-staff-list"
                      value={fPic}
                      onChange={(e) => setFPic(e.target.value)}
                      placeholder="Nama staf penanggung jawab"
                      className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                    />
                  </label>
                </>
              )}
            </div>

            {itemModal.mode === 'create' && (
              <div className="rounded-lg border border-[#D9E2E5] bg-[#F4F7F8] p-3 space-y-2 text-xs">
                <p className="font-semibold text-[#172D36]">Stok Awal (Opsional)</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="text-[#475D68]">
                    Jumlah Stok Awal
                    <input
                      type="number"
                      min={0}
                      value={fInitStock}
                      onChange={(e) => setFInitStock(e.target.value)}
                      className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                    />
                  </label>
                  <label className="text-[#475D68]">
                    Simpan di Lokasi
                    <select
                      value={fInitLoc}
                      onChange={(e) => setFInitLoc(e.target.value)}
                      className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                    >
                      <option value="">— Pilih lokasi —</option>
                      {activeLocations.map((loc) => (
                        <option key={loc.code} value={loc.code}>
                          {loc.name} ({LOCATION_KIND_LABELS[loc.kind]})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D9E2E5] pt-3">
              {itemModal.mode === 'edit' && itemModal.item ? (
                <button
                  type="button"
                  disabled={toggleArchiveItemMutation.isPending}
                  onClick={() =>
                    toggleArchiveItemMutation.mutate({
                      code: itemModal.item!.code,
                      archived: !itemModal.item!.archived,
                    })
                  }
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#96252A] px-3 text-xs font-medium text-[#96252A] hover:bg-red-50"
                >
                  {itemModal.item.archived ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Aktifkan Kembali
                    </>
                  ) : (
                    <>
                      <Archive className="h-3.5 w-3.5" />
                      Arsipkan Barang
                    </>
                  )}
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setItemModal(null)}
                  className="min-h-10 rounded-lg border border-[#D9E2E5] px-4 text-sm text-[#475D68] hover:bg-[#F4F7F8]"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!fCode.trim() || !fName.trim() || saveItemMutation.isPending}
                  onClick={() => saveItemMutation.mutate()}
                  className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                >
                  {saveItemMutation.isPending ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {locModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#D9E2E5] pb-3">
              <h2 className="text-base font-semibold text-[#172D36]">
                {locModal.mode === 'create' ? 'Tambah Master Lokasi / Pemegang' : 'Edit Lokasi'}
              </h2>
              <button
                type="button"
                onClick={() => setLocModal(null)}
                className="rounded p-1 text-[#475D68] hover:bg-[#F4F7F8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block font-medium text-[#475D68]">
                Jenis Lokasi *
                <select
                  value={lKind}
                  onChange={(e) => setLKind(e.target.value as LocationKind)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                >
                  <option value="warehouse">Gudang</option>
                  <option value="room">Ruang (Kelas / Lab / Kantor)</option>
                  <option value="staff_custody">Dipegang Staf (Aset Dibawa Staf)</option>
                </select>
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="font-medium text-[#475D68]">
                  Kode Lokasi *
                  <input
                    type="text"
                    disabled={locModal.mode === 'edit'}
                    value={lCode}
                    onChange={(e) => setLCode(e.target.value)}
                    placeholder={
                      lKind === 'staff_custody'
                        ? 'Contoh: STAF-BUDI'
                        : lKind === 'room'
                          ? 'Contoh: RUANG-TU'
                          : 'Contoh: GUDANG-UTAMA'
                    }
                    className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36] disabled:bg-slate-100"
                  />
                </label>
                <label className="font-medium text-[#475D68]">
                  Nama Lokasi *
                  <input
                    type="text"
                    value={lName}
                    onChange={(e) => setLName(e.target.value)}
                    placeholder={
                      lKind === 'staff_custody'
                        ? 'Contoh: Aset Dipegang Budi (Finance)'
                        : lKind === 'room'
                          ? 'Contoh: Ruang Tata Usaha'
                          : 'Contoh: Gudang Utama Sekolah'
                    }
                    className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                  />
                </label>
              </div>

              <label className="block font-medium text-[#475D68]">
                {lKind === 'staff_custody' ? 'Nama Staf Pemegang *' : 'Penanggung Jawab / PIC (Opsional)'}
                <input
                  type="text"
                  list="inv-staff-list"
                  value={lPic}
                  onChange={(e) => setLPic(e.target.value)}
                  placeholder="Pilih dari daftar staf atau ketik nama"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>

              <label className="block font-medium text-[#475D68]">
                Keterangan (Opsional)
                <input
                  type="text"
                  value={lNotes}
                  onChange={(e) => setLNotes(e.target.value)}
                  placeholder="Mis. Gedung A lantai 2, atau catatan serah terima aset"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D9E2E5] pt-3">
              {locModal.mode === 'edit' && locModal.location ? (
                <button
                  type="button"
                  disabled={toggleArchiveLocMutation.isPending}
                  onClick={() =>
                    toggleArchiveLocMutation.mutate({
                      code: locModal.location!.code,
                      archived: !locModal.location!.archived,
                    })
                  }
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#96252A] px-3 text-xs font-medium text-[#96252A] hover:bg-red-50"
                >
                  {locModal.location.archived ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Aktifkan Kembali
                    </>
                  ) : (
                    <>
                      <Archive className="h-3.5 w-3.5" />
                      Arsipkan Lokasi
                    </>
                  )}
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setLocModal(null)}
                  className="min-h-10 rounded-lg border border-[#D9E2E5] px-4 text-sm text-[#475D68] hover:bg-[#F4F7F8]"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={
                    !lCode.trim() ||
                    !lName.trim() ||
                    (lKind === 'staff_custody' && !lPic.trim()) ||
                    saveLocMutation.isPending
                  }
                  onClick={() => saveLocMutation.mutate()}
                  className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
                >
                  {saveLocMutation.isPending ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {adjustModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#D9E2E5] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#172D36]">Sesuaikan Stok</h2>
                <p className="text-xs text-[#475D68]">
                  {adjustModal.itemName} ({adjustModal.itemCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustModal(null)}
                className="rounded p-1 text-[#475D68] hover:bg-[#F4F7F8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block font-medium text-[#475D68]">
                Pilih Lokasi *
                <select
                  value={adjLocation}
                  onChange={(e) => {
                    const nextLoc = e.target.value;
                    setAdjLocation(nextLoc);
                    if (adjMode === 'set') {
                      setAdjQty(String(getBalanceAt(adjustModal.itemCode, nextLoc)));
                    }
                  }}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                >
                  {activeLocations.length === 0 && (
                    <option value="GUDANG-UTAMA">GUDANG-UTAMA (default)</option>
                  )}
                  {activeLocations.map((loc) => (
                    <option key={loc.code} value={loc.code}>
                      {loc.name} ({LOCATION_KIND_LABELS[loc.kind]}) — saat ini:{' '}
                      {getBalanceAt(adjustModal.itemCode, loc.code)} {adjustModal.unit}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#F4F7F8] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setAdjMode('set');
                    setAdjQty(String(getBalanceAt(adjustModal.itemCode, adjLocation)));
                  }}
                  className={`rounded-md py-2 text-xs font-medium transition ${
                    adjMode === 'set'
                      ? 'bg-white text-[#00645C] shadow-sm'
                      : 'text-[#475D68] hover:text-[#172D36]'
                  }`}
                >
                  Set Stok Fisik Aktual
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdjMode('delta');
                    setAdjQty('0');
                  }}
                  className={`rounded-md py-2 text-xs font-medium transition ${
                    adjMode === 'delta'
                      ? 'bg-white text-[#00645C] shadow-sm'
                      : 'text-[#475D68] hover:text-[#172D36]'
                  }`}
                >
                  Tambah / Kurangi (+/-)
                </button>
              </div>

              <label className="block font-medium text-[#475D68]">
                {adjMode === 'set'
                  ? `Stok Fisik Aktual (${adjustModal.unit}) *`
                  : `Selisih Perubahan (+/- ${adjustModal.unit}) *`}
                <input
                  type="number"
                  min={adjMode === 'set' ? 0 : undefined}
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>

              {adjustPreview && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-1 ${
                    adjustPreview.willBeLow
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-[#D9E2E5] bg-[#F4F7F8] text-[#172D36]'
                  }`}
                >
                  <p>
                    Di lokasi ini: <strong>{adjustPreview.currentAtLoc}</strong> →{' '}
                    <strong>{adjustPreview.nextAtLoc}</strong> {adjustModal.unit} (selisih:{' '}
                    <strong className="tabular-nums">
                      {adjustPreview.delta >= 0 ? `+${adjustPreview.delta}` : adjustPreview.delta}
                    </strong>
                    )
                  </p>
                  <p>
                    Total seluruh lokasi: <strong>{adjustPreview.currentTotal}</strong> →{' '}
                    <strong>{adjustPreview.nextTotal}</strong> {adjustModal.unit}
                  </p>
                  {adjustPreview.willBeLow && (
                    <p className="font-medium text-amber-900">
                      Stok total akan berada di bawah batas minimum ({adjustModal.minStock}).
                      Notifikasi akan dikirim ke Sarpras & Kepsek.
                    </p>
                  )}
                </div>
              )}

              <label className="block font-medium text-[#475D68]">
                Alasan / Catatan Penyesuaian *
                <input
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Contoh: Opname bulanan, barang rusak, atau pemakaian rutin"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#D9E2E5] pt-3">
              <button
                type="button"
                onClick={() => setAdjustModal(null)}
                className="min-h-10 rounded-lg border border-[#D9E2E5] px-4 text-sm text-[#475D68] hover:bg-[#F4F7F8]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!adjLocation || !adjReason.trim() || adjustMutation.isPending}
                onClick={() => adjustMutation.mutate()}
                className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
              >
                {adjustMutation.isPending ? 'Menyimpan...' : 'Simpan Penyesuaian'}
              </button>
            </div>
          </div>
        </div>
      )}

      {transferModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#D9E2E5] pb-3">
              <div>
                <h2 className="text-base font-semibold text-[#172D36]">Mutasi Stok Antarlokasi</h2>
                <p className="text-xs text-[#475D68]">
                  {transferModal.itemName} ({transferModal.itemCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferModal(null)}
                className="rounded p-1 text-[#475D68] hover:bg-[#F4F7F8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block font-medium text-[#475D68]">
                Dari Lokasi *
                <select
                  value={xferFrom}
                  onChange={(e) => setXferFrom(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                >
                  {transferSources.map((src) => {
                    const loc = locationMap.get(src.locationId.toUpperCase());
                    return (
                      <option key={src.locationId} value={src.locationId}>
                        {loc ? loc.name : src.locationId} (tersedia: {src.onHand}{' '}
                        {transferModal.unit})
                      </option>
                    );
                  })}
                </select>
              </label>

              <label className="block font-medium text-[#475D68]">
                Ke Lokasi Tujuan *
                <select
                  value={xferTo}
                  onChange={(e) => setXferTo(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] bg-white px-3 text-sm text-[#172D36]"
                >
                  <option value="">— Pilih lokasi tujuan —</option>
                  {activeLocations
                    .filter((l) => l.code.toUpperCase() !== xferFrom.toUpperCase())
                    .map((loc) => (
                      <option key={loc.code} value={loc.code}>
                        {loc.name} ({LOCATION_KIND_LABELS[loc.kind]})
                        {loc.pic ? ` — ${loc.pic}` : ''}
                      </option>
                    ))}
                </select>
              </label>

              <label className="block font-medium text-[#475D68]">
                Jumlah Dipindahkan (maks. {maxTransferQty} {transferModal.unit}) *
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, maxTransferQty)}
                  value={xferQty}
                  onChange={(e) => setXferQty(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>

              <label className="block font-medium text-[#475D68]">
                Catatan Mutasi (Opsional)
                <input
                  type="text"
                  value={xferReason}
                  onChange={(e) => setXferReason(e.target.value)}
                  placeholder="Mis. Dipinjamkan untuk kegiatan semester"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#667D87] px-3 text-sm text-[#172D36]"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#D9E2E5] pt-3">
              <button
                type="button"
                onClick={() => setTransferModal(null)}
                className="min-h-10 rounded-lg border border-[#D9E2E5] px-4 text-sm text-[#475D68] hover:bg-[#F4F7F8]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  !xferFrom ||
                  !xferTo ||
                  Number(xferQty) <= 0 ||
                  Number(xferQty) > maxTransferQty ||
                  transferMutation.isPending
                }
                onClick={() => transferMutation.mutate()}
                className="min-h-10 rounded-lg bg-[#00645C] px-4 text-sm font-medium text-white hover:bg-[#004D47] disabled:opacity-50"
              >
                {transferMutation.isPending ? 'Memindahkan...' : 'Pindahkan Stok'}
              </button>
            </div>
          </div>
        </div>
      )}

      <datalist id="inv-staff-list">
        {staffOptions.map((s) => (
          <option key={s.id} value={s.full_name} />
        ))}
      </datalist>
    </div>
  );
}

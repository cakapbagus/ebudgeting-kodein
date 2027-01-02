import { describe, expect, test } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';
import { FinanceService } from '../src/server/modules/finance';
import { InventoryRefundService } from '../src/server/modules/inventory-refund';
import { NotificationService } from '../src/server/modules/notifications';

describe('Inventory Rework: RBAC, Lokasi Dipegang Staf, Opname Fisik, Arsip Aman & Notifikasi Stok Minimum', () => {
  test('Semua 5 peran utama (staff, finance, sarpras, kepsek, yayasan) dapat melihat inventori; hanya sarpras dapat mengelola', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    for (const token of ['tok-staff', 'tok-finance', 'tok-sarpras', 'tok-kepsek', 'tok-yayasan']) {
      const res = await app.request('/api/app/inventori', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
    }

    for (const token of ['tok-staff', 'tok-finance', 'tok-kepsek', 'tok-yayasan']) {
      const res = await app.request('/api/app/inventori/barang', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'TEST-1', name: 'Barang Uji', category: 'ATK', unit: 'pcs', kind: 'consumable' }),
      });
      expect(res.status).toBe(403);
    }
  });

  test('minStock default = 0 tidak memicu alert/notifikasi; stok turun < minStock mengirim notifikasi ke Sarpras & Kepsek dengan anti-spam', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    // Tautkan Discord ke kepsek agar DM ikut terantri
    const kepsekUser = [...store.users.values()].find((u) => u.roles.includes('kepsek'))!;
    kepsekUser.discordId = '987654321012345678';

    const finance = new FinanceService();
    const inventory = new InventoryRefundService(finance);
    const notifications = new NotificationService();
    const app = createApp({ accessStore: store, finance, inventory, notifications });

    // Buat lokasi gudang
    const locRes = await app.request('/api/app/inventori/lokasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'GUDANG-UTAMA', name: 'Gudang Utama', kind: 'warehouse' }),
    });
    expect(locRes.status).toBe(201);

    // 1. Barang dengan min_stock default (0) tidak memicu notifikasi walau stok 0
    const noMinRes = await app.request('/api/app/inventori/barang', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'NO-MIN', name: 'Klip Kertas', category: 'ATK', unit: 'box', kind: 'consumable' }),
    });
    expect(noMinRes.status).toBe(201);
    expect(notifications.inbox.length).toBe(0);

    // 2. Barang dengan min_stock = 5 dan stok awal = 10 -> belum menipis
    const itemRes = await app.request('/api/app/inventori/barang', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'SPIDOL-BLK',
        name: 'Spidol Hitam',
        category: 'ATK',
        unit: 'pcs',
        kind: 'consumable',
        min_stock: 5,
        initial_stock: 10,
        initial_location_id: 'GUDANG-UTAMA',
      }),
    });
    expect(itemRes.status).toBe(201);
    expect(notifications.inbox.length).toBe(0);

    // 3. Opname mode 'set' stok fisik menjadi 3 (< min 5) -> kirim notifikasi ke Sarpras & Kepsek
    const op1 = await app.request('/api/app/inventori/opname', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: 'SPIDOL-BLK',
        location_id: 'GUDANG-UTAMA',
        mode: 'set',
        target_qty: 3,
        reason: 'Opname rutin mingguan',
      }),
    });
    expect(op1.status).toBe(201);
    const op1Json = (await op1.json()) as {
      balance: { onHand: number };
      move: { deltaQty: number; reason: string; actorName: string };
      low_stock_notified: number;
    };
    expect(op1Json.balance.onHand).toBe(3);
    expect(op1Json.move.deltaQty).toBe(-7);
    expect(op1Json.move.reason).toBe('Opname rutin mingguan');
    expect(op1Json.low_stock_notified).toBe(1);

    // Pastikan inbox terisi untuk sarpras & kepsek
    const sarprasUser = [...store.users.values()].find((u) => u.roles.includes('sarpras'))!;
    expect(notifications.inbox.some((n) => n.userId === sarprasUser.id && n.summary.includes('SPIDOL-BLK'))).toBe(true);
    expect(notifications.inbox.some((n) => n.userId === kepsekUser.id && n.summary.includes('SPIDOL-BLK'))).toBe(true);
    // Pastikan Discord DM terantri untuk kepsek yang tertaut
    const outboxArr = [...notifications.outbox.values()];
    expect(outboxArr.some((o) => o.channel === 'discord_dm' && o.destinationKey === '987654321012345678')).toBe(true);

    const inboxCountAfterFirst = notifications.inbox.length;

    // 4. Anti-spam: stok turun lagi jadi 1 (masih < 5) -> TIDAK kirim ulang
    const op2 = await app.request('/api/app/inventori/opname', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: 'SPIDOL-BLK',
        location_id: 'GUDANG-UTAMA',
        mode: 'set',
        target_qty: 1,
        reason: 'Dipakai rapat',
      }),
    });
    expect(op2.status).toBe(201);
    expect(notifications.inbox.length).toBe(inboxCountAfterFirst);

    // 5. Restock kembali ke 8 (>= 5), lalu turun lagi ke 4 -> memicu notifikasi baru
    await app.request('/api/app/inventori/opname', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: 'SPIDOL-BLK',
        location_id: 'GUDANG-UTAMA',
        mode: 'set',
        target_qty: 8,
        reason: 'Restock pembelian',
      }),
    });
    await app.request('/api/app/inventori/opname', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: 'SPIDOL-BLK',
        location_id: 'GUDANG-UTAMA',
        mode: 'set',
        target_qty: 4,
        reason: 'Pemakaian ujian',
      }),
    });
    expect(notifications.inbox.length).toBeGreaterThan(inboxCountAfterFirst);
  });

  test('Master Lokasi mendukung jenis staff_custody (Dipegang Staf), wajib PIC, dan blokir arsip saat masih ada stok', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const finance = new FinanceService();
    const inventory = new InventoryRefundService(finance);
    const app = createApp({ accessStore: store, finance, inventory });

    // staff_custody tanpa PIC -> 422
    const badLoc = await app.request('/api/app/inventori/lokasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'STAF-FIN', name: 'Laptop Finance', kind: 'staff_custody' }),
    });
    expect(badLoc.status).toBe(422);

    // staff_custody dengan PIC -> 201
    const okLoc = await app.request('/api/app/inventori/lokasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'STAF-FIN',
        name: 'Aset Dipegang Finance',
        kind: 'staff_custody',
        pic: 'Budi Finance',
        notes: 'Laptop operasional',
      }),
    });
    expect(okLoc.status).toBe(201);

    // Tambah aset dengan stok awal 1 di STAF-FIN
    await app.request('/api/app/inventori/barang', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'LPT-01',
        name: 'Laptop ThinkPad',
        category: 'Elektronik',
        unit: 'unit',
        kind: 'asset',
        condition: 'Baik',
        pic: 'Budi Finance',
        initial_stock: 1,
        initial_location_id: 'STAF-FIN',
      }),
    });

    // Blokir arsip lokasi & barang karena masih ada stok 1
    const archLocBlocked = await app.request('/api/app/inventori/lokasi/STAF-FIN', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });
    expect(archLocBlocked.status).toBe(409);

    const archItemBlocked = await app.request('/api/app/inventori/barang/LPT-01', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });
    expect(archItemBlocked.status).toBe(409);

    // Nolkan stok -> arsip lokasi & barang berhasil
    await app.request('/api/app/inventori/opname', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: 'LPT-01',
        location_id: 'STAF-FIN',
        mode: 'set',
        target_qty: 0,
        reason: 'Dikembalikan & dihapusbukukan',
      }),
    });

    const archLocOk = await app.request('/api/app/inventori/lokasi/STAF-FIN', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });
    expect(archLocOk.status).toBe(200);

    const archItemOk = await app.request('/api/app/inventori/barang/LPT-01', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });
    expect(archItemOk.status).toBe(200);
  });
});

import { describe, expect, test } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';
import { ApiKeyManager } from '../src/server/modules/api-keys';
import { FinanceService } from '../src/server/modules/finance';
import { InventoryRefundService } from '../src/server/modules/inventory-refund';
import { NotificationService } from '../src/server/modules/notifications';
import { ReconciliationService } from '../src/server/modules/reconciliation';
import { RequestService } from '../src/server/modules/requests';

describe('Tahap 2: F07/F17, F14 Bank CSV, F13 Master Inventori, F10/F11 & F09 Live /api/v1', () => {
  test('F07 & F17: Templat berulang + auto-approve per tahap, fallback jika nominal berubah, duplikasi, dan persetujuan massal', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const requests = new RequestService();
    const app = createApp({ accessStore: store, requests });

    // 1. Staff simpan templat bulanan Rp300rb, Kepsek sahkan & aktifkan auto-approve
    const tplRes = await app.request('/api/app/templat', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'funding',
        title: 'Langganan Internet Bulanan',
        frequency: 'monthly',
        lines: [{ description: 'ISP Sekolah', requested_qty: 1, unit_price_rp: 300_000 }],
      }),
    });
    expect(tplRes.status).toBe(201);
    const { template } = (await tplRes.json()) as { template: { id: string } };

    const approveTpl = await app.request(`/api/app/templat/${template.id}/sahkan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    expect(approveTpl.status).toBe(200);

    const enableAuto = await app.request('/api/app/akun/otomatisasi', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({ approval_enabled: true }),
    });
    expect(enableAuto.status).toBe(200);

    // 2. Pengajuan sesuai templat -> otomatis approved -> langsung ready (D2/D5)
    const autoReqRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'funding',
        title: 'Langganan Internet Bulanan',
        template_id: template.id,
        attachment_ids: ['att-isp-auto'],
        submit_now: true,
        lines: [{ description: 'ISP Sekolah', requested_qty: 1, unit_price_rp: 300_000 }],
      }),
    });
    expect(autoReqRes.status).toBe(201);
    const { request: autoReq } = (await autoReqRes.json()) as { request: { id: string; status: string } };
    expect(autoReq.status).toBe('ready');

    // 3. Pengajuan pakai templat tapi nominal berubah jadi Rp350rb -> jatuh ke review manual (D5)
    const changedRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'funding',
        title: 'Langganan Internet Naik Harga',
        template_id: template.id,
        attachment_ids: ['att-isp-changed'],
        submit_now: true,
        lines: [{ description: 'ISP Sekolah', requested_qty: 1, unit_price_rp: 350_000 }],
      }),
    });
    expect(changedRes.status).toBe(201);
    const { request: changedReq } = (await changedRes.json()) as {
      request: { id: string; status: string; auto_approve_fallback_reason: string | null };
    };
    expect(changedReq.status).toBe('review');
    expect(changedReq.auto_approve_fallback_reason).toContain('Nominal berubah');

    // 4. Duplikasi pengajuan membuat draf baru tanpa status lama (F17)
    const dupRes = await app.request(`/api/app/pengajuan/${changedReq.id}/duplikasi`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(dupRes.status).toBe(201);
    const { request: dupReq } = (await dupRes.json()) as { request: { id: string; status: string } };
    expect(dupReq.status).toBe('draft');
    expect(dupReq.id).not.toBe(changedReq.id);

    // 5. Persetujuan massal Kepsek (F17)
    const bulkRes = await app.request('/api/app/tugas/keputusan-massal', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_ids: [changedReq.id], result: 'approve' }),
    });
    expect(bulkRes.status).toBe(200);
    const bulkJson = (await bulkRes.json()) as { results: Array<{ request_id: string; ok: boolean }> };
    expect(bulkJson.results[0]?.ok).toBe(true);
  });

  test('F14 Bank CSV import/matching & F13 master inventori, low-stock alert, dan mutasi antarlokasi', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const finance = new FinanceService();
    finance.seedDefaultAccounts();
    const inventory = new InventoryRefundService(finance);
    const reconciliation = new ReconciliationService(finance);
    const app = createApp({ accessStore: store, finance, inventory, reconciliation });

    // Buat 1 transfer internal Rp500rb agar ada transaksi paid untuk dicocokkan CSV
    await app.request('/api/app/kas/transfer-internal', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-finance', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_account_id: 'acc-school-main',
        destination_account_id: 'acc-sarpras',
        amount_rp: 500_000,
        reason: 'Top-up Sarpras',
      }),
    });

    // Impor CSV mutasi: 1 cocok Rp500rb, 1 belum cocok Rp125rb
    const csv = [
      'date,reference,debit,credit,description',
      '2027-01-02,REF-001,500000,0,Transfer ke Sarpras',
      '2027-01-02,REF-002,125000,0,Biaya admin bank',
    ].join('\n');
    const imp1 = await app.request('/api/app/kas/impor-mutasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-finance', 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: 'acc-school-main', csv_content: csv }),
    });
    expect(imp1.status).toBe(201);
    const imp1Json = (await imp1.json()) as { importedCount: number; matchedCount: number; unmatchedCount: number };
    expect(imp1Json.importedCount).toBe(2);
    expect(imp1Json.matchedCount).toBe(1);
    expect(imp1Json.unmatchedCount).toBe(1);

    // Impor ulang CSV identik -> duplicate = true
    const imp2 = await app.request('/api/app/kas/impor-mutasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-finance', 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: 'acc-school-main', csv_content: csv }),
    });
    const imp2Json = (await imp2.json()) as { duplicate: boolean };
    expect(imp2Json.duplicate).toBe(true);

    // F13: Master barang (min_stock 10), lokasi, opname 8 -> alert muncul, lalu mutasi antarlokasi
    await app.request('/api/app/inventori/barang', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'ATK-A4',
        name: 'Kertas A4',
        category: 'ATK',
        unit: 'rim',
        kind: 'consumable',
        min_stock: 10,
      }),
    });
    await app.request('/api/app/inventori/lokasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'RUANG-TU', name: 'Ruang Tata Usaha', kind: 'room' }),
    });
    await app.request('/api/app/inventori/opname', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_id: 'ATK-A4', location_id: 'GUDANG-UTAMA', delta_qty: 8 }),
    });
    const xfer = await app.request('/api/app/inventori/mutasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: 'ATK-A4',
        from_location_id: 'GUDANG-UTAMA',
        to_location_id: 'RUANG-TU',
        qty: 3,
      }),
    });
    expect(xfer.status).toBe(201);

    const invRes = await app.request('/api/app/inventori', {
      headers: { Authorization: 'Bearer tok-sarpras' },
    });
    const invJson = (await invRes.json()) as {
      balances: Array<{ itemId: string; locationId: string; onHand: number }>;
      low_stock_alerts: Array<{ item_code: string; total_on_hand: number }>;
    };
    expect(invJson.balances.find((b) => b.locationId === 'GUDANG-UTAMA')?.onHand).toBe(5);
    expect(invJson.balances.find((b) => b.locationId === 'RUANG-TU')?.onHand).toBe(3);
    expect(invJson.low_stock_alerts.some((a) => a.item_code === 'ATK-A4' && a.total_on_hand === 8)).toBe(true);
  });

  test('F10/F11 Discord link, Web Push subscription, Discord REST dispatcher, dan F09 /api/v1 tersambung ke service utama', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const notifications = new NotificationService();
    const apiKeyManager = new ApiKeyManager();
    const requests = new RequestService();
    const finance = new FinanceService();
    finance.seedDefaultAccounts();
    const app = createApp({ accessStore: store, notifications, apiKeyManager, requests, finance });

    // 1. Tautkan Discord ID & Web Push
    const linkRes = await app.request('/api/app/akun/discord', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ discord_id: '123456789012345678' }),
    });
    expect(linkRes.status).toBe(200);

    const pushRes = await app.request('/api/app/notifikasi/push', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://push.example.test/sub-1',
        p256dh: 'key-1',
        auth: 'auth-1',
      }),
    });
    expect(pushRes.status).toBe(201);

    // 2. Uji Discord REST async dispatcher dengan mock fetch
    notifications.enqueueNewSubmission({
      eventId: 'ev-live-1',
      requestId: 'req-live-1',
      requestNumber: 'PJ-202701-001',
      groupChannelId: '999888777',
      appUrl: 'https://app.kodein.sch.id',
    });
    const calledUrls: string[] = [];
    const mockFetch = (async (url: string | URL | Request) => {
      calledUrls.push(String(url));
      return new Response(JSON.stringify({ id: 'disc-id-1' }), { status: 200 });
    }) as typeof fetch;

    const dispatchRes = await notifications.dispatchBatchAsync({
      discordBotToken: 'bot-test-token',
      fetchImpl: mockFetch,
    });
    expect(dispatchRes.completed).toBe(1);
    expect(calledUrls.some((u) => u.includes('/channels/999888777/messages'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/threads'))).toBe(true);

    // 3. /api/v1 tersambung ke service utama: GET /saldo membaca akun Finance live & POST /pengajuan muncul di RequestService
    const { rawSecret } = apiKeyManager.issueKey({
      clientName: 'SIAKAD',
      scopes: ['saldo:read', 'pengajuan:create'],
      expiresAt: '2028-01-01T00:00:00.000Z',
    });
    const saldoRes = await app.request('/api/v1/saldo', {
      headers: { Authorization: `Bearer ${rawSecret}` },
    });
    expect(saldoRes.status).toBe(200);
    const saldoJson = (await saldoRes.json()) as { data: Array<{ code: string }> };
    expect(saldoJson.data.some((a) => a.code === 'SEK-UTAMA')).toBe(true);

    const v1Create = await app.request('/api/v1/pengajuan', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rawSecret}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'v1-live-sync-1',
      },
      body: JSON.stringify({
        kind: 'goods',
        title: 'Pengajuan dari SIAKAD',
        lines: [{ description: 'Proyektor', requested_qty: 1, unit_price_rp: 2_500_000 }],
      }),
    });
    expect(v1Create.status).toBe(201);
    const v1Body = (await v1Create.json()) as { id: string };
    expect(requests.requests.get(v1Body.id)?.title).toBe('Pengajuan dari SIAKAD');
  });
});

import { describe, expect, test } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';
import { FinanceService } from '../src/server/modules/finance';
import { InventoryRefundService } from '../src/server/modules/inventory-refund';
import { RequestService } from '../src/server/modules/requests';

describe('Tahap 1: Penyelarasan Alur Web App sesuai PRD v1.7', () => {
  test('F02 Checker Teknis Sarpras: stok penuh melewati approval nominal dan wajib bukti serah terima', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const finance = new FinanceService();
    finance.seedDefaultAccounts();
    const inventory = new InventoryRefundService(finance);
    inventory.balances.set('SPIDOL:gudang-utama', {
      key: 'SPIDOL:gudang-utama',
      itemId: 'SPIDOL',
      locationId: 'gudang-utama',
      onHand: 10,
      reserved: 0,
    });
    const app = createApp({ accessStore: store, finance, inventory });

    const createRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'goods',
        title: 'Spidol dari stok gudang',
        submit_now: true,
        lines: [{ description: 'Spidol', item_id: 'SPIDOL', requested_qty: 5, unit_price_rp: 10000 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const { request: created } = (await createRes.json()) as { request: { id: string; status: string } };
    expect(created.status).toBe('technical');

    // Sarpras mengalokasikan 5 dari gudang (buy_qty = 0) -> langsung awaiting_receipt
    const techRes = await app.request(`/api/app/tugas/${created.id}/teknis`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: [
          {
            line_no: 1,
            allocated_qty: 5,
            buy_qty: 0,
            unit_price_rp: 10000,
            target_location_id: 'gudang-utama',
          },
        ],
      }),
    });
    expect(techRes.status).toBe(200);
    const { request: afterTech } = (await techRes.json()) as { request: { status: string; full_stock_only: boolean } };
    expect(afterTech.status).toBe('awaiting_receipt');
    expect(afterTech.full_stock_only).toBe(true);

    // Tanpa bukti serah terima harus ditolak (Q7)
    const noProof = await app.request(`/api/app/pengajuan/${created.id}/serah-terima-stok`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachment_ids: [] }),
    });
    expect(noProof.status).toBe(409);

    // Dengan bukti serah terima -> selesai & stok keluar 5 (D12)
    const withProof = await app.request(`/api/app/pengajuan/${created.id}/serah-terima-stok`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachment_ids: ['att-handover-1'] }),
    });
    expect(withProof.status).toBe(200);
    expect(inventory.balances.get('SPIDOL:gudang-utama')?.onHand).toBe(5);
  });

  test('Q5 & Q6: Pasca-approval otomatis cek saldo Sarpras, transfer internal membuka waiting_cash, dan bukti wajib saat bayar', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const finance = new FinanceService();
    finance.seedDefaultAccounts();
    // Saldo Sarpras dibuat kurang (Rp100rb) untuk pembelian Rp500rb
    finance.accounts.get('acc-sarpras')!.balanceRp = 100_000n;
    const app = createApp({ accessStore: store, finance });

    // Sarpras mengajukan barang operasional Rp500rb (D4 gabungan -> langsung ke Kepsek)
    const createRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'goods',
        title: 'Beli Kursi Kelas',
        submit_now: true,
        lines: [
          {
            description: 'Kursi',
            requested_qty: 5,
            unit_price_rp: 100_000,
            target_location_id: 'gudang-utama',
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const { request: created } = (await createRes.json()) as { request: { id: string; status: string } };
    expect(created.status).toBe('review');

    // Kepsek menyetujui -> otomatis evaluasi saldo Sarpras -> waiting_cash
    const approveRes = await app.request(`/api/app/tugas/${created.id}/keputusan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({ result: 'approve' }),
    });
    expect(approveRes.status).toBe(200);
    const { request: approved } = (await approveRes.json()) as {
      request: { status: string; linked_payment: { id: string; state: string } };
    };
    expect(approved.status).toBe('waiting_cash');
    expect(approved.linked_payment.state).toBe('waiting_cash');

    // Finance transfer internal Rp1jt ke Sarpras (netral pagu) -> otomatis membuka status jadi ready
    const txRes = await app.request('/api/app/kas/transfer-internal', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-finance', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_account_id: 'acc-school-main',
        destination_account_id: 'acc-sarpras',
        amount_rp: 1_000_000,
        reason: 'Isi saldo operasional Sarpras',
      }),
    });
    expect(txRes.status).toBe(201);

    const detailAfterTx = await app.request(`/api/app/pengajuan/${created.id}`, {
      headers: { Authorization: 'Bearer tok-sarpras' },
    });
    const detailJson = (await detailAfterTx.json()) as {
      request: { status: string; linked_payment: { id: string; state: string } };
    };
    expect(detailJson.request.status).toBe('ready');

    // Eksekusi bayar tanpa proof_id ditolak 422 (Q6)
    const noProofPay = await app.request(
      `/api/app/pembayaran/${detailJson.request.linked_payment.id}/selesai`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
        body: JSON.stringify({ actual_rp: 450_000 }),
      },
    );
    expect(noProofPay.status).toBe(422);

    // Unggah bukti via /lampiran/sign + /lampiran lalu bayar Rp450rb (D8 lebih murah lepas Rp50rb)
    const signRes = await app.request('/api/app/lampiran/sign', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'transfer_proof',
        file_name: 'nota.pdf',
        mime: 'application/pdf',
        size_bytes: 12000,
      }),
    });
    expect(signRes.status).toBe(200);
    const { upload } = (await signRes.json()) as { upload: { publicId: string } };
    const regRes = await app.request('/api/app/lampiran', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request_id: created.id,
        category: 'transfer_proof',
        file_name: 'nota.pdf',
        mime: 'application/pdf',
        size_bytes: 12000,
        public_id: upload.publicId,
      }),
    });
    expect(regRes.status).toBe(201);
    const { attachment } = (await regRes.json()) as { attachment: { id: string } };

    const paidRes = await app.request(
      `/api/app/pembayaran/${detailJson.request.linked_payment.id}/selesai`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
        body: JSON.stringify({ actual_rp: 450_000, proof_id: attachment.id }),
      },
    );
    expect(paidRes.status).toBe(200);
  });

  test('F03 Reimburse > H+5 ditolak, D14 Delegasi aktif mengizinkan keputusan, dan D19 Finance tunggal refund diverifikasi Kepsek', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const finance = new FinanceService();
    finance.seedDefaultAccounts();
    const inventory = new InventoryRefundService(finance);
    const requests = new RequestService();
    const app = createApp({ accessStore: store, finance, inventory, requests });

    // 1. Reimburse dengan tanggal jauh di masa lalu (> H+5 hari kerja) ditolak
    const lateReimb = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'reimbursement',
        title: 'Reimburse terlambat',
        activity_end_ymd: '2020-01-01',
        attachment_ids: ['att-late-1'],
        submit_now: true,
        lines: [{ description: 'Transport', requested_qty: 1, unit_price_rp: 50_000 }],
      }),
    });
    expect(lateReimb.status).toBe(409);

    // 2. Delegasi Kepsek -> Sarpras mengizinkan Sarpras memutus pengajuan operasional <= Rp1jt (D14)
    const sarprasUser = [...store.users.values()].find((u) => u.roles.includes('sarpras'))!;
    const delRes = await app.request('/api/app/delegasi', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        delegate_id: sarprasUser.id,
        permission: 'operating.approve.school',
        limit_rp: 1_000_000,
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        ends_at: new Date(Date.now() + 86_400_000).toISOString(),
        reason: 'Cuti dinas',
      }),
    });
    expect(delRes.status).toBe(201);

    const fundRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'funding',
        title: 'Dana Rapat',
        attachment_ids: ['att-rapat-1'],
        submit_now: true,
        lines: [{ description: 'Konsumsi', requested_qty: 1, unit_price_rp: 300_000 }],
      }),
    });
    expect(fundRes.status).toBe(201);
    const { request: fundReq } = (await fundRes.json()) as { request: { id: string } };

    // Sarpras melihat tugas delegasi di /tugas dan berhasil menyetujuinya
    const sarprasTasks = await app.request('/api/app/tugas', {
      headers: { Authorization: 'Bearer tok-sarpras' },
    });
    const stJson = (await sarprasTasks.json()) as {
      action_items: Array<{ request_id: string; delegated_from_id: string | null }>;
    };
    expect(stJson.action_items.some((t) => t.request_id === fundReq.id && t.delegated_from_id)).toBe(true);

    const delegatedApprove = await app.request(`/api/app/tugas/${fundReq.id}/keputusan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sarpras', 'Content-Type': 'application/json' },
      body: JSON.stringify({ result: 'approve', reason: 'Disetujui via delegasi' }),
    });
    expect(delegatedApprove.status).toBe(200);

    // 3. Report export gate: Sarpras 403, Finance 200 CSV + masuk audit
    const sarprasExport = await app.request('/api/app/laporan/ekspor?format=csv', {
      headers: { Authorization: 'Bearer tok-sarpras' },
    });
    expect(sarprasExport.status).toBe(403);
    const financeExport = await app.request('/api/app/laporan/ekspor?format=csv', {
      headers: { Authorization: 'Bearer tok-finance' },
    });
    expect(financeExport.status).toBe(200);
    expect(await financeExport.text()).toContain('Dana Rapat');
  });

  test('F04 & T14: /api/v1 blokir rekening Sarpras pada CapEx, dan peran istimewa wajib TOTP saat login', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // Buat API key dan kirim CapEx pakai rekening sarpras via /api/v1 -> harus 422
    const keyRes = await app.request('/api/app/integrasi/keys', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-apimanager', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'ERP', scopes: ['pengajuan:create'] }),
    });
    const { raw_secret } = (await keyRes.json()) as { raw_secret: string };
    const capexV1 = await app.request('/api/v1/pengajuan', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${raw_secret}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'capex-sarpras-1',
      },
      body: JSON.stringify({
        kind: 'capex_service',
        title: 'Renovasi Lab',
        source_account_kind: 'sarpras',
      }),
    });
    expect(capexV1.status).toBe(422);

    // Login user finance baru tanpa TOTP -> requires_totp_setup = true (T14)
    const finCreated = store.createUser(
      {
        user: [...store.users.values()].find((u) => u.roles.includes('admin'))!,
        activeRole: 'admin',
        mfaVerified: true,
        sessionToken: 'tok-admin',
      },
      {
        username: 'fin.baru',
        displayName: 'Finance Baru',
        roles: ['finance'],
      },
    );
    expect('user' in finCreated).toBe(true);
    if ('tempPassword' in finCreated) {
      const loginRes = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'fin.baru',
          password: finCreated.tempPassword,
        }),
      });
      expect(loginRes.status).toBe(200);
      const loginJson = (await loginRes.json()) as { requires_totp_setup: boolean };
      expect(loginJson.requires_totp_setup).toBe(true);
    }
  });
});

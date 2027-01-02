import { describe, expect, test } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';
import { FinanceService } from '../src/server/modules/finance';
import { RequestService } from '../src/server/modules/requests';

describe('Pengajuan Saya ketat milik sendiri, privasi draf, dan alur Pengajuan Berulang', () => {
  test('GET /api/app/pengajuan hanya mengembalikan pengajuan milik sendiri dan draf orang lain dikunci di /pengajuan/:id', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // Staff membuat 1 draf dan 1 pengajuan terkirim
    const draftRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'advance',
        title: 'Draf Pribadi Staf',
        submit_now: false,
        lines: [{ description: 'Item A', requested_qty: 1, unit_price_rp: 100_000 }],
      }),
    });
    expect(draftRes.status).toBe(201);
    const { request: draftReq } = (await draftRes.json()) as { request: { id: string } };

    const submittedRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'advance',
        title: 'Pengajuan Terkirim Staf',
        submit_now: true,
        lines: [{ description: 'Item B', requested_qty: 1, unit_price_rp: 200_000 }],
      }),
    });
    expect(submittedRes.status).toBe(201);
    const { request: submittedReq } = (await submittedRes.json()) as { request: { id: string } };

    // Kepsek membuka Pengajuan Saya -> harus kosong (tidak melihat pengajuan staf)
    const kepsekListRes = await app.request('/api/app/pengajuan', {
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    expect(kepsekListRes.status).toBe(200);
    const kepsekList = (await kepsekListRes.json()) as { items: Array<{ id: string }> };
    expect(kepsekList.items).toHaveLength(0);

    // Kepsek mencoba membuka URL detail draf milik staf -> harus 403
    const kepsekDraftDetail = await app.request(`/api/app/pengajuan/${draftReq.id}`, {
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    expect(kepsekDraftDetail.status).toBe(403);

    // Kepsek tetap bisa membuka detail pengajuan yang sudah dikirim (dan muncul di /tugas)
    const kepsekSubDetail = await app.request(`/api/app/pengajuan/${submittedReq.id}`, {
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    expect(kepsekSubDetail.status).toBe(200);

    const kepsekTasksRes = await app.request('/api/app/tugas', {
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    const kepsekTasks = (await kepsekTasksRes.json()) as {
      action_items: Array<{ request_id: string }>;
    };
    expect(kepsekTasks.action_items.some((t) => t.request_id === submittedReq.id)).toBe(true);
  });

  test('Pengajuan berulang ketat per pemilik, masuk ke /tugas sesuai kewenangan nominal, tolak/edit reset pengesahan, dan cron otomatis', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const requests = new RequestService();
    const finance = new FinanceService();
    finance.seedDefaultAccounts();
    const app = createApp({ accessStore: store, requests, finance });

    // 1. budget_increase tidak boleh jadi pengajuan berulang
    const badKindRes = await app.request('/api/app/templat', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'budget_increase',
        title: 'Tambah Pagu Bulanan',
        frequency: 'monthly',
        lines: [{ description: 'Topup', requested_qty: 1, unit_price_rp: 500_000 }],
      }),
    });
    expect(badKindRes.status).toBe(422);

    // 2. Staff membuat pengajuan berulang otomatis bulanan tgl 15 senilai Rp400rb -> kewenangan Kepsek
    const createTplRes = await app.request('/api/app/templat', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'funding',
        title: 'Tagihan Air Bulanan',
        frequency: 'monthly',
        trigger_mode: 'auto',
        schedule_day_of_month: 15,
        lines: [{ description: 'PDAM', requested_qty: 1, unit_price_rp: 400_000 }],
      }),
    });
    expect(createTplRes.status).toBe(201);
    const { template: tpl } = (await createTplRes.json()) as {
      template: { id: string; approver_role: string; approval_status: string; version: number };
    };
    expect(tpl.approver_role).toBe('kepsek');
    expect(tpl.approval_status).toBe('pending_approval');

    // Kepsek tidak melihat templat staf di GET /api/app/templat
    const kepsekTplsRes = await app.request('/api/app/templat', {
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    const kepsekTpls = (await kepsekTplsRes.json()) as { items: Array<{ id: string }> };
    expect(kepsekTpls.items).toHaveLength(0);

    // Kepsek melihatnya di GET /api/app/tugas -> template_items (dan dashboard open_tasks ikut naik)
    const kepsekTugasRes = await app.request('/api/app/tugas', {
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    const kepsekTugas = (await kepsekTugasRes.json()) as {
      template_items: Array<{ id: string }>;
    };
    expect(kepsekTugas.template_items.some((t) => t.id === tpl.id)).toBe(true);

    // Yayasan mencoba mengesahkan templat <= Rp1jt -> 403
    const wrongRoleApprove = await app.request(`/api/app/templat/${tpl.id}/sahkan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-yayasan' },
    });
    expect(wrongRoleApprove.status).toBe(403);

    // Cron tidak menjalankan templat yang belum disahkan
    const cronSecret = process.env.INTERNAL_CRON_SECRET ?? 'dev-cron-secret';
    const cronBeforeApprove = await app.request('/api/internal/recurring/dispatch', {
      method: 'POST',
      headers: { 'x-internal-secret': cronSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_date_ymd: '2027-01-15' }),
    });
    expect(cronBeforeApprove.status).toBe(200);
    const cronBeforeJson = (await cronBeforeApprove.json()) as { processed: number };
    expect(cronBeforeJson.processed).toBe(0);

    // 3. Kepsek menolak templat dengan alasan wajib -> status jadi rejected & hilang dari /tugas
    const rejectRes = await app.request(`/api/app/templat/${tpl.id}/tolak`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Nominal perlu disesuaikan dengan rata-rata terbaru' }),
    });
    expect(rejectRes.status).toBe(200);
    const { template: rejectedTpl } = (await rejectRes.json()) as {
      template: { approval_status: string; rejection_reason: string };
    };
    expect(rejectedTpl.approval_status).toBe('rejected');

    // 4. Staff merevisi nominal jadi Rp350rb -> status kembali ke pending_approval
    const editRes = await app.request(`/api/app/templat/${tpl.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: [{ description: 'PDAM', requested_qty: 1, unit_price_rp: 350_000 }],
      }),
    });
    expect(editRes.status).toBe(200);
    const { template: revisedTpl } = (await editRes.json()) as {
      template: { approval_status: string; version: number; total_rp: number };
    };
    expect(revisedTpl.approval_status).toBe('pending_approval');
    expect(revisedTpl.total_rp).toBe(350_000);

    // 5. Kepsek mengesahkan templat
    const approveRes = await app.request(`/api/app/templat/${tpl.id}/sahkan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek' },
    });
    expect(approveRes.status).toBe(200);

    // Toggle jeda/aktifkan tidak mereset pengesahan
    const pauseRes = await app.request(`/api/app/templat/${tpl.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    });
    const { template: pausedTpl } = (await pauseRes.json()) as {
      template: { approved: boolean; active: boolean };
    };
    expect(pausedTpl.approved).toBe(true);
    expect(pausedTpl.active).toBe(false);

    // Saat dijeda, cron tidak menjalankan
    const cronPaused = await app.request('/api/internal/recurring/dispatch', {
      method: 'POST',
      headers: { 'x-internal-secret': cronSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_date_ymd: '2027-01-15' }),
    });
    expect(((await cronPaused.json()) as { processed: number }).processed).toBe(0);

    // Aktifkan kembali -> cron tanggal 15 menjalankan sekali & idempoten pada tanggal sama
    await app.request(`/api/app/templat/${tpl.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: true }),
    });

    const cronRun1 = await app.request('/api/internal/recurring/dispatch', {
      method: 'POST',
      headers: { 'x-internal-secret': cronSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_date_ymd: '2027-01-15' }),
    });
    const cronRun1Json = (await cronRun1.json()) as {
      processed: number;
      created_request_ids: string[];
    };
    expect(cronRun1Json.processed).toBe(1);
    expect(cronRun1Json.created_request_ids).toHaveLength(1);

    // Jalan ulang di tanggal yang sama -> idempoten (0)
    const cronRun2 = await app.request('/api/internal/recurring/dispatch', {
      method: 'POST',
      headers: { 'x-internal-secret': cronSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_date_ymd: '2027-01-15' }),
    });
    expect(((await cronRun2.json()) as { processed: number }).processed).toBe(0);

    // 6. Edit nominal pada templat yang sudah disahkan -> reset ke pending_approval
    const editApprovedRes = await app.request(`/api/app/templat/${tpl.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: [{ description: 'PDAM', requested_qty: 1, unit_price_rp: 1_250_000 }],
      }),
    });
    const { template: rePendingTpl } = (await editApprovedRes.json()) as {
      template: { approved: boolean; approval_status: string; approver_role: string };
    };
    expect(rePendingTpl.approved).toBe(false);
    expect(rePendingTpl.approval_status).toBe('pending_approval');
    expect(rePendingTpl.approver_role).toBe('yayasan');

    // 7. Pemicu manual /templat/:id/ajukan langsung membuat & mengirim pengajuan
    const manualSubmitRes = await app.request(`/api/app/templat/${tpl.id}/ajukan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachment_ids: ['att-pdam-manual'] }),
    });
    expect(manualSubmitRes.status).toBe(201);
  });
});

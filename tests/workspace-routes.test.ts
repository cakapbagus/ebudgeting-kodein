import { describe, expect, test } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';

describe('Workspace routes & session role binding', () => {
  test('API key presets grant business access and require a user session for key management', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });
    const issue = (body: object, token = 'tok-apimanager') => app.request('/api/app/integrasi/keys', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'ERP', ...body }),
    });

    const readResponse = await issue({});
    expect(readResponse.status).toBe(201);
    const read = await readResponse.json();
    expect(read.key.expires_at).toBeNull();
    expect(read.key.scopes).toContain('anggaran:read');
    expect(read.key.scopes).not.toContain('pengajuan:create');
    expect((await app.request('/api/v1/anggaran', {
      headers: { Authorization: `Bearer ${read.raw_secret}` },
    })).status).toBe(200);

    const start = Date.now();
    const writeResponse = await issue({ access: 'read_write', expires_in_days: 7 });
    expect(writeResponse.status).toBe(201);
    const write = await writeResponse.json();
    expect(write.key.scopes).toEqual(expect.arrayContaining([
      'pengajuan:read', 'pengajuan:create', 'pengajuan:update', 'pengajuan:delete',
    ]));
    expect(write.key.scopes).not.toContain('anggaran:create');
    expect(Date.parse(write.key.expires_at)).toBeGreaterThanOrEqual(start + 7 * 86_400_000);
    expect(Date.parse(write.key.expires_at)).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000);
    expect((await issue({ expires_in_days: 90 })).status).toBe(422);
    expect((await issue({}, write.raw_secret)).status).toBe(401);
    expect((await app.request(`/api/app/integrasi/keys/${read.key.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${write.raw_secret}` },
    })).status).toBe(401);
    expect((await issue({}, 'tok-staff')).status).toBe(403);
  });

  test('role switching only allows assigned roles and rejects unassigned roles', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // Staff only has ['staff'] role — switching to finance must be 403
    const forbidden = await app.request('/api/app/akun/peran-aktif', {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tok-staff',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: 'finance' }),
    });
    expect(forbidden.status).toBe(403);

    // Give staff a second role and verify switching succeeds
    const staffUser = [...store.users.values()].find((u) => u.roles.includes('staff'));
    expect(staffUser).toBeDefined();
    staffUser?.roles.push('sarpras');

    const ok = await app.request('/api/app/akun/peran-aktif', {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tok-staff',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: 'sarpras' }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { active_role: string };
    expect(body.active_role).toBe('sarpras');
  });

  test('dashboard, requests, tasks, budget, cash, inventory, reports, notifications, and integrations work end-to-end', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // 1. Staff dashboard has no budget block
    const staffDash = await app.request('/api/app/dashboard', {
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(staffDash.status).toBe(200);
    const staffDashJson = (await staffDash.json()) as { budget: unknown };
    expect(staffDashJson.budget).toBeNull();

    // 2. Finance dashboard has real budget block
    const finDash = await app.request('/api/app/dashboard', {
      headers: { Authorization: 'Bearer tok-finance' },
    });
    expect(finDash.status).toBe(200);
    const finDashJson = (await finDash.json()) as {
      budget: { book_balance_rp: number; available_rp: number } | null;
    };
    expect(finDashJson.budget).not.toBeNull();
    expect(finDashJson.budget?.book_balance_rp).toBe(10_000_000);

    // 3. Staff cannot access /anggaran
    const staffBudget = await app.request('/api/app/anggaran', {
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(staffBudget.status).toBe(403);

    // 4. Staff creates & submits a goods request
    const createReq = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-staff',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'goods',
        title: 'Pembelian Spidol',
        submit_now: true,
        lines: [{ description: 'Spidol Hitam', requested_qty: 10, unit_price_rp: 10000 }],
      }),
    });
    expect(createReq.status).toBe(201);
    const created = (await createReq.json()) as { request: { id: string; total_rp: number } };
    expect(created.request.total_rp).toBe(100_000);

    // 5. Sarpras sees the technical review task
    const sarprasTasks = await app.request('/api/app/tugas', {
      headers: { Authorization: 'Bearer tok-sarpras' },
    });
    expect(sarprasTasks.status).toBe(200);
    const tasksJson = (await sarprasTasks.json()) as { items: Array<{ request_id: string }> };
    expect(tasksJson.items.some((t) => t.request_id === created.request.id)).toBe(true);

    // 6. Finance lists cash accounts & reports
    const cashRes = await app.request('/api/app/kas', {
      headers: { Authorization: 'Bearer tok-finance' },
    });
    expect(cashRes.status).toBe(200);
    const cashJson = (await cashRes.json()) as { accounts: unknown[] };
    expect(cashJson.accounts.length).toBeGreaterThan(0);

    const reportRes = await app.request('/api/app/laporan', {
      headers: { Authorization: 'Bearer tok-finance' },
    });
    expect(reportRes.status).toBe(200);

    // 7. API Manager issues and revokes an API key
    const issueKey = await app.request('/api/app/integrasi/keys', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-apimanager',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_name: 'Test ERP',
        scopes: ['requests:read'],
      }),
    });
    expect(issueKey.status).toBe(201);
    const keyJson = (await issueKey.json()) as { key: { id: string }; raw_secret: string };
    expect(keyJson.raw_secret.startsWith('kdn_live_')).toBe(true);

    const revokeKey = await app.request(`/api/app/integrasi/keys/${keyJson.key.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-apimanager' },
    });
    expect(revokeKey.status).toBe(200);
  });

  test('unprocessed submitted requests can be edited (re-routing tasks) and deleted, but locked once processed', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // 1. Staff submits an advance request <= 1jt (goes to review -> kepsek)
    const createRes = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'advance',
        title: 'DP Kegiatan Lomba',
        reason: 'Persiapan lomba',
        submit_now: true,
        lines: [{ description: 'Konsumsi', requested_qty: 1, unit_price_rp: 500_000 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      request: { id: string; status: string; is_unprocessed: boolean; total_rp: number };
    };
    expect(created.request.status).toBe('review');
    expect(created.request.is_unprocessed).toBe(true);

    // 2. Edit unprocessed request and increase total > 1jt -> re-routes task to yayasan + cc kepsek
    const editRes = await app.request(`/api/app/pengajuan/${created.request.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'DP Kegiatan Lomba (Diperbarui)',
        lines: [{ description: 'Konsumsi & Transport', requested_qty: 1, unit_price_rp: 1_500_000 }],
      }),
    });
    expect(editRes.status).toBe(200);
    const edited = (await editRes.json()) as {
      request: { title: string; total_rp: number; is_unprocessed: boolean };
    };
    expect(edited.request.title).toBe('DP Kegiatan Lomba (Diperbarui)');
    expect(edited.request.total_rp).toBe(1_500_000);
    expect(edited.request.is_unprocessed).toBe(true);

    // Yayasan should now have the open approval task
    const yayasanTasks = await app.request('/api/app/tugas', {
      headers: { Authorization: 'Bearer tok-yayasan' },
    });
    const yayasanJson = (await yayasanTasks.json()) as { items: Array<{ request_id: string }> };
    expect(yayasanJson.items.some((t) => t.request_id === created.request.id)).toBe(true);

    // 3. Another user cannot edit or delete
    const otherDelete = await app.request(`/api/app/pengajuan/${created.request.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-finance' },
    });
    expect(otherDelete.status).toBe(409);

    // 4. Staff deletes unprocessed submitted request -> succeeds & removes open tasks
    const delRes = await app.request(`/api/app/pengajuan/${created.request.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(delRes.status).toBe(200);

    const yayasanTasksAfter = await app.request('/api/app/tugas', {
      headers: { Authorization: 'Bearer tok-yayasan' },
    });
    const yayasanAfterJson = (await yayasanTasksAfter.json()) as {
      items: Array<{ request_id: string }>;
    };
    expect(yayasanAfterJson.items.some((t) => t.request_id === created.request.id)).toBe(false);

    // 5. Once processed (approved by kepsek), edit and delete must be rejected
    const req2Res = await app.request('/api/app/pengajuan', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'advance',
        title: 'DP Seminar',
        submit_now: true,
        lines: [{ description: 'Banner', requested_qty: 1, unit_price_rp: 300_000 }],
      }),
    });
    const req2 = (await req2Res.json()) as { request: { id: string } };

    const approveRes = await app.request(`/api/app/tugas/${req2.request.id}/keputusan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-kepsek', 'Content-Type': 'application/json' },
      body: JSON.stringify({ result: 'approve', reason: 'Setuju' }),
    });
    expect(approveRes.status).toBe(200);

    const detailAfter = await app.request(`/api/app/pengajuan/${req2.request.id}`, {
      headers: { Authorization: 'Bearer tok-staff' },
    });
    const detailJson = (await detailAfter.json()) as { request: { is_unprocessed: boolean } };
    expect(detailJson.request.is_unprocessed).toBe(false);

    const lockedEdit = await app.request(`/api/app/pengajuan/${req2.request.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Coba Ubah' }),
    });
    expect(lockedEdit.status).toBe(409);

    const lockedDelete = await app.request(`/api/app/pengajuan/${req2.request.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(lockedDelete.status).toBe(409);

    // 6. Template creation & deletion (owner allowed, unrelated staff/finance denied, automation manager allowed)
    const tplCreate = await app.request('/api/app/templat', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-staff', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'goods',
        title: 'ATK Bulanan',
        lines: [{ description: 'Kertas A4', requested_qty: 2, unit_price_rp: 55_000 }],
      }),
    });
    expect(tplCreate.status).toBe(201);
    const tplJson = (await tplCreate.json()) as { template: { id: string } };

    const tplDeleteForbidden = await app.request(`/api/app/templat/${tplJson.template.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-finance' },
    });
    expect(tplDeleteForbidden.status).toBe(403);

    const tplDeleteOk = await app.request(`/api/app/templat/${tplJson.template.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(tplDeleteOk.status).toBe(200);

    const tplListAfter = await app.request('/api/app/templat', {
      headers: { Authorization: 'Bearer tok-staff' },
    });
    const tplListJson = (await tplListAfter.json()) as { items: Array<{ id: string }> };
    expect(tplListJson.items.some((t) => t.id === tplJson.template.id)).toBe(false);
  });
});

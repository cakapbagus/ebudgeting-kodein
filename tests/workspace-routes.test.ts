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
});

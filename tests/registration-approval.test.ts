import { describe, expect, it } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';

function extractCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/kodein_session=([^;]+)/);
  return match ? `kodein_session=${match[1]}` : '';
}

describe('Registrasi Manual, Google SSO, Approval Admin & Username Opsional', () => {
  it('registrasi manual tanpa username -> pending -> approve admin -> login email -> set username -> login username', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // 1. Daftar manual tanpa username
    const regRes = await app.request('/api/app/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'calon.guru@gmail.com',
        display_name: 'Calon Guru',
        password: 'PasswordAman2027!',
      }),
    });
    expect(regRes.status).toBe(201);
    const regData = (await regRes.json()) as { user: { id: string; status: string; username: string | null } };
    expect(regData.user.status).toBe('pending');
    expect(regData.user.username).toBeNull();

    // 2. Login sebelum di-approve -> 403 ACCOUNT_PENDING
    const pendingLogin = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'calon.guru@gmail.com',
        password: 'PasswordAman2027!',
      }),
    });
    expect(pendingLogin.status).toBe(403);

    // 3. Admin menyetujui akun dengan peran utama + peran tambahan
    const invalidApproveRes = await app.request(`/api/app/pengguna/${regData.user.id}/approve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ roles: ['staff', 'finance'] }),
    });
    expect(invalidApproveRes.status).toBe(400);

    const noPrimaryApproveRes = await app.request(`/api/app/pengguna/${regData.user.id}/approve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ roles: ['admin', 'pic_project'] }),
    });
    expect(noPrimaryApproveRes.status).toBe(400);

    const approveRes = await app.request(`/api/app/pengguna/${regData.user.id}/approve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ roles: ['staff', 'pic_project'] }),
    });
    expect(approveRes.status).toBe(200);
    expect((await approveRes.json()).user.roles).toEqual(['staff', 'pic_project']);

    // 4. Login pakai email -> berhasil
    const emailLogin = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'calon.guru@gmail.com',
        password: 'PasswordAman2027!',
      }),
    });
    expect(emailLogin.status).toBe(200);
    const cookie = extractCookie(emailLogin);

    // 5. User menyetel username opsional di menu Akun
    const setUsernameRes = await app.request('/api/app/akun/username', {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'calonguru' }),
    });
    expect(setUsernameRes.status).toBe(200);

    // 6. Kini bisa login pakai username
    const usernameLogin = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'calonguru',
        password: 'PasswordAman2027!',
      }),
    });
    expect(usernameLogin.status).toBe(200);

    const userPath = `/api/app/pengguna/${regData.user.id}`;
    const adminHeaders = { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' };
    const editRoles = await app.request(userPath, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ roles: ['staff'] }),
    });
    expect(editRoles.status).toBe(200);
    expect((await editRoles.json()).roles).toEqual(['staff']);

    const remove = await app.request(userPath, { method: 'DELETE', headers: adminHeaders });
    expect(remove.status).toBe(404);
    expect(store.listUsers().find((user) => user.id === regData.user.id)?.status).toBe('active');
  });

  it('registrasi Google SSO -> langsung tautkan Gmail -> pending -> approve -> masuk Google SSO', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    // 1. Daftar lewat Google SSO (simulasi lokal)
    const googleReg = await app.request('/api/app/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'staf.baru@gmail.com',
        display_name: 'Staf Google',
        dev_simulation: true,
      }),
    });
    expect(googleReg.status).toBe(201);
    const regData = (await googleReg.json()) as {
      pending: boolean;
      user: { id: string; google_linked: boolean; status: string };
    };
    expect(regData.pending).toBe(true);
    expect(regData.user.google_linked).toBe(true);
    expect(regData.user.status).toBe('pending');

    // 2. Admin approve
    const approveRes = await app.request(`/api/app/pengguna/${regData.user.id}/approve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ roles: ['staff'] }),
    });
    expect(approveRes.status).toBe(200);

    // 3. Masuk lagi lewat Google SSO -> langsung mendapat sesi
    const googleLogin = await app.request('/api/app/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'staf.baru@gmail.com',
        dev_simulation: true,
      }),
    });
    expect(googleLogin.status).toBe(200);
    expect(extractCookie(googleLogin)).toContain('kodein_session=');
  });
});

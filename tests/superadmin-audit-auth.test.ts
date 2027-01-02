import { describe, expect, it } from 'bun:test';
import { generateTotpCode, hashPassword } from '../src/server/access/crypto';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';
import { hasRolePermission, SUPERADMIN_ROLE } from '../src/shared/permissions';

function extractCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/kodein_session=([^;]+)/);
  return match ? `kodein_session=${match[1]}` : '';
}

describe('Superadmin via ENV, Auth Login/TOTP, User Management & Forensic Audit', () => {
  it('superadmin hanya memiliki izin identity.manage dan audit.read', () => {
    expect(hasRolePermission(SUPERADMIN_ROLE, 'identity.manage')).toBe(true);
    expect(hasRolePermission(SUPERADMIN_ROLE, 'audit.read')).toBe(true);
    expect(hasRolePermission(SUPERADMIN_ROLE, 'budget.read')).toBe(false);
    expect(hasRolePermission(SUPERADMIN_ROLE, 'payment.execute')).toBe(false);
    expect(hasRolePermission(SUPERADMIN_ROLE, 'request.goods.create')).toBe(false);
    expect(hasRolePermission(SUPERADMIN_ROLE, 'api.keys.manage')).toBe(false);
  });

  it('alur lengkap: login superadmin -> wajib setup TOTP -> buat user -> forensik audit & hash chain', async () => {
    const prevUsername = process.env.SUPERADMIN_USERNAME;
    const prevEmail = process.env.SUPERADMIN_EMAIL;
    const prevHash = process.env.SUPERADMIN_PASSWORD_HASH;
    process.env.SUPERADMIN_USERNAME = 'superadmin';
    delete process.env.SUPERADMIN_EMAIL;
    process.env.SUPERADMIN_PASSWORD_HASH = hashPassword('SuperSecret2027!');

    try {
      const store = new AccessStore();
      store.seedDefaultUsers();
      const app = createApp({ accessStore: store });

      // 1. Login gagal dicatat ke audit forensik
      const badLogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
        body: JSON.stringify({
          username: 'superadmin',
          password: 'wrong-password',
        }),
      });
      expect(badLogin.status).toBe(401);

      // 2. Login berhasil -> membutuhkan setup TOTP pertama kali
      const goodLogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
        body: JSON.stringify({
          username: 'superadmin',
          password: 'SuperSecret2027!',
        }),
      });
      expect(goodLogin.status).toBe(200);
      const loginData = (await goodLogin.json()) as {
        active_role: string;
        requires_totp_setup: boolean;
      };
      expect(loginData.active_role).toBe('superadmin');
      expect(loginData.requires_totp_setup).toBe(true);

      const cookie = extractCookie(goodLogin);
      expect(cookie).toContain('kodein_session=');

      // 3. Sebelum TOTP selesai, akses /pengguna ditolak (403 MFA_REQUIRED)
      const blockedBeforeMfa = await app.request('/api/app/pengguna', {
        headers: { Cookie: cookie },
      });
      expect(blockedBeforeMfa.status).toBe(403);

      // 4. Mulai setup TOTP -> dapat secret & 8 recovery codes
      const setupRes = await app.request('/api/app/auth/totp/setup', {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(setupRes.status).toBe(200);
      const setupData = (await setupRes.json()) as {
        secret: string;
        otpauth_uri: string;
        recovery_codes: string[];
      };
      expect(setupData.recovery_codes).toHaveLength(8);
      expect(setupData.otpauth_uri).toContain('otpauth://totp/');

      // 5. Konfirmasi TOTP dengan kode 6 digit valid
      const code = generateTotpCode(setupData.secret);
      const confirmRes = await app.request('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      expect(confirmRes.status).toBe(200);

      // 6. Sekarang superadmin bisa membuat user baru -> dapat temp_password
      const createUserRes = await app.request('/api/app/pengguna', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'gurubaru',
          display_name: 'Guru Baru',
          roles: ['staff'],
        }),
      });
      expect(createUserRes.status).toBe(201);
      const created = (await createUserRes.json()) as {
        user: { id: string; username: string };
        temp_password: string;
      };
      expect(created.temp_password.length).toBeGreaterThanOrEqual(10);

      for (const { username, optionalFields } of [
        { username: 'tanpa.profil', optionalFields: {} },
        {
          username: 'profil.kosong',
          optionalFields: { display_name: '  ' },
        },
      ]) {
        const response = await app.request('/api/app/pengguna', {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, roles: ['staff'], ...optionalFields }),
        });
        expect(response.status).toBe(201);
        const account = await response.json();
        expect(account.user.username).toBe(username);
        expect(account.user.display_name).toBe(username);

        const login = await app.request('/api/app/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password: account.temp_password }),
        });
        expect(login.status).toBe(200);
        const loginData = await login.json();
        expect(loginData.requires_password_change).toBe(true);
        expect(loginData.profile.requires_display_name).toBe(true);

        const profileCookie = extractCookie(login);
        const changePassword = (display_name?: string) =>
          app.request('/api/app/auth/change-password', {
            method: 'POST',
            headers: { Cookie: profileCookie, 'Content-Type': 'application/json' },
            body: JSON.stringify({ new_password: 'PasswordProfilAman2027!', display_name }),
          });
        expect((await changePassword()).status).toBe(400);
        expect((await changePassword('  ')).status).toBe(400);
        expect((await changePassword('  Guru Baru  ')).status).toBe(200);

        const sessionRes = await app.request('/api/app/auth/session', {
          headers: { Cookie: profileCookie },
        });
        const sessionData = await sessionRes.json();
        expect(sessionData.requires_password_change).toBe(false);
        expect(sessionData.profile.requires_display_name).toBe(false);
        expect(sessionData.profile.display_name).toBe('Guru Baru');
      }

      // 7. User baru login dengan temp_password -> wajib ganti password
      const userLogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'gurubaru',
          password: created.temp_password,
        }),
      });
      expect(userLogin.status).toBe(200);
      const userLoginData = (await userLogin.json()) as { requires_password_change: boolean };
      expect(userLoginData.requires_password_change).toBe(true);
      const userCookie = extractCookie(userLogin);

      // User baru ganti password
      const changePassRes = await app.request('/api/app/auth/change-password', {
        method: 'POST',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_password: 'PasswordBaruAman2027!' }),
      });
      expect(changePassRes.status).toBe(200);

      const regularChangeWithoutCurrent = await app.request('/api/app/auth/change-password', {
        method: 'POST',
        headers: { Cookie: userCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_password: 'PasswordLainAman2027!' }),
      });
      expect(regularChangeWithoutCurrent.status).toBe(400);

      // 8. Superadmin reset password user -> sesi user dicabut otomatis
      const resetRes = await app.request(`/api/app/pengguna/${created.user.id}/reset-password`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(resetRes.status).toBe(200);
      const resetData = (await resetRes.json()) as { revoked_sessions: number };
      expect(resetData.revoked_sessions).toBe(1);

      // Sesi lama user sudah tidak berlaku
      const afterRevoke = await app.request('/api/app/akun', {
        headers: { Cookie: userCookie },
      });
      expect(afterRevoke.status).toBe(401);

      // 9. Superadmin verifikasi integritas hash chain audit & ekspor CSV
      const verifyRes = await app.request('/api/app/audit/verify', {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(verifyRes.status).toBe(200);
      const verifyData = (await verifyRes.json()) as { valid: boolean; totalEntries: number };
      expect(verifyData.valid).toBe(true);
      expect(verifyData.totalEntries).toBeGreaterThanOrEqual(6);

      const [firstPage, secondPage, fullList] = await Promise.all(
        ['&page=1&limit=1', '&page=2&limit=1', ''].map(async (query) => {
          const response = await app.request(`/api/app/audit?action=auth.login${query}`, {
            headers: { Cookie: cookie },
          });
          expect(response.status).toBe(200);
          return response.json();
        }),
      );
      expect(fullList.items.length).toBeGreaterThanOrEqual(2);
      expect(firstPage.items).toEqual(fullList.items.slice(0, 1));
      expect(secondPage.items).toEqual(fullList.items.slice(1, 2));
      expect(secondPage.pagination).toEqual({
        page: 2,
        totalPages: fullList.items.length,
        total: fullList.items.length,
      });

      const exportRes = await app.request('/api/app/audit/export?format=csv', {
        headers: { Cookie: cookie },
      });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-type')).toContain('text/csv');
      const csvText = await exportRes.text();
      expect(csvText).toContain('entry_hash');
      expect(csvText).toContain('auth.login');
    } finally {
      if (prevUsername === undefined) delete process.env.SUPERADMIN_USERNAME;
      else process.env.SUPERADMIN_USERNAME = prevUsername;
      if (prevEmail === undefined) delete process.env.SUPERADMIN_EMAIL;
      else process.env.SUPERADMIN_EMAIL = prevEmail;
      if (prevHash === undefined) delete process.env.SUPERADMIN_PASSWORD_HASH;
      else process.env.SUPERADMIN_PASSWORD_HASH = prevHash;
    }
  });
});

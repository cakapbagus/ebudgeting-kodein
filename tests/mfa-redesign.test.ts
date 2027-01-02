import { describe, expect, it } from 'bun:test';
import { generateTotpCode, hashPassword } from '../src/server/access/crypto';
import { AccessStore } from '../src/server/access/store';
import { resolveWebAuthnConfig } from '../src/server/access/webauthn';
import { createApp } from '../src/server/app';

function makeTestApp() {
  const accessStore = new AccessStore();
  accessStore.seedDefaultUsers();
  const app = createApp({ accessStore });
  return { app, accessStore };
}

function cookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  return raw.split(';')[0] ?? '';
}

describe('MFA Redesign: Passkeys, TOTP, Recovery Codes, Fresh Verification & Superadmin Reset', () => {
  it('validates server-configured WebAuthn RP/origin for production, preview, and development', () => {
    // Production missing config -> error
    const prodMissing = resolveWebAuthnConfig({ APP_ENV: 'production' });
    expect('error' in prodMissing).toBe(true);

    // Production with localhost -> rejected
    const prodLocal = resolveWebAuthnConfig({
      APP_ENV: 'production',
      WEBAUTHN_RP_ID: 'localhost',
      WEBAUTHN_ORIGINS: 'https://localhost',
    });
    expect('error' in prodLocal).toBe(true);

    // Production with mismatched origin -> rejected
    const prodMismatch = resolveWebAuthnConfig({
      APP_ENV: 'production',
      WEBAUTHN_RP_ID: 'anggaran.kodein.sch.id',
      WEBAUTHN_ORIGINS: 'https://evil.example.com',
    });
    expect('error' in prodMismatch).toBe(true);

    // Production valid
    const prodOk = resolveWebAuthnConfig({
      APP_ENV: 'production',
      WEBAUTHN_RP_ID: 'kodein.sch.id',
      WEBAUTHN_ORIGINS: 'https://anggaran.kodein.sch.id,https://kodein.sch.id',
    });
    expect('config' in prodOk).toBe(true);
    if ('config' in prodOk) {
      expect(prodOk.config.mode).toBe('production');
      expect(prodOk.config.rpID).toBe('kodein.sch.id');
      expect(prodOk.config.expectedOrigins).toEqual([
        'https://anggaran.kodein.sch.id',
        'https://kodein.sch.id',
      ]);
    }

    // Preview separate config via VERCEL_ENV=preview
    const previewOk = resolveWebAuthnConfig({
      VERCEL_ENV: 'preview',
      VERCEL_URL: 'ebudgeting-pr-42.vercel.app',
    });
    expect('config' in previewOk).toBe(true);
    if ('config' in previewOk) {
      expect(previewOk.config.mode).toBe('preview');
      expect(previewOk.config.rpID).toBe('ebudgeting-pr-42.vercel.app');
      expect(previewOk.config.expectedOrigins).toEqual(['https://ebudgeting-pr-42.vercel.app']);
    }

    // Development default
    const devOk = resolveWebAuthnConfig({ APP_ENV: 'development' });
    expect('config' in devOk).toBe(true);
    if ('config' in devOk) {
      expect(devOk.config.mode).toBe('development');
      expect(devOk.config.rpID).toBe('localhost');
    }
  });

  it('enforces replay-safe challenges and UV mandatory on WebAuthn options', async () => {
    const { app, accessStore } = makeTestApp();
    const loginRes = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'finance1', password: 'KodeinDev2027!' }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = cookieHeader(loginRes);
    const loginBody = (await loginRes.json()) as {
      requires_mfa_setup: boolean;
      requires_mfa_verify: boolean;
    };
    expect(loginBody.requires_mfa_setup).toBe(true);
    expect(loginBody.requires_mfa_verify).toBe(false);

    // Fresh login setup allows passkey registration options without extra reauth
    const optRes = await app.request('/api/app/auth/mfa/passkeys/register/options', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(optRes.status).toBe(200);
    const optBody = (await optRes.json()) as {
      options: {
        challenge: string;
        authenticatorSelection?: { userVerification?: string };
      };
    };
    expect(optBody.options.authenticatorSelection?.userVerification).toBe('required');

    // Replay protection: consuming the same challenge twice fails with CHALLENGE_REPLAYED
    const token = cookie.replace('kodein_session=', '');
    const resolved = accessStore.resolveActor(token, { allowUnverifiedMfa: true });
    expect(resolved.actor).toBeDefined();
    const first = accessStore.consumeMfaChallenge(
      resolved.actor!,
      optBody.options.challenge,
      'passkey_register',
    );
    expect('ok' in first && first.ok).toBe(true);

    const replay = accessStore.consumeMfaChallenge(
      resolved.actor!,
      optBody.options.challenge,
      'passkey_register',
    );
    expect('code' in replay && replay.code).toBe('CHALLENGE_REPLAYED');
  });

  it('protects optional user MFA enrollment with primary reauth, revokes other sessions on first activation, rotates recovery codes, and allows optional disable', async () => {
    const { app } = makeTestApp();

    // Two concurrent sessions for staff1 (optional MFA account)
    const login1 = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'staf1', password: 'KodeinDev2027!' }),
    });
    const cookie1 = cookieHeader(login1);

    const login2 = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'staf1', password: 'KodeinDev2027!' }),
    });
    const cookie2 = cookieHeader(login2);

    // First enrollment for optional user (already mfaVerified=true session) requires primary reauth
    const blockedSetup = await app.request('/api/app/auth/totp/setup', {
      method: 'POST',
      headers: { Cookie: cookie1 },
    });
    expect(blockedSetup.status).toBe(403);
    const blockedBody = (await blockedSetup.json()) as { code: string; required_method: string };
    expect(blockedBody.code).toBe('REAUTH_REQUIRED');
    expect(blockedBody.required_method).toBe('primary');

    // Reauth with password
    const reauthRes = await app.request('/api/app/auth/mfa/reauth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ method: 'password', password: 'KodeinDev2027!' }),
    });
    expect(reauthRes.status).toBe(200);

    // Now TOTP setup succeeds
    const setupRes = await app.request('/api/app/auth/totp/setup', {
      method: 'POST',
      headers: { Cookie: cookie1 },
    });
    expect(setupRes.status).toBe(200);
    const setupBody = (await setupRes.json()) as { secret: string; recovery_codes: string[] };
    expect(setupBody.recovery_codes.length).toBe(8);

    // Confirm TOTP -> revokes cookie2 (other session)
    const confirmRes = await app.request('/api/app/auth/totp/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ code: generateTotpCode(setupBody.secret) }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmBody = (await confirmRes.json()) as { revoked_other_sessions: number };
    expect(confirmBody.revoked_other_sessions).toBe(1);

    // cookie2 should now be revoked
    const sess2Res = await app.request('/api/app/akun', {
      headers: { Cookie: cookie2 },
    });
    expect(sess2Res.status).toBe(401);

    // Rotate recovery codes
    const regenRes = await app.request('/api/app/auth/mfa/recovery-codes/regenerate', {
      method: 'POST',
      headers: { Cookie: cookie1 },
    });
    expect(regenRes.status).toBe(200);
    const regenBody = (await regenRes.json()) as { recovery_codes: string[] };
    expect(regenBody.recovery_codes.length).toBe(8);
    expect(regenBody.recovery_codes[0]).not.toBe(setupBody.recovery_codes[0]);

    // Optional user can disable TOTP (last method)
    const disableRes = await app.request('/api/app/auth/mfa/totp', {
      method: 'DELETE',
      headers: { Cookie: cookie1 },
    });
    expect(disableRes.status).toBe(200);
    const disableBody = (await disableRes.json()) as { ok: boolean; mfa_enabled: boolean };
    expect(disableBody.mfa_enabled).toBe(false);
  });

  it('blocks role switch to MFA-required role without verified MFA and enforces last method on required accounts', async () => {
    const { app, accessStore } = makeTestApp();
    // Give staf1 an additional MFA-required role 'admin'
    const staff = accessStore.users.get('u-staff-1')!;
    staff.roles = ['staff', 'admin'];

    const loginRes = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'staf1', password: 'KodeinDev2027!' }),
    });
    const cookie = cookieHeader(loginRes);
    const loginBody = await loginRes.json();
    const staffSetup = await app.request('/api/app/auth/totp/setup', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(staffSetup.status).toBe(200);
    expect(loginBody.requires_mfa_setup).toBe(true);

    const switchRes = await app.request('/api/app/akun/peran-aktif', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(switchRes.status).toBe(403);
    const switchBody = (await switchRes.json()) as { code: string };
    expect(switchBody.code).toBe('MFA_SETUP_REQUIRED');

    // Enroll TOTP on finance1 (required account) -> cannot disable last method
    const finLogin = await app.request('/api/app/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'finance1', password: 'KodeinDev2027!' }),
    });
    const finCookie = cookieHeader(finLogin);
    const finSetup = await app.request('/api/app/auth/totp/setup', {
      method: 'POST',
      headers: { Cookie: finCookie },
    });
    const { secret } = (await finSetup.json()) as { secret: string };
    await app.request('/api/app/auth/totp/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: finCookie },
      body: JSON.stringify({ code: generateTotpCode(secret) }),
    });

    const disableFin = await app.request('/api/app/auth/mfa/totp', {
      method: 'DELETE',
      headers: { Cookie: finCookie },
    });
    expect(disableFin.status).toBe(409);
    const disableFinBody = (await disableFin.json()) as { code: string };
    expect(disableFinBody.code).toBe('MFA_LAST_METHOD_REQUIRED');
  });

  it('allows admin and superadmin to perform audited user MFA resets with session revocation and mandatory re-enrollment', async () => {
    const prevUser = process.env.SUPERADMIN_USERNAME;
    const prevHash = process.env.SUPERADMIN_PASSWORD_HASH;
    process.env.SUPERADMIN_USERNAME = 'supermfa';
    process.env.SUPERADMIN_PASSWORD_HASH = hashPassword('SuperSecret2027!');

    try {
      const { app, accessStore } = makeTestApp();

      // 1. Finance1 enrolls TOTP
      const finLogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'finance1', password: 'KodeinDev2027!' }),
      });
      const finCookie = cookieHeader(finLogin);
      const finSetup = await app.request('/api/app/auth/totp/setup', {
        method: 'POST',
        headers: { Cookie: finCookie },
      });
      const finSecret = ((await finSetup.json()) as { secret: string }).secret;
      await app.request('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: finCookie },
        body: JSON.stringify({ code: generateTotpCode(finSecret) }),
      });

      // 2. Non-admin (finance) CANNOT reset MFA, and admin CANNOT self-reset or reset superadmin
      const nonAdminReset = await app.request('/api/app/pengguna/u-finance-1/reset-mfa', {
        method: 'POST',
        headers: { Cookie: finCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'coba reset' }),
      });
      expect(nonAdminReset.status).toBe(403);

      const unverifiedReset = await app.request('/api/app/pengguna/u-finance-1/reset-mfa', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-admin' },
      });
      expect(unverifiedReset.status).toBe(403);

      const adminLogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin1', password: 'KodeinDev2027!' }),
      });
      expect(adminLogin.status).toBe(200);
      const adminCookie = cookieHeader(adminLogin);
      const adminSetup = await app.request('/api/app/auth/totp/setup', {
        method: 'POST',
        headers: { Cookie: adminCookie },
      });
      const adminSecret = ((await adminSetup.json()) as { secret: string }).secret;
      const adminConfirm = await app.request('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ code: generateTotpCode(adminSecret) }),
      });
      expect(adminConfirm.status).toBe(200);

      for (const target of ['u-admin-1', 'env-superadmin']) {
        const forbiddenReset = await app.request(`/api/app/pengguna/${target}/reset-mfa`, {
          method: 'POST',
          headers: { Cookie: adminCookie },
        });
        expect(forbiddenReset.status).toBe(403);
        expect(await forbiddenReset.json()).toMatchObject({ code: 'FORBIDDEN' });
      }

      const adminReset = await app.request('/api/app/pengguna/u-finance-1/reset-mfa', {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'kehilangan perangkat' }),
      });
      expect(adminReset.status).toBe(200);
      expect((await app.request('/api/app/akun', { headers: { Cookie: finCookie } })).status).toBe(401);

      // Re-enroll finance1 so superadmin reset path is also tested below
      const finLogin2 = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'finance1', password: 'KodeinDev2027!' }),
      });
      const finCookie2 = cookieHeader(finLogin2);
      const finSetup2 = await app.request('/api/app/auth/totp/setup', {
        method: 'POST',
        headers: { Cookie: finCookie2 },
      });
      const finSecret2 = ((await finSetup2.json()) as { secret: string }).secret;
      await app.request('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: finCookie2 },
        body: JSON.stringify({ code: generateTotpCode(finSecret2) }),
      });

      // 3. Superadmin logs in & completes TOTP setup
      const superLogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'supermfa', password: 'SuperSecret2027!' }),
      });
      const superCookie = cookieHeader(superLogin);
      const superSetup = await app.request('/api/app/auth/totp/setup', {
        method: 'POST',
        headers: { Cookie: superCookie },
      });
      const superSecret = ((await superSetup.json()) as { secret: string }).secret;
      await app.request('/api/app/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: superCookie },
        body: JSON.stringify({ code: generateTotpCode(superSecret) }),
      });

      // 4. Superadmin resets finance1 MFA
      const resetRes = await app.request('/api/app/pengguna/u-finance-1/reset-mfa', {
        method: 'POST',
        headers: { Cookie: superCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'HP hilang' }),
      });
      expect(resetRes.status).toBe(200);
      const resetBody = (await resetRes.json()) as {
        ok: boolean;
        revoked_sessions: number;
      };
      expect(resetBody.ok).toBe(true);
      expect(resetBody.revoked_sessions).toBeGreaterThanOrEqual(1);

      // 5. Finance1's old session is revoked
      const oldFinReq = await app.request('/api/app/akun', {
        headers: { Cookie: finCookie2 },
      });
      expect(oldFinReq.status).toBe(401);

      // 6. Finance1's next login requires mandatory MFA re-enrollment
      const finRelogin = await app.request('/api/app/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'finance1', password: 'KodeinDev2027!' }),
      });
      expect(finRelogin.status).toBe(200);
      const finReloginBody = (await finRelogin.json()) as {
        requires_mfa_setup: boolean;
        requires_mfa_verify: boolean;
      };
      expect(finReloginBody.requires_mfa_setup).toBe(true);
      expect(finReloginBody.requires_mfa_verify).toBe(false);

      // 7. Forensic audit logged user.mfa.reset
      const auditEntries = accessStore.forensicAudit.list({ action: 'user.mfa.reset' });
      expect(auditEntries).toHaveLength(2);
      expect(auditEntries).toEqual(expect.arrayContaining([
        expect.objectContaining({ actorRole: 'admin', targetId: 'u-finance-1' }),
        expect.objectContaining({ actorRole: 'superadmin', targetId: 'u-finance-1' }),
      ]));
    } finally {
      if (prevUser === undefined) delete process.env.SUPERADMIN_USERNAME;
      else process.env.SUPERADMIN_USERNAME = prevUser;
      if (prevHash === undefined) delete process.env.SUPERADMIN_PASSWORD_HASH;
      else process.env.SUPERADMIN_PASSWORD_HASH = prevHash;
    }
  });
});

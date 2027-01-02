import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  PERMISSIONS,
  ROLES,
  type RoleCode,
  SUPERADMIN_ROLE,
  validateRoleSelection,
} from '../../shared/permissions.js';
import { MIN_PASSWORD_LENGTH } from '../access/crypto.js';
import { googleTokensSchema, verifyGoogleIdentity } from '../access/google.js';
import {
  type AppEnv,
  extractSessionToken,
  requireAuth,
  requirePermission,
  SESSION_COOKIE_NAME,
} from '../access/middleware.js';
import {
  FailureRateLimiter,
  extractClientIp,
  hasTriggeredHoneypot,
} from '../access/security.js';
import { type AccessStore, SUPERADMIN_USER_ID } from '../access/store.js';

const loginSchema = z
  .object({
    username: z.string().trim().min(1).optional(),
    identifier: z.string().trim().min(1).optional(),
    password: z.string().min(1),
  })
  .refine((data) => Boolean(data.username || data.identifier), {
    message: 'Username wajib diisi.',
  });

const googleAuthSchema = googleTokensSchema.partial().extend({
  email: z.string().email().optional(),
  display_name: z.string().trim().max(100).optional(),
  dev_simulation: z.boolean().optional(),
});

const updateUsernameSchema = z.object({
  username: z.string().trim().min(3).max(40),
  password: z.string().min(MIN_PASSWORD_LENGTH).optional(),
});

const approveUserSchema = z.object({
  roles: z.array(z.enum(ROLES)).min(1).optional(),
});

const rejectUserSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});

const totpCodeSchema = z.object({
  code: z.string().trim().min(6).max(20),
});

const reauthSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('password'),
    password: z.string().min(1),
  }),
  z.object({
    method: z.literal('google'),
    access_token: z.string().trim().min(1),
    provider_token: z.string().trim().min(1),
  }),
  z.object({
    method: z.literal('totp'),
    code: z.string().trim().min(6).max(20),
  }),
]);

const passkeyRegisterVerifySchema = z.object({
  response: z.record(z.string(), z.unknown()),
  name: z.string().trim().min(1).max(80).optional(),
});

const passkeyAuthOptionsSchema = z.object({
  purpose: z.enum(['passkey_auth', 'step_up']).optional(),
});

const passkeyAuthVerifySchema = z.object({
  response: z.record(z.string(), z.unknown()),
  purpose: z.enum(['passkey_auth', 'step_up']).optional(),
});

const renamePasskeySchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const resetMfaSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1).optional(),
  new_password: z.string().min(MIN_PASSWORD_LENGTH),
  display_name: z.string().trim().max(100).optional(),
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40),
  display_name: z.string().trim().max(100).optional(),
  roles: z.array(z.enum(ROLES)).min(1),
});

const updateUserSchema = z.object({
  status: z.enum(['active', 'inactive']).optional(),
  roles: z.array(z.enum(ROLES)).min(1).optional(),
  display_name: z.string().trim().min(1).max(100).optional(),
});

const createDelegationSchema = z.object({
  delegate_id: z.string().min(1),
  permission: z.enum(PERMISSIONS),
  limit_rp: z
    .union([z.string().regex(/^[1-9][0-9]*$/), z.number().int().positive()])
    .optional(),
  reason: z.string().trim().min(1),
  starts_at: z.string().datetime(),
  ends_at: z.string().datetime(),
});

export function createAccessRoutes(
  store: AccessStore,
  failureLimiter = new FailureRateLimiter(),
) {
  const router = new Hono<AppEnv>();

  // --- Auth publik (Login / Logout / Session status) ---
  router.post('/auth/login', async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const ip = extractClientIp(c.req.raw.headers);
    const userAgent = c.req.header('user-agent') ?? 'unknown';

    const rl = failureLimiter.check(ip);
    if (!rl.allowed) {
      store.forensicAudit.append({
        actorId: 'anonymous',
        actorUsername: 'anonymous',
        actorRole: 'anonymous',
        action: 'auth.login.rate_limited',
        targetId: ip,
        outcome: 'failure',
        ip,
        userAgent,
        afterSummary: { retry_after_sec: rl.retryAfterSec ?? 60 },
      });
      c.header('Retry-After', String(rl.retryAfterSec ?? 60));
      return c.json(
        {
          code: 'RATE_LIMITED',
          message: 'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa saat.',
          request_id: reqId,
        },
        429,
      );
    }

    const rawBody: unknown = await c.req.json().catch(() => null);
    if (hasTriggeredHoneypot(rawBody)) {
      failureLimiter.recordFailure(ip);
      return c.json(
        { code: 'BOT_DETECTED', message: 'Permintaan tidak valid.', request_id: reqId },
        422,
      );
    }

    const parsed = loginSchema.safeParse(rawBody);
    if (!parsed.success) {
      failureLimiter.recordFailure(ip);
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Username dan password wajib diisi.',
          request_id: reqId,
        },
        422,
      );
    }

    const loginUsername = (parsed.data.username ?? parsed.data.identifier ?? '').trim();
    const result = store.loginWithPassword(loginUsername, parsed.data.password, {
      ip,
      userAgent,
    });
    if ('error' in result) {
      failureLimiter.recordFailure(ip);
      const status =
        result.code === 'ACCOUNT_INACTIVE' ||
        result.code === 'ACCOUNT_PENDING' ||
        result.code === 'ACCOUNT_REJECTED'
          ? 403
          : 401;
      return c.json({ code: result.code, message: result.error, request_id: reqId }, status);
    }

    failureLimiter.recordSuccess(ip);
    setCookie(c, SESSION_COOKIE_NAME, result.sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: process.env.APP_ENV === 'production',
      path: '/',
      maxAge: result.activeRole === SUPERADMIN_ROLE ? 4 * 60 * 60 : 12 * 60 * 60,
    });

    return c.json({
      profile: result.profile,
      active_role: result.activeRole,
      requires_totp_setup: result.requiresTotpSetup,
      requires_totp_verify: result.requiresTotpVerify,
      requires_mfa_setup: result.requiresTotpSetup,
      requires_mfa_verify: result.requiresTotpVerify,
      mfa_methods: {
        totp: result.profile.totp_enabled,
        passkey: result.profile.passkey_count > 0,
      },
      requires_password_change: result.requiresPasswordChange,
      storage_mode: store.storageMode,
    });
  });

  router.post('/auth/google', async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const ip = extractClientIp(c.req.raw.headers);
    const userAgent = c.req.header('user-agent') ?? 'unknown';

    const parsed = googleAuthSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Permintaan Google SSO tidak valid.', request_id: reqId },
        422,
      );
    }

    let email: string | undefined;
    let subject: string | undefined;
    let displayName: string | undefined;

    if (parsed.data.access_token || parsed.data.provider_token) {
      const tokens = googleTokensSchema.safeParse(parsed.data);
      if (!tokens.success) {
        return c.json({ code: 'INVALID_CREDENTIAL', message: 'Token Google SSO tidak lengkap.', request_id: reqId }, 401);
      }
      const identity = await verifyGoogleIdentity(tokens.data);
      if ('error' in identity) {
        return c.json({ code: 'GOOGLE_VERIFICATION_FAILED', message: identity.error, request_id: reqId }, identity.status);
      }
      ({ email, subject, displayName } = identity);
    } else if (
      parsed.data.dev_simulation &&
      process.env.APP_ENV !== 'production' &&
      process.env.NODE_ENV !== 'production' &&
      !process.env.VERCEL
    ) {
      email = parsed.data.email?.toLowerCase();
      subject = email && `local:${email}`;
      displayName = parsed.data.display_name;
    }

    if (!email || !subject) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Email Google tidak ditemukan.', request_id: reqId },
        422,
      );
    }

    const result = await store.registerOrLoginGoogle({ email, subject, displayName }, { ip, userAgent });
    if ('error' in result) {
      return c.json({ code: result.code, message: result.error, request_id: reqId }, result.code === 'ACCOUNT_REFRESH_REQUIRED' ? 503 : 403);
    }

    if (result.pending) {
      return c.json(
        {
          pending: true,
          user: result.user,
          message:
            'Akun Google Anda berhasil didaftarkan dan ditautkan. Menunggu persetujuan admin.',
        },
        201,
      );
    }

    setCookie(c, SESSION_COOKIE_NAME, result.sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: process.env.APP_ENV === 'production',
      path: '/',
      maxAge: 12 * 60 * 60,
    });

    return c.json({
      pending: false,
      profile: result.profile,
      active_role: result.activeRole,
      requires_totp_setup: result.requiresTotpSetup,
      requires_totp_verify: result.requiresTotpVerify,
      requires_mfa_setup: result.requiresTotpSetup,
      requires_mfa_verify: result.requiresTotpVerify,
      mfa_methods: {
        totp: result.profile.totp_enabled,
        passkey: result.profile.passkey_count > 0,
      },
      requires_password_change: result.requiresPasswordChange,
      storage_mode: store.storageMode,
    });
  });

  router.post('/auth/logout', (c) => {
    const token = extractSessionToken(c);
    store.logout(token, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ ok: true });
  });

  router.get('/auth/session', (c) => {
    const token = extractSessionToken(c);
    const resolved = store.resolveActor(token, {
      allowUnverifiedMfa: true,
      allowPasswordChangePending: true,
    });
    if (resolved.error || !resolved.actor) {
      return c.json({ authenticated: false, storage_mode: store.storageMode });
    }
    const { user, activeRole, mfaVerified } = resolved.actor;
    const mfaSummary = store.getMfaSummary(user);
    const requiresMfaSetup =
      (user.id === SUPERADMIN_USER_ID || mfaSummary.required_for_account) && !mfaSummary.enabled;
    const requiresMfaVerify = mfaSummary.enabled && !mfaVerified;
    return c.json({
      authenticated: true,
      profile: store.toSafeUser(user),
      active_role: activeRole,
      mfa_verified: mfaVerified,
      requires_totp_setup: requiresMfaSetup,
      requires_totp_verify: requiresMfaVerify,
      requires_mfa_setup: requiresMfaSetup,
      requires_mfa_verify: requiresMfaVerify,
      mfa: mfaSummary,
      has_password: user.id === SUPERADMIN_USER_ID || Boolean(user.passwordHash),
      requires_password_change: Boolean(user.mustChangePassword),
      storage_mode: store.storageMode,
    });
  });

  router.post(
    '/auth/totp/setup',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const actor = c.get('actor');
      const setup = store.initiateTotpSetup(actor, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in setup) {
        return c.json(
          {
            code: setup.code,
            message: setup.error,
            required_method: setup.requiredMethod,
            request_id: reqId,
          },
          403,
        );
      }
      return c.json({
        secret: setup.secret,
        otpauth_uri: setup.otpauthUri,
        recovery_codes: setup.recoveryCodes,
      });
    },
  );

  router.post(
    '/auth/totp/confirm',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const parsed = totpCodeSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Kode TOTP 6 digit wajib diisi.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = store.confirmTotpSetup(actor, parsed.data.code, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        return c.json({ code: 'INVALID_TOTP', message: res.error, request_id: reqId }, 401);
      }
      return c.json({
        ok: true,
        mfa_verified: true,
        revoked_other_sessions: res.revokedOtherSessions,
      });
    },
  );

  router.post(
    '/auth/totp/verify',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const ip = extractClientIp(c.req.raw.headers);
      const rl = failureLimiter.check(ip);
      if (!rl.allowed) {
        c.header('Retry-After', String(rl.retryAfterSec ?? 60));
        return c.json(
          { code: 'RATE_LIMITED', message: 'Terlalu banyak percobaan gagal.', request_id: reqId },
          429,
        );
      }
      const parsed = totpCodeSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        failureLimiter.recordFailure(ip);
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Kode TOTP atau recovery code wajib diisi.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = store.verifyTotpForSession(actor, parsed.data.code, {
        ip,
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        failureLimiter.recordFailure(ip);
        return c.json({ code: 'INVALID_TOTP', message: res.error, request_id: reqId }, 401);
      }
      failureLimiter.recordSuccess(ip);
      return c.json({ ok: true, mfa_verified: true, used_recovery_code: res.usedRecoveryCode });
    },
  );

  // --- Unified MFA & Passkey (WebAuthn) endpoints ---
  router.get(
    '/auth/mfa/status',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    (c) => {
      const actor = c.get('actor');
      return c.json({
        mfa_verified: actor.mfaVerified,
        ...store.getMfaSummary(actor.user),
      });
    },
  );

  router.post(
    '/auth/mfa/reauth',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const ip = extractClientIp(c.req.raw.headers);
      const userAgent = c.req.header('user-agent') ?? 'unknown';
      const rl = failureLimiter.check(ip);
      if (!rl.allowed) {
        c.header('Retry-After', String(rl.retryAfterSec ?? 60));
        return c.json(
          { code: 'RATE_LIMITED', message: 'Terlalu banyak percobaan gagal.', request_id: reqId },
          429,
        );
      }
      const parsed = reauthSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Payload verifikasi ulang tidak valid.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      if (parsed.data.method === 'password') {
        const res = store.reauthWithPassword(actor, parsed.data.password, { ip, userAgent });
        if ('error' in res) {
          failureLimiter.recordFailure(ip);
          return c.json({ code: 'INVALID_CREDENTIAL', message: res.error, request_id: reqId }, 401);
        }
        failureLimiter.recordSuccess(ip);
        return c.json({ ok: true, method: 'password' });
      }
      if (parsed.data.method === 'google') {
        const identity = await verifyGoogleIdentity({
          access_token: parsed.data.access_token,
          provider_token: parsed.data.provider_token,
        });
        if ('error' in identity) {
          failureLimiter.recordFailure(ip);
          return c.json(
            { code: 'GOOGLE_VERIFICATION_FAILED', message: identity.error, request_id: reqId },
            identity.status,
          );
        }
        const res = store.reauthWithGoogle(actor, identity.subject, { ip, userAgent });
        if ('error' in res) {
          failureLimiter.recordFailure(ip);
          return c.json({ code: 'INVALID_CREDENTIAL', message: res.error, request_id: reqId }, 401);
        }
        failureLimiter.recordSuccess(ip);
        return c.json({ ok: true, method: 'google' });
      }
      // method === 'totp'
      const res = store.verifyTotpForSession(actor, parsed.data.code, { ip, userAgent });
      if ('error' in res) {
        failureLimiter.recordFailure(ip);
        return c.json({ code: 'INVALID_TOTP', message: res.error, request_id: reqId }, 401);
      }
      failureLimiter.recordSuccess(ip);
      return c.json({ ok: true, method: 'totp', used_recovery_code: res.usedRecoveryCode });
    },
  );

  router.post(
    '/auth/mfa/passkeys/register/options',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const actor = c.get('actor');
      const res = await store.initiatePasskeyRegistration(actor, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        const status = res.code === 'WEBAUTHN_CONFIG_ERROR' ? 500 : 403;
        return c.json(
          {
            code: res.code,
            message: res.error,
            ...('requiredMethod' in res ? { required_method: res.requiredMethod } : {}),
            request_id: reqId,
          },
          status,
        );
      }
      return c.json(res);
    },
  );

  router.post(
    '/auth/mfa/passkeys/register/verify',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const parsed = passkeyRegisterVerifySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Payload registrasi passkey tidak valid.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = await store.verifyPasskeyRegistrationForActor(actor, parsed.data, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        const status =
          res.code === 'CONFLICT'
            ? 409
            : res.code === 'WEBAUTHN_CONFIG_ERROR'
              ? 500
              : res.code === 'REAUTH_REQUIRED' || res.code === 'STEP_UP_REQUIRED'
                ? 403
                : 401;
        return c.json(
          {
            code: res.code,
            message: res.error,
            ...('requiredMethod' in res ? { required_method: res.requiredMethod } : {}),
            request_id: reqId,
          },
          status,
        );
      }
      return c.json(
        {
          ok: true,
          mfa_verified: true,
          passkey: res.passkey,
          ...(res.recoveryCodes ? { recovery_codes: res.recoveryCodes } : {}),
          revoked_other_sessions: res.revokedOtherSessions,
        },
        201,
      );
    },
  );

  router.post(
    '/auth/mfa/passkeys/authenticate/options',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const parsed = passkeyAuthOptionsSchema.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) {
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Payload opsi autentikasi passkey tidak valid.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = await store.initiatePasskeyAuthentication(
        actor,
        parsed.data.purpose ?? 'passkey_auth',
        {
          ip: extractClientIp(c.req.raw.headers),
          userAgent: c.req.header('user-agent') ?? 'unknown',
        },
      );
      if ('error' in res) {
        const status = res.code === 'WEBAUTHN_CONFIG_ERROR' ? 500 : 400;
        return c.json({ code: res.code, message: res.error, request_id: reqId }, status);
      }
      return c.json(res);
    },
  );

  router.post(
    '/auth/mfa/passkeys/authenticate/verify',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const ip = extractClientIp(c.req.raw.headers);
      const rl = failureLimiter.check(ip);
      if (!rl.allowed) {
        c.header('Retry-After', String(rl.retryAfterSec ?? 60));
        return c.json(
          { code: 'RATE_LIMITED', message: 'Terlalu banyak percobaan gagal.', request_id: reqId },
          429,
        );
      }
      const parsed = passkeyAuthVerifySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        failureLimiter.recordFailure(ip);
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Payload verifikasi passkey tidak valid.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = await store.verifyPasskeyAuthenticationForActor(actor, parsed.data, {
        ip,
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        failureLimiter.recordFailure(ip);
        const status = res.code === 'WEBAUTHN_CONFIG_ERROR' ? 500 : 401;
        return c.json({ code: res.code, message: res.error, request_id: reqId }, status);
      }
      failureLimiter.recordSuccess(ip);
      return c.json({ ok: true, mfa_verified: true, passkey: res.passkey });
    },
  );

  router.patch(
    '/auth/mfa/passkeys/:id',
    requireAuth(store),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const parsed = renamePasskeySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Nama passkey wajib 1–80 karakter.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = store.renamePasskey(actor, c.req.param('id') ?? '', parsed.data.name, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        return c.json(
          { code: res.code, message: res.error, request_id: reqId },
          res.code === 'NOT_FOUND' ? 404 : 422,
        );
      }
      return c.json({ ok: true, passkey: res.passkey });
    },
  );

  router.delete(
    '/auth/mfa/passkeys/:id',
    requireAuth(store),
    (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const actor = c.get('actor');
      const res = store.deletePasskey(actor, c.req.param('id') ?? '', {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        const status =
          res.code === 'NOT_FOUND'
            ? 404
            : res.code === 'MFA_LAST_METHOD_REQUIRED'
              ? 409
              : 403;
        return c.json(
          {
            code: res.code,
            message: res.error,
            ...('requiredMethod' in res ? { required_method: res.requiredMethod } : {}),
            request_id: reqId,
          },
          status,
        );
      }
      return c.json({ ok: true, mfa_enabled: res.mfa_enabled });
    },
  );

  router.delete(
    '/auth/mfa/totp',
    requireAuth(store),
    (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const actor = c.get('actor');
      const res = store.disableTotp(actor, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        const status =
          res.code === 'MFA_LAST_METHOD_REQUIRED'
            ? 409
            : res.code === 'VALIDATION_ERROR'
              ? 400
              : 403;
        return c.json(
          {
            code: res.code,
            message: res.error,
            ...('requiredMethod' in res ? { required_method: res.requiredMethod } : {}),
            request_id: reqId,
          },
          status,
        );
      }
      return c.json({ ok: true, mfa_enabled: res.mfa_enabled });
    },
  );

  router.post(
    '/auth/mfa/recovery-codes/regenerate',
    requireAuth(store),
    (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const actor = c.get('actor');
      const res = store.regenerateRecoveryCodes(actor, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        const status = res.code === 'MFA_NOT_ENROLLED' ? 400 : 403;
        return c.json(
          {
            code: res.code,
            message: res.error,
            ...('requiredMethod' in res ? { required_method: res.requiredMethod } : {}),
            request_id: reqId,
          },
          status,
        );
      }
      return c.json({ ok: true, recovery_codes: res.recoveryCodes });
    },
  );

  router.post(
    '/auth/mfa/recovery-codes/verify',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const ip = extractClientIp(c.req.raw.headers);
      const rl = failureLimiter.check(ip);
      if (!rl.allowed) {
        c.header('Retry-After', String(rl.retryAfterSec ?? 60));
        return c.json(
          { code: 'RATE_LIMITED', message: 'Terlalu banyak percobaan gagal.', request_id: reqId },
          429,
        );
      }
      const parsed = totpCodeSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        failureLimiter.recordFailure(ip);
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Kode pemulihan wajib diisi.', request_id: reqId },
          422,
        );
      }
      const actor = c.get('actor');
      const res = store.verifyTotpForSession(actor, parsed.data.code, {
        ip,
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res || !res.usedRecoveryCode) {
        failureLimiter.recordFailure(ip);
        return c.json(
          { code: 'INVALID_RECOVERY_CODE', message: 'Kode pemulihan tidak valid.', request_id: reqId },
          401,
        );
      }
      failureLimiter.recordSuccess(ip);
      return c.json({ ok: true, mfa_verified: true, used_recovery_code: true });
    },
  );

  router.post(
    '/auth/change-password',
    requireAuth(store, { allowPasswordChangePending: true }),
    async (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const parsed = changePasswordSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          {
            code: 'VALIDATION_ERROR',
            message: `Password baru minimal ${MIN_PASSWORD_LENGTH} karakter.`,
            request_id: reqId,
          },
          422,
        );
      }
      const actor = c.get('actor');
      const res = store.changeOwnPassword(
        actor,
        parsed.data.current_password,
        parsed.data.new_password,
        parsed.data.display_name,
        {
          ip: extractClientIp(c.req.raw.headers),
          userAgent: c.req.header('user-agent') ?? 'unknown',
        },
      );
      if ('error' in res) {
        return c.json({ code: 'INVALID_CREDENTIAL', message: res.error, request_id: reqId }, 400);
      }
      return c.json({ ok: true });
    },
  );

  router.use('*', requireAuth(store));

  router.get('/akun', async (c) => {
    const actor = c.get('actor');
    return c.json({
      id: actor.user.id,
      username: actor.user.username ?? null,
      display_name: actor.user.displayName,
      active_role: actor.activeRole,
      roles: actor.user.roles,
      mfa_verified: actor.mfaVerified,
      google_linked: await store.readOwnGoogleLink(actor.user),
      google_manageable: actor.user.id !== SUPERADMIN_USER_ID,
      google_can_unlink: Boolean(actor.user.username && actor.user.passwordHash),
      has_password: Boolean(actor.user.passwordHash),
      discord_linked: Boolean(actor.user.discordId && actor.user.discordVerifiedAt),
      discord_id: actor.user.discordId ?? null,
      mfa: store.getMfaSummary(actor.user),
    });
  });

  router.post('/akun/discord', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { discord_id?: string } | null;
    const discordId = body?.discord_id?.trim();
    if (!discordId || !/^\d{17,22}$/.test(discordId)) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Discord User ID harus berupa 17–22 digit angka yang valid.',
          request_id: reqId,
        },
        422,
      );
    }
    const dup = [...store.users.values()].find(
      (u) => u.id !== actor.user.id && u.discordId === discordId,
    );
    if (dup) {
      return c.json(
        { code: 'CONFLICT', message: 'Akun Discord ini sudah tertaut ke pengguna lain.', request_id: reqId },
        409,
      );
    }
    actor.user.discordId = discordId;
    actor.user.discordVerifiedAt = new Date().toISOString();
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'user.discord.link',
      targetId: actor.user.id,
      outcome: 'success',
      afterSummary: { discord_linked: true },
    });
    return c.json({ discord_linked: true, discord_id: discordId });
  });

  router.delete('/akun/discord', (c) => {
    const actor = c.get('actor');
    actor.user.discordId = undefined;
    actor.user.discordVerifiedAt = undefined;
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'user.discord.unlink',
      targetId: actor.user.id,
      outcome: 'success',
      afterSummary: { discord_linked: false },
    });
    return c.json({ discord_linked: false });
  });

  router.post('/akun/google', async (c) => {
    const request_id = c.res.headers.get('X-Request-Id') ?? '';
    const tokens = googleTokensSchema.safeParse(await c.req.json().catch(() => null));
    if (!tokens.success) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Token Google SSO tidak lengkap.', request_id }, 422);
    }
    const identity = await verifyGoogleIdentity(tokens.data);
    if ('error' in identity) {
      return c.json({ code: 'GOOGLE_VERIFICATION_FAILED', message: identity.error, request_id }, identity.status);
    }
    const resolved = store.resolveActor(extractSessionToken(c));
    if (resolved.error || !resolved.actor) {
      return c.json({ code: 'INVALID_CREDENTIAL', message: 'Sesi tidak sah.', request_id }, 401);
    }
    const result = await store.updateOwnGoogleLink(resolved.actor, identity, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in result) {
      return c.json({ code: 'GOOGLE_LINK_DENIED', message: result.error, request_id }, 'duplicate' in result ? 409 : 403);
    }
    return c.json({ google_linked: true });
  });

  router.delete('/akun/google', async (c) => {
    const request_id = c.res.headers.get('X-Request-Id') ?? '';
    const result = await store.updateOwnGoogleLink(c.get('actor'), null, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in result) {
      return c.json({ code: 'GOOGLE_UNLINK_DENIED', message: result.error, request_id }, 409);
    }
    return c.json({ google_linked: false });
  });

  router.patch('/akun/username', async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const parsed = updateUsernameSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: `Username harus 3–40 karakter dan password minimal ${MIN_PASSWORD_LENGTH} karakter jika diisi.`,
          request_id: reqId,
        },
        422,
      );
    }
    const actor = c.get('actor');
    const res = store.updateOwnUsername(
      actor,
      parsed.data.username,
      {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      },
      parsed.data.password,
    );
    if ('error' in res) {
      return c.json(
        { code: res.validation ? 'VALIDATION_ERROR' : 'CONFLICT', message: res.error, request_id: reqId },
        res.validation ? 422 : 409,
      );
    }
    return c.json({ user: res.user });
  });

  router.patch('/akun/peran-aktif', async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { role?: string } | null;
    const nextRole = body?.role;
    if (!nextRole || !ROLES.includes(nextRole as RoleCode)) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Peran tidak valid.', request_id: reqId },
        422,
      );
    }
    const token = extractSessionToken(c);
    if (!token) {
      return c.json(
        { code: 'INVALID_CREDENTIAL', message: 'Sesi tidak sah.', request_id: reqId },
        401,
      );
    }
    const res = store.switchActiveRole(token, nextRole as RoleCode);
    if ('error' in res) {
      return c.json({ code: res.code ?? 'FORBIDDEN', message: res.error, request_id: reqId }, 403);
    }
    return c.json({ active_role: res.activeRole });
  });

  router.get('/pengguna', requirePermission(store, 'identity.manage'), (c) => {
    return c.json({ items: store.listUsers() });
  });

  router.post('/pengguna', requirePermission(store, 'identity.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const parsed = createUserSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Data pengguna tidak valid.', request_id: reqId },
        422,
      );
    }
    const roleCheck = validateRoleSelection(parsed.data.roles);
    if (!roleCheck.ok) {
      return c.json(
        { code: 'INVALID_ROLE_COMBINATION', message: roleCheck.message, request_id: reqId },
        400,
      );
    }
    const actor = c.get('actor');
    const created = store.createUser(
      actor,
      {
        username: parsed.data.username,
        displayName: parsed.data.display_name,
        roles: parsed.data.roles,
      },
      {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      },
    );
    if ('error' in created) {
      return c.json({ code: 'CONFLICT', message: created.error, request_id: reqId }, 409);
    }
    return c.json({ user: created.user, temp_password: created.tempPassword }, 201);
  });

  router.patch('/pengguna/:id', requirePermission(store, 'identity.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const id = c.req.param('id') ?? '';
    const parsed = updateUserSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Data pembaruan tidak valid.', request_id: reqId },
        422,
      );
    }
    if (parsed.data.roles) {
      const roleCheck = validateRoleSelection(parsed.data.roles);
      if (!roleCheck.ok) {
        return c.json(
          { code: 'INVALID_ROLE_COMBINATION', message: roleCheck.message, request_id: reqId },
          400,
        );
      }
    }
    const actor = c.get('actor');
    const updated = store.updateUser(
      actor,
      id,
      {
        status: parsed.data.status,
        roles: parsed.data.roles,
        displayName: parsed.data.display_name,
      },
      {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      },
    );
    if ('error' in updated) {
      return c.json(
        { code: updated.code, message: updated.error, request_id: reqId },
        updated.code === 'FORBIDDEN' ? 403 : 404,
      );
    }
    return c.json({
      id: updated.user.id,
      status: updated.user.status,
      roles: updated.user.roles,
      revoked_sessions: updated.revokedSessions,
    });
  });

  router.post(
    '/pengguna/:id/reset-password',
    requirePermission(store, 'identity.manage'),
    (c) => {
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const id = c.req.param('id') ?? '';
      const actor = c.get('actor');
      const res = store.resetUserPassword(actor, id, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
      if ('error' in res) {
        return c.json({ code: 'NOT_FOUND', message: res.error, request_id: reqId }, 404);
      }
      return c.json({
        temp_password: res.tempPassword,
        revoked_sessions: res.revokedSessions,
      });
    },
  );

  router.post('/pengguna/:id/cabut-sesi', requirePermission(store, 'identity.manage'), (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const id = c.req.param('id') ?? '';
    const actor = c.get('actor');
    const res = store.revokeUserSessions(actor, id, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in res) {
      return c.json({ code: 'NOT_FOUND', message: res.error, request_id: reqId }, 404);
    }
    return c.json({ revoked_sessions: res.revokedSessions });
  });

  router.post('/pengguna/:id/reset-mfa', requirePermission(store, 'identity.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const id = c.req.param('id') ?? '';
    const parsed = resetMfaSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Alasan reset MFA maksimal 300 karakter.', request_id: reqId },
        422,
      );
    }
    const actor = c.get('actor');
    const res = store.resetUserMfa(actor, id, parsed.data.reason, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in res) {
      const status = res.code === 'NOT_FOUND' ? 404 : 403;
      return c.json(
        {
          code: res.code,
          message: res.error,
          ...('requiredMethod' in res ? { required_method: res.requiredMethod } : {}),
          request_id: reqId,
        },
        status,
      );
    }
    return c.json({
      ok: true,
      user: res.user,
      revoked_sessions: res.revokedSessions,
      removed_passkeys: res.removedPasskeys,
    });
  });

  router.post('/pengguna/:id/approve', requirePermission(store, 'identity.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const id = c.req.param('id') ?? '';
    const parsed = approveUserSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Daftar peran tidak valid.', request_id: reqId },
        422,
      );
    }
    if (parsed.data.roles) {
      const roleCheck = validateRoleSelection(parsed.data.roles);
      if (!roleCheck.ok) {
        return c.json(
          { code: 'INVALID_ROLE_COMBINATION', message: roleCheck.message, request_id: reqId },
          400,
        );
      }
    }
    const actor = c.get('actor');
    const res = store.approveUser(actor, id, parsed.data.roles, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in res) {
      return c.json({ code: 'NOT_FOUND', message: res.error, request_id: reqId }, 404);
    }
    return c.json({ user: res.user });
  });

  router.post('/pengguna/:id/reject', requirePermission(store, 'identity.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const id = c.req.param('id') ?? '';
    const parsed = rejectUserSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Alasan penolakan tidak valid.', request_id: reqId },
        422,
      );
    }
    const actor = c.get('actor');
    const res = store.rejectUser(actor, id, parsed.data.reason, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in res) {
      return c.json({ code: 'NOT_FOUND', message: res.error, request_id: reqId }, 404);
    }
    return c.json({ user: res.user });
  });

  // --- Audit Forensik (audit.read) ---
  router.get('/audit', requirePermission(store, 'audit.read'), (c) => {
    const outcomeParam = c.req.query('outcome');
    const outcome =
      outcomeParam === 'success' || outcomeParam === 'failure' ? outcomeParam : undefined;
    const limitParam = Number(c.req.query('limit') ?? '200');
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 1000) : 200;
    const pageParam = c.req.query('page');
    const matches = store.forensicAudit.list({
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      actor: c.req.query('actor') || undefined,
      action: c.req.query('action') || undefined,
      outcome,
      q: c.req.query('q') || undefined,
      limit: pageParam === undefined ? limit : undefined,
    });
    if (pageParam === undefined) {
      return c.json({ items: matches, storage_mode: store.storageMode });
    }

    const pageSize = Math.max(1, Math.floor(limit));
    const totalPages = Math.max(1, Math.ceil(matches.length / pageSize));
    const requestedPage = Number(pageParam);
    const page = Number.isSafeInteger(requestedPage)
      ? Math.min(totalPages, Math.max(1, requestedPage))
      : 1;
    const offset = (page - 1) * pageSize;
    return c.json({
      items: matches.slice(offset, offset + pageSize),
      storage_mode: store.storageMode,
      pagination: { page, totalPages, total: matches.length },
    });
  });

  router.post('/audit/verify', requirePermission(store, 'audit.read'), (c) => {
    const result = store.forensicAudit.verifyChain();
    const actor = c.get('actor');
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'audit.chain.verify',
      targetId: 'audit_logs',
      outcome: result.valid ? 'success' : 'failure',
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
      afterSummary: result,
    });
    return c.json(result);
  });

  router.get('/audit/export', requirePermission(store, 'audit.read'), (c) => {
    const format = c.req.query('format') === 'csv' ? 'csv' : 'json';
    const outcomeParam = c.req.query('outcome');
    const outcome =
      outcomeParam === 'success' || outcomeParam === 'failure' ? outcomeParam : undefined;
    const items = store.forensicAudit.list({
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      actor: c.req.query('actor') || undefined,
      action: c.req.query('action') || undefined,
      outcome,
      q: c.req.query('q') || undefined,
    });

    const actor = c.get('actor');
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'audit.export',
      targetId: 'audit_logs',
      outcome: 'success',
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
      afterSummary: { format, exported_count: items.length },
    });

    if (format === 'csv') {
      const csv = store.forensicAudit.toCsv(items);
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', 'attachment; filename="audit-trail.csv"');
      return c.body(csv, 200);
    }

    c.header('Content-Disposition', 'attachment; filename="audit-trail.json"');
    return c.json({ exported_at: new Date().toISOString(), count: items.length, items });
  });

  router.get('/delegasi', (c) => {
    const actor = c.get('actor');
    const items = store.listDelegationsForUser(actor.user.id).map((d) => ({
      id: d.id,
      grantor_id: d.grantorId,
      grantor_name: store.users.get(d.grantorId)?.displayName ?? d.grantorId,
      grantor_role: d.grantorRole,
      delegate_id: d.delegateId,
      delegate_name: store.users.get(d.delegateId)?.displayName ?? d.delegateId,
      permission: d.permission,
      limit_rp: d.limitRp !== undefined ? Number(d.limitRp) : null,
      reason: d.reason,
      starts_at: d.startsAt,
      ends_at: d.endsAt,
      revoked_at: d.revokedAt ?? null,
    }));
    const candidates = [...store.users.values()]
      .filter((u) => u.status === 'active' && u.id !== actor.user.id)
      .map((u) => ({
        id: u.id,
        display_name: u.displayName,
        username: u.username ?? null,
        roles: u.roles,
      }));
    return c.json({ items, candidates });
  });

  router.post('/delegasi', requirePermission(store, 'delegation.manage'), async (c) => {
    const parsed = createDelegationSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Data delegasi tidak valid.',
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        422,
      );
    }
    const actor = c.get('actor');
    if (parsed.data.delegate_id === actor.user.id) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Tidak dapat mendelegasikan ke diri sendiri.',
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        422,
      );
    }
    const record = {
      id: crypto.randomUUID(),
      grantorId: actor.user.id,
      grantorRole: actor.activeRole,
      delegateId: parsed.data.delegate_id,
      permission: parsed.data.permission,
      limitRp: parsed.data.limit_rp ? BigInt(parsed.data.limit_rp) : undefined,
      reason: parsed.data.reason,
      startsAt: parsed.data.starts_at,
      endsAt: parsed.data.ends_at,
    };
    store.delegations.set(record.id, record);
    return c.json({ id: record.id, starts_at: record.startsAt, ends_at: record.endsAt }, 201);
  });

  router.delete('/delegasi/:id', requirePermission(store, 'delegation.manage'), (c) => {
    const del = store.delegations.get(c.req.param('id') ?? '');
    if (!del) {
      return c.json(
        {
          code: 'NOT_FOUND',
          message: 'Delegasi tidak ditemukan.',
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        404,
      );
    }
    del.revokedAt = new Date().toISOString();
    return c.body(null, 204);
  });

  return router;
}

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

const loginSchema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1),
});

const registerSchema = z.object({
  email: z.string().email(),
  display_name: z.string().trim().min(1).max(100),
  password: z.string().min(MIN_PASSWORD_LENGTH),
  username: z.string().trim().max(40).optional(),
  requested_role: z.enum(ROLES).optional(),
});

const googleAuthSchema = googleTokensSchema.partial().extend({
  email: z.string().email().optional(),
  display_name: z.string().trim().max(100).optional(),
  dev_simulation: z.boolean().optional(),
});

const updateUsernameSchema = z.object({
  username: z.string().trim().min(3).max(40),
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

const changePasswordSchema = z.object({
  current_password: z.string().min(1).optional(),
  new_password: z.string().min(MIN_PASSWORD_LENGTH),
  display_name: z.string().trim().max(100).optional(),
});

const createUserSchema = z.object({
  email: z.string().email(),
  username: z
    .string()
    .trim()
    .pipe(z.union([z.literal(''), z.string().min(3).max(40)]))
    .optional(),
  display_name: z.string().trim().max(100).optional(),
  roles: z.array(z.enum(ROLES)).min(1),
});

const updateUserSchema = z.object({
  status: z.enum(['active', 'inactive']).optional(),
  roles: z.array(z.enum(ROLES)).min(1).optional(),
  display_name: z.string().trim().min(1).max(100).optional(),
});

const createInviteSchema = z.object({
  email: z.string().email(),
  roles: z.array(z.enum(ROLES)).min(1),
  expires_at: z.string().datetime(),
});

const redeemInviteSchema = googleTokensSchema.partial().extend({
  token: z.string().min(1),
  email: z.string().email(),
  username: z.string().min(3).max(40),
  display_name: z.string().min(1).max(100),
  via_google: z.boolean().default(false),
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

  router.post('/undangan/terima', async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const ip = extractClientIp(c.req.raw.headers);

    const rl = failureLimiter.check(ip);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec ?? 60));
      return c.json(
        {
          code: 'RATE_LIMITED',
          message: 'Terlalu banyak percobaan gagal. Silakan tunggu beberapa saat.',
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

    const parsed = redeemInviteSchema.safeParse(rawBody);
    if (!parsed.success) {
      failureLimiter.recordFailure(ip);
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Data undangan tidak valid.', request_id: reqId },
        422,
      );
    }
    let googleSubject: string | undefined;
    if (parsed.data.via_google) {
      const tokens = googleTokensSchema.safeParse(parsed.data);
      if (!tokens.success) {
        failureLimiter.recordFailure(ip);
        return c.json({ code: 'INVALID_CREDENTIAL', message: 'Token Google SSO tidak lengkap.', request_id: reqId }, 401);
      }
      const identity = await verifyGoogleIdentity(tokens.data);
      if ('error' in identity) {
        failureLimiter.recordFailure(ip);
        return c.json({ code: 'GOOGLE_VERIFICATION_FAILED', message: identity.error, request_id: reqId }, identity.status);
      }
      if (identity.email !== parsed.data.email.toLowerCase()) {
        failureLimiter.recordFailure(ip);
        return c.json({ code: 'GOOGLE_LINK_DENIED', message: 'Email Google harus sama dengan email undangan.', request_id: reqId }, 403);
      }
      if (await store.googleIdentityOwner(identity)) {
        return c.json({ code: 'GOOGLE_LINK_DENIED', message: 'Akun Google ini sudah tertaut.', request_id: reqId }, 409);
      }
      googleSubject = identity.subject;
    }
    const result = store.redeemInvitation({
      rawToken: parsed.data.token,
      email: parsed.data.email,
      username: parsed.data.username,
      displayName: parsed.data.display_name,
      googleSubject,
    });
    if ('error' in result) {
      failureLimiter.recordFailure(ip);
      return c.json({ code: 'INVALID_INVITATION', message: result.error, request_id: reqId }, 409);
    }
    failureLimiter.recordSuccess(ip);
    return c.json({ profile: result.profile, session_token: result.sessionToken }, 201);
  });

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
          message: 'Email/username dan password wajib diisi.',
          request_id: reqId,
        },
        422,
      );
    }

    const result = store.loginWithPassword(parsed.data.identifier, parsed.data.password, {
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
      requires_password_change: result.requiresPasswordChange,
      storage_mode: store.storageMode,
    });
  });

  router.post('/auth/register', async (c) => {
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

    const rawBody: unknown = await c.req.json().catch(() => null);
    if (hasTriggeredHoneypot(rawBody)) {
      failureLimiter.recordFailure(ip);
      return c.json(
        { code: 'BOT_DETECTED', message: 'Permintaan tidak valid.', request_id: reqId },
        422,
      );
    }

    const parsed = registerSchema.safeParse(rawBody);
    if (!parsed.success) {
      failureLimiter.recordFailure(ip);
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: `Data pendaftaran tidak valid (password minimal ${MIN_PASSWORD_LENGTH} karakter).`,
          request_id: reqId,
        },
        422,
      );
    }

    const created = store.registerManual(
      {
        email: parsed.data.email,
        displayName: parsed.data.display_name,
        password: parsed.data.password,
        username: parsed.data.username,
        requestedRole: parsed.data.requested_role,
      },
      { ip, userAgent },
    );
    if ('error' in created) {
      failureLimiter.recordFailure(ip);
      return c.json({ code: 'CONFLICT', message: created.error, request_id: reqId }, 409);
    }

    failureLimiter.recordSuccess(ip);
    return c.json(
      {
        user: created.user,
        message: 'Pendaftaran berhasil. Akun Anda menunggu persetujuan admin.',
      },
      201,
    );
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
    const isSuper = user.id === SUPERADMIN_USER_ID;
    return c.json({
      authenticated: true,
      profile: store.toSafeUser(user),
      active_role: activeRole,
      mfa_verified: mfaVerified,
      requires_totp_setup: isSuper && !store.superadminMfa.totpEnabled,
      requires_totp_verify: (isSuper && store.superadminMfa.totpEnabled && !mfaVerified) || (Boolean(user.totpEnabled) && !mfaVerified),
      requires_password_change: Boolean(user.mustChangePassword),
      storage_mode: store.storageMode,
    });
  });

  router.post(
    '/auth/totp/setup',
    requireAuth(store, { allowUnverifiedMfa: true, allowPasswordChangePending: true }),
    (c) => {
      const actor = c.get('actor');
      const setup = store.initiateTotpSetup(actor, {
        ip: extractClientIp(c.req.raw.headers),
        userAgent: c.req.header('user-agent') ?? 'unknown',
      });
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
      return c.json({ ok: true, mfa_verified: true });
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
      email: actor.user.email,
      username: actor.user.username ?? null,
      display_name: actor.user.displayName,
      active_role: actor.activeRole,
      roles: actor.user.roles,
      mfa_verified: actor.mfaVerified,
      google_linked: await store.readOwnGoogleLink(actor.user),
      google_manageable: actor.user.id !== SUPERADMIN_USER_ID,
      google_can_unlink: Boolean(actor.user.passwordHash),
      discord_linked: Boolean(actor.user.discordId && actor.user.discordVerifiedAt),
      discord_id: actor.user.discordId ?? null,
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
      actorUsername: actor.user.username ?? actor.user.email,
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
      actorUsername: actor.user.username ?? actor.user.email,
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
        { code: 'VALIDATION_ERROR', message: 'Username harus 3–40 karakter.', request_id: reqId },
        422,
      );
    }
    const actor = c.get('actor');
    const res = store.updateOwnUsername(actor, parsed.data.username, {
      ip: extractClientIp(c.req.raw.headers),
      userAgent: c.req.header('user-agent') ?? 'unknown',
    });
    if ('error' in res) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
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
      return c.json({ code: 'FORBIDDEN', message: res.error, request_id: reqId }, 403);
    }
    return c.json({ active_role: res.activeRole });
  });

  router.post('/undangan', requirePermission(store, 'identity.manage'), async (c) => {
    const parsed = createInviteSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Format undangan tidak valid.',
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        422,
      );
    }
    const roleCheck = validateRoleSelection(parsed.data.roles);
    if (!roleCheck.ok) {
      return c.json(
        {
          code: 'INVALID_ROLE_COMBINATION',
          message: roleCheck.message,
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        400,
      );
    }
    const actor = c.get('actor');
    const created = store.createInvitation({
      email: parsed.data.email,
      roles: parsed.data.roles,
      issuedBy: actor.user.id,
      expiresAt: parsed.data.expires_at,
    });
    return c.json(
      { id: created.record.id, token: created.rawToken, expires_at: created.record.expiresAt },
      201,
    );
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
        email: parsed.data.email,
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
      return c.json({ code: 'NOT_FOUND', message: updated.error, request_id: reqId }, 404);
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
    const items = store.forensicAudit.list({
      from: c.req.query('from') || undefined,
      to: c.req.query('to') || undefined,
      actor: c.req.query('actor') || undefined,
      action: c.req.query('action') || undefined,
      outcome,
      q: c.req.query('q') || undefined,
      limit: Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 1000) : 200,
    });
    return c.json({ items, storage_mode: store.storageMode });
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
        email: u.email,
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

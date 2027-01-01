import type { PermissionCode } from '@shared/permissions';
import type { Context, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AccessStore, ActorContext } from './store';

export const SESSION_COOKIE_NAME = 'kodein_session';

export type AppEnv = {
  Variables: {
    actor: ActorContext;
  };
};

export function extractSessionToken(c: Context): string | undefined {
  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  if (cookieToken) {
    return cookieToken.trim();
  }
  const auth = c.req.header('authorization');
  return auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
}

export function requireAuth(
  store: AccessStore,
  opts?: { allowUnverifiedMfa?: boolean; allowPasswordChangePending?: boolean },
) {
  return async (c: Context<AppEnv>, next: Next) => {
    const token = extractSessionToken(c);
    const resolved = store.resolveActor(token, opts);
    if (resolved.error || !resolved.actor) {
      const requestId = c.res.headers.get('X-Request-Id') ?? crypto.randomUUID();
      return c.json(
        {
          code: resolved.error?.code ?? 'INVALID_CREDENTIAL',
          message: resolved.error?.message ?? 'Sesi tidak sah.',
          request_id: requestId,
        },
        resolved.error?.status ?? 401,
      );
    }
    c.set('actor', resolved.actor);
    await next();
  };
}

export function requirePermission(store: AccessStore, permission: PermissionCode) {
  return async (c: Context<AppEnv>, next: Next) => {
    const actor = c.get('actor');
    const check = store.hasPermission(actor, permission);
    if (!check.allowed) {
      const requestId = c.res.headers.get('X-Request-Id') ?? crypto.randomUUID();
      return c.json(
        {
          code: 'FORBIDDEN',
          message: check.reason ?? 'Izin tidak mencukupi.',
          request_id: requestId,
        },
        403,
      );
    }
    await next();
  };
}

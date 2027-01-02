import type { HealthResponse } from '@shared/health';
import { currentWibMonthStart } from '../shared/domain.js';
import { Hono } from 'hono';
import { extractSessionToken } from './access/middleware.js';
import { FailureRateLimiter } from './access/security.js';
import { AccessStore } from './access/store.js';
import { PostgresBusinessPersistence } from './db/business-persistence.js';
import { createAccessRoutes } from './http/access-routes.js';
import { createInternalRoutes } from './http/internal-routes.js';
import { createV1Routes } from './http/v1-routes.js';
import { createWorkspaceRoutes } from './http/workspace-routes.js';
import { ApiKeyManager } from './modules/api-keys.js';
import { AttachmentService } from './modules/attachments.js';
import { FinanceService } from './modules/finance.js';
import { InventoryRefundService } from './modules/inventory-refund.js';
import { NotificationService } from './modules/notifications.js';
import { ReconciliationService } from './modules/reconciliation.js';
import { RequestService } from './modules/requests.js';

function resolveEnvironment(): HealthResponse['environment'] {
  const raw = process.env.APP_ENV ?? process.env.VERCEL_ENV ?? 'development';
  if (raw === 'production' || raw === 'preview') {
    return raw;
  }
  return 'development';
}

export interface AppDependencies {
  accessStore?: AccessStore;
  notifications?: NotificationService;
  apiKeyManager?: ApiKeyManager;
  failureLimiter?: FailureRateLimiter;
  requests?: RequestService;
  finance?: FinanceService;
  inventory?: InventoryRefundService;
  reconciliation?: ReconciliationService;
  attachments?: AttachmentService;
  businessPersistence?: PostgresBusinessPersistence | null;
}

export function createApp(deps?: AppDependencies) {
  const accessStore = deps?.accessStore ?? new AccessStore();
  if (!deps?.accessStore && accessStore.storageMode === 'memory') {
    accessStore.seedDefaultUsers();
  }
  const notifications = deps?.notifications ?? new NotificationService();
  const apiKeyManager = deps?.apiKeyManager ?? new ApiKeyManager();
  const failureLimiter = deps?.failureLimiter ?? new FailureRateLimiter();
  const requests = deps?.requests ?? new RequestService();
  const finance = deps?.finance ?? new FinanceService();
  if (finance.accounts.size === 0) {
    finance.seedDefaultAccounts();
  }
  if (finance.periods.size === 0) {
    finance.openPeriod(currentWibMonthStart());
  }
  const inventory = deps?.inventory ?? new InventoryRefundService(finance);
  const reconciliation = deps?.reconciliation ?? new ReconciliationService(finance);
  const attachments = deps?.attachments ?? new AttachmentService();

  const businessPersistence =
    deps?.businessPersistence !== undefined
      ? deps.businessPersistence
      : accessStore.storageMode === 'postgres' && process.env.DATABASE_URL
        ? new PostgresBusinessPersistence(process.env.DATABASE_URL)
        : null;
  const businessBundle = {
    accessStore,
    requests,
    finance,
    inventory,
    reconciliation,
    notifications,
    attachments,
  };

  const app = new Hono().basePath('/api');

  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? crypto.randomUUID();
    c.header('X-Request-Id', requestId);
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/app/health', (c) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'ebudgeting-kodein',
      environment: resolveEnvironment(),
      timestamp: new Date().toISOString(),
    };
    return c.json(payload, 200);
  });

  app.get('/app/auth/session', async (c, next) => {
    if (!extractSessionToken(c)) {
      return c.json({ authenticated: false, storage_mode: accessStore.storageMode });
    }
    await next();
  });

  app.use('*', async (c, next) => {
    const isWrite = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(c.req.method);
    const needsBusinessSync = Boolean(businessPersistence) && !c.req.path.startsWith('/api/app/auth/');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let finishBusinessRequest: ((shouldPersist?: boolean) => Promise<void>) | null = null;
    try {
      const businessReadyPromise =
        needsBusinessSync && businessPersistence
          ? businessPersistence.beginRequest(businessBundle, isWrite).then((finish) => {
              if (timedOut) {
                void finish(false);
                return null;
              }
              return finish;
            })
          : Promise.resolve(null);
      const [, finish] = await Promise.race([
        Promise.all([accessStore.ensureReady(), businessReadyPromise]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error('READINESS_TIMEOUT'));
          }, 8_000);
        }),
      ]);
      finishBusinessRequest = finish;
    } catch (error) {
      const requestId = c.res.headers.get('X-Request-Id') ?? crypto.randomUUID();
      console.error('[ebudgeting-kodein] PostgreSQL readiness failed', {
        requestId,
        reason: error instanceof Error && error.message === 'READINESS_TIMEOUT' ? 'timeout' : 'error',
      });
      return c.json(
        {
          code: 'DATABASE_UNAVAILABLE',
          message: 'Database belum siap. Silakan coba lagi.',
          request_id: requestId,
        },
        503,
      );
    } finally {
      clearTimeout(timer);
    }

    let handlerFailed = false;
    try {
      await next();
    } catch (err) {
      handlerFailed = true;
      throw err;
    } finally {
      await Promise.all([
        accessStore.flush(),
        finishBusinessRequest ? finishBusinessRequest(!handlerFailed && isWrite) : Promise.resolve(),
      ]);
    }
  });

  app.route('/app', createAccessRoutes(accessStore, failureLimiter));
  app.route(
    '/app',
    createWorkspaceRoutes({
      store: accessStore,
      requests,
      finance,
      inventory,
      reconciliation,
      notifications,
      apiKeyManager,
      attachments,
    }),
  );
  app.route('/v1', createV1Routes(apiKeyManager, { requests, finance, inventory, reconciliation }).router);
  app.route(
    '/internal',
    createInternalRoutes(notifications, undefined, {
      store: accessStore,
      requests,
      finance,
    }),
  );

  app.notFound((c) => {
    const requestId = c.res.headers.get('X-Request-Id') ?? crypto.randomUUID();
    return c.json(
      {
        code: 'NOT_FOUND',
        message: 'Endpoint tidak ditemukan.',
        request_id: requestId,
      },
      404,
    );
  });

  app.onError((_err, c) => {
    const requestId = c.res.headers.get('X-Request-Id') ?? crypto.randomUUID();
    return c.json(
      {
        code: 'INTERNAL_ERROR',
        message: 'Terjadi kesalahan pada server.',
        request_id: requestId,
      },
      500,
    );
  });

  return app;
}

export const app = createApp();

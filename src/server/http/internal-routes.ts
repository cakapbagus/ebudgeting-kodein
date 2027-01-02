import { Hono } from 'hono';
import { currentWibMonthStart, todayWibYmd } from '../../shared/domain.js';
import type { RoleCode } from '../../shared/permissions.js';
import type { AccessStore, ActorContext } from '../access/store.js';
import type { FinanceService } from '../modules/finance.js';
import type { NotificationService } from '../modules/notifications.js';
import type { RequestService } from '../modules/requests.js';

export interface InternalRecurringServices {
  store: AccessStore;
  requests: RequestService;
  finance: FinanceService;
}

export function createInternalRoutes(
  notifications: NotificationService,
  secret = process.env.INTERNAL_CRON_SECRET ?? 'dev-cron-secret',
  recurring?: InternalRecurringServices,
) {
  const router = new Hono();

  router.use('*', async (c, next) => {
    const provided = c.req.header('x-internal-secret');
    if (!provided || provided !== secret) {
      return c.json(
        {
          code: 'INVALID_CREDENTIAL',
          message: 'Kredensial layanan internal tidak sah.',
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        401,
      );
    }
    await next();
  });

  router.post('/outbox/dispatch', async (c) => {
    const result = await notifications.dispatchBatchAsync();
    return c.json(result, 200);
  });

  router.post('/recurring/dispatch', async (c) => {
    if (!recurring) {
      return c.json({ processed: 0, created_request_ids: [], skipped: [] }, 200);
    }
    const body = (await c.req.json().catch(() => ({}))) as { run_date_ymd?: string };
    const runYmd = body?.run_date_ymd?.trim() || todayWibYmd();
    const monthStart = `${runYmd.slice(0, 7)}-01` || currentWibMonthStart();
    const createdRequestIds: string[] = [];
    const skipped: Array<{ template_id: string; reason: string }> = [];

    for (const tpl of recurring.requests.templates.values()) {
      if (!recurring.requests.isTemplateDueOn(tpl, runYmd)) continue;
      const user = recurring.store.users.get(tpl.ownerId);
      if (!user || user.status !== 'active' || user.roles.length === 0) {
        skipped.push({ template_id: tpl.id, reason: 'Pemilik templat tidak aktif.' });
        continue;
      }
      const activeRole: RoleCode =
        tpl.ownerRole && user.roles.includes(tpl.ownerRole)
          ? tpl.ownerRole
          : (user.roles[0] as RoleCode);
      const ownerActor: ActorContext = {
        user,
        activeRole,
        mfaVerified: true,
      };
      const res = recurring.requests.submitFromTemplate(ownerActor, tpl.id, {
        availableBudgetRp: recurring.finance.getAvailableBudget(monthStart),
        markRunYmd: runYmd,
      });
      if (res.error || !res.request) {
        skipped.push({ template_id: tpl.id, reason: res.error ?? 'Gagal mengajukan otomatis.' });
        continue;
      }
      if (res.request.status === 'approved') {
        const evalRes = recurring.finance.evaluateApprovedRequest({
          requestId: res.request.id,
          kind: res.request.kind,
          approvedRp: res.request.totalRp,
          currentMonthStart: monthStart,
          isPersonalFinance: res.request.isPersonalFinance,
        });
        if (evalRes.payment) {
          const payState = evalRes.payment.state;
          if (payState === 'waiting_budget') {
            recurring.requests.syncStatus(res.request.id, 'waiting_budget', 'system-cron', 'Pagu bulan berjalan tidak mencukupi');
          } else if (payState === 'waiting_cash') {
            recurring.requests.syncStatus(res.request.id, 'waiting_cash', 'system-cron', 'Saldo rekening sumber kurang; menunggu transfer kas');
          } else if (payState === 'ready') {
            recurring.requests.syncStatus(res.request.id, 'ready', 'system-cron', 'Pagu & saldo siap; dicadangkan untuk eksekusi');
          }
        }
      }
      notifications.enqueueNewSubmission({
        eventId: crypto.randomUUID(),
        requestId: res.request.id,
        requestNumber: res.request.number ?? res.request.id.slice(0, 8),
        groupChannelId: 'default-group',
        appUrl: '',
      });
      createdRequestIds.push(res.request.id);
    }

    return c.json(
      {
        run_date_ymd: runYmd,
        processed: createdRequestIds.length,
        created_request_ids: createdRequestIds,
        skipped,
      },
      200,
    );
  });

  return router;
}

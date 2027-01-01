import { Hono } from 'hono';
import type { NotificationService } from '../modules/notifications';

export function createInternalRoutes(
  notifications: NotificationService,
  secret = process.env.INTERNAL_CRON_SECRET ?? 'dev-cron-secret',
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

  router.post('/outbox/dispatch', (c) => {
    const result = notifications.dispatchBatch((item) => ({
      ok: true,
      messageId: item.channel === 'discord_group' ? `msg-${item.requestId}` : undefined,
      threadId: item.channel === 'discord_group' ? `thr-${item.requestId}` : undefined,
    }));
    return c.json(result, 200);
  });

  return router;
}

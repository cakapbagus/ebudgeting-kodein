import { createHash } from 'node:crypto';
import { type Context, Hono } from 'hono';
import type { ApiKeyManager, ApiKeyRecord } from '../modules/api-keys';

const CRUD_RESOURCES = [
  'pengajuan',
  'refund',
  'tambahan-anggaran',
  'rekening',
  'barang',
  'lokasi',
] as const;
const READ_ONLY_RESOURCES = ['anggaran', 'saldo', 'jurnal', 'stok'] as const;
const TX_RESOURCES = new Set<string>(['pengajuan', 'refund', 'tambahan-anggaran']);

type V1Env = { Variables: { apiKey: ApiKeyRecord } };

interface StoredDoc {
  id: string;
  version: number;
  status?: string;
  deleted?: boolean;
  data: Record<string, unknown>;
}

export function createV1Routes(keyManager: ApiKeyManager) {
  const router = new Hono<V1Env>();
  const store = new Map<string, Map<string, StoredDoc>>();
  const idempotency = new Map<
    string,
    { digest: string; status: number; body: unknown; etag?: string }
  >();

  for (const res of [...CRUD_RESOURCES, ...READ_ONLY_RESOURCES]) {
    store.set(res, new Map());
  }

  // Seed read-only sample projections
  store.get('anggaran')?.set('00000000-0000-4000-8000-000000000001', {
    id: '00000000-0000-4000-8000-000000000001',
    version: 1,
    data: {
      id: '00000000-0000-4000-8000-000000000001',
      month_start: '2027-01-01',
      balance_rp: '10000000',
      reserved_rp: '0',
      available_rp: '10000000',
    },
  });

  router.use('*', async (c, next) => {
    const auth = c.req.header('authorization');
    const raw = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
    const key = keyManager.authenticate(raw);
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    if (!key) {
      return c.json(
        {
          code: 'INVALID_CREDENTIAL',
          message: 'API key tidak sah atau dicabut.',
          request_id: reqId,
        },
        401,
      );
    }
    const bucket = c.req.method === 'GET' ? 'read' : 'write';
    const rl = keyManager.checkRateLimit(key.id, bucket);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec ?? 60));
      return c.json(
        { code: 'RATE_LIMITED', message: 'Batas permintaan terlampaui.', request_id: reqId },
        429,
      );
    }
    c.set('apiKey', key);
    await next();
  });

  const requireScope = (c: Context<V1Env>, scope: string) => {
    const key = c.get('apiKey');
    if (!key.scopes.has(scope)) {
      return c.json(
        {
          code: 'FORBIDDEN',
          message: `Scope ${scope} tidak diizinkan.`,
          request_id: c.res.headers.get('X-Request-Id') ?? '',
        },
        403,
      );
    }
    return null;
  };

  for (const resource of READ_ONLY_RESOURCES) {
    router.get(`/${resource}`, (c) => {
      const denied = requireScope(c, `${resource}:read`);
      if (denied) return denied;
      const items = [...(store.get(resource)?.values() ?? [])].map((d) => d.data);
      return c.json({ data: items, next_cursor: null }, 200);
    });
    router.get(`/${resource}/:id`, (c) => {
      const denied = requireScope(c, `${resource}:read`);
      if (denied) return denied;
      const doc = store.get(resource)?.get(c.req.param('id') ?? '');
      if (!doc)
        return c.json(
          {
            code: 'NOT_FOUND',
            message: 'Data tidak ditemukan.',
            request_id: c.res.headers.get('X-Request-Id') ?? '',
          },
          404,
        );
      return c.json(doc.data, 200);
    });
  }

  for (const resource of CRUD_RESOURCES) {
    router.get(`/${resource}`, (c) => {
      const denied = requireScope(c, `${resource}:read`);
      if (denied) return denied;
      const items = [...(store.get(resource)?.values() ?? [])]
        .filter((d) => !d.deleted)
        .map((d) => d.data);
      return c.json({ data: items, next_cursor: null }, 200);
    });

    router.get(`/${resource}/:id`, (c) => {
      const denied = requireScope(c, `${resource}:read`);
      if (denied) return denied;
      const doc = store.get(resource)?.get(c.req.param('id') ?? '');
      if (!doc || doc.deleted)
        return c.json(
          {
            code: 'NOT_FOUND',
            message: 'Data tidak ditemukan.',
            request_id: c.res.headers.get('X-Request-Id') ?? '',
          },
          404,
        );
      c.header('ETag', `"${doc.version}"`);
      return c.json(doc.data, 200);
    });

    router.post(`/${resource}`, async (c) => {
      const denied = requireScope(c, `${resource}:create`);
      if (denied) return denied;
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const idemKey = c.req.header('idempotency-key');
      if (!idemKey) {
        return c.json(
          {
            code: 'VALIDATION_ERROR',
            message: 'Header Idempotency-Key wajib diisi.',
            request_id: reqId,
          },
          422,
        );
      }
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return c.json(
          { code: 'INVALID_JSON', message: 'Body JSON tidak valid.', request_id: reqId },
          400,
        );
      }
      if ('status' in body || 'version' in body) {
        return c.json(
          {
            code: 'VALIDATION_ERROR',
            message: 'Kolom status/version dikelola server.',
            request_id: reqId,
          },
          422,
        );
      }

      const key = c.get('apiKey');
      const opKey = `${key.id}:POST:${resource}:${idemKey}`;
      const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
      const prev = idempotency.get(opKey);
      if (prev) {
        if (prev.digest !== digest) {
          return c.json(
            {
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Idempotency-Key dipakai dengan isi berbeda.',
              request_id: reqId,
            },
            409,
          );
        }
        if (prev.etag) c.header('ETag', prev.etag);
        return c.json(prev.body as Record<string, unknown>, prev.status as 201);
      }

      const id = crypto.randomUUID();
      const responseData: Record<string, unknown> = { ...body, id, version: 1 };
      if (TX_RESOURCES.has(resource)) {
        responseData.status = 'draft';
      }
      if (resource === 'rekening' && typeof body.bank_ref === 'string') {
        const ref = body.bank_ref;
        delete responseData.bank_ref;
        responseData.masked_ref = `•••• ${ref.slice(-4)}`;
      }

      store.get(resource)?.set(id, {
        id,
        version: 1,
        status: TX_RESOURCES.has(resource) ? 'draft' : undefined,
        data: responseData,
      });

      const etag = '"1"';
      c.header('ETag', etag);
      idempotency.set(opKey, { digest, status: 201, body: responseData, etag });
      return c.json(responseData, 201);
    });

    router.patch(`/${resource}/:id`, async (c) => {
      const denied = requireScope(c, `${resource}:update`);
      if (denied) return denied;
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const ifMatch = c.req.header('if-match');
      if (!ifMatch)
        return c.json(
          { code: 'VERSION_REQUIRED', message: 'Header If-Match wajib diisi.', request_id: reqId },
          428,
        );
      const doc = store.get(resource)?.get(c.req.param('id') ?? '');
      if (!doc || doc.deleted)
        return c.json(
          { code: 'NOT_FOUND', message: 'Data tidak ditemukan.', request_id: reqId },
          404,
        );
      if (TX_RESOURCES.has(resource) && doc.status !== 'draft') {
        return c.json(
          {
            code: 'NOT_DRAFT',
            message: 'Transaksi yang sudah dikirim tidak dapat diubah lewat API.',
            request_id: reqId,
          },
          409,
        );
      }
      if (ifMatch !== `"${doc.version}"`) {
        return c.json(
          { code: 'STALE_VERSION', message: 'Versi data sudah berubah.', request_id: reqId },
          412,
        );
      }
      const patch = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!patch || Object.keys(patch).length === 0) {
        return c.json(
          {
            code: 'VALIDATION_ERROR',
            message: 'Payload PATCH tidak boleh kosong.',
            request_id: reqId,
          },
          422,
        );
      }
      doc.version += 1;
      doc.data = { ...doc.data, ...patch, id: doc.id, version: doc.version };
      c.header('ETag', `"${doc.version}"`);
      return c.json(doc.data, 200);
    });

    router.delete(`/${resource}/:id`, (c) => {
      const denied = requireScope(c, `${resource}:delete`);
      if (denied) return denied;
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const ifMatch = c.req.header('if-match');
      if (!ifMatch)
        return c.json(
          { code: 'VERSION_REQUIRED', message: 'Header If-Match wajib diisi.', request_id: reqId },
          428,
        );
      const doc = store.get(resource)?.get(c.req.param('id') ?? '');
      if (!doc || doc.deleted)
        return c.json(
          { code: 'NOT_FOUND', message: 'Data tidak ditemukan.', request_id: reqId },
          404,
        );
      if (TX_RESOURCES.has(resource) && doc.status !== 'draft') {
        return c.json(
          {
            code: 'NOT_DRAFT',
            message: 'Transaksi terkunci tidak dapat dihapus.',
            request_id: reqId,
          },
          409,
        );
      }
      if (ifMatch !== `"${doc.version}"`) {
        return c.json(
          { code: 'STALE_VERSION', message: 'Versi data sudah berubah.', request_id: reqId },
          412,
        );
      }
      doc.deleted = true;
      return c.body(null, 204);
    });
  }

  return { router, store };
}

import { createHash } from 'node:crypto';
import type { RequestKind } from '../../shared/domain.js';
import { type Context, Hono } from 'hono';
import type { ApiKeyManager, ApiKeyRecord } from '../modules/api-keys.js';
import type { FinanceService } from '../modules/finance.js';
import type { InventoryRefundService } from '../modules/inventory-refund.js';
import type { ReconciliationService } from '../modules/reconciliation.js';
import type { RequestService } from '../modules/requests.js';

export interface V1LiveServices {
  requests?: RequestService;
  finance?: FinanceService;
  inventory?: InventoryRefundService;
  reconciliation?: ReconciliationService;
}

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

const READ_SCOPES = [...CRUD_RESOURCES, ...READ_ONLY_RESOURCES].map((resource) => `${resource}:read`);

export const V1_KEY_SCOPES = {
  read: READ_SCOPES,
  read_write: [
    ...READ_SCOPES,
    ...CRUD_RESOURCES.flatMap((resource) =>
      ['create', 'update', 'delete'].map((action) => `${resource}:${action}`),
    ),
  ],
};

type V1Env = { Variables: { apiKey: ApiKeyRecord } };

interface StoredDoc {
  id: string;
  version: number;
  status?: string;
  deleted?: boolean;
  data: Record<string, unknown>;
}

export function createV1Routes(keyManager: ApiKeyManager, live?: V1LiveServices) {
  const router = new Hono<V1Env>();
  const store = new Map<string, Map<string, StoredDoc>>();
  const idempotency = new Map<
    string,
    { digest: string; status: number; body: unknown; etag?: string }
  >();

  for (const res of [...CRUD_RESOURCES, ...READ_ONLY_RESOURCES]) {
    store.set(res, new Map());
  }

  // Fallback sample projection when live finance service is not attached
  if (!live?.finance) {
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
  }

  function readLiveCollection(resource: (typeof READ_ONLY_RESOURCES)[number]): Record<string, unknown>[] | null {
    if (resource === 'anggaran' && live?.finance) {
      return [...live.finance.periods.values()].map((p) => ({
        id: p.monthStart,
        month_start: p.monthStart,
        state: p.state,
        balance_rp: p.bookBalanceRp.toString(),
        reserved_rp: p.heldRp.toString(),
        available_rp: live.finance!.getAvailableBudget(p.monthStart).toString(),
      }));
    }
    if (resource === 'saldo' && live?.finance) {
      return [...live.finance.accounts.values()].map((a) => ({
        id: a.id,
        code: a.code,
        kind: a.kind,
        label: a.label,
        balance_rp: a.balanceRp.toString(),
        reserved_rp: a.reservedRp.toString(),
      }));
    }
    if (resource === 'jurnal' && live?.reconciliation) {
      return [...live.reconciliation.journals.values()].map((j) => ({
        id: j.id,
        period_month_start: j.periodMonthStart,
        posted_on: j.postedOn,
        kind: j.kind,
        corrects_id: j.correctsId ?? null,
        reason: j.reason ?? null,
      }));
    }
    if (resource === 'stok' && live?.inventory) {
      return [...live.inventory.balances.values()].map((b) => ({
        id: b.key,
        item_id: b.itemId,
        location_id: b.locationId,
        on_hand: b.onHand,
        reserved: b.reserved,
      }));
    }
    return null;
  }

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
      const liveItems = readLiveCollection(resource);
      const items = liveItems ?? [...(store.get(resource)?.values() ?? [])].map((d) => d.data);
      return c.json({ data: items, next_cursor: null }, 200);
    });
    router.get(`/${resource}/:id`, (c) => {
      const denied = requireScope(c, `${resource}:read`);
      if (denied) return denied;
      const targetId = c.req.param('id') ?? '';
      const liveItems = readLiveCollection(resource);
      if (liveItems) {
        const found = liveItems.find((i) => i.id === targetId);
        if (!found) {
          return c.json(
            {
              code: 'NOT_FOUND',
              message: 'Data tidak ditemukan.',
              request_id: c.res.headers.get('X-Request-Id') ?? '',
            },
            404,
          );
        }
        return c.json(found, 200);
      }
      const doc = store.get(resource)?.get(targetId);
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
      // F04: Larangan rekening Sarpras pada Belanja Modal (CapEx) termasuk melalui API eksternal
      if (
        resource === 'pengajuan' &&
        (body.kind === 'capex_goods' || body.kind === 'capex_service') &&
        (String(body.source_account_kind ?? '').toLowerCase() === 'sarpras' ||
          String(body.source_account_id ?? '').toLowerCase().includes('sarpras') ||
          String(body.destination_account_kind ?? '').toLowerCase() === 'sarpras' ||
          String(body.destination_account_id ?? '').toLowerCase().includes('sarpras'))
      ) {
        return c.json(
          {
            code: 'CAPEX_ACCOUNT_FORBIDDEN',
            message: 'Rekening Sarpras dilarang digunakan untuk Belanja Modal (CapEx).',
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

      // Mirror ke modul bisnis aktif agar perubahan lewat /api/v1 terlihat di website (F09)
      if (resource === 'pengajuan' && live?.requests && typeof body.title === 'string') {
        const rawLines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
        const mirroredLines =
          rawLines.length > 0
            ? rawLines.map((l, idx) => {
                const qty = Math.max(1, Number(l.requested_qty ?? l.qty ?? 1) || 1);
                const price = BigInt(Math.max(0, Math.round(Number(l.unit_price_rp ?? 0) || 0)));
                return {
                  lineNo: idx + 1,
                  description: String(l.description ?? body.title),
                  requestedQty: qty,
                  allocatedQty: 0,
                  buyQty: qty,
                  unitPriceRp: price,
                  subtotalRp: BigInt(qty) * price,
                };
              })
            : [];
        live.requests.requests.set(id, {
          id,
          kind: (typeof body.kind === 'string' ? body.kind : 'goods') as RequestKind,
          applicantId: `api-key:${key.id}`,
          applicantRole: 'staff',
          title: body.title,
          urgent: Boolean(body.urgent),
          status: 'draft',
          revision: 1,
          version: 1,
          totalRp: mirroredLines.reduce((s, l) => s + l.subtotalRp, 0n),
          lines: mirroredLines,
          attachmentIds: [],
          antiSplitFlagged: false,
          decisions: [],
          statusEvents: [],
          revisionHistory: [],
        });
      } else if (resource === 'barang' && live?.inventory && typeof body.code === 'string') {
        live.inventory.registerItem({
          code: body.code,
          name: String(body.name ?? body.code),
          category: String(body.category ?? 'Umum'),
          unit: String(body.unit ?? 'unit'),
          kind: body.kind === 'asset' ? 'asset' : 'consumable',
          minStock: Number(body.min_stock ?? 0) || 0,
        });
      } else if (resource === 'lokasi' && live?.inventory && typeof body.code === 'string') {
        live.inventory.registerLocation({
          code: body.code,
          name: String(body.name ?? body.code),
          kind: body.kind === 'room' ? 'room' : 'warehouse',
        });
      }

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

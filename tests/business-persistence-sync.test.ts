import { describe, expect, test } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';
import { type BusinessDb, PostgresBusinessPersistence } from '../src/server/db/business-persistence';
import * as schema from '../src/server/db/schema/index';

/**
 * Fake Drizzle DB in-memory yang meniru satu database PostgreSQL bersama
 * yang diakses oleh beberapa instance serverless hangat (Vercel).
 */
function createSharedFakeDb(opts?: { failSelect?: boolean; forbidPipelining?: boolean }) {
  const tables = new Map<unknown, Map<string, Record<string, unknown>>>();
  let inFlightQueries = 0;

  function getTableStore(table: unknown) {
    let store = tables.get(table);
    if (!store) {
      store = new Map();
      tables.set(table, store);
    }
    return store;
  }

  function rowKey(table: unknown, row: Record<string, unknown>): string {
    if (table === schema.budgetPeriods || table === schema.periodClosures) {
      return String(row.monthStart ?? row.periodMonthStart);
    }
    if (table === schema.stockBalances || table === schema.autoApproveSettings) {
      return String(row.key);
    }
    return String(row.id);
  }

  const fakeDb = {
    select() {
      return {
        async from(table: unknown) {
          inFlightQueries += 1;
          if (opts?.forbidPipelining && inFlightQueries > 1) {
            inFlightQueries -= 1;
            throw new Error('PIPELINING_DETECTED_ON_SUPAVISOR');
          }
          try {
            await Promise.resolve();
            if (opts?.failSelect) {
              throw new Error('SIMULATED_DB_ERROR');
            }
            return [...getTableStore(table).values()].map((r) => structuredClone(r));
          } finally {
            inFlightQueries -= 1;
          }
        },
      };
    },
    insert(table: unknown) {
      return {
        values(row: Record<string, unknown>) {
          const store = getTableStore(table);
          const key = rowKey(table, row);
          return {
            async onConflictDoUpdate(cfg: { set: Record<string, unknown> }) {
              const existing = store.get(key);
              if (existing) {
                store.set(key, { ...existing, ...structuredClone(cfg.set) });
              } else {
                store.set(key, structuredClone(row));
              }
            },
            async onConflictDoNothing() {
              if (!store.has(key)) {
                store.set(key, structuredClone(row));
              }
            },
          };
        },
      };
    },
  };

  return fakeDb as unknown as BusinessDb;
}

function createServerlessInstance(sharedDb: BusinessDb) {
  const store = new AccessStore();
  store.seedDefaultUsers();
  const persistence = new PostgresBusinessPersistence(sharedDb);
  return createApp({ accessStore: store, businessPersistence: persistence });
}

describe('PostgresBusinessPersistence multi-instance serverless sync', () => {
  test('draf pengajuan dan templat berulang & favorit selalu konsisten lintas instance hangat', async () => {
    const sharedDb = createSharedFakeDb();
    const instanceA = createServerlessInstance(sharedDb);
    const instanceB = createServerlessInstance(sharedDb);
    const instanceC = createServerlessInstance(sharedDb);

    const authHeaders = {
      Authorization: 'Bearer tok-staff',
      'Content-Type': 'application/json',
    };

    // 1. Hangatkan ketiga instance sebelum ada data (meniru cold start paralel di Vercel)
    for (const inst of [instanceA, instanceB, instanceC]) {
      const r1 = await inst.request('/api/app/pengajuan', { headers: authHeaders });
      const r2 = await inst.request('/api/app/templat', { headers: authHeaders });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(((await r1.json()) as { items: unknown[] }).items).toHaveLength(0);
      expect(((await r2.json()) as { items: unknown[] }).items).toHaveLength(0);
    }

    // 2. Simpan draf pengajuan melalui Instance A
    const createDraftRes = await instanceA.request('/api/app/pengajuan', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kind: 'goods',
        title: 'Draf Pembelian Kertas A4',
        submit_now: false,
        lines: [{ description: 'Kertas A4', requested_qty: 2, unit_price_rp: 55_000 }],
      }),
    });
    expect(createDraftRes.status).toBe(201);
    const { request: createdDraft } = (await createDraftRes.json()) as {
      request: { id: string; status: string };
    };
    expect(createdDraft.status).toBe('draft');

    // 3. Simpan templat berulang & favorit melalui Instance B
    const createTplRes = await instanceB.request('/api/app/templat', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kind: 'funding',
        title: 'Templat Internet Bulanan',
        frequency: 'monthly',
        favorite: true,
        lines: [{ description: 'Langganan ISP', requested_qty: 1, unit_price_rp: 350_000 }],
      }),
    });
    expect(createTplRes.status).toBe(201);
    const { template: createdTpl } = (await createTplRes.json()) as {
      template: { id: string; title: string };
    };

    // 4. Pastikan SEMUA instance (A, B, dan C) melihat KEDUANYA (draf & templat)
    for (const inst of [instanceA, instanceB, instanceC]) {
      const [reqListRes, tplListRes] = await Promise.all([
        inst.request('/api/app/pengajuan', { headers: authHeaders }),
        inst.request('/api/app/templat', { headers: authHeaders }),
      ]);
      expect(reqListRes.status).toBe(200);
      expect(tplListRes.status).toBe(200);

      const reqJson = (await reqListRes.json()) as { items: Array<{ id: string; status: string }> };
      const tplJson = (await tplListRes.json()) as {
        items: Array<{ id: string; favorite: boolean }>;
      };

      expect(reqJson.items.some((r) => r.id === createdDraft.id && r.status === 'draft')).toBe(true);
      expect(tplJson.items.some((t) => t.id === createdTpl.id && t.favorite)).toBe(true);
    }

    // 5. Hapus draf via Instance B dan ubah favorit templat via Instance A
    const delRes = await instanceB.request(`/api/app/pengajuan/${createdDraft.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delRes.status).toBe(200);

    const favRes = await instanceA.request(`/api/app/templat/${createdTpl.id}/favorit`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(favRes.status).toBe(200);

    // 6. Pastikan Instance C melihat draf sudah terhapus DAN status favorit terbaru (tanpa tertimpa state lama)
    const [reqAfterRes, tplAfterRes] = await Promise.all([
      instanceC.request('/api/app/pengajuan', { headers: authHeaders }),
      instanceC.request('/api/app/templat', { headers: authHeaders }),
    ]);
    const reqAfter = (await reqAfterRes.json()) as { items: Array<{ id: string }> };
    const tplAfter = (await tplAfterRes.json()) as {
      items: Array<{ id: string; favorite: boolean }>;
    };

    expect(reqAfter.items.some((r) => r.id === createdDraft.id)).toBe(false);
    expect(tplAfter.items.find((t) => t.id === createdTpl.id)?.favorite).toBe(false);
  });

  test('kegagalan muat PostgreSQL mengembalikan 503 alih-alih 200 dengan daftar kosong', async () => {
    const failingDb = createSharedFakeDb({ failSelect: true });
    const app = createServerlessInstance(failingDb);

    const res = await app.request('/api/app/templat', {
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('DATABASE_UNAVAILABLE');
  });

  test('hidrasi modul bisnis tidak melakukan query pipelining (aman untuk Supavisor transaction mode)', async () => {
    const strictDb = createSharedFakeDb({ forbidPipelining: true });
    const app = createServerlessInstance(strictDb);
    const authHeaders = { Authorization: 'Bearer tok-staff' };

    const [r1, r2] = await Promise.all([
      app.request('/api/app/pengajuan', { headers: authHeaders }),
      app.request('/api/app/templat', { headers: authHeaders }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });
});

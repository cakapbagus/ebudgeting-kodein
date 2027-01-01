import { describe, expect, it } from 'bun:test';
import { createApp } from '@server/app';
import { ApiKeyManager } from '@server/modules/api-keys';

describe('P7 REST API Eksternal /api/v1 & Manajemen API Key', () => {
  it('Siklus CRUD draf dengan Idempotency-Key, ETag/If-Match, masking rekening, dan penolakan akses', async () => {
    const keys = new ApiKeyManager();
    const { rawSecret: crudKey, record: crudRec } = keys.issueKey({
      clientName: 'siakad-sekolah',
      scopes: [
        'pengajuan:create',
        'pengajuan:read',
        'pengajuan:update',
        'pengajuan:delete',
        'rekening:create',
        'anggaran:read',
      ],
      expiresAt: '2028-01-01T00:00:00.000Z',
    });
    const { rawSecret: readOnlyKey } = keys.issueKey({
      clientName: 'bi-dashboard',
      scopes: ['pengajuan:read', 'anggaran:read'],
      expiresAt: '2028-01-01T00:00:00.000Z',
    });

    const app = createApp({ apiKeyManager: keys });

    // 1. POST draf dengan Idempotency-Key
    const create1 = await app.request('/api/v1/pengajuan', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${crudKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-001',
      },
      body: JSON.stringify({
        title: 'Kertas A4',
        kind: 'goods',
        lines: [{ description: 'A4', qty: '6' }],
      }),
    });
    expect(create1.status).toBe(201);
    const created = (await create1.json()) as { id: string; version: number; status: string };
    expect(created.status).toBe('draft');
    expect(create1.headers.get('etag')).toBe('"1"');

    // 2. Pengulangan POST dengan Idempotency-Key & payload sama -> ID sama (tidak duplikat)
    const create2 = await app.request('/api/v1/pengajuan', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${crudKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-001',
      },
      body: JSON.stringify({
        title: 'Kertas A4',
        kind: 'goods',
        lines: [{ description: 'A4', qty: '6' }],
      }),
    });
    expect(create2.status).toBe(201);
    expect(((await create2.json()) as { id: string }).id).toBe(created.id);

    // 3. PATCH dengan If-Match valid
    const patched = await app.request(`/api/v1/pengajuan/${created.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${crudKey}`,
        'Content-Type': 'application/json',
        'If-Match': '"1"',
        'Idempotency-Key': 'idem-002',
      },
      body: JSON.stringify({ title: 'Kertas A4 80gsm' }),
    });
    expect(patched.status).toBe(200);
    expect(patched.headers.get('etag')).toBe('"2"');

    // 4. Rekening tersamarkan pada respons
    const accRes = await app.request('/api/v1/rekening', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${crudKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-acc-1',
      },
      body: JSON.stringify({ label: 'Vendor ATK', bank_ref: '12345678902718' }),
    });
    expect(accRes.status).toBe(201);
    const accBody = (await accRes.json()) as Record<string, unknown>;
    expect(accBody.bank_ref).toBeUndefined();
    expect(accBody.masked_ref).toBe('•••• 2718');

    // 5. Read-only key mencoba menulis -> 403
    const forbidden = await app.request('/api/v1/pengajuan', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${readOnlyKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-ro-1',
      },
      body: JSON.stringify({ title: 'X', kind: 'goods', lines: [] }),
    });
    expect(forbidden.status).toBe(403);

    // 6. Pencabutan kunci -> langsung 401
    keys.revokeKey(crudRec.id);
    const revoked = await app.request('/api/v1/anggaran', {
      headers: { Authorization: `Bearer ${crudKey}` },
    });
    expect(revoked.status).toBe(401);
  });
});

import { describe, expect, it } from 'bun:test';
import { createApp } from '@server/app';
import { apiErrorSchema, healthResponseSchema } from '@shared/health';

describe('P0 API foundation', () => {
  const app = createApp();

  it('GET /api/app/health mengembalikan status ok tanpa data sensitif', async () => {
    const res = await app.request('/api/app/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-request-id')).toBeTruthy();

    const body: unknown = await res.json();
    const parsed = healthResponseSchema.parse(body);
    expect(parsed.status).toBe('ok');
    expect(parsed.service).toBe('ebudgeting-kodein');
    expect(Object.keys(body as Record<string, unknown>).sort()).toEqual([
      'environment',
      'service',
      'status',
      'timestamp',
    ]);
  });

  it('Rute /api/* yang tidak dikenal mengembalikan 404 JSON terstruktur', async () => {
    const res = await app.request('/api/tidak-ada');
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body: unknown = await res.json();
    const parsed = apiErrorSchema.parse(body);
    expect(parsed.code).toBe('NOT_FOUND');
    expect(parsed.request_id).toBeTruthy();
  });
});

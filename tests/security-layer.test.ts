import { describe, expect, it } from 'bun:test';
import { FailureRateLimiter, hasTriggeredHoneypot } from '@server/access/security';
import { createApp } from '@server/app';

describe('Layer Security: Honeypot & Progressive Rate Limiting', () => {
  it('Honeypot field mendeteksi bot jika terisi dan lolos jika kosong', () => {
    expect(hasTriggeredHoneypot({ email: 'a@b.com', website: '' })).toBe(false);
    expect(hasTriggeredHoneypot({ email: 'a@b.com' })).toBe(false);
    expect(hasTriggeredHoneypot({ email: 'a@b.com', website: 'https://spam.example' })).toBe(true);
    expect(hasTriggeredHoneypot({ hp_field: 'bot' })).toBe(true);
  });

  it('Rate limiting: 4 gagal bebas, gagal ke-5 pause 1m, ke-6 2m, ..., maks 10m; sukses mereset', () => {
    const limiter = new FailureRateLimiter();
    const ip = '203.0.113.10';
    let now = 1_700_000_000_000;

    // Kegagalan 1..4: belum dipause
    for (let i = 1; i <= 4; i++) {
      expect(limiter.check(ip, now).allowed).toBe(true);
      const res = limiter.recordFailure(ip, now);
      expect(res.pauseMinutes).toBe(0);
      now += 1000;
    }

    // Kegagalan ke-5 sampai ke-15: pause 1 -> 2 -> 3 -> ... -> 10 -> 10 menit
    for (let failNo = 5; failNo <= 15; failNo++) {
      const expectedMin = Math.min(10, failNo - 4);
      const res = limiter.recordFailure(ip, now);
      expect(res.pauseMinutes).toBe(expectedMin);

      // Saat masih dalam masa pause -> ditolak dengan Retry-After
      const blocked = limiter.check(ip, now + 10_000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSec).toBe(expectedMin * 60 - 10);

      // Lewati masa pause
      now += expectedMin * 60 * 1000 + 1000;
      expect(limiter.check(ip, now).allowed).toBe(true);
    }

    // Percobaan berhasil mereset hitungan
    limiter.recordSuccess(ip);
    expect(limiter.recordFailure(ip, now).pauseMinutes).toBe(0);
  });

  it('Endpoint /api/app/undangan/terima menolak honeypot dan memblokir 429 setelah 5 gagal', async () => {
    const limiter = new FailureRateLimiter();
    const app = createApp({ failureLimiter: limiter });
    const ipHeaders = {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '198.51.100.25',
    };

    // 1. Honeypot terisi -> 422 BOT_DETECTED (dihitung gagal ke-1)
    const botRes = await app.request('/api/app/undangan/terima', {
      method: 'POST',
      headers: ipHeaders,
      body: JSON.stringify({
        token: 'inv-x',
        email: 'bot@example.com',
        username: 'botuser',
        display_name: 'Bot',
        website: 'http://spam.test',
      }),
    });
    expect(botRes.status).toBe(422);

    // 2. Tambah 4 kegagalan lagi (total 5 gagal) -> memicu pause 1 menit
    for (let i = 0; i < 4; i++) {
      const failRes = await app.request('/api/app/undangan/terima', {
        method: 'POST',
        headers: ipHeaders,
        body: JSON.stringify({
          token: 'inv-salah',
          email: 'user@sekolah.sch.id',
          username: 'user1',
          display_name: 'User',
        }),
      });
      expect(failRes.status).toBe(409);
    }

    // 3. Percobaan ke-6 langsung ditolak 429 dengan Retry-After
    const pausedRes = await app.request('/api/app/undangan/terima', {
      method: 'POST',
      headers: ipHeaders,
      body: JSON.stringify({
        token: 'inv-salah',
        email: 'user@sekolah.sch.id',
        username: 'user1',
        display_name: 'User',
      }),
    });
    expect(pausedRes.status).toBe(429);
    expect(Number(pausedRes.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

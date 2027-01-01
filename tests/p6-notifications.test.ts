import { describe, expect, it } from 'bun:test';
import { createApp } from '@server/app';
import { NotificationService } from '@server/modules/notifications';

describe('P6 Notifikasi, Discord Thread + DM & Penjadwal Internal', () => {
  it('1 pengumuman utama + 3 update thread berurutan; DM gagal tidak menggandakan grup atau membocorkan ke grup', () => {
    const svc = new NotificationService();

    svc.enqueueNewSubmission({
      eventId: 'ev-1',
      requestId: 'req-1',
      requestNumber: 'PJ-202701-001',
      groupChannelId: 'ch-grup',
      appUrl: 'https://anggaran.sekolah.sch.id',
    });

    for (const [idx, label] of ['Perlu revisi', 'Diajukan kembali', 'Disetujui'].entries()) {
      svc.enqueueStatusUpdate({
        eventId: `ev-${idx + 2}`,
        requestId: 'req-1',
        requestNumber: 'PJ-202701-001',
        newStatusLabel: label,
        applicantId: 'u-staff-1',
        applicantDiscordId: '100000000000000001',
        groupChannelId: 'ch-grup',
        appUrl: 'https://anggaran.sekolah.sch.id',
      });
    }

    // Simulasi: DM gagal pada percobaan pertama, grup & thread sukses
    let groupSentCount = 0;
    let dmAttempts = 0;
    const run1 = svc.dispatchBatch((item) => {
      expect(item.payloadSummary).not.toContain('Rp'); // tanpa nominal sensitif
      if (item.channel === 'discord_group') {
        groupSentCount += 1;
        return { ok: true, messageId: 'm-1', threadId: 't-1' };
      }
      if (item.channel === 'discord_dm') {
        dmAttempts += 1;
        return { ok: false };
      }
      return { ok: true };
    });

    expect(groupSentCount).toBe(1);
    expect(run1.retry).toBe(3);
    expect(svc.discordThreads.get('req-1')?.threadId).toBe('t-1');

    // Percobaan ulang hanya mengirim DM gagal, tidak menggandakan pesan grup
    const run2 = svc.dispatchBatch((item) => {
      if (item.channel === 'discord_group') groupSentCount += 1;
      if (item.channel === 'discord_dm') dmAttempts += 1;
      return { ok: true };
    });
    expect(groupSentCount).toBe(1);
    expect(dmAttempts).toBe(6);
    expect(run2.remaining).toBe(0);
  });

  it('Endpoint /api/internal/outbox/dispatch menolak kredensial tidak sah dan menerima secret valid', async () => {
    const app = createApp();
    const unauthorized = await app.request('/api/internal/outbox/dispatch', { method: 'POST' });
    expect(unauthorized.status).toBe(401);

    const secret = process.env.INTERNAL_CRON_SECRET ?? 'dev-cron-secret';
    const authorized = await app.request('/api/internal/outbox/dispatch', {
      method: 'POST',
      headers: { 'X-Internal-Secret': secret },
    });
    expect(authorized.status).toBe(200);
  });
});

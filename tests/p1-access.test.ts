import { describe, expect, it } from 'bun:test';
import { AccessStore } from '@server/access/store';
import { createApp } from '@server/app';
import { PERMISSIONS } from '@shared/permissions';

describe('P1 Identitas, RBAC, MFA & Delegasi', () => {
  it('Memiliki tepat 36 kode izin unik sesuai matriks hak akses', () => {
    expect(PERMISSIONS.length).toBe(36);
    expect(new Set(PERMISSIONS).size).toBe(36);
  });

  it('Undangan sekali pakai: berhasil ditebus sekali dan ditolak saat diulang', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    const inviteRes = await app.request('/api/app/undangan', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: 'guru.baru@sekolah.sch.id',
        roles: ['staff'],
        expires_at: '2027-02-01T00:00:00.000Z',
      }),
    });
    expect(inviteRes.status).toBe(201);
    const { token } = (await inviteRes.json()) as { token: string };

    const redeem1 = await app.request('/api/app/undangan/terima', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        email: 'guru.baru@sekolah.sch.id',
        username: 'gurubaru',
        display_name: 'Guru Baru',
        via_google: true,
      }),
    });
    expect(redeem1.status).toBe(201);

    const redeem2 = await app.request('/api/app/undangan/terima', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        email: 'guru.baru@sekolah.sch.id',
        username: 'gurubaru',
        display_name: 'Guru Baru',
        via_google: false,
      }),
    });
    expect(redeem2.status).toBe(409);
  });

  it('MFA wajib untuk Finance, Kepsek, Yayasan, dan Admin; akun nonaktif langsung ditolak', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    store.sessions.set('tok-finance-nomfa', {
      token: 'tok-finance-nomfa',
      userId: 'u-finance-1',
      activeRole: 'finance',
      mfaVerified: false,
    });
    store.sessions.set('tok-kepsek-nomfa', {
      token: 'tok-kepsek-nomfa',
      userId: 'u-kepsek-1',
      activeRole: 'kepsek',
      mfaVerified: false,
    });
    const app = createApp({ accessStore: store });

    const noMfa = await app.request('/api/app/akun', {
      headers: { Authorization: 'Bearer tok-finance-nomfa' },
    });
    expect(noMfa.status).toBe(403);

    const kepsekNoMfa = await app.request('/api/app/akun', {
      headers: { Authorization: 'Bearer tok-kepsek-nomfa' },
    });
    expect(kepsekNoMfa.status).toBe(403);

    // Admin menonaktifkan staf saat sesi masih ada
    const deactivate = await app.request('/api/app/pengguna/u-staff-1', {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'inactive' }),
    });
    expect(deactivate.status).toBe(200);

    const blocked = await app.request('/api/app/akun', {
      headers: { Authorization: 'Bearer tok-staff' },
    });
    expect(blocked.status).toBe(403);
  });

  it('Konflik kepentingan dan delegasi kedaluwarsa ditolak; admin tidak punya izin finansial', () => {
    const store = new AccessStore();
    store.seedDefaultUsers();

    const adminActor = store.resolveActor('tok-admin').actor;
    expect(adminActor).toBeDefined();
    if (!adminActor) return;
    expect(store.hasPermission(adminActor, 'payment.execute').allowed).toBe(false);
    expect(store.hasPermission(adminActor, 'operating.approve.school').allowed).toBe(false);

    const kepsekActor = store.resolveActor('tok-kepsek').actor;
    expect(kepsekActor).toBeDefined();
    if (!kepsekActor) return;
    // Tidak boleh menyetujui transaksi sendiri
    expect(
      store.hasPermission(kepsekActor, 'operating.approve.school', {
        subjectOwnerId: kepsekActor.user.id,
      }).allowed,
    ).toBe(false);

    // Delegasi sah lalu kedaluwarsa
    store.delegations.set('del-1', {
      id: 'del-1',
      grantorId: 'u-kepsek-1',
      grantorRole: 'kepsek',
      delegateId: 'u-staff-1',
      permission: 'operating.approve.school',
      limitRp: 1_000_000n,
      reason: 'Cuti dinas',
      startsAt: '2027-01-01T00:00:00.000Z',
      endsAt: '2027-01-05T00:00:00.000Z',
    });

    const staffActor = store.resolveActor('tok-staff').actor;
    expect(staffActor).toBeDefined();
    if (!staffActor) return;
    expect(
      store.hasPermission(staffActor, 'operating.approve.school', {
        amountRp: 500_000n,
        now: new Date('2027-01-03T00:00:00.000Z'),
        subjectOwnerId: 'u-sarpras-1',
      }).allowed,
    ).toBe(true);

    expect(
      store.hasPermission(staffActor, 'operating.approve.school', {
        amountRp: 500_000n,
        now: new Date('2027-01-06T00:00:00.000Z'),
        subjectOwnerId: 'u-sarpras-1',
      }).allowed,
    ).toBe(false);
  });
});

import { describe, expect, it } from 'bun:test';
import { AccessStore } from '@server/access/store';
import { createApp } from '@server/app';
import { PERMISSIONS } from '@shared/permissions';

describe('P1 Identitas, RBAC, MFA & Delegasi', () => {
  it('Memiliki tepat 36 kode izin unik sesuai matriks hak akses', () => {
    expect(PERMISSIONS.length).toBe(36);
    expect(new Set(PERMISSIONS).size).toBe(36);
  });

  it('Endpoint undangan berbasis email sudah dihapus; pembuatan pengguna cukup username', async () => {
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
        roles: ['staff'],
        expires_at: '2027-02-01T00:00:00.000Z',
      }),
    });
    expect(inviteRes.status).toBe(404);

    const createRes = await app.request('/api/app/pengguna', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'gurubaru',
        display_name: 'Guru Baru',
        roles: ['staff'],
      }),
    });
    expect(createRes.status).toBe(201);
  });

  it('Admin tidak bisa mengedit akun admin atau superadmin', async () => {
    const store = new AccessStore();
    store.seedDefaultUsers();
    const app = createApp({ accessStore: store });

    for (const id of ['u-admin-1', 'env-superadmin']) {
      const res = await app.request(`/api/app/pengguna/${id}`, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer tok-admin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ display_name: 'Nama baru', roles: ['staff'], status: 'inactive' }),
      });
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('FORBIDDEN');
    }
    expect(store.users.get('u-admin-1')?.roles).toContain('admin');
    expect(store.users.get('u-admin-1')?.status).toBe('active');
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

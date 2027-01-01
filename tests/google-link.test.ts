import { expect, it, spyOn } from 'bun:test';
import { AccessStore } from '../src/server/access/store';
import { createApp } from '../src/server/app';

it('mengizinkan email berbeda, menolak tautan ganda, dan masuk ke akun pemilik subject Google', async () => {
  const store = new AccessStore();
  store.seedDefaultUsers();
  const user = store.users.get('u-staff-1');
  if (!user) throw new Error('Akun uji staf tidak ditemukan.');
  user.googleLinked = false;
  const app = createApp({ accessStore: store });
  const originalUrl = process.env.VITE_SUPABASE_URL;
  const originalKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://auth.example.test';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  let email = 'email.lain@example.test';
  let verified = true;
  const mockedFetch = async (input: Parameters<typeof fetch>[0]) => {
    if (String(input) === 'https://auth.example.test/auth/v1/user') {
      return Response.json({
        email,
        identities: [{ provider: 'google', identity_data: { sub: 'google-id' } }],
      });
    }
    if (String(input) === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json({ sub: 'google-id', email, email_verified: verified });
    }
    throw new Error(`Permintaan eksternal tak terduga: ${input}`);
  };
  const fetchMock = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(mockedFetch, { preconnect: fetch.preconnect }),
  );

  const tokens = JSON.stringify({ access_token: 'supabase-token', provider_token: 'google-token' });
  function request(path: string, method: 'POST' | 'DELETE', token?: string) {
    return app.request(`/api/app/${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: method === 'POST' ? tokens : undefined,
    });
  }

  try {
    expect((await request('akun/google', 'POST')).status).toBe(401);
    verified = false;
    expect((await request('akun/google', 'POST', 'tok-staff')).status).toBe(401);
    expect(user.googleLinked).toBe(false);

    verified = true;
    expect((await request('akun/google', 'POST', 'tok-staff')).status).toBe(200);
    expect((await request('akun/google', 'POST', 'tok-admin')).status).toBe(409);
    const linkedLogin = await request('auth/google', 'POST');
    expect(linkedLogin.status).toBe(200);
    expect(await linkedLogin.json()).toMatchObject({ profile: { id: user.id, email: user.email } });

    const passwordHash = user.passwordHash;
    user.passwordHash = undefined;
    expect((await request('akun/google', 'DELETE', 'tok-staff')).status).toBe(409);
    user.passwordHash = passwordHash;
    expect((await request('akun/google', 'DELETE', 'tok-staff')).status).toBe(200);
    expect(user.googleLinked).toBe(false);
    expect(user.googleSubject).toBeUndefined();
    email = user.email.toUpperCase();
    const login = await request('auth/google', 'POST');
    expect(login.status).toBe(403);
    expect(await login.json()).toMatchObject({ code: 'GOOGLE_NOT_LINKED' });
    expect((await request('akun/google', 'POST', 'tok-admin')).status).toBe(200);
    const reassignedLogin = await request('auth/google', 'POST');
    expect(reassignedLogin.status).toBe(200);
    expect(await reassignedLogin.json()).not.toMatchObject({ profile: { id: user.id } });
  } finally {
    fetchMock.mockRestore();
    if (originalUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = originalKey;
  }
});

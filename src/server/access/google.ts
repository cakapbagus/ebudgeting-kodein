import { z } from 'zod';

export const googleTokensSchema = z.object({
  access_token: z.string().min(1),
  provider_token: z.string().min(1),
});

const supabaseUserSchema = z.object({
  email: z.email(),
  identities: z.array(z.object({
    provider: z.string(),
    identity_data: z.object({ sub: z.string() }).nullish(),
  })),
});

const googleUserSchema = z.object({
  sub: z.string(),
  email: z.email(),
  email_verified: z.literal(true),
  name: z.string().optional(),
});

export async function verifyGoogleIdentity(tokens: z.infer<typeof googleTokensSchema>) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key || url.includes('your-project')) {
    return { error: 'Supabase Auth belum dikonfigurasi untuk Google SSO.', status: 503 } as const;
  }

  try {
    const signal = AbortSignal.timeout(10_000);
    const [supabaseResponse, googleResponse] = await Promise.all([
      fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
        headers: { Authorization: `Bearer ${tokens.access_token}`, apikey: key },
        signal,
        redirect: 'error',
      }),
      fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokens.provider_token}` },
        signal,
        redirect: 'error',
      }),
    ]);
    if (supabaseResponse.ok && googleResponse.ok) {
      const supabase = supabaseUserSchema.safeParse(await supabaseResponse.json());
      const google = googleUserSchema.safeParse(await googleResponse.json());
      if (supabase.success && google.success) {
        const email = google.data.email.toLowerCase();
        const subject = google.data.sub;
        if (
          supabase.data.email.toLowerCase() === email &&
          supabase.data.identities.some(
            (identity) => identity.provider === 'google' && identity.identity_data?.sub === subject,
          )
        ) {
          return { email, subject, displayName: google.data.name?.slice(0, 100) };
        }
      }
    }
  } catch {
    return { error: 'Layanan Google SSO tidak dapat dihubungi.', status: 503 } as const;
  }
  return { error: 'Identitas Google atau email terverifikasi tidak valid.', status: 401 } as const;
}

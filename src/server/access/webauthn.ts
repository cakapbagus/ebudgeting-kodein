import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

export interface WebAuthnConfig {
  rpName: string;
  rpID: string;
  expectedOrigins: string[];
  mode: 'production' | 'preview' | 'development';
}

export interface StoredPasskey {
  id: string;
  userId: string;
  credentialId: string;
  publicKey: string; // base64url
  counter: number;
  transports: string[];
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  aaguid?: string;
  name: string;
  createdAt: string;
  lastUsedAt?: string;
}

function parseOrigins(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isHostAllowedForRpId(hostname: string, rpId: string): boolean {
  const host = hostname.toLowerCase();
  const rp = rpId.toLowerCase();
  return host === rp || host.endsWith(`.${rp}`);
}

export function resolveWebAuthnConfig(
  env: Record<string, string | undefined> = process.env,
): { config: WebAuthnConfig } | { error: string } {
  const rpName = env.WEBAUTHN_RP_NAME?.trim() || 'Anggaran KODEIN';
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  const appEnv = env.APP_ENV?.trim().toLowerCase();
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();

  // 1. Vercel Preview (separate preview configuration)
  if (vercelEnv === 'preview') {
    const previewRpId =
      env.WEBAUTHN_PREVIEW_RP_ID?.trim().toLowerCase() ||
      env.VERCEL_URL?.trim().replace(/^https?:\/\//i, '').split('/')[0]?.toLowerCase();
    const previewOrigins = parseOrigins(
      env.WEBAUTHN_PREVIEW_ORIGINS ?? env.WEBAUTHN_PREVIEW_ORIGIN,
    );
    const origins =
      previewOrigins.length > 0
        ? previewOrigins
        : env.VERCEL_URL?.trim()
          ? [`https://${env.VERCEL_URL.trim().replace(/^https?:\/\//i, '').split('/')[0]}`]
          : [];

    if (!previewRpId || origins.length === 0) {
      return {
        error:
          'Konfigurasi WebAuthn preview belum lengkap (WEBAUTHN_PREVIEW_RP_ID / WEBAUTHN_PREVIEW_ORIGIN).',
      };
    }
    for (const origin of origins) {
      let parsed: URL;
      try {
        parsed = new URL(origin);
      } catch {
        return { error: `Origin WebAuthn preview tidak valid: ${origin}` };
      }
      if (parsed.protocol !== 'https:' || !isHostAllowedForRpId(parsed.hostname, previewRpId)) {
        return {
          error: `Origin WebAuthn preview harus HTTPS dan cocok dengan RP ID (${previewRpId}).`,
        };
      }
    }
    return {
      config: {
        rpName,
        rpID: previewRpId,
        expectedOrigins: origins,
        mode: 'preview',
      },
    };
  }

  // 2. Production (strictly server-validated RP ID and origins)
  const isProd = vercelEnv === 'production' || appEnv === 'production' || nodeEnv === 'production';
  if (isProd) {
    const rpID = env.WEBAUTHN_RP_ID?.trim().toLowerCase();
    const expectedOrigins = parseOrigins(env.WEBAUTHN_ORIGINS ?? env.WEBAUTHN_ORIGIN);
    if (!rpID || expectedOrigins.length === 0) {
      return {
        error:
          'Konfigurasi WebAuthn produksi belum lengkap. Set WEBAUTHN_RP_ID dan WEBAUTHN_ORIGINS.',
      };
    }
    if (rpID === 'localhost' || rpID === '127.0.0.1') {
      return { error: 'WEBAUTHN_RP_ID produksi tidak boleh localhost.' };
    }
    for (const origin of expectedOrigins) {
      let parsed: URL;
      try {
        parsed = new URL(origin);
      } catch {
        return { error: `Origin WebAuthn produksi tidak valid: ${origin}` };
      }
      if (parsed.protocol !== 'https:' || !isHostAllowedForRpId(parsed.hostname, rpID)) {
        return {
          error: `Origin WebAuthn produksi harus HTTPS dan berada di bawah RP ID (${rpID}).`,
        };
      }
    }
    return {
      config: {
        rpName,
        rpID,
        expectedOrigins,
        mode: 'production',
      },
    };
  }

  // 3. Local development / test
  const rpID = env.WEBAUTHN_RP_ID?.trim().toLowerCase() || 'localhost';
  const configuredOrigins = parseOrigins(env.WEBAUTHN_ORIGINS ?? env.WEBAUTHN_ORIGIN);
  const expectedOrigins =
    configuredOrigins.length > 0
      ? configuredOrigins
      : [
          'http://localhost:5173',
          'http://localhost:3000',
          'http://127.0.0.1:5173',
          'http://127.0.0.1:3000',
        ];

  return {
    config: {
      rpName,
      rpID,
      expectedOrigins,
      mode: 'development',
    },
  };
}

export function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(value, 'base64url');
  const ab = new ArrayBuffer(buf.length);
  const view = new Uint8Array(ab);
  view.set(buf);
  return view;
}

export async function createPasskeyRegistrationOptions(params: {
  config: WebAuthnConfig;
  userId: string;
  userName: string;
  userDisplayName: string;
  challenge: string;
  existingPasskeys: StoredPasskey[];
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const userIdBytes = new TextEncoder().encode(params.userId);
  return generateRegistrationOptions({
    rpName: params.config.rpName,
    rpID: params.config.rpID,
    userID: userIdBytes,
    userName: params.userName,
    userDisplayName: params.userDisplayName,
    challenge: base64UrlToUint8Array(params.challenge),
    attestationType: 'none',
    timeout: 60_000,
    excludeCredentials: params.existingPasskeys.map((pk) => ({
      id: pk.credentialId,
      transports: pk.transports,
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'required',
    },
  });
}

export async function verifyPasskeyRegistration(params: {
  config: WebAuthnConfig;
  response: RegistrationResponseJSON;
  expectedChallenge: string;
}) {
  return verifyRegistrationResponse({
    response: params.response,
    expectedChallenge: params.expectedChallenge,
    expectedOrigin: params.config.expectedOrigins,
    expectedRPID: params.config.rpID,
    requireUserPresence: true,
    requireUserVerification: true,
  });
}

export async function createPasskeyAuthenticationOptions(params: {
  config: WebAuthnConfig;
  challenge: string;
  allowPasskeys: StoredPasskey[];
}): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: params.config.rpID,
    challenge: base64UrlToUint8Array(params.challenge),
    timeout: 60_000,
    userVerification: 'required',
    allowCredentials: params.allowPasskeys.map((pk) => ({
      id: pk.credentialId,
      transports: pk.transports,
    })),
  });
}

export async function verifyPasskeyAuthentication(params: {
  config: WebAuthnConfig;
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  passkey: StoredPasskey;
}) {
  return verifyAuthenticationResponse({
    response: params.response,
    expectedChallenge: params.expectedChallenge,
    expectedOrigin: params.config.expectedOrigins,
    expectedRPID: params.config.rpID,
    requireUserVerification: true,
    credential: {
      id: params.passkey.credentialId,
      publicKey: base64UrlToUint8Array(params.passkey.publicKey),
      counter: params.passkey.counter,
      transports: params.passkey.transports,
    },
  });
}

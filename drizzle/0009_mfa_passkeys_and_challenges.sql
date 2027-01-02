-- Migrasi: Passkey (WebAuthn), replay-safe MFA challenges, dan timestamp verifikasi MFA sesi

ALTER TABLE "app"."sessions"
  ADD COLUMN IF NOT EXISTS "mfa_verified_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "reauth_verified_at" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "app"."user_passkeys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL,
  "credential_id" text NOT NULL UNIQUE,
  "public_key" text NOT NULL,
  "counter" integer NOT NULL DEFAULT 0,
  "transports" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "device_type" text NOT NULL DEFAULT 'singleDevice',
  "backed_up" boolean NOT NULL DEFAULT false,
  "aaguid" text,
  "name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "user_passkeys_user_id_idx" ON "app"."user_passkeys" ("user_id");

CREATE TABLE IF NOT EXISTS "app"."mfa_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL,
  "session_token_hash" text NOT NULL,
  "purpose" text NOT NULL,
  "challenge" text NOT NULL UNIQUE,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "mfa_challenges_user_id_idx" ON "app"."mfa_challenges" ("user_id");
CREATE INDEX IF NOT EXISTS "mfa_challenges_expires_at_idx" ON "app"."mfa_challenges" ("expires_at");

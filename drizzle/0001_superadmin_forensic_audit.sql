-- Migrasi: Auth password/TOTP, sesi, superadmin MFA, dan audit_logs append-only (forensik)

ALTER TABLE "app"."profiles"
  ADD COLUMN IF NOT EXISTS "password_hash" text,
  ADD COLUMN IF NOT EXISTS "must_change_password" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "totp_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "totp_secret_encrypted" text,
  ADD COLUMN IF NOT EXISTS "totp_recovery_code_hashes" jsonb DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS "app"."sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "user_id" text NOT NULL,
  "active_role" text NOT NULL,
  "mfa_verified" boolean NOT NULL DEFAULT false,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "app"."superadmin_mfa" (
  "id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
  "totp_enabled" boolean NOT NULL DEFAULT false,
  "totp_secret_encrypted" text,
  "recovery_code_hashes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "app"."audit_logs" (
  "seq" bigserial PRIMARY KEY NOT NULL,
  "id" uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE,
  "occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
  "actor_id" text NOT NULL,
  "actor_username" text NOT NULL,
  "actor_role" text NOT NULL,
  "action" text NOT NULL,
  "target_id" text NOT NULL,
  "outcome" text NOT NULL,
  "ip" text NOT NULL DEFAULT 'unknown',
  "user_agent" text NOT NULL DEFAULT 'unknown',
  "before_summary" jsonb,
  "after_summary" jsonb,
  "prev_hash" text NOT NULL,
  "entry_hash" text NOT NULL
);

CREATE INDEX IF NOT EXISTS "audit_logs_occurred_at_idx" ON "app"."audit_logs" ("occurred_at" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_actor_id_idx" ON "app"."audit_logs" ("actor_id");
CREATE INDEX IF NOT EXISTS "audit_logs_action_idx" ON "app"."audit_logs" ("action");

-- Append-only enforcement: tolak UPDATE dan DELETE pada audit_logs
CREATE OR REPLACE FUNCTION "app"."prevent_audit_logs_mutation"()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs bersifat append-only dan tidak boleh diubah atau dihapus.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "audit_logs_no_update" ON "app"."audit_logs";
CREATE TRIGGER "audit_logs_no_update"
  BEFORE UPDATE ON "app"."audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "app"."prevent_audit_logs_mutation"();

DROP TRIGGER IF EXISTS "audit_logs_no_delete" ON "app"."audit_logs";
CREATE TRIGGER "audit_logs_no_delete"
  BEFORE DELETE ON "app"."audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "app"."prevent_audit_logs_mutation"();

-- Migrasi: Username opsional, tautan Google SSO, dan alasan penolakan pendaftaran

ALTER TABLE "app"."profiles"
  ALTER COLUMN "username" DROP NOT NULL;

ALTER TABLE "app"."profiles"
  ADD COLUMN IF NOT EXISTS "google_linked" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "rejection_reason" text;

/*
CREATE TABLE "app"."audit_logs" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" text NOT NULL,
	"actor_username" text NOT NULL,
	"actor_role" text NOT NULL,
	"action" text NOT NULL,
	"target_id" text NOT NULL,
	"outcome" text NOT NULL,
	"ip" text DEFAULT 'unknown' NOT NULL,
	"user_agent" text DEFAULT 'unknown' NOT NULL,
	"before_summary" jsonb,
	"after_summary" jsonb,
	"prev_hash" text NOT NULL,
	"entry_hash" text NOT NULL,
	CONSTRAINT "audit_logs_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "app"."sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" text NOT NULL,
	"active_role" text NOT NULL,
	"mfa_verified" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."superadmin_mfa" (
	"id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	"totp_enabled" boolean DEFAULT false NOT NULL,
	"totp_secret_encrypted" text,
	"recovery_code_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."profiles" ALTER COLUMN "username" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."profiles" ALTER COLUMN "status" SET DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "google_linked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "totp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "totp_secret_encrypted" text;--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "totp_recovery_code_hashes" jsonb DEFAULT '[]'::jsonb;
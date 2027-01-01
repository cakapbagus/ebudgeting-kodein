ALTER TABLE "app"."profiles" ADD COLUMN IF NOT EXISTS "email" text;
CREATE UNIQUE INDEX IF NOT EXISTS "profiles_email_unique" ON "app"."profiles" ("email");
ALTER TABLE "app"."user_roles" ALTER COLUMN "granted_by" DROP NOT NULL;

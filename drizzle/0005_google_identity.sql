ALTER TABLE "app"."profiles" ADD COLUMN "google_subject" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_google_subject_unique" ON "app"."profiles" ("google_subject");

ALTER TABLE "app"."inventory_items" ADD COLUMN IF NOT EXISTS "archived" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."inventory_items" ADD COLUMN IF NOT EXISTS "low_stock_notified" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."inventory_locations" ADD COLUMN IF NOT EXISTS "pic" text;
--> statement-breakpoint
ALTER TABLE "app"."inventory_locations" ADD COLUMN IF NOT EXISTS "notes" text;
--> statement-breakpoint
ALTER TABLE "app"."inventory_locations" ADD COLUMN IF NOT EXISTS "archived" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."stock_moves" ADD COLUMN IF NOT EXISTS "reason" text;
--> statement-breakpoint
ALTER TABLE "app"."stock_moves" ADD COLUMN IF NOT EXISTS "actor_id" text;
--> statement-breakpoint
ALTER TABLE "app"."stock_moves" ADD COLUMN IF NOT EXISTS "actor_name" text;

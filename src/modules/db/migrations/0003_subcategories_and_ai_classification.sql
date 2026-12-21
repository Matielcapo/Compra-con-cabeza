ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "subcategory_slug" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "classification_source" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "classified_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_products_sector_subcategory" ON "products" USING btree ("sector_slug", "subcategory_slug") WHERE "sector_slug" IS NOT NULL;

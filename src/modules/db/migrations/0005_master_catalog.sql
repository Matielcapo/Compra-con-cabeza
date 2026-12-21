ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "master_sku" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "catalog_status" text DEFAULT 'borrador' NOT NULL;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "locked_by_master" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "curated_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_products_master_sku" ON "products" USING btree ("master_sku") WHERE "master_sku" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_products_catalog_status" ON "products" USING btree ("catalog_status");
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "products" ADD CONSTRAINT "chk_products_catalog_status" CHECK ("catalog_status" IN ('borrador', 'curado', 'ignorado'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "mapping_status" text DEFAULT 'auto' NOT NULL;
--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "mapping_locked" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_listings_mapping_pending" ON "listings" USING btree ("mapping_status") WHERE "mapping_status" = 'pendiente';
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "listings" ADD CONSTRAINT "chk_listings_mapping_status" CHECK ("mapping_status" IN ('auto', 'curado', 'pendiente', 'ignorado'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

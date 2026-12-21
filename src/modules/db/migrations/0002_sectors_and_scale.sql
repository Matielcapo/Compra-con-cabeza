ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "sector_slug" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_products_sector_slug" ON "products" USING btree ("sector_slug") WHERE "sector_slug" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_listings_online_active" ON "listings" USING btree ("product_id", "merchant_id", "unit_price") WHERE "origen" = 'real' AND "availability_status" = 'disponible' AND "is_active" = true;

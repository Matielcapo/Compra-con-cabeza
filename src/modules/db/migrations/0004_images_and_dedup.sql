ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "image_url" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_merge_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merged_product_id" uuid NOT NULL,
  "canonical_product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE cascade,
  "reason" text NOT NULL,
  "method" text NOT NULL,
  "snapshot_jsonb" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_merge_log_canonical" ON "product_merge_log" USING btree ("canonical_product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_merge_log_merged" ON "product_merge_log" USING btree ("merged_product_id");

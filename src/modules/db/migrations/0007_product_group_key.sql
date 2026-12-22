-- 0007_product_group_key.sql
-- Agrega clave determinística `group_key` en `products` para alternativas equivalentes 100% desde DB (sin LLM en vivo)
-- más extensión e índice `pg_trgm` para fallback rápido por similitud dentro de la misma subcategoría.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "group_key" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_products_subcat_group_key"
  ON "products" USING btree ("subcategory_slug", "group_key")
  WHERE "group_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_products_name_trgm"
  ON "products" USING gin (lower("name") gin_trgm_ops);

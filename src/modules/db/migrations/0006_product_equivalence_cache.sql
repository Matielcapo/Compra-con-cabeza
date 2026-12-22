-- Migración 0006: Caché persistente de equivalencias de productos para el juez semántico (Groq)
CREATE TABLE IF NOT EXISTS "product_equivalence_cache" (
  "product_a_id" uuid NOT NULL,
  "product_b_id" uuid NOT NULL,
  "is_equivalent" boolean NOT NULL,
  "reason" text,
  "model" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "product_equivalence_cache_pkey" PRIMARY KEY ("product_a_id", "product_b_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_equivalence_cache_created_at"
  ON "product_equivalence_cache" ("created_at");

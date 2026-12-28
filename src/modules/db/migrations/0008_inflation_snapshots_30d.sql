-- 0008_inflation_snapshots_30d.sql
-- Snapshots diarios reproducibles del índice propio de inflación de góndola a 30 días
-- (no es IPC oficial; no incluye envío ni promociones bancarias).

CREATE TABLE IF NOT EXISTS "inflation_snapshots_30d" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "snapshot_date" date NOT NULL,
  "status" text NOT NULL,
  "window_days" integer NOT NULL DEFAULT 30,
  "tolerance_hours" integer NOT NULL DEFAULT 48,
  "sample_days" integer NOT NULL DEFAULT 0,
  "history_min_at" timestamp with time zone,
  "history_max_at" timestamp with time zone,
  "merchants_count" integer NOT NULL DEFAULT 0,
  "products_matched" integer NOT NULL DEFAULT 0,
  "products_eligible" integer NOT NULL DEFAULT 0,
  "coverage_pct" numeric(6, 2) NOT NULL DEFAULT '0',
  "median_variation_pct" numeric(8, 2),
  "weighted_variation_pct" numeric(8, 2),
  "outliers_excluded" integer NOT NULL DEFAULT 0,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "generated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "chk_inflation_snapshots_30d_status"
    CHECK ("status" IN ('ok', 'insufficient_history')),
  CONSTRAINT "chk_inflation_snapshots_30d_window_positive"
    CHECK ("window_days" >= 1),
  CONSTRAINT "chk_inflation_snapshots_30d_tolerance_non_negative"
    CHECK ("tolerance_hours" >= 0),
  CONSTRAINT "chk_inflation_snapshots_30d_coverage_range"
    CHECK ("coverage_pct" >= 0 AND "coverage_pct" <= 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_inflation_snapshots_30d_snapshot_date"
  ON "inflation_snapshots_30d" ("snapshot_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inflation_snapshots_30d_status_date"
  ON "inflation_snapshots_30d" ("status", "snapshot_date" DESC);

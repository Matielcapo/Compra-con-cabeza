import fs from "node:fs";
import path from "node:path";

import dotenv from "dotenv";

import {
  computeInflation30dSnapshot,
  type Inflation30dSnapshot,
  type InflationListingInput,
  type InflationMerchantMeta,
  type PriceObservation,
} from "@/modules/pricing-history";

// Carga .env y .env.local si existen (sin imprimir valores ni fallar en CI donde vienen por env)
dotenv.config();
dotenv.config({ path: ".env.local", override: true });

interface CliOptions {
  readonly dryRun: boolean;
  readonly outPath: string | null;
  readonly windowDays: number;
  readonly toleranceHours: number;
  readonly maxRatio: number;
  readonly minRatio: number;
  readonly snapshotDate: string | null;
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let dryRun = false;
  let outPath: string | null = null;
  let windowDays = 30;
  let toleranceHours = 48;
  let maxRatio = 5.0;
  let minRatio = 0.2;
  let snapshotDate: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length).trim() || null;
    } else if (arg.startsWith("--window-days=")) {
      windowDays = Math.max(
        1,
        Math.round(parsePositiveNumber(arg.slice("--window-days=".length), 30))
      );
    } else if (arg.startsWith("--tolerance-hours=")) {
      toleranceHours = Math.max(
        0,
        Math.round(parsePositiveNumber(arg.slice("--tolerance-hours=".length), 48))
      );
    } else if (arg.startsWith("--max-ratio=")) {
      maxRatio = parsePositiveNumber(arg.slice("--max-ratio=".length), 5.0);
    } else if (arg.startsWith("--min-ratio=")) {
      minRatio = parsePositiveNumber(arg.slice("--min-ratio=".length), 0.2);
    } else if (arg.startsWith("--date=")) {
      const val = arg.slice("--date=".length).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        snapshotDate = val;
      }
    }
  }

  return {
    dryRun,
    outPath,
    windowDays,
    toleranceHours,
    maxRatio,
    minRatio,
    snapshotDate,
  };
}

function writeSnapshotFile(outPath: string, snapshot: Inflation30dSnapshot): void {
  const resolved = path.resolve(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  console.log(`[inflation-30d] JSON exportado en ${resolved}`);
}

async function run(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const { getPool } = await import("@/modules/db/client");
  const pool = getPool();
  const now = new Date();
  const nowMs = now.getTime();
  const toleranceMs = options.toleranceHours * 60 * 60 * 1000;
  const targetMs = nowMs - options.windowDays * 24 * 60 * 60 * 1000;

  // 1. Verificar supermercados activos y cobertura actual
  const merchantRes = await pool.query<{
    id: string;
    name: string;
    eligible_listings: number;
  }>(`
    SELECT
      m.id,
      m.name,
      COUNT(l.id)::int AS eligible_listings
    FROM merchants m
    LEFT JOIN listings l
      ON l.merchant_id = m.id
      AND l.is_active = true
      AND l.origen = 'real'
      AND l.mapping_status <> 'ignorado'
      AND l.availability_status = 'disponible'
      AND l.unit_price > 0
      AND l.source_url ~ '^https?://[^/]+/.+'
    WHERE m.is_active = true
      AND LOWER(COALESCE(m.manual_establishment_type, m.establishment_type, '')) = 'supermercado'
    GROUP BY m.id, m.name
    ORDER BY m.name ASC
  `);

  const merchants: InflationMerchantMeta[] = merchantRes.rows.map((r) => ({
    merchantId: r.id,
    merchantName: r.name,
    eligibleListings: Number(r.eligible_listings) || 0,
  }));

  // 2. Revisar rango real de historial y productos únicos elegibles antes de leer decenas de miles de filas
  const [rangeRes, eligibleProductsRes] = await Promise.all([
    pool.query<{
      min_ts: Date | null;
      max_ts: Date | null;
      distinct_days: number;
    }>(`
      SELECT
        MIN(ph.recorded_at) AS min_ts,
        MAX(ph.recorded_at) AS max_ts,
        COUNT(DISTINCT DATE(ph.recorded_at))::int AS distinct_days
      FROM price_history ph
      JOIN listings l ON l.id = ph.listing_id
      JOIN merchants m ON m.id = l.merchant_id
      WHERE ph.origen = 'real'
        AND ph.price > 0
        AND m.is_active = true
        AND LOWER(COALESCE(m.manual_establishment_type, m.establishment_type, '')) = 'supermercado'
    `),
    pool.query<{ eligible_products: number }>(`
      SELECT
        COUNT(DISTINCT COALESCE(l.product_id::text, l.id::text))::int AS eligible_products
      FROM listings l
      JOIN merchants m ON m.id = l.merchant_id
      LEFT JOIN products p ON p.id = l.product_id
      WHERE m.is_active = true
        AND LOWER(COALESCE(m.manual_establishment_type, m.establishment_type, '')) = 'supermercado'
        AND l.is_active = true
        AND l.origen = 'real'
        AND l.mapping_status <> 'ignorado'
        AND l.availability_status = 'disponible'
        AND l.unit_price > 0
        AND l.source_url ~ '^https?://[^/]+/.+'
        AND (p.id IS NULL OR p.catalog_status <> 'ignorado')
    `),
  ]);

  const eligibleUniqueProducts = Number(eligibleProductsRes.rows[0]?.eligible_products) || 0;

  const rangeRow = rangeRes.rows[0];
  const historyMinAt = rangeRow?.min_ts ? new Date(rangeRow.min_ts).toISOString() : null;
  const historyMaxAt = rangeRow?.max_ts ? new Date(rangeRow.max_ts).toISOString() : null;
  const distinctHistoryDays = Number(rangeRow?.distinct_days) || 0;
  const hasHistorySpan =
    historyMinAt !== null &&
    new Date(historyMinAt).getTime() <= targetMs + toleranceMs;

  let listingInputs: InflationListingInput[] = [];

  if (hasHistorySpan && merchants.length > 0) {
    // 3. Cargar únicamente las 2 observaciones relevantes por listing (corte ±tolerancia o as-of previo)
    const windowStartIso = new Date(targetMs - toleranceMs).toISOString();
    const windowEndIso = new Date(targetMs + toleranceMs).toISOString();

    const rowsRes = await pool.query<{
      listing_id: string;
      product_id: string | null;
      merchant_id: string;
      merchant_name: string;
      sector_slug: string | null;
      raw_title: string;
      presentation_unit: string | null;
      quantity: string | null;
      current_unit_price: string;
      current_observed_at: Date;
      base_window_price: string | null;
      base_window_at: Date | null;
      base_prior_price: string | null;
      base_prior_at: Date | null;
    }>(
      `
      SELECT
        l.id AS listing_id,
        l.product_id,
        m.id AS merchant_id,
        m.name AS merchant_name,
        p.sector_slug,
        l.raw_title,
        p.presentation_unit,
        p.quantity::text AS quantity,
        l.unit_price::text AS current_unit_price,
        l.observed_at AS current_observed_at,
        bw.price::text AS base_window_price,
        bw.recorded_at AS base_window_at,
        bp.price::text AS base_prior_price,
        bp.recorded_at AS base_prior_at
      FROM listings l
      JOIN merchants m ON m.id = l.merchant_id
      LEFT JOIN products p ON p.id = l.product_id
      LEFT JOIN LATERAL (
        SELECT ph.price, ph.recorded_at
        FROM price_history ph
        WHERE ph.listing_id = l.id
          AND ph.origen = 'real'
          AND ph.price > 0
          AND ph.recorded_at >= $1::timestamptz
          AND ph.recorded_at <= $2::timestamptz
        ORDER BY ABS(EXTRACT(EPOCH FROM (ph.recorded_at - $3::timestamptz))) ASC,
                 ph.recorded_at DESC
        LIMIT 1
      ) bw ON true
      LEFT JOIN LATERAL (
        SELECT ph.price, ph.recorded_at
        FROM price_history ph
        WHERE ph.listing_id = l.id
          AND ph.origen = 'real'
          AND ph.price > 0
          AND ph.recorded_at < $1::timestamptz
        ORDER BY ph.recorded_at DESC
        LIMIT 1
      ) bp ON true
      WHERE m.is_active = true
        AND LOWER(COALESCE(m.manual_establishment_type, m.establishment_type, '')) = 'supermercado'
        AND l.is_active = true
        AND l.origen = 'real'
        AND l.mapping_status <> 'ignorado'
        AND l.availability_status = 'disponible'
        AND l.unit_price > 0
        AND l.source_url ~ '^https?://[^/]+/.+'
        AND (p.id IS NULL OR p.catalog_status <> 'ignorado')
        AND NOT (
          COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?|
          ARRAY[
            'possible_discontinued_erp_suffix_z',
            'precio_atipico_bajo',
            'outlier_relativo_bajo',
            'outlier_relativo_alto',
            'salto_historico',
            'posible_placeholder'
          ]::text[]
        )
      `,
      [windowStartIso, windowEndIso, new Date(targetMs).toISOString()]
    );

    listingInputs = rowsRes.rows.map((r) => {
      const observations: PriceObservation[] = [];
      if (r.base_window_price && r.base_window_at) {
        observations.push({
          price: Number(r.base_window_price),
          recordedAt: new Date(r.base_window_at).toISOString(),
        });
      }
      if (r.base_prior_price && r.base_prior_at) {
        observations.push({
          price: Number(r.base_prior_price),
          recordedAt: new Date(r.base_prior_at).toISOString(),
        });
      }
      return {
        listingId: r.listing_id,
        productId: r.product_id,
        merchantId: r.merchant_id,
        merchantName: r.merchant_name,
        sectorSlug: r.sector_slug,
        rawTitle: r.raw_title,
        presentationUnit: r.presentation_unit,
        quantity: r.quantity,
        currentUnitPrice: Number(r.current_unit_price),
        currentObservedAt: new Date(r.current_observed_at).toISOString(),
        observations,
      };
    });
  }

  const snapshot = computeInflation30dSnapshot({
    snapshotDate: options.snapshotDate ?? now.toISOString().slice(0, 10),
    now,
    windowDays: options.windowDays,
    toleranceHours: options.toleranceHours,
    maxRatio: options.maxRatio,
    minRatio: options.minRatio,
    historyMinAt,
    historyMaxAt,
    distinctHistoryDays,
    eligibleUniqueProducts,
    merchants,
    listings: listingInputs,
  });

  if (options.outPath) {
    writeSnapshotFile(options.outPath, snapshot);
  }

  if (options.dryRun) {
    console.log(
      `[inflation-30d] DRY RUN — fecha=${snapshot.snapshot_date} status=${snapshot.status} sample_days=${snapshot.sample_days} merchants=${snapshot.merchants_count} matched=${snapshot.products_matched} coverage=${snapshot.coverage_pct}% median=${snapshot.median_variation_pct ?? "n/a"}% weighted=${snapshot.weighted_variation_pct ?? "n/a"}% outliers=${snapshot.outliers_excluded}`
    );
    if (snapshot.reason) {
      console.log(`[inflation-30d] Motivo: ${snapshot.reason}`);
    }
    return;
  }

  // 4. Persistir de forma idempotente por `snapshot_date`
  await pool.query(
    `
    INSERT INTO inflation_snapshots_30d (
      snapshot_date,
      status,
      window_days,
      tolerance_hours,
      sample_days,
      history_min_at,
      history_max_at,
      merchants_count,
      products_matched,
      products_eligible,
      coverage_pct,
      median_variation_pct,
      weighted_variation_pct,
      outliers_excluded,
      payload,
      generated_at,
      updated_at
    ) VALUES (
      $1::date, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz,
      $8, $9, $10, $11::numeric, $12::numeric, $13::numeric, $14,
      $15::jsonb, $16::timestamptz, now()
    )
    ON CONFLICT (snapshot_date) DO UPDATE SET
      status = EXCLUDED.status,
      window_days = EXCLUDED.window_days,
      tolerance_hours = EXCLUDED.tolerance_hours,
      sample_days = EXCLUDED.sample_days,
      history_min_at = EXCLUDED.history_min_at,
      history_max_at = EXCLUDED.history_max_at,
      merchants_count = EXCLUDED.merchants_count,
      products_matched = EXCLUDED.products_matched,
      products_eligible = EXCLUDED.products_eligible,
      coverage_pct = EXCLUDED.coverage_pct,
      median_variation_pct = EXCLUDED.median_variation_pct,
      weighted_variation_pct = EXCLUDED.weighted_variation_pct,
      outliers_excluded = EXCLUDED.outliers_excluded,
      payload = EXCLUDED.payload,
      generated_at = EXCLUDED.generated_at,
      updated_at = now()
    `,
    [
      snapshot.snapshot_date,
      snapshot.status,
      snapshot.window_days,
      snapshot.tolerance_hours,
      snapshot.sample_days,
      snapshot.history_min_at,
      snapshot.history_max_at,
      snapshot.merchants_count,
      snapshot.products_matched,
      snapshot.products_eligible,
      snapshot.coverage_pct,
      snapshot.median_variation_pct,
      snapshot.weighted_variation_pct,
      snapshot.outliers_excluded,
      JSON.stringify(snapshot),
      snapshot.generated_at,
    ]
  );

  console.log(
    `[inflation-30d] Snapshot guardado (${snapshot.snapshot_date}) — status=${snapshot.status} sample_days=${snapshot.sample_days} merchants=${snapshot.merchants_count} matched=${snapshot.products_matched} coverage=${snapshot.coverage_pct}% median=${snapshot.median_variation_pct ?? "n/a"}% weighted=${snapshot.weighted_variation_pct ?? "n/a"}% outliers=${snapshot.outliers_excluded}`
  );
  if (snapshot.reason) {
    console.log(`[inflation-30d] Motivo: ${snapshot.reason}`);
  }
}

run()
  .catch((error: unknown) => {
    console.error("[inflation-30d] Error:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { closePool } = await import("@/modules/db/client");
    await closePool();
  });

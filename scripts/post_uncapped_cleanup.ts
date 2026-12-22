import "dotenv/config";

import { closePool, queryRaw } from "@/modules/db";
import {
  buildConservativeSignature,
  planConservativeMerges,
  type DedupProductRow,
} from "@/modules/catalog/final-dedup";
import { normalizeArgentineMeasure } from "@/modules/catalog/normalize";
import { hasPackUnitDivergence } from "@/modules/ingestion/vtex-expansion";

interface RawProductAuditRow {
  readonly id: string;
  readonly name: string;
  readonly brand: string | null;
  readonly sector_slug: string | null;
  readonly gtin: string | null;
  readonly catalog_status: string;
  readonly locked_by_master: boolean;
  readonly presentation_unit: string | null;
  readonly quantity: string | null;
  readonly stores_count: number;
  readonly median_price: string;
}

interface PendingListingRow {
  readonly listing_id: string;
  readonly raw_title: string;
  readonly brand: string | null;
  readonly unit_price: string;
  readonly merchant_name: string;
}

interface AnomalyRow {
  readonly product_id: string;
  readonly product_name: string;
  readonly min_price: string;
  readonly max_price: string;
  readonly ratio: string;
  readonly stores_count: number;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");

  // 1. Cargar todos los productos activos (online, no ignorados) con su mediana de precio y cantidad de comercios
  const prodRes = await queryRaw<RawProductAuditRow>(`
    SELECT
      p.id::text AS id,
      p.name,
      p.brand,
      p.sector_slug,
      p.attributes->>'gtin' AS gtin,
      p.catalog_status,
      p.locked_by_master,
      p.presentation_unit,
      p.quantity::text AS quantity,
      COUNT(DISTINCT l.merchant_id)::int AS stores_count,
      PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY l.unit_price)::text AS median_price
    FROM products p
    JOIN listings l
      ON l.product_id = p.id
     AND l.origen = 'real'
     AND l.is_active = true
     AND l.availability_status = 'disponible'
     AND l.mapping_status <> 'ignorado'
     AND l.unit_price > 0
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE p.catalog_status <> 'ignorado'
    GROUP BY p.id
  `);

  const dedupRows: DedupProductRow[] = prodRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    brand: r.brand,
    sectorSlug: r.sector_slug,
    gtin: r.gtin,
    catalogStatus: r.catalog_status,
    lockedByMaster: r.locked_by_master,
    storesCount: r.stores_count,
    medianPrice: Number(r.median_price),
    presentationUnit: r.presentation_unit,
    quantity: r.quantity ? Number(r.quantity) : null,
  }));

  const plan = planConservativeMerges(dedupRows);
  const byMethod = {
    gtin14_norm: plan.merges.filter((m) => m.method === "gtin14_norm").length,
    token_bag_exact: plan.merges.filter((m) => m.method === "token_bag_exact").length,
    weighable_2x_exact: plan.merges.filter((m) => m.method === "weighable_2x_exact").length,
  };

  let mergesApplied = 0;
  if (apply && plan.merges.length > 0) {
    await queryRaw("BEGIN");
    try {
      for (const m of plan.merges) {
        // Reasignar listings respetando locks? Solo los no-ignorado; el source se marca ignorado y se registra en product_merge_log
        await queryRaw(
          `UPDATE listings SET product_id = $1::uuid, updated_at = NOW() WHERE product_id = $2::uuid`,
          [m.targetId, m.sourceId]
        );
        await queryRaw(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = $1::uuid`,
          [m.sourceId]
        );
        await queryRaw(
          `
          INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb)
          VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb)
          `,
          [
            m.sourceId,
            m.targetId,
            m.reason,
            m.method,
            JSON.stringify({ priceRatio: m.priceRatio, script: "post_uncapped_cleanup" }),
          ]
        );
        mergesApplied += 1;
      }
      await queryRaw("COMMIT");
    } catch (err) {
      await queryRaw("ROLLBACK");
      throw err;
    }
  }

  // 2. Rescate de pending_inbox (listings con mapping_status='pendiente' o product_id IS NULL)
  const mergedAwayIds = new Set(plan.merges.map((m) => m.sourceId));
  const activeSurviving = dedupRows.filter((r) => !mergedAwayIds.has(r.id));
  const uniqueByFullKey = new Map<string, DedupProductRow | "AMBIGUOUS">();
  for (const p of activeSurviving) {
    const sig = buildConservativeSignature(p.name, p.brand);
    if (sig.tokenChars < 6 || sig.sizeSignature.startsWith("none|")) continue;
    const prev = uniqueByFullKey.get(sig.fullKey);
    if (!prev) {
      uniqueByFullKey.set(sig.fullKey, p);
    } else if (prev !== "AMBIGUOUS" && prev.id !== p.id) {
      uniqueByFullKey.set(sig.fullKey, "AMBIGUOUS");
    }
  }

  const pendingRes = await queryRaw<PendingListingRow>(`
    SELECT
      l.id::text AS listing_id,
      l.raw_title,
      COALESCE(l.raw_data->>'brand', '') AS brand,
      l.unit_price::text AS unit_price,
      m.name AS merchant_name
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE l.origen = 'real'
      AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND l.unit_price > 0
      AND (l.mapping_status = 'pendiente' OR l.product_id IS NULL)
      AND l.mapping_locked = false
  `);

  const rescuedPairs: Array<{ listingId: string; productId: string }> = [];
  const remainingByStore = new Map<string, number>();

  for (const row of pendingRes.rows) {
    const sig = buildConservativeSignature(row.raw_title, row.brand || null);
    const match = uniqueByFullKey.get(sig.fullKey);
    const price = Number(row.unit_price);
    let rescued = false;
    if (match && match !== "AMBIGUOUS" && Number.isFinite(price) && price > 0) {
      const ratio =
        Math.max(price, match.medianPrice) / Math.min(price, match.medianPrice);
      if (ratio <= 2.0 && !hasPackUnitDivergence(row.raw_title, match.name)) {
        rescuedPairs.push({ listingId: row.listing_id, productId: match.id });
        rescued = true;
      }
    }
    if (!rescued) {
      remainingByStore.set(
        row.merchant_name,
        (remainingByStore.get(row.merchant_name) ?? 0) + 1
      );
    }
  }

  let pendingRescuedApplied = 0;
  if (apply && rescuedPairs.length > 0) {
    await queryRaw("BEGIN");
    try {
      for (const pair of rescuedPairs) {
        await queryRaw(
          `UPDATE listings SET product_id = $1::uuid, mapping_status = 'auto', updated_at = NOW() WHERE id = $2::uuid`,
          [pair.productId, pair.listingId]
        );
        pendingRescuedApplied += 1;
      }
      await queryRaw("COMMIT");
    } catch (err) {
      await queryRaw("ROLLBACK");
      throw err;
    }
  }

  // 3. Backfill de presentation_unit y quantity en productos activos sin lock/curación
  const missingSizeRes = await queryRaw<{ id: string; name: string; presentation_unit: string | null; quantity: string | null }>(`
    SELECT p.id::text AS id, p.name, p.presentation_unit, p.quantity::text AS quantity
    FROM products p
    WHERE p.catalog_status <> 'ignorado'
      AND p.catalog_status <> 'curado'
      AND p.locked_by_master = false
      AND (p.presentation_unit IS NULL OR p.quantity IS NULL)
      AND EXISTS (
        SELECT 1 FROM listings l
        JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
        WHERE l.product_id = p.id AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      )
  `);

  const sizeUpdates: Array<{ id: string; unit: string; qty: string }> = [];
  for (const row of missingSizeRes.rows) {
    const m = normalizeArgentineMeasure({ title: row.name });
    if (m && m.numericQuantity > 0) {
      sizeUpdates.push({
        id: row.id,
        unit: row.presentation_unit ?? m.presentationUnit,
        qty: row.quantity ?? m.quantity,
      });
    }
  }

  let sizeBackfillApplied = 0;
  if (apply && sizeUpdates.length > 0) {
    await queryRaw("BEGIN");
    try {
      for (const u of sizeUpdates) {
        await queryRaw(
          `
          UPDATE products
          SET presentation_unit = COALESCE(presentation_unit, $1),
              quantity = COALESCE(quantity, $2::numeric),
              updated_at = NOW()
          WHERE id = $3::uuid AND locked_by_master = false AND catalog_status <> 'curado'
          `,
          [u.unit, u.qty, u.id]
        );
        sizeBackfillApplied += 1;
      }
      await queryRaw("COMMIT");
    } catch (err) {
      await queryRaw("ROLLBACK");
      throw err;
    }
  }

  // 4. Re-chequeo de anomalías ratio >= 4x y cobertura final de tamaño/marca
  const anomaliesRes = await queryRaw<AnomalyRow>(`
    SELECT
      p.id::text AS product_id,
      p.name AS product_name,
      MIN(l.unit_price)::text AS min_price,
      MAX(l.unit_price)::text AS max_price,
      ROUND(MAX(l.unit_price) / NULLIF(MIN(l.unit_price), 0), 2)::text AS ratio,
      COUNT(DISTINCT l.merchant_id)::int AS stores_count
    FROM products p
    JOIN listings l
      ON l.product_id = p.id
     AND l.origen = 'real'
     AND l.is_active = true
     AND l.availability_status = 'disponible'
     AND l.mapping_status <> 'ignorado'
     AND l.unit_price > 0
     AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| ARRAY['outlier_relativo_alto','outlier_relativo_bajo','par_discrepante','posible_placeholder','salto_historico'])
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE p.catalog_status <> 'ignorado'
    GROUP BY p.id, p.name
    HAVING COUNT(DISTINCT l.merchant_id) >= 2
       AND MAX(l.unit_price) / NULLIF(MIN(l.unit_price), 0) >= 4.0
    ORDER BY MAX(l.unit_price) / NULLIF(MIN(l.unit_price), 0) DESC
  `);

  const coverageRes = await queryRaw<{
    total_active: number;
    with_size: number;
    with_brand: number;
    null_sector: number;
  }>(`
    SELECT
      COUNT(*)::int AS total_active,
      COUNT(*) FILTER (WHERE p.presentation_unit IS NOT NULL AND p.quantity IS NOT NULL)::int AS with_size,
      COUNT(*) FILTER (WHERE p.brand IS NOT NULL AND BTRIM(p.brand) <> '')::int AS with_brand,
      COUNT(*) FILTER (WHERE p.sector_slug IS NULL)::int AS null_sector
    FROM products p
    WHERE p.catalog_status <> 'ignorado'
      AND EXISTS (
        SELECT 1 FROM listings l
        JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
        JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
        WHERE l.product_id = p.id
          AND l.origen = 'real'
          AND l.is_active = true
          AND l.availability_status = 'disponible'
          AND l.mapping_status <> 'ignorado'
          AND l.unit_price > 0
      )
  `);

  const cov = coverageRes.rows[0];
  const sizePct =
    cov.total_active > 0
      ? Math.round((cov.with_size / cov.total_active) * 10000) / 100
      : 0;
  const brandPct =
    cov.total_active > 0
      ? Math.round((cov.with_brand / cov.total_active) * 10000) / 100
      : 0;

  console.log(
    JSON.stringify(
      {
        action: "post_uncapped_cleanup",
        mode: apply ? "apply" : "dry-run",
        dedupPlanned: plan.merges.length,
        dedupByMethod: byMethod,
        mergesApplied,
        blockedCuratedConflicts: plan.blockedCuratedConflicts,
        blockedPriceRatio: plan.blockedPriceRatio,
        blockedPackDivergence: plan.blockedPackDivergence,
        pendingInboxTotal: pendingRes.rows.length,
        pendingRescuedPlanned: rescuedPairs.length,
        pendingRescuedApplied,
        pendingRemainingTotal: pendingRes.rows.length - rescuedPairs.length,
        pendingRemainingByStore: Object.fromEntries(
          [...remainingByStore.entries()].sort((a, b) => b[1] - a[1])
        ),
        missingSizeCandidates: missingSizeRes.rows.length,
        sizeBackfillPlanned: sizeUpdates.length,
        sizeBackfillApplied,
        anomaliesRatioGe4Count: anomaliesRes.rows.length,
        anomaliesSample: anomaliesRes.rows.slice(0, 15),
        coverage: {
          totalActiveProducts: cov.total_active,
          withSize: cov.with_size,
          withSizePct: sizePct,
          withBrand: cov.with_brand,
          withBrandPct: brandPct,
          nullSectorCount: cov.null_sector,
        },
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error("[post_uncapped_cleanup] Error fatal:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

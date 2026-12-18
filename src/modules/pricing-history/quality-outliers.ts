import { and, eq, inArray, sql } from "drizzle-orm";

import { normalizeArgentineMeasure } from "@/modules/catalog/normalize";
import type { Database } from "@/modules/db";
import { listings, type DataOrigin } from "@/modules/db/schema";

export const CROSS_MERCHANT_OUTLIER_FLAG = "cross_merchant_price_outlier";
export const SINGLE_MERCHANT_LOW_PRICE_FLAG =
  "single_merchant_extreme_low_price";
export const ATYPICAL_ORIGIN_UNIT_FLAG = "unidad_atipica_origen";
const DISCONTINUED_Z_FLAG = "possible_discontinued_erp_suffix_z";

export type QualityDbExecutor = Pick<Database, "select" | "update">;

export interface OutlierCandidateRow {
  readonly id: string;
  readonly productId: string | null;
  readonly merchantId: string;
  readonly rawTitle: string;
  readonly unitPrice: number;
  readonly verificacion: string;
  readonly qualityFlags: readonly string[];
}

export interface DetectedCrossMerchantOutlier {
  readonly listingId: string;
  readonly productId: string;
  readonly merchantId: string;
  readonly rawTitle: string;
  readonly unitPrice: number;
  readonly othersMedianPrice: number;
  readonly ratioToMedian: number;
  readonly direction: "too_low" | "too_high";
}

export interface DetectedSingleMerchantLowPrice {
  readonly listingId: string;
  readonly rawTitle: string;
  readonly unitPrice: number;
  readonly reason: string;
}

export interface DetectedAtypicalOriginUnit {
  readonly listingId: string;
  readonly rawTitle: string;
  readonly unitPrice: number;
  readonly parsedUnit: "kg" | "l";
  readonly parsedQuantity: number;
  readonly impliedPerUnitPrice: number;
  readonly reason: string;
}

export interface FlagQualityOutliersOptions {
  readonly origen?: DataOrigin;
  readonly dryRun?: boolean;
  readonly minRatio?: number;
  readonly maxRatio?: number;
}

export interface FlagQualityOutliersResult {
  readonly dryRun: boolean;
  readonly origen: DataOrigin;
  readonly crossMerchantOutliers: readonly DetectedCrossMerchantOutlier[];
  readonly singleMerchantLowPrices: readonly DetectedSingleMerchantLowPrice[];
  readonly atypicalOriginUnits: readonly DetectedAtypicalOriginUnit[];
  readonly crossMerchantUpdatedCount: number;
  readonly singleMerchantUpdatedCount: number;
  readonly atypicalOriginUpdatedCount: number;
}

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Detecta publicaciones de productos compartidos por `>= 2` comercios (excluyendo
 * artículos marcados con `possible_discontinued_erp_suffix_z`) cuyo precio esté
 * `< minRatio` (default `0.40`) o `> maxRatio` (default `2.50`) respecto de la
 * mediana de los demás comercios que venden ese mismo `productId`.
 * Nunca modifica precios: solo identifica candidatos para marcar `no_verificado`.
 */
export function detectCrossMerchantPriceOutliers(
  rows: readonly OutlierCandidateRow[],
  options?: { readonly minRatio?: number; readonly maxRatio?: number }
): DetectedCrossMerchantOutlier[] {
  const minRatio = options?.minRatio ?? 0.4;
  const maxRatio = options?.maxRatio ?? 2.5;

  const byProduct = new Map<string, OutlierCandidateRow[]>();
  for (const row of rows) {
    if (!row.productId) continue;
    if (!Number.isFinite(row.unitPrice) || row.unitPrice <= 0) continue;
    if (row.qualityFlags.includes(DISCONTINUED_Z_FLAG)) continue;
    const list = byProduct.get(row.productId) ?? [];
    list.push(row);
    byProduct.set(row.productId, list);
  }

  const detected: DetectedCrossMerchantOutlier[] = [];

  for (const [productId, group] of byProduct.entries()) {
    const distinctMerchants = new Set(group.map((r) => r.merchantId));
    if (distinctMerchants.size < 2) continue;

    // Representar cada comercio por su menor precio activo para evitar sesgo por duplicados internos
    const minPriceByMerchant = new Map<string, number>();
    for (const r of group) {
      const prev = minPriceByMerchant.get(r.merchantId);
      if (prev === undefined || r.unitPrice < prev) {
        minPriceByMerchant.set(r.merchantId, r.unitPrice);
      }
    }

    const allMerchantPrices = [...minPriceByMerchant.values()];
    const allMedian = computeMedian(allMerchantPrices);

    for (const row of group) {
      // Con >= 3 comercios usamos la mediana global de todos los comercios del producto
      // (robusta frente a 1 outlier); con exactamente 2 comercios comparamos directamente
      // contra el otro comercio para señalar pares desfasados (ej. unidad vs. caja).
      const referenceMedian =
        allMerchantPrices.length >= 3
          ? allMedian
          : computeMedian(
              [...minPriceByMerchant.entries()]
                .filter(([mId]) => mId !== row.merchantId)
                .map(([, price]) => price)
            );
      if (referenceMedian <= 0) continue;

      const ratio = row.unitPrice / referenceMedian;
      if (ratio < minRatio || ratio > maxRatio) {
        detected.push({
          listingId: row.id,
          productId,
          merchantId: row.merchantId,
          rawTitle: row.rawTitle,
          unitPrice: row.unitPrice,
          othersMedianPrice: Math.round(referenceMedian * 100) / 100,
          ratioToMedian: Math.round(ratio * 1000) / 1000,
          direction: ratio < minRatio ? "too_low" : "too_high",
        });
      }
    }
  }

  return detected;
}

/**
 * Detecta errores evidentes de unidad en el CSV/título de origen (sin modificar
 * ni el título ni el precio publicado): productos declarados en `kg` o `l` con
 * cantidad `>= 50` cuyo `$/kg` o `$/l` resultante cae por debajo de `$ 50 ARS`
 * (ej. `YERBA LIEBIG C.PALO 500 kg` a `$ 3.359,88` -> `$ 6,72 / kg`,
 * `CREMA DE LECHE PAUST ILOLAY X200L` a `$ 3.639,99` -> `$ 18,20 / l`).
 */
export function detectAtypicalOriginUnits(
  rows: readonly OutlierCandidateRow[]
): DetectedAtypicalOriginUnit[] {
  const detected: DetectedAtypicalOriginUnit[] = [];

  for (const row of rows) {
    if (!Number.isFinite(row.unitPrice) || row.unitPrice <= 0) continue;
    if (row.qualityFlags.includes(DISCONTINUED_Z_FLAG)) continue;

    const measure = normalizeArgentineMeasure({ title: row.rawTitle });
    if (!measure) continue;
    if (measure.presentationUnit !== "kg" && measure.presentationUnit !== "l") {
      continue;
    }
    if (measure.numericQuantity < 50) continue;

    const impliedPerUnit = row.unitPrice / measure.numericQuantity;
    if (impliedPerUnit < 50) {
      detected.push({
        listingId: row.id,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        parsedUnit: measure.presentationUnit,
        parsedQuantity: measure.numericQuantity,
        impliedPerUnitPrice: Math.round(impliedPerUnit * 100) / 100,
        reason: `Unidad atípica en origen (${measure.quantity} ${measure.presentationUnit} -> $${impliedPerUnit.toFixed(2)}/${measure.presentationUnit}).`,
      });
    }
  }

  return detected;
}

/**
 * Detecta casos extremos de un solo comercio (sin alterar ni borrar montos):
 * precio `< $100` en productos con peso/volumen sustancial (`>= 50 g`, `>= 100 ml`, `kg` o `l`)
 * fuera de golosinas chicas/bolsas (ej. `CHOC NESTLE CRUNCH U X100G` a `$ 90`).
 */
export function detectSingleMerchantExtremeLowPrices(
  rows: readonly OutlierCandidateRow[]
): DetectedSingleMerchantLowPrice[] {
  const merchantCountByProduct = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.productId || row.qualityFlags.includes(DISCONTINUED_Z_FLAG)) continue;
    const set = merchantCountByProduct.get(row.productId) ?? new Set<string>();
    set.add(row.merchantId);
    merchantCountByProduct.set(row.productId, set);
  }

  const detected: DetectedSingleMerchantLowPrice[] = [];

  for (const row of rows) {
    if (!Number.isFinite(row.unitPrice) || row.unitPrice <= 0) continue;
    if (row.qualityFlags.includes(DISCONTINUED_Z_FLAG)) continue;
    if (
      row.productId &&
      (merchantCountByProduct.get(row.productId)?.size ?? 0) >= 2
    ) {
      continue;
    }

    const measure = normalizeArgentineMeasure({ title: row.rawTitle });
    if (!measure) continue;

    const isTinyOrBag = /\b(?:bolsas?|caramelos?|chicles?|sobrecitos?)\b/i.test(
      row.rawTitle
    );
    const hasSubstantialMeasure =
      (measure.presentationUnit === "g" && measure.numericQuantity >= 50) ||
      measure.presentationUnit === "kg" ||
      (measure.presentationUnit === "ml" && measure.numericQuantity >= 100) ||
      measure.presentationUnit === "l";

    if (row.unitPrice < 100 && hasSubstantialMeasure && !isTinyOrBag) {
      detected.push({
        listingId: row.id,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        reason: `Precio < $100 ARS ($${row.unitPrice.toFixed(2)}) en presentación ${measure.quantity} ${measure.presentationUnit}.`,
      });
    }
  }

  return detected;
}

async function applyQualityFlagToIds(
  executor: QualityDbExecutor,
  ids: readonly string[],
  flag: string
): Promise<number> {
  if (ids.length === 0) return 0;

  let updated = 0;
  const chunkSize = 150;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const rows = await executor
      .update(listings)
      .set({
        verificacion: "no_verificado",
        rawData: sql`jsonb_set(
          COALESCE(${listings.rawData}, '{}'::jsonb),
          '{qualityFlags}',
          (
            SELECT COALESCE(jsonb_agg(DISTINCT f), '[]'::jsonb)
            FROM (
              SELECT jsonb_array_elements_text(COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb)) AS f
              UNION
              SELECT ${flag}::text AS f
            ) sub
          ),
          true
        )`,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(listings.id, chunk),
          sql`(
            ${listings.verificacion} <> 'no_verificado'
            OR NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ? ${flag})
          )`
        )
      )
      .returning({ id: listings.id });
    updated += rows.length;
  }

  return updated;
}

/**
 * Audita y marca desvíos extremos entre comercios (`cross_merchant_price_outlier`)
 * y precios extremos de un solo comercio (`single_merchant_extreme_low_price`).
 * Nunca altera ni elimina montos; soporta `dryRun: true`.
 */
export async function flagQualityOutliers(
  executor: QualityDbExecutor,
  options?: FlagQualityOutliersOptions
): Promise<FlagQualityOutliersResult> {
  const origen: DataOrigin = options?.origen ?? "real";
  const dryRun = Boolean(options?.dryRun);

  const dbRows = await executor
    .select({
      id: listings.id,
      productId: listings.productId,
      merchantId: listings.merchantId,
      rawTitle: listings.rawTitle,
      unitPrice: listings.unitPrice,
      verificacion: listings.verificacion,
      rawData: listings.rawData,
    })
    .from(listings)
    .where(and(eq(listings.origen, origen), eq(listings.isActive, true)));

  const candidates: OutlierCandidateRow[] = dbRows.map((r) => ({
    id: r.id,
    productId: r.productId,
    merchantId: r.merchantId,
    rawTitle: r.rawTitle,
    unitPrice: Number(r.unitPrice),
    verificacion: r.verificacion,
    qualityFlags: Array.isArray(r.rawData?.qualityFlags)
      ? r.rawData.qualityFlags.filter((f): f is string => typeof f === "string")
      : [],
  }));

  const crossMerchantOutliers = detectCrossMerchantPriceOutliers(candidates, {
    minRatio: options?.minRatio,
    maxRatio: options?.maxRatio,
  });
  const singleMerchantLowPrices =
    detectSingleMerchantExtremeLowPrices(candidates);
  const atypicalOriginUnits = detectAtypicalOriginUnits(candidates);

  let crossMerchantUpdatedCount = 0;
  let singleMerchantUpdatedCount = 0;
  let atypicalOriginUpdatedCount = 0;

  if (!dryRun) {
    crossMerchantUpdatedCount = await applyQualityFlagToIds(
      executor,
      crossMerchantOutliers.map((o) => o.listingId),
      CROSS_MERCHANT_OUTLIER_FLAG
    );
    singleMerchantUpdatedCount = await applyQualityFlagToIds(
      executor,
      singleMerchantLowPrices.map((o) => o.listingId),
      SINGLE_MERCHANT_LOW_PRICE_FLAG
    );
    atypicalOriginUpdatedCount = await applyQualityFlagToIds(
      executor,
      atypicalOriginUnits.map((o) => o.listingId),
      ATYPICAL_ORIGIN_UNIT_FLAG
    );
  }

  return {
    dryRun,
    origen,
    crossMerchantOutliers,
    singleMerchantLowPrices,
    atypicalOriginUnits,
    crossMerchantUpdatedCount,
    singleMerchantUpdatedCount,
    atypicalOriginUpdatedCount,
  };
}

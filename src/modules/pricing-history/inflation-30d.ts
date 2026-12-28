import { computeComparableUnitPrice } from "@/modules/search-lists/unit-price";

export type InflationSnapshotStatus = "ok" | "insufficient_history";

export interface PriceObservation {
  readonly price: number;
  readonly recordedAt: string; // ISO-8601
}

export interface InflationListingInput {
  readonly listingId: string;
  readonly productId: string | null;
  readonly merchantId: string;
  readonly merchantName: string;
  readonly sectorSlug: string | null;
  readonly rawTitle: string;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | number | null;
  readonly currentUnitPrice: number;
  readonly currentObservedAt: string; // ISO-8601
  readonly observations: readonly PriceObservation[];
}

export interface InflationMerchantMeta {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly eligibleListings: number;
}

export interface InflationMerchantBreakdown {
  readonly merchant_id: string;
  readonly merchant_name: string;
  readonly matched_listings: number;
  readonly eligible_listings: number;
  readonly coverage_pct: number;
  readonly median_variation_pct: number | null;
  readonly mean_variation_pct: number | null;
  readonly outliers_excluded: number;
  readonly window_matched_listings: number;
  readonly carry_forward_listings: number;
}

export interface InflationSectorBreakdown {
  readonly sector_slug: string;
  readonly products_matched: number;
  readonly median_variation_pct: number | null;
  readonly weighted_variation_pct: number | null;
}

export interface Inflation30dSnapshot {
  readonly snapshot_date: string;
  readonly status: InflationSnapshotStatus;
  readonly reason: string | null;
  readonly window_days: number;
  readonly tolerance_hours: number;
  readonly max_ratio: number;
  readonly min_ratio: number;
  readonly sample_days: number;
  readonly history_min_at: string | null;
  readonly history_max_at: string | null;
  readonly baseline_target_at: string;
  readonly merchants_count: number;
  readonly products_matched: number;
  readonly products_eligible: number;
  readonly coverage_pct: number;
  readonly median_variation_pct: number | null;
  readonly weighted_variation_pct: number | null;
  readonly outliers_excluded: number;
  readonly by_merchant: readonly InflationMerchantBreakdown[];
  readonly by_sector: readonly InflationSectorBreakdown[];
  readonly methodology_note: string;
  readonly generated_at: string;
}

export interface ComputeInflation30dInput {
  readonly snapshotDate?: string;
  readonly now?: Date;
  readonly windowDays?: number;
  readonly toleranceHours?: number;
  readonly maxRatio?: number;
  readonly minRatio?: number;
  readonly historyMinAt: string | null;
  readonly historyMaxAt: string | null;
  readonly distinctHistoryDays: number;
  readonly eligibleUniqueProducts?: number;
  readonly merchants: readonly InflationMerchantMeta[];
  readonly listings: readonly InflationListingInput[];
}

export interface ResolvedBaselinePrice {
  readonly price: number;
  readonly recordedAt: string;
  readonly mode: "window" | "carry_forward";
}

export const DEFAULT_METHODOLOGY_NOTE =
  "Índice propio de variación de precios de góndola online (no es IPC oficial). Compara supermercados activos usando precio unitario normalizado cuando está disponible (o precio de góndola como respaldo), excluye saltos extremos (>5x / <0.2x) y no incluye costos de envío ni promociones bancarias.";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round2(sorted[mid]);
  return round2((sorted[mid - 1] + sorted[mid]) / 2);
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return round2(sum / values.length);
}

function weightedMean(
  entries: readonly { readonly value: number; readonly weight: number }[]
): number | null {
  let num = 0;
  let den = 0;
  for (const e of entries) {
    if (!Number.isFinite(e.value) || !Number.isFinite(e.weight) || e.weight <= 0) {
      continue;
    }
    num += e.value * e.weight;
    den += e.weight;
  }
  if (den <= 0) return null;
  return round2(num / den);
}

/**
 * Normaliza un precio al equivalente unitario comparable ($/kg, $/L, $/u)
 * cuando es posible parsear la presentación del título o producto.
 * Si no hay unidad fiable, devuelve el precio de góndola sin alterar.
 */
export function normalizePriceForComparison(input: {
  readonly price: number;
  readonly rawTitle: string;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | number | null;
}): { readonly value: number; readonly mode: "unit" | "shelf" } {
  if (!Number.isFinite(input.price) || input.price <= 0) {
    return { value: Number.NaN, mode: "shelf" };
  }
  const comparable = computeComparableUnitPrice({
    price: input.price,
    rawTitle: input.rawTitle,
    presentationUnit: input.presentationUnit,
    quantity: input.quantity,
  });
  if (comparable && Number.isFinite(comparable.price) && comparable.price > 0) {
    return { value: comparable.price, mode: "unit" };
  }
  return { value: input.price, mode: "shelf" };
}

/**
 * Resuelve el precio base al corte `targetMs` con tolerancia `±toleranceMs`:
 * 1. Prioriza la observación más cercana a `targetMs` dentro de `[targetMs - toleranceMs, targetMs + toleranceMs]`.
 * 2. Si no hubo registro en esa ventana (porque `price_history` guarda solo cambios de precio),
 *    usa la última observación válida anterior a `targetMs - toleranceMs` (`carry_forward`),
 *    para que los productos sin cambio de precio aporten 0% y no sesguen el índice al alza.
 */
export function resolveBaselinePrice(
  observations: readonly PriceObservation[],
  targetMs: number,
  toleranceMs: number
): ResolvedBaselinePrice | null {
  const windowStart = targetMs - toleranceMs;
  const windowEnd = targetMs + toleranceMs;

  let bestWindow: {
    readonly obs: PriceObservation;
    readonly ts: number;
    readonly dist: number;
  } | null = null;
  let bestPrior: { readonly obs: PriceObservation; readonly ts: number } | null =
    null;

  for (const obs of observations) {
    if (!Number.isFinite(obs.price) || obs.price <= 0) continue;
    const ts = new Date(obs.recordedAt).getTime();
    if (Number.isNaN(ts)) continue;

    if (ts >= windowStart && ts <= windowEnd) {
      const dist = Math.abs(ts - targetMs);
      if (
        !bestWindow ||
        dist < bestWindow.dist ||
        (dist === bestWindow.dist && ts > bestWindow.ts)
      ) {
        bestWindow = { obs, ts, dist };
      }
    } else if (ts < windowStart) {
      if (!bestPrior || ts > bestPrior.ts) {
        bestPrior = { obs, ts };
      }
    }
  }

  if (bestWindow) {
    return {
      price: bestWindow.obs.price,
      recordedAt: bestWindow.obs.recordedAt,
      mode: "window",
    };
  }
  if (bestPrior) {
    return {
      price: bestPrior.obs.price,
      recordedAt: bestPrior.obs.recordedAt,
      mode: "carry_forward",
    };
  }
  return null;
}

/**
 * Calcula un snapshot reproducible de inflación de góndola a 30 días
 * para todos los supermercados activos del catálogo.
 */
export function computeInflation30dSnapshot(
  input: ComputeInflation30dInput
): Inflation30dSnapshot {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const windowDays = input.windowDays ?? 30;
  const toleranceHours = input.toleranceHours ?? 48;
  const maxRatio = input.maxRatio ?? 5.0;
  const minRatio = input.minRatio ?? 0.2;
  const toleranceMs = toleranceHours * 60 * 60 * 1000;
  const targetMs = nowMs - windowDays * 24 * 60 * 60 * 1000;
  const snapshotDate =
    input.snapshotDate ?? now.toISOString().slice(0, 10);

  const historyMinMs = input.historyMinAt
    ? new Date(input.historyMinAt).getTime()
    : Number.NaN;
  const hasHistorySpan =
    Number.isFinite(historyMinMs) && historyMinMs <= targetMs + toleranceMs;

  const eligibleProductsSet = new Set<string>();
  for (const l of input.listings) {
    eligibleProductsSet.add(l.productId ?? l.listingId);
  }
  const productsEligibleFromListings = eligibleProductsSet.size;
  const totalEligibleFromMeta = input.merchants.reduce(
    (sum, m) => sum + m.eligibleListings,
    0
  );

  if (!hasHistorySpan) {
    return {
      snapshot_date: snapshotDate,
      status: "insufficient_history",
      reason: `Historial insuficiente: se requieren al menos ${windowDays} días (tolerancia ±${toleranceHours}h) y actualmente hay ${input.distinctHistoryDays} ${input.distinctHistoryDays === 1 ? "día registrado" : "días registrados"}.`,
      window_days: windowDays,
      tolerance_hours: toleranceHours,
      max_ratio: maxRatio,
      min_ratio: minRatio,
      sample_days: input.distinctHistoryDays,
      history_min_at: input.historyMinAt,
      history_max_at: input.historyMaxAt,
      baseline_target_at: new Date(targetMs).toISOString(),
      merchants_count: input.merchants.length,
      products_matched: 0,
      products_eligible:
        typeof input.eligibleUniqueProducts === "number"
          ? input.eligibleUniqueProducts
          : productsEligibleFromListings > 0
            ? productsEligibleFromListings
            : totalEligibleFromMeta,
      coverage_pct: 0,
      median_variation_pct: null,
      weighted_variation_pct: null,
      outliers_excluded: 0,
      by_merchant: input.merchants
        .map((m) => ({
          merchant_id: m.merchantId,
          merchant_name: m.merchantName,
          matched_listings: 0,
          eligible_listings: m.eligibleListings,
          coverage_pct: 0,
          median_variation_pct: null,
          mean_variation_pct: null,
          outliers_excluded: 0,
          window_matched_listings: 0,
          carry_forward_listings: 0,
        }))
        .sort((a, b) => a.merchant_name.localeCompare(b.merchant_name, "es-AR")),
      by_sector: [],
      methodology_note: DEFAULT_METHODOLOGY_NOTE,
      generated_at: now.toISOString(),
    };
  }

  const merchantStats = new Map<
    string,
    {
      name: string;
      eligibleListings: number;
      variations: number[];
      outliers: number;
      windowMatched: number;
      carryForward: number;
    }
  >();

  for (const m of input.merchants) {
    merchantStats.set(m.merchantId, {
      name: m.merchantName,
      eligibleListings: m.eligibleListings,
      variations: [],
      outliers: 0,
      windowMatched: 0,
      carryForward: 0,
    });
  }

  // Agrupa variaciones válidas por producto para evitar que un mismo SKU en 9 cadenas domine 9x la mediana
  const productEntries = new Map<
    string,
    {
      sectorSlug: string;
      variations: number[];
      merchantIds: Set<string>;
    }
  >();

  let outliersExcluded = 0;

  for (const item of input.listings) {
    let mStat = merchantStats.get(item.merchantId);
    if (!mStat) {
      mStat = {
        name: item.merchantName,
        eligibleListings: 0,
        variations: [],
        outliers: 0,
        windowMatched: 0,
        carryForward: 0,
      };
      merchantStats.set(item.merchantId, mStat);
    }

    if (!Number.isFinite(item.currentUnitPrice) || item.currentUnitPrice <= 0) {
      continue;
    }

    const base = resolveBaselinePrice(item.observations, targetMs, toleranceMs);
    if (!base) continue;

    const baseNorm = normalizePriceForComparison({
      price: base.price,
      rawTitle: item.rawTitle,
      presentationUnit: item.presentationUnit,
      quantity: item.quantity,
    });
    const curNorm = normalizePriceForComparison({
      price: item.currentUnitPrice,
      rawTitle: item.rawTitle,
      presentationUnit: item.presentationUnit,
      quantity: item.quantity,
    });

    if (
      !Number.isFinite(baseNorm.value) ||
      baseNorm.value <= 0 ||
      !Number.isFinite(curNorm.value) ||
      curNorm.value <= 0
    ) {
      continue;
    }

    const ratio = curNorm.value / baseNorm.value;
    if (ratio > maxRatio || ratio < minRatio) {
      outliersExcluded += 1;
      mStat.outliers += 1;
      continue;
    }

    const variationPct = (ratio - 1) * 100;
    mStat.variations.push(variationPct);
    if (base.mode === "window") {
      mStat.windowMatched += 1;
    } else {
      mStat.carryForward += 1;
    }

    const productKey = item.productId ?? item.listingId;
    let pEntry = productEntries.get(productKey);
    if (!pEntry) {
      pEntry = {
        sectorSlug: item.sectorSlug?.trim() || "sin-sector",
        variations: [],
        merchantIds: new Set<string>(),
      };
      productEntries.set(productKey, pEntry);
    }
    pEntry.variations.push(variationPct);
    pEntry.merchantIds.add(item.merchantId);
  }

  const productLevel: Array<{
    readonly sectorSlug: string;
    readonly variationPct: number;
    readonly coverageWeight: number;
  }> = [];

  for (const p of productEntries.values()) {
    const pMed = median(p.variations);
    if (pMed === null) continue;
    productLevel.push({
      sectorSlug: p.sectorSlug,
      variationPct: pMed,
      coverageWeight: Math.max(1, p.merchantIds.size),
    });
  }

  const globalMedian = median(productLevel.map((p) => p.variationPct));
  const globalWeighted = weightedMean(
    productLevel.map((p) => ({
      value: p.variationPct,
      weight: p.coverageWeight,
    }))
  );

  const sectorGroups = new Map<
    string,
    { values: number[]; weighted: Array<{ value: number; weight: number }> }
  >();
  for (const p of productLevel) {
    let sg = sectorGroups.get(p.sectorSlug);
    if (!sg) {
      sg = { values: [], weighted: [] };
      sectorGroups.set(p.sectorSlug, sg);
    }
    sg.values.push(p.variationPct);
    sg.weighted.push({ value: p.variationPct, weight: p.coverageWeight });
  }

  const bySector: InflationSectorBreakdown[] = [...sectorGroups.entries()]
    .map(([sectorSlug, sg]) => ({
      sector_slug: sectorSlug,
      products_matched: sg.values.length,
      median_variation_pct: median(sg.values),
      weighted_variation_pct: weightedMean(sg.weighted),
    }))
    .sort((a, b) => b.products_matched - a.products_matched);

  const byMerchant: InflationMerchantBreakdown[] = [...merchantStats.entries()]
    .map(([merchantId, ms]) => ({
      merchant_id: merchantId,
      merchant_name: ms.name,
      matched_listings: ms.variations.length,
      eligible_listings: ms.eligibleListings,
      coverage_pct:
        ms.eligibleListings > 0
          ? round2((ms.variations.length / ms.eligibleListings) * 100)
          : 0,
      median_variation_pct: median(ms.variations),
      mean_variation_pct: mean(ms.variations),
      outliers_excluded: ms.outliers,
      window_matched_listings: ms.windowMatched,
      carry_forward_listings: ms.carryForward,
    }))
    .sort((a, b) => a.merchant_name.localeCompare(b.merchant_name, "es-AR"));

  const productsMatched = productLevel.length;
  const coveragePct =
    productsEligibleFromListings > 0
      ? round2((productsMatched / productsEligibleFromListings) * 100)
      : 0;

  return {
    snapshot_date: snapshotDate,
    status: productsMatched > 0 ? "ok" : "insufficient_history",
    reason:
      productsMatched > 0
        ? null
        : "No se encontraron productos comparables tras aplicar filtros de ventana temporal y outliers.",
    window_days: windowDays,
    tolerance_hours: toleranceHours,
    max_ratio: maxRatio,
    min_ratio: minRatio,
    sample_days: input.distinctHistoryDays,
    history_min_at: input.historyMinAt,
    history_max_at: input.historyMaxAt,
    baseline_target_at: new Date(targetMs).toISOString(),
    merchants_count: merchantStats.size,
    products_matched: productsMatched,
    products_eligible: productsEligibleFromListings,
    coverage_pct: coveragePct,
    median_variation_pct: globalMedian,
    weighted_variation_pct: globalWeighted,
    outliers_excluded: outliersExcluded,
    by_merchant: byMerchant,
    by_sector: bySector,
    methodology_note: DEFAULT_METHODOLOGY_NOTE,
    generated_at: now.toISOString(),
  };
}

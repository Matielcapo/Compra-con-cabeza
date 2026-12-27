import type { BudgetConfig } from "@/modules/search-lists/types";

import {
  calculateLineCoveragePct,
  compareStoresByPriceFirst,
  enrichStoresWithComparableTotals,
  evaluateBudgetForStore,
  selectOptimizationWinners,
} from "./pricing";
import type {
  EvaluatedStoreOption,
  MissingLineEvaluation,
  NearbyAlternativeSuggestion,
  OptimizeResponse,
} from "./types";

export interface StoreReplacementSelection {
  readonly lineId: string;
  readonly originalQuery: string;
  readonly quantity: number;
  readonly alternative: NearbyAlternativeSuggestion;
}

export interface AdjustedStoreTotals {
  readonly coveredCount: number;
  readonly missingCount: number;
  readonly totalLinesCount: number;
  readonly replacementsCount: number;
  readonly productsSubtotal: number;
  readonly displayTotal: number;
  readonly budgetDifferenceArs: number | null;
  readonly activeMissingLines: readonly MissingLineEvaluation[];
  readonly activeReplacements: readonly StoreReplacementSelection[];
}

function roundMoney(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Recalcula de forma pura y determinística los totales de un comercio
 * cuando el usuario aplica o deshace reemplazos (`Usar este`) en la vista de Paso 2.
 */
export function computeAdjustedStoreTotals(
  store: EvaluatedStoreOption,
  replacementsByLineId: Readonly<Record<string, NearbyAlternativeSuggestion | undefined>>,
  budget?: Pick<BudgetConfig, "mode" | "amountArs"> | null
): AdjustedStoreTotals {
  const activeMissingLines: MissingLineEvaluation[] = [];
  const activeReplacements: StoreReplacementSelection[] = [];
  let replacementsSubtotal = 0;

  for (const m of store.missingLines) {
    const chosen = replacementsByLineId[m.lineId];
    if (chosen) {
      activeReplacements.push({
        lineId: m.lineId,
        originalQuery: m.requestedQuery,
        quantity: m.quantity,
        alternative: chosen,
      });
      replacementsSubtotal += chosen.unitPrice * Math.max(1, m.quantity);
    } else {
      activeMissingLines.push(m);
    }
  }

  // Fuente única de verdad: suma exacta de `lineSubtotal` de los ítems cubiertos + reemplazos
  const coveredLinesSubtotal =
    store.coveredLines.length > 0
      ? roundMoney(
          store.coveredLines.reduce(
            (sum, line) =>
              sum +
              (Number.isFinite(line.lineSubtotal)
                ? line.lineSubtotal
                : line.appliedUnitPrice * Math.max(1, line.quantity)),
            0
          )
        )
      : store.productsSubtotal;

  const productsSubtotal = roundMoney(coveredLinesSubtotal + replacementsSubtotal);
  const shippingAddon = store.hasUnknownShippingCost
    ? 0
    : (store.shipping.shippingCostKnown ?? 0);
  const displayTotal = roundMoney(productsSubtotal + shippingAddon + store.knownExtraFees);

  const budgetDifferenceArs =
    budget &&
    budget.mode !== "minimizar_gasto" &&
    budget.amountArs !== null &&
    Number.isFinite(budget.amountArs) &&
    budget.amountArs > 0
      ? roundMoney(displayTotal - budget.amountArs)
      : store.budgetDifferenceArs !== null && activeReplacements.length === 0
        ? store.budgetDifferenceArs
        : null;

  return {
    coveredCount: store.coveredLinesCount + activeReplacements.length,
    missingCount: activeMissingLines.length,
    totalLinesCount: store.totalLinesCount,
    replacementsCount: activeReplacements.length,
    productsSubtotal,
    displayTotal,
    budgetDifferenceArs,
    activeMissingLines,
    activeReplacements,
  };
}

export interface SplitStoreBreakdown {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly itemsCount: number;
  readonly subtotal: number;
}

export interface SplitPurchaseSummary {
  readonly totalCost: number;
  readonly coveredCount: number;
  readonly totalLinesCount: number;
  readonly missingCount: number;
  readonly storesUsedCount: number;
  readonly storesBreakdown: readonly SplitStoreBreakdown[];
  readonly savingsVsSingleArs: number;
  readonly savingsVsSinglePct: number;
  readonly comparableLinesCount: number;
}

/**
 * Calcula la mejor compra dividida (eligiendo el menor subtotal por producto entre
 * los comercios evaluados) y el ahorro real en $ y % frente al comercio de referencia.
 */
export function computeSplitPurchaseSummary(
  evaluatedStores: readonly EvaluatedStoreOption[],
  referenceSingleStore: EvaluatedStoreOption | null
): SplitPurchaseSummary | null {
  if (evaluatedStores.length === 0) return null;

  const totalLinesCount =
    referenceSingleStore?.totalLinesCount ??
    evaluatedStores[0]?.totalLinesCount ??
    0;
  if (totalLinesCount === 0) return null;

  const bestByLine = new Map<
    string,
    {
      merchantId: string;
      merchantName: string;
      lineSubtotal: number;
    }
  >();

  for (const st of evaluatedStores) {
    for (const line of st.coveredLines) {
      const prev = bestByLine.get(line.lineId);
      if (!prev || line.lineSubtotal < prev.lineSubtotal) {
        bestByLine.set(line.lineId, {
          merchantId: st.merchantId,
          merchantName: st.merchantName,
          lineSubtotal: line.lineSubtotal,
        });
      }
    }
  }

  if (bestByLine.size === 0) return null;

  const byStore = new Map<
    string,
    { merchantId: string; merchantName: string; itemsCount: number; subtotal: number }
  >();
  let totalCost = 0;

  for (const pick of bestByLine.values()) {
    totalCost += pick.lineSubtotal;
    const cur = byStore.get(pick.merchantId);
    if (cur) {
      cur.itemsCount += 1;
      cur.subtotal = roundMoney(cur.subtotal + pick.lineSubtotal);
    } else {
      byStore.set(pick.merchantId, {
        merchantId: pick.merchantId,
        merchantName: pick.merchantName,
        itemsCount: 1,
        subtotal: roundMoney(pick.lineSubtotal),
      });
    }
  }

  totalCost = roundMoney(totalCost);
  const storesBreakdown = [...byStore.values()].sort(
    (a, b) => b.itemsCount - a.itemsCount || b.subtotal - a.subtotal
  );

  // Comparar ahorro sobre los mismos ítems cubiertos por el comercio de referencia
  // para que el ahorro en $ y % sea 100% honesto (nunca inflado por faltantes).
  let singleComparableSum = 0;
  let splitComparableSum = 0;
  let comparableLinesCount = 0;

  if (referenceSingleStore) {
    for (const line of referenceSingleStore.coveredLines) {
      const splitPick = bestByLine.get(line.lineId);
      if (!splitPick) continue;
      singleComparableSum += line.lineSubtotal;
      splitComparableSum += splitPick.lineSubtotal;
      comparableLinesCount += 1;
    }
  }

  const rawSavings = roundMoney(singleComparableSum - splitComparableSum);
  const savingsVsSingleArs = rawSavings > 0.01 ? rawSavings : 0;
  const savingsVsSinglePct =
    savingsVsSingleArs > 0 && singleComparableSum > 0
      ? Math.round((savingsVsSingleArs / singleComparableSum) * 100)
      : 0;

  return {
    totalCost,
    coveredCount: bestByLine.size,
    totalLinesCount,
    missingCount: Math.max(0, totalLinesCount - bestByLine.size),
    storesUsedCount: storesBreakdown.length,
    storesBreakdown,
    savingsVsSingleArs,
    savingsVsSinglePct,
    comparableLinesCount,
  };
}

export interface Step1StorePartitionEntry<T> {
  readonly item: T;
  readonly covPct: number;
  readonly displayTotal: number;
  readonly meetsCoverage: boolean;
}

/**
 * Particiona comercios para Paso 1 del comparador:
 * - Prioriza todos los comercios que cumplen el umbral (`meetsCoverage`) ordenados por menor precio.
 * - Si cumplen menos de 4 comercios, completa la grilla visible hasta 4 comercios con los mejores
 *   que tengan >= 50% de cobertura (ordenados por mayor cobertura y menor precio).
 * - El resto queda colapsado en `collapsed`.
 */
export function partitionStep1Stores<T>(
  entries: readonly Step1StorePartitionEntry<T>[],
  minVisibleCount = 4,
  minFallbackCoveragePct = 50
): {
  readonly eligible: readonly Step1StorePartitionEntry<T>[];
  readonly visiblePrimary: readonly Step1StorePartitionEntry<T>[];
  readonly collapsed: readonly Step1StorePartitionEntry<T>[];
} {
  const eligible = entries
    .filter((e) => e.meetsCoverage)
    .sort((a, b) => a.displayTotal - b.displayTotal || b.covPct - a.covPct);

  const below = entries
    .filter((e) => !e.meetsCoverage)
    .sort((a, b) => b.covPct - a.covPct || a.displayTotal - b.displayTotal);

  if (eligible.length >= minVisibleCount) {
    return {
      eligible,
      visiblePrimary: eligible,
      collapsed: below,
    };
  }

  const needed = minVisibleCount - eligible.length;
  const fallbackFill = below
    .filter((e) => e.covPct >= minFallbackCoveragePct)
    .slice(0, needed);
  const fallbackSet = new Set(fallbackFill);
  const visiblePrimary = [...eligible, ...fallbackFill];
  const collapsed = below.filter((e) => !fallbackSet.has(e));

  return {
    eligible,
    visiblePrimary: visiblePrimary.length > 0 ? visiblePrimary : entries.slice(0, minVisibleCount),
    collapsed: visiblePrimary.length > 0 ? collapsed : entries.slice(minVisibleCount),
  };
}

/**
 * Actualización optimista (0 ms) al quitar un ítem desde el modal del comparador:
 * remueve `lineId` de `coveredLines` y `missingLines` en todos los comercios,
 * recalcula conteos, cobertura, totales, total comparable y ganadores sin esperar red.
 */
export function removeLineFromOptimizeResponse(
  prev: OptimizeResponse,
  lineId: string
): OptimizeResponse {
  const budget = {
    mode: prev.config.budgetMode,
    amountArs: prev.config.budgetAmountArs,
  };
  const minCoveragePct = prev.config.minCoveragePct;

  const updatedStores: EvaluatedStoreOption[] = [];

  for (const st of prev.evaluatedStores) {
    const coveredLines = st.coveredLines.filter((l) => l.lineId !== lineId);
    const missingLines = st.missingLines.filter((m) => m.lineId !== lineId);
    const totalLinesCount = coveredLines.length + missingLines.length;
    if (totalLinesCount <= 0) continue;

    const coveredLinesCount = coveredLines.length;
    const lineCoveragePct = calculateLineCoveragePct(
      coveredLinesCount,
      totalLinesCount
    );
    const productsSubtotal = roundMoney(
      coveredLines.reduce((sum, l) => sum + l.lineSubtotal, 0)
    );
    const shippingAddon = st.hasUnknownShippingCost
      ? 0
      : (st.shipping.shippingCostKnown ?? 0);
    const knownTotalCost = roundMoney(
      productsSubtotal + shippingAddon + st.knownExtraFees
    );
    const confirmedTotalCost = st.hasUnknownShippingCost ? null : knownTotalCost;
    const budgetEval = evaluateBudgetForStore(
      budget,
      knownTotalCost,
      productsSubtotal
    );

    updatedStores.push({
      ...st,
      coveredLines,
      missingLines,
      coveredLinesCount,
      totalLinesCount,
      lineCoveragePct,
      meetsMinCoverage: lineCoveragePct >= minCoveragePct,
      productsSubtotal,
      knownTotalCost,
      confirmedTotalCost,
      totalArs: undefined,
      missingReferenceEstimateArs: undefined,
      missingReferenceCount: undefined,
      comparableFullListTotalArs: undefined,
      budgetCompliant: budgetEval.budgetCompliant,
      budgetDifferenceArs: budgetEval.budgetDifferenceArs,
    });
  }

  const enriched = enrichStoresWithComparableTotals(updatedStores);
  const selection = selectOptimizationWinners({
    evaluatedStores: enriched,
    minCoveragePct,
    budget,
    hasActiveFilters: false,
  });

  const sortedStores = [...enriched].sort((a, b) => {
    if (a.meetsMinCoverage !== b.meetsMinCoverage) {
      return a.meetsMinCoverage ? -1 : 1;
    }
    if (!a.meetsMinCoverage && b.lineCoveragePct !== a.lineCoveragePct) {
      return b.lineCoveragePct - a.lineCoveragePct;
    }
    return compareStoresByPriceFirst(a, b);
  });

  return {
    ...prev,
    evaluatedStores: sortedStores,
    bestCostOption: selection.bestCostOption,
    highestCoverageOption: selection.highestCoverageOption,
    comparisonWarning: selection.comparisonWarning,
    blockingDiagnostics: selection.blockingDiagnostics,
  };
}

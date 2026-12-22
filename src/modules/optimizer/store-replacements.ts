import type {
  EvaluatedStoreOption,
  MissingLineEvaluation,
  NearbyAlternativeSuggestion,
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
  replacementsByLineId: Readonly<Record<string, NearbyAlternativeSuggestion | undefined>>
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

  const productsSubtotal = roundMoney(store.productsSubtotal + replacementsSubtotal);
  const shippingAddon = store.hasUnknownShippingCost
    ? 0
    : (store.shipping.shippingCostKnown ?? 0);
  const displayTotal = roundMoney(productsSubtotal + shippingAddon + store.knownExtraFees);

  return {
    coveredCount: store.coveredLinesCount + activeReplacements.length,
    missingCount: activeMissingLines.length,
    totalLinesCount: store.totalLinesCount,
    replacementsCount: activeReplacements.length,
    productsSubtotal,
    displayTotal,
    activeMissingLines,
    activeReplacements,
  };
}

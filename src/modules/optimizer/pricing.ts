import type {
  DeliveryModality,
  ShippingCostType,
} from "@/modules/db/schema/enums";
import type { BudgetConfig } from "@/modules/search-lists/types";

import type {
  AppliedVolumeTierInfo,
  BlockingDiagnostic,
  EvaluatedStoreOption,
  StoreShippingEvaluation,
} from "./types";

export interface RawTierForPricing {
  readonly id: string;
  readonly minQuantity: number;
  readonly maxQuantity: number | null;
  readonly unitPrice: string | number;
}

export interface RawShippingOptionForPricing {
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  readonly cost: string | number | null;
  readonly estimationMethod: string | null;
  readonly minOrderAmount: string | number | null;
  readonly notes: string | null;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Selecciona la escala mayorista por volumen aplicable para `quantity`.
 * Regla exacta: `minQuantity <= quantity && (maxQuantity === null || quantity <= maxQuantity)`.
 * Si no aplica ninguna escala, usa `regularUnitPrice`.
 */
export function selectVolumeTierForQuantity(
  regularUnitPriceInput: string | number,
  quantity: number,
  tiers: readonly RawTierForPricing[]
): {
  readonly regularUnitPrice: number;
  readonly appliedUnitPrice: number;
  readonly lineSubtotal: number;
  readonly appliedVolumeTier: AppliedVolumeTierInfo | null;
} {
  const regularUnitPrice = roundMoney(Number(regularUnitPriceInput));
  const safeQty = Math.max(1, Math.round(quantity));

  const matchingTiers = tiers
    .filter(
      (t) =>
        t.minQuantity <= safeQty &&
        (t.maxQuantity === null || safeQty <= t.maxQuantity)
    )
    .map((t) => ({
      ...t,
      numericPrice: roundMoney(Number(t.unitPrice)),
    }))
    .filter((t) => Number.isFinite(t.numericPrice) && t.numericPrice >= 0)
    .sort((a, b) => {
      if (a.numericPrice !== b.numericPrice) {
        return a.numericPrice - b.numericPrice;
      }
      return b.minQuantity - a.minQuantity;
    });

  const bestTier = matchingTiers[0];
  if (!bestTier) {
    return {
      regularUnitPrice,
      appliedUnitPrice: regularUnitPrice,
      lineSubtotal: roundMoney(regularUnitPrice * safeQty),
      appliedVolumeTier: null,
    };
  }

  const appliedUnitPrice = bestTier.numericPrice;
  const lineSubtotal = roundMoney(appliedUnitPrice * safeQty);
  const regularTotal = roundMoney(regularUnitPrice * safeQty);
  const savingsTotalArs = roundMoney(Math.max(0, regularTotal - lineSubtotal));

  return {
    regularUnitPrice,
    appliedUnitPrice,
    lineSubtotal,
    appliedVolumeTier: {
      tierId: bestTier.id,
      minQuantity: bestTier.minQuantity,
      maxQuantity: bestTier.maxQuantity,
      tierUnitPrice: appliedUnitPrice,
      regularUnitPrice,
      savingsTotalArs,
    },
  };
}

/**
 * Evalúa el costo de envío o retiro en local de un establecimiento respetando
 * estrictamente las reglas de transparencia:
 * - `tarifa_publicada`: suma `cost` explícito.
 * - `envio_gratis_confirmado`: suma `$0` (si cumple `minOrderAmount` cuando existe).
 * - `estimacion_fundamentada`: solo válida con `estimationMethod` explícito no vacío.
 * - `no_informado` (o sin opción declarada): NUNCA suma `$0`; retorna `shippingCostKnown = null`
 *   y `hasUnknownShippingCost = true`.
 */
export function evaluateStoreShipping(
  modality: DeliveryModality,
  productsSubtotal: number,
  options: readonly RawShippingOptionForPricing[]
): StoreShippingEvaluation {
  const modalityOptions = options.filter((o) => o.modality === modality);

  if (modalityOptions.length === 0) {
    return {
      modality,
      costType: "no_informado",
      shippingCostKnown: null,
      hasUnknownShippingCost: true,
      isEstimated: false,
      estimationMethod: null,
      minOrderAmount: null,
      notes: null,
      label:
        modality === "retiro_en_local"
          ? "Retiro en local: No informado"
          : "Envío: No informado",
    };
  }

  const parseNum = (v: string | number | null): number | null => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? roundMoney(n) : null;
  };

  // 1. Envío gratis confirmado (si cumple compra mínima cuando existe)
  const freeOption = modalityOptions.find((o) => {
    if (o.costType !== "envio_gratis_confirmado") return false;
    const minOrder = parseNum(o.minOrderAmount);
    return minOrder === null || productsSubtotal >= minOrder;
  });
  if (freeOption) {
    return {
      modality,
      costType: "envio_gratis_confirmado",
      shippingCostKnown: 0,
      hasUnknownShippingCost: false,
      isEstimated: false,
      estimationMethod: null,
      minOrderAmount: parseNum(freeOption.minOrderAmount),
      notes: freeOption.notes,
      label:
        modality === "retiro_en_local"
          ? "Retiro en local sin costo confirmado ($ 0,00)"
          : "Envío gratis confirmado ($ 0,00)",
    };
  }

  // 2. Tarifa publicada explícita (la menor disponible)
  const publishedOptions = modalityOptions
    .filter((o) => o.costType === "tarifa_publicada")
    .map((o) => ({ option: o, cost: parseNum(o.cost) }))
    .filter(
      (x): x is { option: RawShippingOptionForPricing; cost: number } =>
        x.cost !== null && x.cost >= 0
    )
    .sort((a, b) => a.cost - b.cost);

  if (publishedOptions[0]) {
    const { option, cost } = publishedOptions[0];
    return {
      modality,
      costType: "tarifa_publicada",
      shippingCostKnown: cost,
      hasUnknownShippingCost: false,
      isEstimated: false,
      estimationMethod: null,
      minOrderAmount: parseNum(option.minOrderAmount),
      notes: option.notes,
      label:
        modality === "retiro_en_local"
          ? `Retiro en local — tarifa publicada ($ ${cost.toLocaleString("es-AR", { minimumFractionDigits: 2 })})`
          : `Envío — tarifa publicada ($ ${cost.toLocaleString("es-AR", { minimumFractionDigits: 2 })})`,
    };
  }

  // 3. Estimación fundamentada (SOLO si tiene método explícito y costo numérico)
  const estimatedOptions = modalityOptions
    .filter(
      (o) =>
        o.costType === "estimacion_fundamentada" &&
        typeof o.estimationMethod === "string" &&
        o.estimationMethod.trim().length > 0
    )
    .map((o) => ({ option: o, cost: parseNum(o.cost) }))
    .filter(
      (x): x is { option: RawShippingOptionForPricing; cost: number } =>
        x.cost !== null && x.cost >= 0
    )
    .sort((a, b) => a.cost - b.cost);

  if (estimatedOptions[0]) {
    const { option, cost } = estimatedOptions[0];
    const method = option.estimationMethod!.trim();
    return {
      modality,
      costType: "estimacion_fundamentada",
      shippingCostKnown: cost,
      hasUnknownShippingCost: false,
      isEstimated: true,
      estimationMethod: method,
      minOrderAmount: parseNum(option.minOrderAmount),
      notes: option.notes,
      label: `Estimación fundamentada ($ ${cost.toLocaleString("es-AR", { minimumFractionDigits: 2 })} · método: ${method})`,
    };
  }

  // 4. No informado -> NUNCA sumar $0
  const uninformed = modalityOptions[0];
  return {
    modality,
    costType: "no_informado",
    shippingCostKnown: null,
    hasUnknownShippingCost: true,
    isEstimated: false,
    estimationMethod: null,
    minOrderAmount: parseNum(uninformed?.minOrderAmount ?? null),
    notes: uninformed?.notes ?? null,
    label:
      modality === "retiro_en_local"
        ? "Retiro en local: No informado"
        : "Envío: No informado (subtotal sin envío confirmado)",
  };
}

/**
 * Calcula cobertura principal por líneas (0..100) con 2 decimales.
 * Regla congelada: cada línea de producto solicitada pesa 1, sin importar las unidades.
 */
export function calculateLineCoveragePct(
  coveredLinesCount: number,
  totalLinesCount: number
): number {
  if (totalLinesCount <= 0) return 0;
  return roundMoney((coveredLinesCount / totalLinesCount) * 100);
}

/**
 * Evalúa cumplimiento de presupuesto y diferencia respecto al monto configurado.
 */
export function evaluateBudgetForStore(
  budget: Pick<BudgetConfig, "mode" | "amountArs">,
  knownTotalCost: number,
  productsSubtotal: number
): { readonly budgetCompliant: boolean; readonly budgetDifferenceArs: number | null } {
  if (budget.mode === "minimizar_gasto" || budget.amountArs === null) {
    return { budgetCompliant: true, budgetDifferenceArs: null };
  }

  const diff = roundMoney(knownTotalCost - budget.amountArs);
  if (budget.mode === "presupuesto_maximo") {
    return {
      budgetCompliant:
        knownTotalCost <= budget.amountArs &&
        productsSubtotal <= budget.amountArs,
      budgetDifferenceArs: diff,
    };
  }

  // presupuesto_objetivo: no descarta automáticamente pero calcula cercanía y diferencia exacta
  return {
    budgetCompliant: true,
    budgetDifferenceArs: diff,
  };
}

function getEffectiveStoreTotal(store: EvaluatedStoreOption): number {
  return store.hasUnknownShippingCost
    ? store.productsSubtotal
    : (store.confirmedTotalCost ?? store.knownTotalCost);
}

function getComparableStoreTotal(store: EvaluatedStoreOption): number {
  if (
    typeof store.comparableFullListTotalArs === "number" &&
    Number.isFinite(store.comparableFullListTotalArs)
  ) {
    return store.comparableFullListTotalArs;
  }
  return getEffectiveStoreTotal(store);
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Enriquecimiento en memoria (0 ms de DB) para comparar comercios a lista completa:
 * para cada ítem faltante de un comercio, estima su valor usando la mediana de los
 * subtotales disponibles de ese mismo `lineId` en los demás comercios.
 * Si ningún comercio tiene stock de un ítem, queda excluido de todos por igual.
 */
export function enrichStoresWithComparableTotals(
  evaluatedStores: readonly EvaluatedStoreOption[]
): EvaluatedStoreOption[] {
  if (evaluatedStores.length === 0) return [];

  const subtotalsByLineId = new Map<string, number[]>();
  for (const store of evaluatedStores) {
    for (const line of store.coveredLines) {
      if (!Number.isFinite(line.lineSubtotal) || line.lineSubtotal <= 0) continue;
      const arr = subtotalsByLineId.get(line.lineId);
      if (arr) {
        arr.push(line.lineSubtotal);
      } else {
        subtotalsByLineId.set(line.lineId, [line.lineSubtotal]);
      }
    }
  }

  const medianByLineId = new Map<string, number>();
  for (const [lineId, vals] of subtotalsByLineId.entries()) {
    const med = computeMedian(vals);
    if (med !== null && Number.isFinite(med) && med > 0) {
      medianByLineId.set(lineId, roundMoney(med));
    }
  }

  return evaluatedStores.map((store) => {
    const totalArs = roundMoney(getEffectiveStoreTotal(store));

    // Si ya vino precalculado explícitamente (ej. en tests unitarios), respetarlo
    if (
      typeof store.comparableFullListTotalArs === "number" &&
      Number.isFinite(store.comparableFullListTotalArs)
    ) {
      return {
        ...store,
        totalArs: store.totalArs ?? totalArs,
        missingReferenceEstimateArs:
          store.missingReferenceEstimateArs ??
          roundMoney(Math.max(0, store.comparableFullListTotalArs - totalArs)),
        missingReferenceCount:
          store.missingReferenceCount ?? store.missingLines.length,
        comparableFullListTotalArs: roundMoney(store.comparableFullListTotalArs),
      };
    }

    let missingReferenceEstimateArs = 0;
    let missingReferenceCount = 0;

    for (const missing of store.missingLines) {
      const refSubtotal = medianByLineId.get(missing.lineId);
      if (refSubtotal !== undefined) {
        missingReferenceEstimateArs += refSubtotal;
        missingReferenceCount += 1;
      }
    }

    missingReferenceEstimateArs = roundMoney(missingReferenceEstimateArs);
    const comparableFullListTotalArs = roundMoney(
      totalArs + missingReferenceEstimateArs
    );

    return {
      ...store,
      totalArs,
      missingReferenceEstimateArs,
      missingReferenceCount,
      comparableFullListTotalArs,
    };
  });
}

function getCartModeRank(store: EvaluatedStoreOption): number {
  if (store.cartMode === "vtex_direct") return 0;
  if (store.cartMode === "vtex_requires_login") return 1;
  return 2;
}

function getLatestObservedMs(store: EvaluatedStoreOption): number {
  let maxMs = 0;
  for (const line of store.coveredLines) {
    const ms = Date.parse(line.observedAt);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

/**
 * Comparador único y estricto por precio comparable a lista completa (siempre de menor a mayor):
 * 1) Menor `comparableFullListTotalArs` (`totalArs + missingReferenceEstimateArs`),
 *    que coincide al centavo con `totalArs` cuando todos tienen cobertura completa.
 * 2) Desempate por menor `totalArs` real.
 * 3) Desempate por carrito directo (`vtex_direct` > `vtex_requires_login` > manual).
 * 4) Desempate por frescura más reciente.
 */
export function compareStoresByPriceFirst(
  a: EvaluatedStoreOption,
  b: EvaluatedStoreOption
): number {
  const compA = getComparableStoreTotal(a);
  const compB = getComparableStoreTotal(b);

  if (Math.abs(compA - compB) > 0.005) {
    return compA - compB;
  }

  const totalA = getEffectiveStoreTotal(a);
  const totalB = getEffectiveStoreTotal(b);

  if (Math.abs(totalA - totalB) > 0.005) {
    return totalA - totalB;
  }

  const cartDiff = getCartModeRank(a) - getCartModeRank(b);
  if (cartDiff !== 0) return cartDiff;

  const freshDiff = getLatestObservedMs(b) - getLatestObservedMs(a);
  if (freshDiff !== 0) return freshDiff;

  return b.lineCoveragePct - a.lineCoveragePct;
}

/**
 * Selecciona `bestCostOption`, `highestCoverageOption`, avisos de comparación
 * y `blockingDiagnostics` cuando ningún comercio cumple.
 */
export function selectOptimizationWinners(input: {
  readonly evaluatedStores: readonly EvaluatedStoreOption[];
  readonly minCoveragePct: number;
  readonly budget: Pick<BudgetConfig, "mode" | "amountArs">;
  readonly hasActiveFilters: boolean;
}): {
  readonly bestCostOption: EvaluatedStoreOption | null;
  readonly highestCoverageOption: EvaluatedStoreOption | null;
  readonly comparisonWarning: string | null;
  readonly blockingDiagnostics: readonly BlockingDiagnostic[];
} {
  const { minCoveragePct, budget, hasActiveFilters } = input;
  const evaluatedStores = enrichStoresWithComparableTotals(input.evaluatedStores);

  if (evaluatedStores.length === 0) {
    return {
      bestCostOption: null,
      highestCoverageOption: null,
      comparisonWarning: null,
      blockingDiagnostics: [
        {
          code: hasActiveFilters ? "filters_too_restrictive" : "no_matching_stores",
          label: hasActiveFilters
            ? "Filtros activos sin establecimientos elegibles"
            : "Sin establecimientos con publicaciones coincidentes",
          detail: hasActiveFilters
            ? "Ningún establecimiento cumplió simultáneamente los filtros activos (comercio, tipo, marca, envío o radio presencial). Los filtros no se relajan automáticamente."
            : "No se encontraron publicaciones activas (origen='real') para las líneas solicitadas.",
        },
      ],
    };
  }

  // 1. Alternativa de mayor cobertura por líneas; en empate de cobertura, estrictamente el más barato
  const sortedByCoverage = [...evaluatedStores].sort((a, b) => {
    if (b.lineCoveragePct !== a.lineCoveragePct) {
      return b.lineCoveragePct - a.lineCoveragePct;
    }
    return compareStoresByPriceFirst(a, b);
  });
  const highestCoverageOption =
    sortedByCoverage[0] && sortedByCoverage[0].coveredLinesCount > 0
      ? sortedByCoverage[0]
      : null;

  // 2. Filtrar comercios que cumplen cobertura mínima por líneas (>= minCoveragePct)
  const meetingCoverage = evaluatedStores.filter(
    (s) => s.coveredLinesCount > 0 && s.meetsMinCoverage
  );

  // 3. Aplicar restricción de presupuesto y elegir estrictamente el de menor precio total
  const qualifying = meetingCoverage.filter((s) => s.budgetCompliant);

  let bestCostOption: EvaluatedStoreOption | null = null;
  let comparisonWarning: string | null = null;

  if (qualifying.length > 0) {
    const sortedQualifying = [...qualifying].sort((a, b) =>
      compareStoresByPriceFirst(a, b)
    );
    bestCostOption = sortedQualifying[0];

    if (bestCostOption.hasUnknownShippingCost) {
      comparisonWarning = `El monto de ${bestCostOption.merchantName} ($ ${bestCostOption.productsSubtotal.toLocaleString("es-AR", { minimumFractionDigits: 2 })}) corresponde a precios de góndola sin envío confirmado ("No informado").`;
    }
  }

  // 4. Diagnósticos bloqueantes explícitos si bestCostOption es null (nunca relajar en silencio)
  const blockingDiagnostics: BlockingDiagnostic[] = [];
  if (!bestCostOption) {
    const anyCovered = evaluatedStores.some((s) => s.coveredLinesCount > 0);
    const allMissingOutOfStock =
      !anyCovered &&
      evaluatedStores.every((s) =>
        s.missingLines.some((m) => m.reason === "no_disponible")
      );

    if (!anyCovered) {
      blockingDiagnostics.push({
        code: allMissingOutOfStock ? "no_available_stock" : "no_matching_stores",
        label: allMissingOutOfStock
          ? "Publicaciones marcadas como no disponibles"
          : "Ningún establecimiento cubrió líneas de la lista",
        detail: allMissingOutOfStock
          ? "Las publicaciones coincidentes figuran en estado 'no_disponible'. Revisá sustituciones sugeridas para autorizar reemplazos."
          : "Ningún comercio bajo los filtros activos tuvo coincidencias exactas para las líneas solicitadas.",
      });
    } else if (meetingCoverage.length === 0) {
      const topPct = highestCoverageOption?.lineCoveragePct ?? 0;
      blockingDiagnostics.push({
        code: "min_coverage_not_met",
        label: `Cobertura mínima (${minCoveragePct}% por líneas) no alcanzada`,
        detail: `La mayor cobertura disponible en 1 establecimiento es ${topPct}% (${highestCoverageOption?.coveredLinesCount ?? 0}/${highestCoverageOption?.totalLinesCount ?? 0} líneas), por debajo del umbral congelado de ${minCoveragePct}%. Podés autorizar sustituciones sugeridas o ajustar el umbral manualmente.`,
      });
    } else if (
      budget.mode === "presupuesto_maximo" &&
      budget.amountArs !== null
    ) {
      const cheapest = [...meetingCoverage].sort(
        (a, b) => a.knownTotalCost - b.knownTotalCost
      )[0];
      blockingDiagnostics.push({
        code: "budget_exceeded",
        label: `Presupuesto máximo ($ ${budget.amountArs.toLocaleString("es-AR")}) superado`,
        detail: `Hay ${meetingCoverage.length} establecimiento(s) con cobertura ≥ ${minCoveragePct}%, pero el menor costo conocido es $ ${cheapest.knownTotalCost.toLocaleString("es-AR", { minimumFractionDigits: 2 })} (${cheapest.merchantName}), superior al tope de $ ${budget.amountArs.toLocaleString("es-AR", { minimumFractionDigits: 2 })}.`,
      });
    }
  }

  return {
    bestCostOption,
    highestCoverageOption,
    comparisonWarning,
    blockingDiagnostics,
  };
}

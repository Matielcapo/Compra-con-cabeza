import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  calculateLineCoveragePct,
  evaluateBudgetForStore,
  selectOptimizationWinners,
  type EvaluatedStoreOption,
} from "../index";

function makeStore(
  overrides: Partial<EvaluatedStoreOption> & {
    readonly merchantId: string;
    readonly merchantName: string;
  }
): EvaluatedStoreOption {
  return {
    effectiveEstablishmentType: "supermercado",
    classificationStatus: "clasificado",
    branch: null,
    coveredLinesCount: 9,
    totalLinesCount: 10,
    lineCoveragePct: 90,
    economicCoveragePct: 90,
    meetsMinCoverage: true,
    productsSubtotal: 10_000,
    knownExtraFees: 0,
    shipping: {
      modality: "envio",
      costType: "tarifa_publicada",
      shippingCostKnown: 1000,
      hasUnknownShippingCost: false,
      isEstimated: false,
      estimationMethod: null,
      minOrderAmount: null,
      notes: null,
      label: "Envío publicado ($ 1.000,00)",
    },
    confirmedTotalCost: 11_000,
    knownTotalCost: 11_000,
    hasUnknownShippingCost: false,
    hasUnknownAvailability: false,
    comparisonWarning: null,
    budgetCompliant: true,
    budgetDifferenceArs: null,
    coveredLines: [],
    missingLines: [],
    ...overrides,
  };
}

describe("Fase 5 — QA de casos borde del optimizador", () => {
  it("frontera exacta de cobertura: 9/10 = 90.0% cumple umbral 90%; 8/9 = 88.89% falla con blockingDiagnostics pero devuelve highestCoverageOption", () => {
    assert.equal(calculateLineCoveragePct(9, 10), 90);
    assert.equal(calculateLineCoveragePct(8, 9), 88.89);

    const store90 = makeStore({
      merchantId: "m-90",
      merchantName: "Comercio 90%",
      coveredLinesCount: 9,
      totalLinesCount: 10,
      lineCoveragePct: 90,
      meetsMinCoverage: true,
    });
    const okRes = selectOptimizationWinners({
      evaluatedStores: [store90],
      minCoveragePct: 90,
      budget: { mode: "minimizar_gasto", amountArs: null },
      hasActiveFilters: false,
    });
    assert.equal(okRes.bestCostOption?.merchantId, "m-90");
    assert.equal(okRes.blockingDiagnostics.length, 0);

    const store8889 = makeStore({
      merchantId: "m-8889",
      merchantName: "Comercio 88.89%",
      coveredLinesCount: 8,
      totalLinesCount: 9,
      lineCoveragePct: 88.89,
      meetsMinCoverage: false,
    });
    const blockedRes = selectOptimizationWinners({
      evaluatedStores: [store8889],
      minCoveragePct: 90,
      budget: { mode: "minimizar_gasto", amountArs: null },
      hasActiveFilters: false,
    });
    assert.equal(blockedRes.bestCostOption, null);
    assert.equal(blockedRes.highestCoverageOption?.merchantId, "m-8889");
    assert.equal(blockedRes.blockingDiagnostics[0]?.code, "min_coverage_not_met");
  });

  it("resuelve empate en cobertura por menor costo conocido y prioriza presupuesto_objetivo con diferencia exacta", () => {
    const storeExpensive = makeStore({
      merchantId: "m-exp",
      merchantName: "Comercio 100% Caro",
      coveredLinesCount: 10,
      totalLinesCount: 10,
      lineCoveragePct: 100,
      knownTotalCost: 15_000,
      confirmedTotalCost: 15_000,
      ...evaluateBudgetForStore(
        { mode: "presupuesto_objetivo", amountArs: 12_000 },
        15_000,
        14_000
      ),
    });

    const storeCloseToTarget = makeStore({
      merchantId: "m-target",
      merchantName: "Comercio Cercano al Objetivo",
      coveredLinesCount: 10,
      totalLinesCount: 10,
      lineCoveragePct: 100,
      knownTotalCost: 12_300,
      confirmedTotalCost: 12_300,
      ...evaluateBudgetForStore(
        { mode: "presupuesto_objetivo", amountArs: 12_000 },
        12_300,
        11_300
      ),
    });

    const res = selectOptimizationWinners({
      evaluatedStores: [storeExpensive, storeCloseToTarget],
      minCoveragePct: 90,
      budget: { mode: "presupuesto_objetivo", amountArs: 12_000 },
      hasActiveFilters: false,
    });

    assert.equal(res.bestCostOption?.merchantId, "m-target");
    assert.equal(res.bestCostOption?.budgetDifferenceArs, 300);
    assert.equal(res.highestCoverageOption?.merchantId, "m-target");
  });
});

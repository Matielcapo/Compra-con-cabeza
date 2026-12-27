import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseAvailabilityStatus } from "@/modules/ingestion/adapters/helpers";

import {
  areEssentialAttributesCompatible,
  buildSubstitutionCandidates,
  calculateLineCoveragePct,
  evaluateBudgetForStore,
  evaluateStoreShipping,
  selectOptimizationWinners,
  selectVolumeTierForQuantity,
  type EvaluatedStoreOption,
} from "../index";
import {
  compareStoresByPriceFirst,
  enrichStoresWithComparableTotals,
} from "../pricing";
import {
  computeAdjustedStoreTotals,
  computeSplitPurchaseSummary,
  partitionStep1Stores,
  removeLineFromOptimizeResponse,
} from "../store-replacements";
import { OPTIMIZER_PRIMARY_COVERAGE_RULE } from "../types";

function makeStoreOption(
  overrides: Partial<EvaluatedStoreOption> & {
    readonly merchantId: string;
    readonly merchantName: string;
  }
): EvaluatedStoreOption {
  return {
    effectiveEstablishmentType: "supermercado",
    classificationStatus: "clasificado",
    branch: null,
    coveredLinesCount: 10,
    totalLinesCount: 10,
    lineCoveragePct: 100,
    economicCoveragePct: 100,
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
      label: "Envío — tarifa publicada ($ 1.000,00)",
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

describe("Fase 4 — Motor determinístico de optimización, envíos y sustituciones", () => {
  it("mide la cobertura estrictamente por líneas solicitadas (5 arroz + 1 leche + 2 aceites = 3 líneas)", () => {
    // Cubrir 5 paquetes de arroz = 1 línea de 3 (33.33%), NO 5 de 8 (62.5%)
    assert.equal(calculateLineCoveragePct(1, 3), 33.33);
    // Cubrir 5 arroces + 1 leche = 2 líneas de 3 (66.67%)
    assert.equal(calculateLineCoveragePct(2, 3), 66.67);
    // 9 de 10 líneas = 90% exacto
    assert.equal(calculateLineCoveragePct(9, 10), 90);
  });

  it("selecciona la escala mayorista por volumen vigente para quantity = 5", () => {
    const tiers = [
      { id: "t1", minQuantity: 3, maxQuantity: 6, unitPrice: "900.00" },
      { id: "t2", minQuantity: 7, maxQuantity: null, unitPrice: "820.00" },
    ];
    const priced5 = selectVolumeTierForQuantity("1000.00", 5, tiers);
    assert.equal(priced5.appliedUnitPrice, 900);
    assert.equal(priced5.lineSubtotal, 4500);
    assert.equal(priced5.appliedVolumeTier?.tierId, "t1");
    assert.equal(priced5.appliedVolumeTier?.savingsTotalArs, 500);

    // Cantidad 2 no alcanza ninguna escala -> precio regular
    const priced2 = selectVolumeTierForQuantity("1000.00", 2, tiers);
    assert.equal(priced2.appliedUnitPrice, 1000);
    assert.equal(priced2.appliedVolumeTier, null);
  });

  it("evalúa envíos estrictamente: no_informado nunca suma $0 y estimacion_fundamentada conserva método", () => {
    const uninformed = evaluateStoreShipping("envio", 10_000, [
      {
        modality: "envio",
        costType: "no_informado",
        cost: null,
        estimationMethod: null,
        minOrderAmount: null,
        notes: null,
      },
    ]);
    assert.equal(uninformed.shippingCostKnown, null);
    assert.equal(uninformed.hasUnknownShippingCost, true);

    const free = evaluateStoreShipping("envio", 10_000, [
      {
        modality: "envio",
        costType: "envio_gratis_confirmado",
        cost: "0.00",
        estimationMethod: null,
        minOrderAmount: null,
        notes: null,
      },
    ]);
    assert.equal(free.shippingCostKnown, 0);
    assert.equal(free.hasUnknownShippingCost, false);

    const estimated = evaluateStoreShipping("envio", 10_000, [
      {
        modality: "envio",
        costType: "estimacion_fundamentada",
        cost: "1850.00",
        estimationMethod: "tarifa_zonas_amba_2026",
        minOrderAmount: null,
        notes: null,
      },
    ]);
    assert.equal(estimated.shippingCostKnown, 1850);
    assert.equal(estimated.isEstimated, true);
    assert.equal(estimated.estimationMethod, "tarifa_zonas_amba_2026");

    // Sin opción para retiro_en_local cuando solo hay envío -> no_informado
    const missingPickup = evaluateStoreShipping("retiro_en_local", 10_000, [
      {
        modality: "envio",
        costType: "tarifa_publicada",
        cost: "1500.00",
        estimationMethod: null,
        minOrderAmount: null,
        notes: null,
      },
    ]);
    assert.equal(missingPickup.costType, "no_informado");
    assert.equal(missingPickup.shippingCostKnown, null);
  });

  it("prioriza estrictamente el comercio más barato elegible (sin inflar por envío no informado) y distingue highestCoverageOption", () => {
    const store10Expensive = makeStoreOption({
      merchantId: "m-10",
      merchantName: "Comercio Completo 10/10",
      coveredLinesCount: 10,
      totalLinesCount: 10,
      lineCoveragePct: 100,
      productsSubtotal: 15_000,
      confirmedTotalCost: 16_000,
      knownTotalCost: 16_000,
    });

    const store9Cheap = makeStoreOption({
      merchantId: "m-9",
      merchantName: "Comercio Barato 9/10",
      coveredLinesCount: 9,
      totalLinesCount: 10,
      lineCoveragePct: 90,
      productsSubtotal: 11_000,
      confirmedTotalCost: 12_000,
      knownTotalCost: 12_000,
    });

    const store9UnknownShipping = makeStoreOption({
      merchantId: "m-unk",
      merchantName: "Comercio Envío No Informado",
      coveredLinesCount: 9,
      totalLinesCount: 10,
      lineCoveragePct: 90,
      productsSubtotal: 9_500,
      shipping: {
        modality: "envio",
        costType: "no_informado",
        shippingCostKnown: null,
        hasUnknownShippingCost: true,
        isEstimated: false,
        estimationMethod: null,
        minOrderAmount: null,
        notes: null,
        label: "Envío: No informado",
      },
      confirmedTotalCost: null,
      knownTotalCost: 9_500,
      hasUnknownShippingCost: true,
    });

    const winners = selectOptimizationWinners({
      evaluatedStores: [store10Expensive, store9Cheap, store9UnknownShipping],
      minCoveragePct: 90,
      budget: { mode: "minimizar_gasto", amountArs: null },
      hasActiveFilters: false,
    });

    assert.equal(winners.bestCostOption?.merchantId, "m-unk");
    assert.equal(winners.highestCoverageOption?.merchantId, "m-10");
    assert.ok(
      winners.comparisonWarning?.includes("No informado"),
      "Debe aclarar que el monto no incluye envío confirmado."
    );
  });

  it("regresión 4/4 ($30.444 a $45.450): siempre recomienda el más barato (Carrefour) y calcula ahorro dividido contra Carrefour, nunca contra Disco", () => {
    const make4of4 = (
      id: string,
      name: string,
      subtotals: [number, number, number, number],
      hasUnknownShippingCost: boolean
    ) => {
      const total = Math.round(subtotals.reduce((a, b) => a + b, 0) * 100) / 100;
      return makeStoreOption({
        merchantId: id,
        merchantName: name,
        coveredLinesCount: 4,
        totalLinesCount: 4,
        lineCoveragePct: 100,
        productsSubtotal: total,
        confirmedTotalCost: hasUnknownShippingCost ? null : total,
        knownTotalCost: total,
        hasUnknownShippingCost,
        coveredLines: subtotals.map((sub, idx) => ({
          lineId: `l${idx + 1}`,
          requestedQuery: `Producto ${idx + 1}`,
          quantity: 1,
          listingId: `${id}-l${idx + 1}`,
          productId: `p${idx + 1}`,
          matchedTitle: `Producto ${idx + 1}`,
          brand: null,
          matchKind: "exacto" as const,
          regularUnitPrice: sub,
          appliedUnitPrice: sub,
          lineSubtotal: sub,
          currency: "ARS",
          comparableUnitPrice: null,
          appliedVolumeTier: null,
          availabilityStatus: "disponible" as const,
          origen: "real" as const,
          observedAt: "2026-12-27T00:00:00.000Z",
          sourceName: name,
          verificacion: "verificado" as const,
        })),
      });
    };

    const stores = [
      make4of4("disco", "Disco", [11_450, 12_000, 11_000, 11_000], false), // $45.450
      make4of4("jumbo", "Jumbo", [10_500, 11_000, 10_000, 10_500], true), // $42.000
      make4of4("vea", "Vea", [9_900, 10_200, 9_800, 10_100], true), // $40.000
      make4of4("carrefour", "Carrefour", [7_611.02, 8_000, 7_833, 7_000], true), // $30.444,02 (MÁS BARATO)
      make4of4("masonline", "MasOnline", [8_200, 6_200, 8_500, 8_600], true), // $31.500 (tiene l2 a $6.200 -> ahorro $1.800)
    ];

    const winners = selectOptimizationWinners({
      evaluatedStores: stores,
      minCoveragePct: 90,
      budget: { mode: "minimizar_gasto", amountArs: null },
      hasActiveFilters: false,
    });

    assert.equal(winners.bestCostOption?.merchantId, "carrefour");
    assert.equal(winners.highestCoverageOption?.merchantId, "carrefour");

    const split = computeSplitPurchaseSummary(stores, winners.bestCostOption);
    assert.ok(split !== null);
    assert.equal(split.totalCost, 28_644.02);
    assert.equal(split.savingsVsSingleArs, 1_800);
    assert.equal(split.savingsVsSinglePct, 6);
  });

  it("regresión 7 comercios 4/4 ($30.444,02 a $45.450): ordena estrictamente de menor a mayor con budget=$200.000 (objetivo y máximo) y con budget=null", () => {
    const rawStores = [
      { id: "disco", name: "Disco", total: 45_450, unknownShip: false },
      { id: "jumbo", name: "Jumbo", total: 45_350, unknownShip: true },
      { id: "vea", name: "Vea", total: 44_460, unknownShip: true },
      { id: "masonline", name: "MasOnline", total: 44_396, unknownShip: true },
      { id: "cordiez", name: "Cordiez", total: 37_056, unknownShip: true },
      { id: "toledo", name: "Toledo Digital", total: 32_118, unknownShip: true },
      { id: "carrefour", name: "Carrefour", total: 30_444.02, unknownShip: true },
    ];

    const budgets = [
      { mode: "presupuesto_objetivo" as const, amountArs: 200_000 },
      { mode: "presupuesto_maximo" as const, amountArs: 200_000 },
      { mode: "minimizar_gasto" as const, amountArs: null },
    ];

    const expectedOrder = [
      "carrefour",
      "toledo",
      "cordiez",
      "masonline",
      "vea",
      "jumbo",
      "disco",
    ];

    for (const budget of budgets) {
      const stores = rawStores.map((s) =>
        makeStoreOption({
          merchantId: s.id,
          merchantName: s.name,
          coveredLinesCount: 4,
          totalLinesCount: 4,
          lineCoveragePct: 100,
          productsSubtotal: s.total,
          confirmedTotalCost: s.unknownShip ? null : s.total,
          knownTotalCost: s.total,
          hasUnknownShippingCost: s.unknownShip,
          ...evaluateBudgetForStore(budget, s.total, s.total),
        })
      );

      const sorted = [...stores].sort((a, b) => compareStoresByPriceFirst(a, b));
      assert.deepEqual(
        sorted.map((s) => s.merchantId),
        expectedOrder,
        `Orden invertido para budget=${budget.mode}:${budget.amountArs}`
      );

      const winners = selectOptimizationWinners({
        evaluatedStores: stores,
        minCoveragePct: 90,
        budget,
        hasActiveFilters: false,
      });

      assert.equal(winners.bestCostOption?.merchantId, "carrefour");
      assert.equal(winners.highestCoverageOption?.merchantId, "carrefour");
    }
  });

  it("regresión lista de 53 ítems: default 80% permite competir a 48/53 y 47/53 juntos y partitionStep1Stores completa hasta 4 comercios >= 50%", () => {
    assert.equal(OPTIMIZER_PRIMARY_COVERAGE_RULE.defaultMinCoveragePct, 80);

    const s48 = makeStoreOption({
      merchantId: "jumbo",
      merchantName: "Jumbo",
      coveredLinesCount: 48,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(48, 53), // 90.57%
      meetsMinCoverage: calculateLineCoveragePct(48, 53) >= 80,
      productsSubtotal: 120_000,
      knownTotalCost: 120_000,
      hasUnknownShippingCost: true,
    });
    const s47 = makeStoreOption({
      merchantId: "carrefour",
      merchantName: "Carrefour",
      coveredLinesCount: 47,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(47, 53), // 88.68%
      meetsMinCoverage: calculateLineCoveragePct(47, 53) >= 80,
      productsSubtotal: 105_000,
      knownTotalCost: 105_000,
      hasUnknownShippingCost: true,
    });
    const s35 = makeStoreOption({
      merchantId: "vea",
      merchantName: "Vea",
      coveredLinesCount: 35,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(35, 53), // 66.04%
      meetsMinCoverage: false,
      productsSubtotal: 85_000,
      knownTotalCost: 85_000,
      hasUnknownShippingCost: true,
    });
    const s30 = makeStoreOption({
      merchantId: "disco",
      merchantName: "Disco",
      coveredLinesCount: 30,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(30, 53), // 56.60%
      meetsMinCoverage: false,
      productsSubtotal: 78_000,
      knownTotalCost: 78_000,
      hasUnknownShippingCost: true,
    });
    const s15 = makeStoreOption({
      merchantId: "toledo",
      merchantName: "Toledo",
      coveredLinesCount: 15,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(15, 53), // 28.30% (< 50%)
      meetsMinCoverage: false,
      productsSubtotal: 35_000,
      knownTotalCost: 35_000,
      hasUnknownShippingCost: true,
    });

    const winners = selectOptimizationWinners({
      evaluatedStores: [s48, s47, s35, s30, s15],
      minCoveragePct: OPTIMIZER_PRIMARY_COVERAGE_RULE.defaultMinCoveragePct,
      budget: { mode: "minimizar_gasto", amountArs: null },
      hasActiveFilters: false,
    });
    // Ambos 48/53 y 47/53 cumplen >= 80%; gana Carrefour por menor precio ($105.000 vs $120.000)
    assert.equal(winners.bestCostOption?.merchantId, "carrefour");
    assert.equal(winners.highestCoverageOption?.merchantId, "jumbo");

    const part = partitionStep1Stores(
      [s48, s47, s35, s30, s15].map((s) => ({
        item: s,
        covPct: Math.round(s.lineCoveragePct),
        displayTotal: s.productsSubtotal,
        meetsCoverage: s.meetsMinCoverage,
      })),
      4,
      50
    );
    assert.equal(part.eligible.length, 2);
    assert.equal(part.visiblePrimary.length, 4);
    assert.deepEqual(
      part.visiblePrimary.map((p) => p.item.merchantId),
      ["carrefour", "jumbo", "vea", "disco"]
    );
    assert.deepEqual(
      part.collapsed.map((p) => p.item.merchantId),
      ["toledo"]
    );
  });

  it("regresión presupuesto Paso 2: total $208.430,23 (con reemplazos) vs presupuesto $200.000 da +$8.430,23 por encima y coincide con la suma de ítems", () => {
    const store = makeStoreOption({
      merchantId: "carrefour",
      merchantName: "Carrefour",
      coveredLinesCount: 49,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(49, 53),
      productsSubtotal: 176_556.59,
      knownTotalCost: 176_556.59,
      confirmedTotalCost: null,
      hasUnknownShippingCost: true,
      budgetDifferenceArs: -23_443.41, // valor viejo antes de reemplazos
      coveredLines: [
        {
          lineId: "l-base-1",
          requestedQuery: "Canasta base A",
          quantity: 2,
          listingId: "list-1",
          productId: "p-1",
          matchedTitle: "Canasta base A",
          brand: null,
          matchKind: "exacto",
          regularUnitPrice: 50_000,
          appliedUnitPrice: 50_000,
          lineSubtotal: 100_000,
          currency: "ARS",
          comparableUnitPrice: null,
          appliedVolumeTier: null,
          availabilityStatus: "disponible",
          origen: "real",
          observedAt: "2026-12-27T00:00:00.000Z",
          sourceName: "Carrefour",
          verificacion: "verificado",
        },
        {
          lineId: "l-base-2",
          requestedQuery: "Canasta base B",
          quantity: 1,
          listingId: "list-2",
          productId: "p-2",
          matchedTitle: "Canasta base B",
          brand: null,
          matchKind: "exacto",
          regularUnitPrice: 76_556.59,
          appliedUnitPrice: 76_556.59,
          lineSubtotal: 76_556.59,
          currency: "ARS",
          comparableUnitPrice: null,
          appliedVolumeTier: null,
          availabilityStatus: "disponible",
          origen: "real",
          observedAt: "2026-12-27T00:00:00.000Z",
          sourceName: "Carrefour",
          verificacion: "verificado",
        },
      ],
      missingLines: [
        {
          lineId: "l-miss-1",
          requestedQuery: "Queso cremoso",
          quantity: 2,
          reason: "sin_publicacion",
          detail: "Sin publicación",
        },
        {
          lineId: "l-miss-2",
          requestedQuery: "Café molido",
          quantity: 1,
          reason: "sin_publicacion",
          detail: "Sin publicación",
        },
      ],
    });

    const adjusted = computeAdjustedStoreTotals(
      store,
      {
        "l-miss-1": {
          listingId: "alt-1",
          productId: "p-alt-1",
          title: "Queso cremoso alternativo",
          brand: "La Paulina",
          unitPrice: 10_000,
          currency: "ARS",
          comparableUnitPrice: null,
          kind: "equivalente",
          differenceLabel: "Otra marca",
          productUrl: null,
          cartAddUrl: null,
          imageUrl: null,
        },
        "l-miss-2": {
          listingId: "alt-2",
          productId: "p-alt-2",
          title: "Café molido alternativo",
          brand: "La Morenita",
          unitPrice: 11_873.64,
          currency: "ARS",
          comparableUnitPrice: null,
          kind: "equivalente",
          differenceLabel: "Otra marca",
          productUrl: null,
          cartAddUrl: null,
          imageUrl: null,
        },
      },
      { mode: "presupuesto_objetivo", amountArs: 200_000 }
    );

    // 100.000 + 76.556,59 + (2 * 10.000) + 11.873,64 = 208.430,23
    assert.equal(adjusted.coveredCount, 51);
    assert.equal(adjusted.displayTotal, 208_430.23);
    assert.equal(adjusted.budgetDifferenceArs, 8_430.23);
    assert.ok(adjusted.budgetDifferenceArs! > 0);
  });

  it("comparación justa a lista completa: Comercio A (51/53 $208k + $8k ref = $216k) le gana a Comercio B (48/53 $205k + $25k ref = $230k), y en 4/4 comparable === totalArs", () => {
    const mkLine = (lineId: string, subtotal: number) => ({
      lineId,
      requestedQuery: `Prod ${lineId}`,
      quantity: 1,
      listingId: `list-${lineId}`,
      productId: `p-${lineId}`,
      matchedTitle: `Prod ${lineId}`,
      brand: null,
      matchKind: "exacto" as const,
      regularUnitPrice: subtotal,
      appliedUnitPrice: subtotal,
      lineSubtotal: subtotal,
      currency: "ARS",
      comparableUnitPrice: null,
      appliedVolumeTier: null,
      availabilityStatus: "disponible" as const,
      origen: "real" as const,
      observedAt: "2026-12-27T00:00:00.000Z",
      sourceName: "Test",
      verificacion: "verificado" as const,
    });
    const mkMiss = (lineId: string) => ({
      lineId,
      requestedQuery: `Prod ${lineId}`,
      quantity: 1,
      reason: "sin_publicacion" as const,
      detail: "Sin publicación",
    });

    // Comercio A: 51/53 ($208.000), le faltan m1 ($3.000 en B) y m2 ($5.000 en B) -> ref = $8.000 -> comparable = $216.000
    // Comercio B: 48/53 ($205.000), le faltan b1..b5 ($5.000 c/u en A) -> ref = $25.000 -> comparable = $230.000
    const storeA = makeStoreOption({
      merchantId: "store-a",
      merchantName: "Comercio A",
      coveredLinesCount: 51,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(51, 53),
      meetsMinCoverage: true,
      productsSubtotal: 208_000,
      knownTotalCost: 208_000,
      confirmedTotalCost: null,
      hasUnknownShippingCost: true,
      coveredLines: [
        mkLine("b1", 5_000),
        mkLine("b2", 5_000),
        mkLine("b3", 5_000),
        mkLine("b4", 5_000),
        mkLine("b5", 5_000),
      ],
      missingLines: [mkMiss("m1"), mkMiss("m2")],
    });

    const storeB = makeStoreOption({
      merchantId: "store-b",
      merchantName: "Comercio B",
      coveredLinesCount: 48,
      totalLinesCount: 53,
      lineCoveragePct: calculateLineCoveragePct(48, 53),
      meetsMinCoverage: true,
      productsSubtotal: 205_000,
      knownTotalCost: 205_000,
      confirmedTotalCost: null,
      hasUnknownShippingCost: true,
      coveredLines: [mkLine("m1", 3_000), mkLine("m2", 5_000)],
      missingLines: [
        mkMiss("b1"),
        mkMiss("b2"),
        mkMiss("b3"),
        mkMiss("b4"),
        mkMiss("b5"),
      ],
    });

    const enriched = enrichStoresWithComparableTotals([storeA, storeB]);
    const eA = enriched.find((s) => s.merchantId === "store-a")!;
    const eB = enriched.find((s) => s.merchantId === "store-b")!;
    assert.equal(eA.totalArs, 208_000);
    assert.equal(eA.missingReferenceEstimateArs, 8_000);
    assert.equal(eA.comparableFullListTotalArs, 216_000);
    assert.equal(eB.totalArs, 205_000);
    assert.equal(eB.missingReferenceEstimateArs, 25_000);
    assert.equal(eB.comparableFullListTotalArs, 230_000);

    const winners = selectOptimizationWinners({
      evaluatedStores: [storeB, storeA],
      minCoveragePct: 80,
      budget: { mode: "minimizar_gasto", amountArs: null },
      hasActiveFilters: false,
    });
    assert.equal(winners.bestCostOption?.merchantId, "store-a");

    // Caso 4/4 completo: comparableFullListTotalArs === totalArs y orden idéntico
    const full1 = makeStoreOption({
      merchantId: "full-cheap",
      merchantName: "Barato 4/4",
      coveredLinesCount: 4,
      totalLinesCount: 4,
      lineCoveragePct: 100,
      productsSubtotal: 30_444.02,
      knownTotalCost: 30_444.02,
      hasUnknownShippingCost: true,
      missingLines: [],
    });
    const full2 = makeStoreOption({
      merchantId: "full-exp",
      merchantName: "Caro 4/4",
      coveredLinesCount: 4,
      totalLinesCount: 4,
      lineCoveragePct: 100,
      productsSubtotal: 45_450,
      knownTotalCost: 45_450,
      hasUnknownShippingCost: false,
      confirmedTotalCost: 45_450,
      missingLines: [],
    });
    const fullEnriched = enrichStoresWithComparableTotals([full2, full1]);
    for (const s of fullEnriched) {
      assert.equal(s.comparableFullListTotalArs, s.totalArs);
      assert.equal(s.missingReferenceEstimateArs, 0);
    }
    const fullSorted = [...fullEnriched].sort(compareStoresByPriceFirst);
    assert.deepEqual(
      fullSorted.map((s) => s.merchantId),
      ["full-cheap", "full-exp"]
    );
  });

  it("actualización optimista al tocar Quitar: elimina la línea en 0ms de missingLines y coveredLines y actualiza X de Y y payload filtrado", () => {
    const mkLine = (lineId: string, subtotal: number) => ({
      lineId,
      requestedQuery: `Prod ${lineId}`,
      quantity: 1,
      listingId: `list-${lineId}`,
      productId: `p-${lineId}`,
      matchedTitle: `Prod ${lineId}`,
      brand: null,
      matchKind: "exacto" as const,
      regularUnitPrice: subtotal,
      appliedUnitPrice: subtotal,
      lineSubtotal: subtotal,
      currency: "ARS",
      comparableUnitPrice: null,
      appliedVolumeTier: null,
      availabilityStatus: "disponible" as const,
      origen: "real" as const,
      observedAt: "2026-12-27T00:00:00.000Z",
      sourceName: "Test",
      verificacion: "verificado" as const,
    });

    const storeA = makeStoreOption({
      merchantId: "carrefour",
      merchantName: "Carrefour",
      coveredLinesCount: 2,
      totalLinesCount: 3,
      lineCoveragePct: calculateLineCoveragePct(2, 3),
      productsSubtotal: 5_000,
      knownTotalCost: 5_000,
      hasUnknownShippingCost: true,
      coveredLines: [mkLine("l1", 2_000), mkLine("l2", 3_000)],
      missingLines: [
        {
          lineId: "l3",
          requestedQuery: "Faltante L3",
          quantity: 1,
          reason: "sin_publicacion",
          detail: "Sin publicación",
        },
      ],
    });
    const storeB = makeStoreOption({
      merchantId: "jumbo",
      merchantName: "Jumbo",
      coveredLinesCount: 3,
      totalLinesCount: 3,
      lineCoveragePct: 100,
      productsSubtotal: 7_500,
      knownTotalCost: 7_500,
      hasUnknownShippingCost: true,
      coveredLines: [mkLine("l1", 2_500), mkLine("l2", 3_000), mkLine("l3", 2_000)],
      missingLines: [],
    });

    const prevResponse = {
      appliedOrigin: "real" as const,
      config: {
        minCoveragePct: 80,
        maxStores: 1 as const,
        coverageMetric: "requested_product_lines" as const,
        deliveryMode: "retiro_en_local" as const,
        budgetMode: "minimizar_gasto" as const,
        budgetAmountArs: null,
      },
      bestCostOption: storeB,
      highestCoverageOption: storeB,
      evaluatedStores: [storeA, storeB],
      substitutionCandidates: { equivalentes: [], alternativas: [] },
      appliedSubstitutionsCount: 0,
      comparisonWarning: null,
      blockingDiagnostics: [],
    };

    // Al hacer clic en Quitar sobre "l3":
    const optimistic = removeLineFromOptimizeResponse(prevResponse, "l3");
    const optCarrefour = optimistic.evaluatedStores.find(
      (s) => s.merchantId === "carrefour"
    )!;
    const optJumbo = optimistic.evaluatedStores.find(
      (s) => s.merchantId === "jumbo"
    )!;

    // l3 desaparece de missingLines en Carrefour y de coveredLines en Jumbo al instante
    assert.equal(optCarrefour.missingLines.length, 0);
    assert.equal(optCarrefour.coveredLinesCount, 2);
    assert.equal(optCarrefour.totalLinesCount, 2);
    assert.equal(optCarrefour.lineCoveragePct, 100);
    assert.equal(optCarrefour.productsSubtotal, 5_000);

    assert.equal(optJumbo.coveredLines.some((l) => l.lineId === "l3"), false);
    assert.equal(optJumbo.coveredLinesCount, 2);
    assert.equal(optJumbo.totalLinesCount, 2);
    assert.equal(optJumbo.productsSubtotal, 5_500);

    // Ahora ambos tienen 2/2 y gana Carrefour ($5.000 vs $5.500)
    assert.equal(optimistic.bestCostOption?.merchantId, "carrefour");
  });

  it("aplica los 3 modos de presupuesto y devuelve blockingDiagnostics sin relajar presupuesto_maximo", () => {
    assert.deepEqual(
      evaluateBudgetForStore({ mode: "minimizar_gasto", amountArs: null }, 12_000, 11_000),
      { budgetCompliant: true, budgetDifferenceArs: null }
    );
    assert.deepEqual(
      evaluateBudgetForStore({ mode: "presupuesto_maximo", amountArs: 10_000 }, 12_000, 11_000),
      { budgetCompliant: false, budgetDifferenceArs: 2000 }
    );
    assert.deepEqual(
      evaluateBudgetForStore({ mode: "presupuesto_objetivo", amountArs: 10_000 }, 10_500, 9_500),
      { budgetCompliant: true, budgetDifferenceArs: 500 }
    );

    const overBudget = makeStoreOption({
      merchantId: "m-over",
      merchantName: "Comercio Caro",
      knownTotalCost: 25_000,
      confirmedTotalCost: 25_000,
      budgetCompliant: false,
      budgetDifferenceArs: 5000,
    });
    const blocked = selectOptimizationWinners({
      evaluatedStores: [overBudget],
      minCoveragePct: 90,
      budget: { mode: "presupuesto_maximo", amountArs: 20_000 },
      hasActiveFilters: false,
    });
    assert.equal(blocked.bestCostOption, null);
    assert.equal(blocked.blockingDiagnostics[0]?.code, "budget_exceeded");
  });

  it("trata los 3 estados de disponibilidad por separado sin asumir desconocido como disponible", () => {
    assert.equal(parseAvailabilityStatus("https://schema.org/InStock"), "disponible");
    assert.equal(parseAvailabilityStatus("OutOfStock"), "no_disponible");
    assert.equal(parseAvailabilityStatus(undefined), "desconocido");
    assert.equal(parseAvailabilityStatus(""), "desconocido");
  });

  it("separa sustituciones en equivalentes y alternativas y rechaza atributos imprescindibles desconocidos", () => {
    // Atributo imprescindible sin_tacc=true: candidato con null o ausente NO coincide
    assert.equal(
      areEssentialAttributesCompatible({ sin_tacc: true }, {}),
      false
    );
    assert.equal(
      areEssentialAttributesCompatible({ sin_tacc: true }, { sin_tacc: null }),
      false
    );
    assert.equal(
      areEssentialAttributesCompatible({ sin_tacc: true }, { sin_tacc: false }),
      false
    );
    assert.equal(
      areEssentialAttributesCompatible({ sin_tacc: true }, { sin_tacc: true }),
      true
    );

    const originalProduct = {
      id: "p-orig",
      name: "Fideos Tirabuzón Sin TACC",
      category: "Pastas",
      productType: "Fideos",
      brand: "Marca A",
      presentationUnit: "g",
      quantity: "500",
      attributes: { sin_tacc: true },
    };

    const groups = buildSubstitutionCandidates({
      targetLines: [
        {
          line: { lineId: "l1", query: "Fideos Sin TACC 500g", quantity: 2 },
          originalProduct,
          referenceUnitPrice: 2000,
          referenceComparableUnitPrice: {
            price: 4000,
            baseUnit: "kg",
            formatted: "$ 4.000,00 / kg",
          },
          excludedListingIds: new Set(),
        },
      ],
      productRelations: [],
      storeListings: [
        // Equivalente válido (mismo sin_tacc=true y 500g)
        {
          listingId: "list-eq",
          merchantId: "m1",
          merchantName: "Comercio 1",
          productId: "p-eq",
          rawTitle: "Fideos Tirabuzón Sin TACC Marca B 500 g",
          brand: "Marca B",
          unitPrice: "1900.00",
          currency: "ARS",
          availabilityStatus: "disponible",
          sourceName: "Fuente Test",
          observedAt: new Date().toISOString(),
          origen: "prueba",
          verificacion: "verificado",
          product: {
            id: "p-eq",
            name: "Fideos Tirabuzón Sin TACC",
            category: "Pastas",
            productType: "Fideos",
            brand: "Marca B",
            presentationUnit: "g",
            quantity: "500",
            attributes: { sin_tacc: true },
          },
          volumeTiers: [],
        },
        // Alternativa válida (mismo sin_tacc=true pero 250g -> tamaño distinto)
        {
          listingId: "list-alt",
          merchantId: "m1",
          merchantName: "Comercio 1",
          productId: "p-alt",
          rawTitle: "Fideos Tirabuzón Sin TACC Marca C 250 g",
          brand: "Marca C",
          unitPrice: "1100.00",
          currency: "ARS",
          availabilityStatus: "desconocido",
          sourceName: "Fuente Test",
          observedAt: new Date().toISOString(),
          origen: "prueba",
          verificacion: "no_verificado",
          product: {
            id: "p-alt",
            name: "Fideos Tirabuzón Sin TACC",
            category: "Pastas",
            productType: "Fideos",
            brand: "Marca C",
            presentationUnit: "g",
            quantity: "250",
            attributes: { sin_tacc: true },
          },
          volumeTiers: [],
        },
        // Candidato con sin_tacc ausente -> DEBE SER RECHAZADO
        {
          listingId: "list-missing-attr",
          merchantId: "m1",
          merchantName: "Comercio 1",
          productId: "p-missing",
          rawTitle: "Fideos Tirabuzón Comunes 500 g",
          brand: "Marca D",
          unitPrice: "1200.00",
          currency: "ARS",
          availabilityStatus: "disponible",
          sourceName: "Fuente Test",
          observedAt: new Date().toISOString(),
          origen: "prueba",
          verificacion: "verificado",
          product: {
            id: "p-missing",
            name: "Fideos Tirabuzón",
            category: "Pastas",
            productType: "Fideos",
            brand: "Marca D",
            presentationUnit: "g",
            quantity: "500",
            attributes: {},
          },
          volumeTiers: [],
        },
      ],
    });

    assert.equal(groups.equivalentes.length, 1);
    assert.equal(groups.equivalentes[0].candidateListingId, "list-eq");
    assert.equal(groups.equivalentes[0].priceDelta.lineTotalDiffArs, -200);

    assert.equal(groups.alternativas.length, 1);
    assert.equal(groups.alternativas[0].candidateListingId, "list-alt");
  });
});

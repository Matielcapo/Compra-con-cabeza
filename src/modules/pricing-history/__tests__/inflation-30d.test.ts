import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeInflation30dSnapshot,
  normalizePriceForComparison,
  resolveBaselinePrice,
} from "../inflation-30d";

const NOW = new Date("2026-12-28T09:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const TOLERANCE_48H = 48 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString();
}

describe("pricing-history/inflation-30d — índice propio de góndola a 30 días", () => {
  it("resolveBaselinePrice prioriza observación más cercana dentro de ±48h y usa carry-forward si no cambió", () => {
    const targetMs = NOW.getTime() - 30 * DAY_MS;

    const inWindow = resolveBaselinePrice(
      [
        { price: 900, recordedAt: daysAgo(45) },
        { price: 1000, recordedAt: daysAgo(31.5) },
        { price: 1050, recordedAt: daysAgo(29.5) },
        { price: 1200, recordedAt: daysAgo(5) },
      ],
      targetMs,
      TOLERANCE_48H
    );
    assert.ok(inWindow !== null);
    assert.equal(inWindow.mode, "window");
    assert.equal(inWindow.price, 1050);

    const carried = resolveBaselinePrice(
      [
        { price: 950, recordedAt: daysAgo(40) },
        { price: 1100, recordedAt: daysAgo(4) },
      ],
      targetMs,
      TOLERANCE_48H
    );
    assert.ok(carried !== null);
    assert.equal(carried.mode, "carry_forward");
    assert.equal(carried.price, 950);

    const tooRecent = resolveBaselinePrice(
      [{ price: 1000, recordedAt: daysAgo(10) }],
      targetMs,
      TOLERANCE_48H
    );
    assert.equal(tooRecent, null);
  });

  it("normalizePriceForComparison normaliza a $/kg o $/L cuando hay unidad y cae a góndola si falta", () => {
    const normG = normalizePriceForComparison({
      price: 1800,
      rawTitle: "Aceite Girasol Cocinero 900 ml",
    });
    assert.equal(normG.mode, "unit");
    assert.equal(normG.value, 2000);

    const normNoUnit = normalizePriceForComparison({
      price: 1500,
      rawTitle: "Producto Sin Unidad Definida",
    });
    assert.equal(normNoUnit.mode, "shelf");
    assert.equal(normNoUnit.value, 1500);
  });

  it("devuelve status insufficient_history sin crashear cuando faltan 30 días de datos", () => {
    const snapshot = computeInflation30dSnapshot({
      now: NOW,
      windowDays: 30,
      toleranceHours: 48,
      historyMinAt: daysAgo(5),
      historyMaxAt: daysAgo(0),
      distinctHistoryDays: 5,
      merchants: [
        { merchantId: "m1", merchantName: "Carrefour", eligibleListings: 100 },
        { merchantId: "m2", merchantName: "Jumbo", eligibleListings: 80 },
      ],
      listings: [],
    });

    assert.equal(snapshot.status, "insufficient_history");
    assert.equal(snapshot.window_days, 30);
    assert.equal(snapshot.sample_days, 5);
    assert.equal(snapshot.merchants_count, 2);
    assert.equal(snapshot.products_matched, 0);
    assert.equal(snapshot.median_variation_pct, null);
    assert.equal(snapshot.weighted_variation_pct, null);
    assert.ok(snapshot.reason?.includes("Historial insuficiente"));
    assert.ok(snapshot.methodology_note.includes("no es IPC oficial"));
  });

  it("calcula mediana global, promedio ponderado por cobertura, desgloses y filtra outliers (>5x / <0.2x)", () => {
    const snapshot = computeInflation30dSnapshot({
      now: NOW,
      windowDays: 30,
      toleranceHours: 48,
      historyMinAt: daysAgo(45),
      historyMaxAt: daysAgo(0),
      distinctHistoryDays: 35,
      merchants: [
        { merchantId: "m1", merchantName: "Carrefour", eligibleListings: 3 },
        { merchantId: "m2", merchantName: "Jumbo", eligibleListings: 2 },
      ],
      listings: [
        // Producto A (almacen): Carrefour +10%, Jumbo +10% (peso 2)
        {
          listingId: "l1",
          productId: "pA",
          merchantId: "m1",
          merchantName: "Carrefour",
          sectorSlug: "almacen",
          rawTitle: "Arroz Largo Fino 1 kg",
          currentUnitPrice: 1100,
          currentObservedAt: daysAgo(0),
          observations: [{ price: 1000, recordedAt: daysAgo(30) }],
        },
        {
          listingId: "l2",
          productId: "pA",
          merchantId: "m2",
          merchantName: "Jumbo",
          sectorSlug: "almacen",
          rawTitle: "Arroz Largo Fino 1 kg",
          currentUnitPrice: 2200,
          currentObservedAt: daysAgo(0),
          observations: [{ price: 2000, recordedAt: daysAgo(30) }],
        },
        // Producto B (lacteos): Carrefour 0% (carry-forward desde hace 40 días, peso 1)
        {
          listingId: "l3",
          productId: "pB",
          merchantId: "m1",
          merchantName: "Carrefour",
          sectorSlug: "lacteos-y-huevos",
          rawTitle: "Leche Entera 1 L",
          currentUnitPrice: 1500,
          currentObservedAt: daysAgo(0),
          observations: [{ price: 1500, recordedAt: daysAgo(40) }],
        },
        // Producto C (bebidas): Carrefour +20% (peso 1)
        {
          listingId: "l4",
          productId: "pC",
          merchantId: "m1",
          merchantName: "Carrefour",
          sectorSlug: "bebidas-sin-alcohol",
          rawTitle: "Gaseosa Cola 2 L",
          currentUnitPrice: 2400,
          currentObservedAt: daysAgo(0),
          observations: [{ price: 2000, recordedAt: daysAgo(30) }],
        },
        // Outlier extremo (>5x) en Jumbo: debe excluirse y contabilizarse
        {
          listingId: "l5",
          productId: "pD",
          merchantId: "m2",
          merchantName: "Jumbo",
          sectorSlug: "almacen",
          rawTitle: "Aceite Girasol 1 L",
          currentUnitPrice: 9000,
          currentObservedAt: daysAgo(0),
          observations: [{ price: 1000, recordedAt: daysAgo(30) }],
        },
        // Outlier extremo (<0.2x) en Carrefour: debe excluirse y contabilizarse
        {
          listingId: "l6",
          productId: "pE",
          merchantId: "m1",
          merchantName: "Carrefour",
          sectorSlug: "almacen",
          rawTitle: "Azúcar 1 kg",
          currentUnitPrice: 100,
          currentObservedAt: daysAgo(0),
          observations: [{ price: 1000, recordedAt: daysAgo(30) }],
        },
      ],
    });

    assert.equal(snapshot.status, "ok");
    assert.equal(snapshot.window_days, 30);
    assert.equal(snapshot.merchants_count, 2);
    assert.equal(snapshot.products_matched, 3);
    assert.equal(snapshot.outliers_excluded, 2);
    // Productos válidos: pA=10% (w=2), pB=0% (w=1), pC=20% (w=1)
    assert.equal(snapshot.median_variation_pct, 10);
    // Weighted mean: (10*2 + 0*1 + 20*1) / 4 = 10%
    assert.equal(snapshot.weighted_variation_pct, 10);

    const carrefour = snapshot.by_merchant.find(
      (m) => m.merchant_name === "Carrefour"
    );
    assert.ok(carrefour);
    assert.equal(carrefour.matched_listings, 3);
    assert.equal(carrefour.carry_forward_listings, 1);
    assert.equal(carrefour.window_matched_listings, 2);
    assert.equal(carrefour.outliers_excluded, 1);
    assert.equal(carrefour.median_variation_pct, 10);

    const almacen = snapshot.by_sector.find((s) => s.sector_slug === "almacen");
    assert.ok(almacen);
    assert.equal(almacen.products_matched, 1);
    assert.equal(almacen.median_variation_pct, 10);
  });
});

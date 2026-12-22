import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeCartComparison,
  decodeCartFromQueryParam,
  encodeCartToQueryParam,
  validateCartCompareInput,
  type CartListingOffer,
  type CartProductMeta,
} from "../compare";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
const P4 = "44444444-4444-4444-8444-444444444444";

const META: readonly CartProductMeta[] = [
  { productId: P1, name: "Leche Entera 1L", brand: "La Serenísima", imageUrl: "https://example.com/p1.jpg" },
  { productId: P2, name: "Arroz Largo Fino 1kg", brand: "Gallo", imageUrl: null },
  { productId: P3, name: "Fideos Tirabuzón 500g", brand: "Matarazzo", imageUrl: null },
  { productId: P4, name: "Aceite Girasol 900ml", brand: "Natura", imageUrl: null },
];

describe("cart/compare — validación y serialización URL", () => {
  it("rechaza payloads vacíos, UUIDs inválidos, qty fuera de rango y >60 ítems", () => {
    assert.equal(validateCartCompareInput(null).ok, false);
    assert.equal(validateCartCompareInput({ items: [] }).ok, false);
    assert.equal(
      validateCartCompareInput({ items: [{ productId: "no-es-uuid", qty: 1 }] }).ok,
      false
    );
    assert.equal(
      validateCartCompareInput({ items: [{ productId: P1, qty: 0 }] }).ok,
      false
    );
    assert.equal(
      validateCartCompareInput({ items: [{ productId: P1, qty: 100 }] }).ok,
      false
    );
    assert.equal(
      validateCartCompareInput({ items: [{ productId: P1, qty: 1.5 }] }).ok,
      false
    );

    const tooMany = Array.from({ length: 61 }, (_, i) => ({
      productId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      qty: 1,
    }));
    assert.equal(validateCartCompareInput({ items: tooMany }).ok, false);

    // Consolida duplicados sumando qty
    const valid = validateCartCompareInput({
      items: [
        { productId: P1.toUpperCase(), qty: 2 },
        { productId: P1, qty: 3 },
      ],
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.deepEqual(valid.items, [{ productId: P1, qty: 5 }]);
    }
  });

  it("serializa y deserializa ?items=uuid:qty ignorando tokens inválidos", () => {
    const encoded = encodeCartToQueryParam([
      { productId: P1, qty: 2 },
      { productId: P2, qty: 1 },
    ]);
    assert.equal(encoded, `${P1}:2,${P2}:1`);

    const decoded = decodeCartFromQueryParam(
      `${P1}:2,basura:9,${P2}:1,${P3}:0,${P1}:1`
    );
    assert.deepEqual(decoded, [
      { productId: P1, qty: 3 },
      { productId: P2, qty: 1 },
    ]);
  });
});

describe("cart/compare — computeCartComparison", () => {
  it("prioriza cobertura sobre precio más bajo incompleto y multiplica correctamente qty > 1", () => {
    const offers: CartListingOffer[] = [
      // Tienda A: tiene los 3 productos (total = 1000*2 + 2000*1 + 1500*1 = 5500)
      { productId: P1, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 1000, sourceUrl: "https://jumbo.com.ar/p1" },
      { productId: P2, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 2000, sourceUrl: "https://jumbo.com.ar/p2" },
      { productId: P3, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 1500, sourceUrl: "https://jumbo.com.ar/p3" },
      // Tienda B: solo 2 productos pero baratísimos (total = 500*2 + 500*1 = 1500) -> debe quedar DETRÁS de Jumbo
      { productId: P1, merchantId: "mB", merchantName: "Día Online", merchantType: "supermercado", unitPrice: 500, sourceUrl: "https://dia.com.ar/p1" },
      { productId: P2, merchantId: "mB", merchantName: "Día Online", merchantType: "supermercado", unitPrice: 500, sourceUrl: "https://dia.com.ar/p2" },
      // Tienda C: tiene los 3 pero más caro (total = 1200*2 + 2100*1 + 1600*1 = 6100)
      { productId: P1, merchantId: "mC", merchantName: "Disco", merchantType: "supermercado", unitPrice: 1200, sourceUrl: "https://disco.com.ar/p1" },
      { productId: P2, merchantId: "mC", merchantName: "Disco", merchantType: "supermercado", unitPrice: 2100, sourceUrl: "https://disco.com.ar/p2" },
      { productId: P3, merchantId: "mC", merchantName: "Disco", merchantType: "supermercado", unitPrice: 1600, sourceUrl: "https://disco.com.ar/p3" },
    ];

    const res = computeCartComparison(
      [
        { productId: P1, qty: 2 },
        { productId: P2, qty: 1 },
        { productId: P3, qty: 1 },
      ],
      META,
      offers
    );

    assert.equal(res.totalItems, 3);
    assert.equal(res.totalUnits, 4);
    assert.deepEqual(
      res.singleStoreRanking.map((s) => s.merchantName),
      ["Jumbo", "Disco", "Día Online"]
    );
    assert.equal(res.singleStoreRanking[0].matchedCount, 3);
    assert.equal(res.singleStoreRanking[0].totalPrice, 5500);
    assert.equal(res.singleStoreRanking[0].diffVsBestComplete, 0);
    assert.equal(res.singleStoreRanking[1].diffVsBestComplete, 600);
    assert.equal(res.singleStoreRanking[2].matchedCount, 2);
    assert.equal(res.singleStoreRanking[2].diffVsBestComplete, null);
    assert.deepEqual(res.singleStoreRanking[2].missingProductIds, [P3]);
  });

  it("calcula splitOptimal vs splitMax2Stores y ahorro exacto en $ y %", () => {
    const offers: CartListingOffer[] = [
      // Tienda A (única completa): 1000 + 2000 + 3000 = 6000
      { productId: P1, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 1000, sourceUrl: "https://jumbo.com.ar/p1" },
      { productId: P2, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 2000, sourceUrl: "https://jumbo.com.ar/p2" },
      { productId: P3, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 3000, sourceUrl: "https://jumbo.com.ar/p3" },
      // Tienda B: baratísima en P1 (600)
      { productId: P1, merchantId: "mB", merchantName: "Carrefour", merchantType: "supermercado", unitPrice: 600, sourceUrl: "https://carrefour.com.ar/p1" },
      // Tienda C: baratísima en P2 (1200) y P3 (2000)
      { productId: P2, merchantId: "mC", merchantName: "Vea", merchantType: "supermercado", unitPrice: 1200, sourceUrl: "https://vea.com.ar/p2" },
      { productId: P3, merchantId: "mC", merchantName: "Vea", merchantType: "supermercado", unitPrice: 2000, sourceUrl: "https://vea.com.ar/p3" },
    ];

    const res = computeCartComparison(
      [
        { productId: P1, qty: 1 },
        { productId: P2, qty: 1 },
        { productId: P3, qty: 1 },
      ],
      META,
      offers
    );

    // Mejor único: Jumbo = 6000
    assert.equal(res.singleStoreRanking[0].totalPrice, 6000);

    // splitMax2Stores: Carrefour (P1=600) + Vea (P2=1200, P3=2000) = 3800
    assert.equal(res.splitMax2Stores.matchedCount, 3);
    assert.equal(res.splitMax2Stores.storesCount, 2);
    assert.equal(res.splitMax2Stores.totalPrice, 3800);
    assert.equal(res.splitMax2Stores.savingsVsBestSingle, 2200);
    assert.equal(res.splitMax2Stores.savingsPctVsBestSingle, 36.67);

    // splitOptimal coincide en este caso (3800)
    assert.equal(res.splitOptimal.totalPrice, 3800);
  });

  it("deduplica múltiples listings del mismo comercio quedándose con el menor precio y reporta faltantes sin stock", () => {
    const offers: CartListingOffer[] = [
      { productId: P1, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 1400, sourceUrl: "https://jumbo.com.ar/p1-caro" },
      { productId: P1, merchantId: "mA", merchantName: "Jumbo", merchantType: "supermercado", unitPrice: 1100, sourceUrl: "https://jumbo.com.ar/p1-barato" },
      // P4 no tiene ninguna oferta activa
    ];

    const res = computeCartComparison(
      [
        { productId: P1, qty: 2 },
        { productId: P4, qty: 1 },
      ],
      META,
      offers
    );

    assert.equal(res.singleStoreRanking.length, 1);
    assert.equal(res.singleStoreRanking[0].totalPrice, 2200);
    assert.equal(res.singleStoreRanking[0].items[0].sourceUrl, "https://jumbo.com.ar/p1-barato");
    assert.deepEqual(res.singleStoreRanking[0].missingProductIds, [P4]);
    assert.deepEqual(res.splitOptimal.missingProductIds, [P4]);
    assert.equal(res.items[1].minUnitPrice, null);
    assert.equal(res.items[1].storesCount, 0);
  });
});

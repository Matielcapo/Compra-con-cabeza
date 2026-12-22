import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  attachSubstitutesToComparison,
  computeCartComparison,
} from "../compare";
import {
  areSameRealBrand,
  findEquivalentSubstitutes,
  hasSubstituteContradiction,
  type SubstituteMerchantCandidate,
  type SubstituteProductInfo,
} from "../substitutes";

describe("cart/substitutes — positivos y negativos obligatorios", () => {
  it("positivos: arroz parboil, aceite girasol 900ml vs 1L (±20%), shampoo otra marca y fideos secos", () => {
    // 1. Arroz parboil otra marca mismo tamaño
    const arrozOrig: SubstituteProductInfo = {
      productId: "p-arroz-1",
      name: "Arroz Parboil Gallo Oro 1 kg",
      brand: "Gallo",
      sectorSlug: "pastas-arroz-y-legumbres",
      subcategorySlug: "arroz",
      presentationUnit: "kg",
      quantity: 1,
    };
    const arrozCands: SubstituteMerchantCandidate[] = [
      {
        productId: "p-arroz-2",
        name: "Arroz Parboil Lucchetti 1 kg",
        brand: "Lucchetti",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "kg",
        quantity: 1,
        merchantId: "m1",
        price: 2950,
        sourceUrl: "https://example.com/arroz",
      },
    ];
    const arrozRes = findEquivalentSubstitutes(arrozOrig, 3100, arrozCands);
    assert.equal(arrozRes.length, 1);
    assert.equal(arrozRes[0].sizeMatch, "exact");
    assert.equal(arrozRes[0].reason, "Otra marca · mismo tamaño");

    // 2. Aceite girasol 900 ml vs 1 L (dentro de ±20%)
    const aceiteOrig: SubstituteProductInfo = {
      productId: "p-ac-1",
      name: "Aceite de Girasol Natura 900 ml",
      brand: "Natura",
      sectorSlug: "aceites-y-condimentos",
      subcategorySlug: "aceites",
      presentationUnit: "ml",
      quantity: 900,
    };
    const aceiteCands: SubstituteMerchantCandidate[] = [
      {
        productId: "p-ac-2",
        name: "Aceite de Girasol Cocinero 1 l",
        brand: "Cocinero",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "aceites",
        presentationUnit: "l",
        quantity: 1,
        merchantId: "m1",
        price: 3300,
        sourceUrl: "https://example.com/aceite",
      },
      {
        productId: "p-ac-oliva",
        name: "Aceite de Oliva Extra Virgen Cocinero 1 l",
        brand: "Cocinero",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "aceites",
        presentationUnit: "l",
        quantity: 1,
        merchantId: "m1",
        price: 3400,
        sourceUrl: "https://example.com/oliva",
      },
    ];
    const aceiteRes = findEquivalentSubstitutes(aceiteOrig, 3000, aceiteCands);
    assert.equal(aceiteRes.length, 1);
    assert.equal(aceiteRes[0].productId, "p-ac-2");
    assert.equal(aceiteRes[0].sizeMatch, "similar");

    // 3. Shampoo otra marca
    const shOrig: SubstituteProductInfo = {
      productId: "p-sh-1",
      name: "Shampoo Sedal Ceramidas 340 ml",
      brand: "Sedal",
      sectorSlug: "salud-e-higiene",
      subcategorySlug: "cabello",
      presentationUnit: "ml",
      quantity: 340,
    };
    const shRes = findEquivalentSubstitutes(shOrig, 4500, [
      {
        productId: "p-sh-2",
        name: "Shampoo Pantene Restauración 400 ml",
        brand: "Pantene",
        sectorSlug: "salud-e-higiene",
        subcategorySlug: "cabello",
        presentationUnit: "ml",
        quantity: 400,
        merchantId: "m1",
        price: 5100,
        sourceUrl: "https://example.com/sh",
      },
    ]);
    assert.equal(shRes.length, 1);
    assert.equal(shRes[0].productId, "p-sh-2");

    // 4. Fideos secos misma forma/peso
    const fidOrig: SubstituteProductInfo = {
      productId: "p-fid-1",
      name: "Fideos Tirabuzón Matarazzo 500 g",
      brand: "Matarazzo",
      sectorSlug: "pastas-arroz-y-legumbres",
      subcategorySlug: "fideos-secos",
      presentationUnit: "g",
      quantity: 500,
    };
    const fidRes = findEquivalentSubstitutes(fidOrig, 1500, [
      {
        productId: "p-fid-2",
        name: "Fideos Tirabuzón Lucchetti 500 g",
        brand: "Lucchetti",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "fideos-secos",
        presentationUnit: "g",
        quantity: 500,
        merchantId: "m1",
        price: 1450,
        sourceUrl: "https://example.com/fid",
      },
    ]);
    assert.equal(fidRes.length, 1);
    assert.equal(fidRes[0].priceDelta, -50);
  });

  it("negativos obligatorios: shampoo vs acondicionador, coca vs zero, leche entera vs descremada, perro vs gato, pack vs 1u, FPS 30 vs 50, Genérico vs Genérico, outliers, fuera de ±20% tamaño y fuera de 0.5x-1.8x precio", () => {
    // shampoo vs acondicionador (incluyendo abreviaturas ERP SH vs ACO/AC)
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1", name: "Shampoo Sedal 340 ml", brand: "Sedal", sectorSlug: "salud-e-higiene", subcategorySlug: "cabello", presentationUnit: "ml", quantity: 340 },
        { productId: "2", name: "Acondicionador Pantene 340 ml", brand: "Pantene", sectorSlug: "salud-e-higiene", subcategorySlug: "cabello", presentationUnit: "ml", quantity: 340 }
      ),
      true
    );
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1b", name: "ACO ELVIVE GLYCO GLOSS BTX750ML", brand: null, sectorSlug: "salud-e-higiene", subcategorySlug: "cabello", presentationUnit: "ml", quantity: 750 },
        { productId: "2b", name: "SH ELVIVE GLYCO GLOSS BTX750ML", brand: null, sectorSlug: "salud-e-higiene", subcategorySlug: "cabello", presentationUnit: "ml", quantity: 750 }
      ),
      true
    );

    // coca regular vs zero
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1", name: "Gaseosa Coca Cola 2.25 l", brand: "Coca-Cola", sectorSlug: "bebidas-sin-alcohol", subcategorySlug: "gaseosas", presentationUnit: "l", quantity: 2.25 },
        { productId: "2", name: "Gaseosa Pepsi Zero 2.25 l", brand: "Pepsi", sectorSlug: "bebidas-sin-alcohol", subcategorySlug: "gaseosas", presentationUnit: "l", quantity: 2.25 }
      ),
      true
    );

    // leche entera vs descremada
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1", name: "Leche Entera La Serenísima 1 l", brand: "La Serenísima", sectorSlug: "lacteos-y-huevos", subcategorySlug: "leches", presentationUnit: "l", quantity: 1 },
        { productId: "2", name: "Leche Descremada Ilolay 1 l", brand: "Ilolay", sectorSlug: "lacteos-y-huevos", subcategorySlug: "leches", presentationUnit: "l", quantity: 1 }
      ),
      true
    );

    // perro vs gato
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1", name: "Alimento Perro Adulto Pedigree 3 kg", brand: "Pedigree", sectorSlug: "mascotas", subcategorySlug: "alimento-perro", presentationUnit: "kg", quantity: 3 },
        { productId: "2", name: "Alimento Gato Adulto Whiskas 3 kg", brand: "Whiskas", sectorSlug: "mascotas", subcategorySlug: "alimento-perro", presentationUnit: "kg", quantity: 3 }
      ),
      true
    );

    // pack 4u/2u vs 1u
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1", name: "Postre Danette Chocolate 95 g", brand: "Danette", sectorSlug: "lacteos-y-huevos", subcategorySlug: "postres-lacteos", presentationUnit: "g", quantity: 95 },
        { productId: "2", name: "Postre Danette Chocolate 4u 95 g", brand: "Danette", sectorSlug: "lacteos-y-huevos", subcategorySlug: "postres-lacteos", presentationUnit: "g", quantity: 95 }
      ),
      true
    );

    // FPS 30 vs FPS 50
    assert.equal(
      hasSubstituteContradiction(
        { productId: "1", name: "Protector Solar Dermaglós FPS 30 250 ml", brand: "Dermaglós", sectorSlug: "salud-e-higiene", subcategorySlug: "cuidado-facial-y-solar", presentationUnit: "ml", quantity: 250 },
        { productId: "2", name: "Protector Solar Nivea FPS 50 250 ml", brand: "Nivea", sectorSlug: "salud-e-higiene", subcategorySlug: "cuidado-facial-y-solar", presentationUnit: "ml", quantity: 250 }
      ),
      true
    );

    // Genérico vs Genérico no se considera "misma marca"
    assert.equal(areSameRealBrand("Genérico", "Genérico"), false);
    assert.equal(areSameRealBrand("SIN MARCA", "SIN MARCA."), false);
    assert.equal(areSameRealBrand("VERDULERIA PROPIA", "VERDULERIA PROPIA"), false);

    // Outliers, fuera de ±20% tamaño y fuera de 0.5x-1.8x precio
    const base: SubstituteProductInfo = {
      productId: "p-base",
      name: "Arroz Largo Fino Gallo 1 kg",
      brand: "Gallo",
      sectorSlug: "pastas-arroz-y-legumbres",
      subcategorySlug: "arroz",
      presentationUnit: "kg",
      quantity: 1,
    };
    const rejected = findEquivalentSubstitutes(base, 2500, [
      {
        productId: "p-outlier",
        name: "Arroz Largo Fino Lucchetti 1 kg",
        brand: "Lucchetti",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "kg",
        quantity: 1,
        merchantId: "m1",
        price: 2400,
        sourceUrl: "https://example.com/1",
        qualityFlags: ["outlier_relativo_bajo"],
      },
      {
        productId: "p-too-small",
        name: "Arroz Largo Fino Molinos Ala 500 g",
        brand: "Molinos Ala",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "g",
        quantity: 500,
        merchantId: "m1",
        price: 1500,
        sourceUrl: "https://example.com/2",
      },
      {
        productId: "p-too-expensive",
        name: "Arroz Largo Fino Dos Hermanos 1 kg",
        brand: "Dos Hermanos",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "kg",
        quantity: 1,
        merchantId: "m1",
        price: 5500, // 2.2x > 1.8x
        sourceUrl: "https://example.com/3",
      },
      {
        productId: "p-too-cheap",
        name: "Arroz Largo Fino Apostoles 1 kg",
        brand: "Apostoles",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "kg",
        quantity: 1,
        merchantId: "m1",
        price: 900, // 0.36x < 0.5x
        sourceUrl: "https://example.com/4",
      },
    ]);
    assert.equal(rejected.length, 0);
  });

  it("nunca reemplaza silenciosamente el total exacto ni matchedCount en attachSubstitutesToComparison", () => {
    const p1 = "11111111-1111-4111-8111-111111111111";
    const p2 = "22222222-2222-4222-8222-222222222222";
    const p2Sub = "33333333-3333-4333-8333-333333333333";

    const requested = [
      { productId: p1, qty: 1 },
      { productId: p2, qty: 2 },
    ];
    const meta = [
      {
        productId: p1,
        name: "Aceite de Girasol Natura 900 ml",
        brand: "Natura",
        imageUrl: null,
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "aceites-y-vinagres",
        presentationUnit: "ml",
        quantity: 900,
      },
      {
        productId: p2,
        name: "Arroz Gallo Oro Parboil 1 kg",
        brand: "Gallo",
        imageUrl: null,
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "kg",
        quantity: 1,
      },
    ];
    const offers = [
      {
        productId: p1,
        merchantId: "mA",
        merchantName: "Jumbo",
        merchantType: "supermercado",
        unitPrice: 2500,
        sourceUrl: "https://jumbo.com.ar/p1",
      },
      {
        productId: p2,
        merchantId: "mA",
        merchantName: "Jumbo",
        merchantType: "supermercado",
        unitPrice: 2400,
        sourceUrl: "https://jumbo.com.ar/p2",
      },
      {
        productId: p1,
        merchantId: "mB",
        merchantName: "Carrefour",
        merchantType: "supermercado",
        unitPrice: 2300,
        sourceUrl: "https://carrefour.com.ar/p1",
      },
    ];

    const base = computeCartComparison(requested, meta, offers);
    const storeBBase = base.singleStoreRanking.find((s) => s.merchantId === "mB")!;
    assert.equal(storeBBase.matchedCount, 1);
    assert.equal(storeBBase.totalPrice, 2300);

    const storeBCandidates: SubstituteMerchantCandidate[] = [
      {
        productId: p2Sub,
        name: "Arroz Dos Hermanos Parboil 1 kg",
        brand: "Dos Hermanos",
        sectorSlug: "pastas-arroz-y-legumbres",
        subcategorySlug: "arroz",
        presentationUnit: "kg",
        quantity: 1,
        merchantId: "mB",
        price: 2200,
        sourceUrl: "https://carrefour.com.ar/p2-sub",
      },
    ];

    const enriched = attachSubstitutesToComparison(
      base,
      requested,
      meta,
      offers,
      new Map([["mB", storeBCandidates]])
    );
    const storeBEnriched = enriched.singleStoreRanking.find(
      (s) => s.merchantId === "mB"
    )!;

    assert.equal(storeBEnriched.matchedCount, 1);
    assert.equal(storeBEnriched.totalPrice, 2300);
    assert.deepEqual(storeBEnriched.missingProductIds, [p2]);
    assert.equal(storeBEnriched.substitutesByMissingProduct?.[p2]?.length, 1);
    assert.equal(storeBEnriched.totalWithSubstitutes, 6700);
  });
});

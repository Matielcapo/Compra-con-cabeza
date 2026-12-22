import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildConservativeSignature,
  planConservativeMerges,
  type DedupProductRow,
} from "../final-dedup";
import { normalizeArgentineMeasure } from "../normalize";
import { isPlaceholderGtin, normalizeGtin } from "@/modules/ingestion/adapters/helpers";
import { shouldBlockSameMerchantGtinCollision } from "@/modules/ingestion/runner";

describe("normalizeArgentineMeasure — formatos pegados y variantes argentinas", () => {
  it("parsea 4UX30MT, 8UNI., 250CC, 500GRS, 1,5LT y X12U correctamente", () => {
    const r1 = normalizeArgentineMeasure({ title: "Papel Higiénico Higienol 4UX30MT" });
    assert.equal(r1?.presentationUnit, "u");
    assert.equal(r1?.numericQuantity, 4);

    const r2 = normalizeArgentineMeasure({ title: "Salchichas Paty Viena 8UNI." });
    assert.equal(r2?.presentationUnit, "u");
    assert.equal(r2?.numericQuantity, 8);

    const r3 = normalizeArgentineMeasure({ title: "Crema de Leche La Serenísima 250CC" });
    assert.equal(r3?.presentationUnit, "ml");
    assert.equal(r3?.numericQuantity, 250);

    const r4 = normalizeArgentineMeasure({ title: "Fideos Matarazzo Tirabuzón 500GRS" });
    assert.equal(r4?.presentationUnit, "g");
    assert.equal(r4?.numericQuantity, 500);

    const r5 = normalizeArgentineMeasure({ title: "Agua Mineral Villavicencio 1,5LT" });
    assert.equal(r5?.presentationUnit, "l");
    assert.equal(r5?.numericQuantity, 1.5);

    const r6 = normalizeArgentineMeasure({ title: "Alfajor Jorgito Chocolate X12U" });
    assert.equal(r6?.presentationUnit, "u");
    assert.equal(r6?.numericQuantity, 12);
  });
});

describe("final-dedup — reglas conservadoras de deduplicación", () => {
  it("fusiona duplicados con mismo título + tamaño canónico (1,5L vs 1500ml) y ratio <= 2x", () => {
    const s1 = buildConservativeSignature("Gaseosa Coca Cola Botella 1,5 L", "Coca-Cola");
    const s2 = buildConservativeSignature("Gaseosa Coca Cola PET 1500 ml", "Coca-Cola");
    assert.equal(s1.fullKey, s2.fullKey);

    const rows: DedupProductRow[] = [
      {
        id: "00000000-0000-4000-8000-000000000001",
        name: "Gaseosa Coca Cola Botella 1,5 L",
        brand: "Coca-Cola",
        sectorSlug: "bebidas-sin-alcohol",
        gtin: "7790895000997",
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 4,
        medianPrice: 2500,
        presentationUnit: "l",
        quantity: 1.5,
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        name: "Gaseosa Coca Cola PET 1500 ml",
        brand: "Coca-Cola",
        sectorSlug: "bebidas-sin-alcohol",
        gtin: "7790895009999",
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 1,
        medianPrice: 2700,
        presentationUnit: "ml",
        quantity: 1500,
      },
    ];

    const plan = planConservativeMerges(rows);
    assert.equal(plan.merges.length, 1);
    assert.equal(plan.merges[0].method, "token_bag_exact");
    assert.equal(plan.merges[0].targetId, rows[0].id);
    assert.equal(plan.merges[0].sourceId, rows[1].id);
  });

  it("NO fusiona distintos sabores, distintos packs/tamaños, ratio > 2x ni dos productos curados", () => {
    const rows: DedupProductRow[] = [
      // Sabores distintos
      {
        id: "00000000-0000-4000-8000-000000000011",
        name: "Jugo Tang Naranja 18 g",
        brand: "Tang",
        sectorSlug: "bebidas-sin-alcohol",
        gtin: null,
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 3,
        medianPrice: 400,
        presentationUnit: "g",
        quantity: 18,
      },
      {
        id: "00000000-0000-4000-8000-000000000012",
        name: "Jugo Tang Manzana 18 g",
        brand: "Tang",
        sectorSlug: "bebidas-sin-alcohol",
        gtin: null,
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 2,
        medianPrice: 410,
        presentationUnit: "g",
        quantity: 18,
      },
      // Ratio > 2x (pack vs unidad o precio anómalo)
      {
        id: "00000000-0000-4000-8000-000000000021",
        name: "Aceite Natura Girasol 900 ml",
        brand: "Natura",
        sectorSlug: "aceites-y-aderezos",
        gtin: null,
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 5,
        medianPrice: 3000,
        presentationUnit: "ml",
        quantity: 900,
      },
      {
        id: "00000000-0000-4000-8000-000000000022",
        name: "Aceite Natura Girasol Botella 900 cc",
        brand: "Natura",
        sectorSlug: "aceites-y-aderezos",
        gtin: null,
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 1,
        medianPrice: 9500,
        presentationUnit: "ml",
        quantity: 900,
      },
      // Dos curados distintos -> bloquear
      {
        id: "00000000-0000-4000-8000-000000000031",
        name: "Arroz Gallo Oro 1 kg",
        brand: "Gallo",
        sectorSlug: "pastas-arroz-y-legumbres",
        gtin: null,
        catalogStatus: "curado",
        lockedByMaster: true,
        storesCount: 4,
        medianPrice: 2400,
        presentationUnit: "kg",
        quantity: 1,
      },
      {
        id: "00000000-0000-4000-8000-000000000032",
        name: "Arroz Gallo Oro Bolsa 1000 g",
        brand: "Gallo",
        sectorSlug: "pastas-arroz-y-legumbres",
        gtin: null,
        catalogStatus: "curado",
        lockedByMaster: true,
        storesCount: 2,
        medianPrice: 2500,
        presentationUnit: "g",
        quantity: 1000,
      },
    ];

    const plan = planConservativeMerges(rows);
    assert.equal(plan.merges.length, 0);
    assert.equal(plan.blockedPriceRatio, 1);
    assert.equal(plan.blockedCuratedConflicts, 1);
  });

  it("fusiona pesables 2... con mismo corte en carnicería tras limpiar 'por kg / al vacío / fresco'", () => {
    const rows: DedupProductRow[] = [
      {
        id: "00000000-0000-4000-8000-000000000041",
        name: "Asado de Tira Fresco Envasado al Vacío por kg",
        brand: null,
        sectorSlug: "carniceria-y-polleria",
        gtin: "2001234000001",
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 2,
        medianPrice: 11500,
        presentationUnit: "kg",
        quantity: 1,
      },
      {
        id: "00000000-0000-4000-8000-000000000042",
        name: "Asado de Tira Especial x kg",
        brand: null,
        sectorSlug: "carniceria-y-polleria",
        gtin: "2009999000002",
        catalogStatus: "borrador",
        lockedByMaster: false,
        storesCount: 1,
        medianPrice: 12800,
        presentationUnit: "kg",
        quantity: 1,
      },
    ];

    const plan = planConservativeMerges(rows);
    assert.equal(plan.merges.length, 1);
    assert.equal(plan.merges[0].method, "weighable_2x_exact");
  });
});

describe("blindaje ingesta — GTINs sintéticos y colisión mismo comercio", () => {
  it("rechaza GTINs de relleno no pesables y conserva EAN-13 y pesables 2... válidos", () => {
    assert.equal(normalizeGtin("7800000000000"), null);
    assert.equal(normalizeGtin("1230000000000"), null);
    assert.equal(normalizeGtin("9999999999911"), null);
    assert.equal(normalizeGtin("0000000079123"), null);
    assert.equal(normalizeGtin("1234567890128"), null);
    assert.equal(isPlaceholderGtin("7800000000000"), true);

    assert.equal(normalizeGtin("7790895000997"), "7790895000997");
    assert.equal(normalizeGtin("2001234000001"), "2001234000001");
  });

  it("bloquea colisión por GTIN en el mismo comercio con distinto external_id y pack/título divergente", () => {
    assert.equal(
      shouldBlockSameMerchantGtinCollision(
        "Jarra Acapulco Rigolleau 1.25l Flint X12 Transparente",
        "330517",
        "Jarra Acapulco Rigolleau 1.25l Flint Vidrio Transparente",
        "330513"
      ),
      true
    );
    assert.equal(
      shouldBlockSameMerchantGtinCollision(
        "Set 6 Copas Cerveza Nadir Windsor 330ml Vidrio",
        "287648",
        "Copa cervecero Nadir Windsor 330 ml",
        "253725"
      ),
      true
    );
    assert.equal(
      shouldBlockSameMerchantGtinCollision(
        "Perfume Armaf Club de Nuit Intense 105ml",
        "90002",
        "Perfume Lattafa Khamrah 100ml",
        "90001"
      ),
      true
    );
    // Mismo external_id -> permitido (actualización normal)
    assert.equal(
      shouldBlockSameMerchantGtinCollision(
        "Copa cervecero Nadir Windsor 330 ml",
        "253725",
        "Copa cervecero Nadir Windsor 330 ml",
        "253725"
      ),
      false
    );
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  areProductsHardCompatible,
  extractExclusionModifiers,
  extractSizeSignature,
  findDedupCandidatePairs,
  levenshteinDistance,
  normalizeDedupTitle,
  parseDedupJudgePayload,
  type DedupProductNode,
} from "../smart-dedup";

function makeProduct(overrides: Partial<DedupProductNode>): DedupProductNode {
  return {
    id: overrides.id ?? "p-1",
    name: overrides.name ?? "Coca Cola Original 2.25 L",
    brand: overrides.brand ?? "Coca-Cola",
    sectorSlug: overrides.sectorSlug ?? "bebidas-sin-alcohol",
    gtin: overrides.gtin ?? null,
    merchantCount: overrides.merchantCount ?? 1,
  };
}

describe("Smart Deduplication — reglas duras, normalización y juez IA", () => {
  it("normalizeDedupTitle y extractSizeSignature unifican formatos equivalentes (1.5L vs 1500ml, 1kg vs 1000g)", () => {
    assert.equal(
      normalizeDedupTitle("Gaseosa Coca-Cola Sabor Original 1,5 Lt."),
      "gaseosa coca cola sabor original 1.5 l"
    );
    assert.equal(extractSizeSignature("Arroz Gallo Oro 1 Kg"), "mass:1kg");
    assert.equal(extractSizeSignature("Arroz Gallo Oro 1000 g"), "mass:1kg");
    assert.equal(extractSizeSignature("Leche Entera 1.5 L"), "vol:1.5l");
    assert.equal(extractSizeSignature("Leche Entera 1500 ml"), "vol:1.5l");
    assert.equal(
      extractSizeSignature("Pañales Pampers x 36 u"),
      "cnt:36u|pack:36"
    );
  });

  it("extractExclusionModifiers detecta modificadores críticos (zero, light, entera, descremada, sin tacc, con/sin gas)", () => {
    assert.deepEqual(
      [...extractExclusionModifiers("Coca Cola Zero Sin Azucar 2.25L")].sort(),
      ["sin azucar", "zero"]
    );
    assert.deepEqual(
      [...extractExclusionModifiers("Leche La Serenisima Descremada 1L")],
      ["descremada"]
    );
    assert.deepEqual(
      [...extractExclusionModifiers("Galletitas Sin TACC Integrales 200g")].sort(),
      ["integrales", "sin tacc"]
    );
    assert.deepEqual(
      [...extractExclusionModifiers("Agua Mineral Villavicencio Sin Gas 1.5L")],
      ["sin gas"]
    );
  });

  it("levenshteinDistance calcula distancia exacta en errores de tipeo cortos", () => {
    assert.equal(levenshteinDistance("coca cola 2250ml", "cocacola 2250ml"), 1);
    assert.equal(levenshteinDistance("arroz gallo 1000g", "arroz galo 1000g"), 1);
  });

  it("areProductsHardCompatible bloquea diferencias de tamaño, pack, modificadores, EAN y marcas distintas", () => {
    // Mismo producto con diferencia de formato/tipeo -> compatible
    const a = makeProduct({
      id: "a",
      name: "Fideos Matarazzo Tirabuzon 500 g",
      brand: "Matarazzo",
      sectorSlug: "pastas-arroz-y-legumbres",
    });
    const b = makeProduct({
      id: "b",
      name: "Fideos Matarazzo Tirabuzón 500gr",
      brand: "Matarazzo",
      sectorSlug: "pastas-arroz-y-legumbres",
    });
    assert.equal(areProductsHardCompatible(a, b).compatible, true);

    // Distinto tamaño (500 g vs 1 kg) -> BLOQUEADO
    const c = makeProduct({
      id: "c",
      name: "Fideos Matarazzo Tirabuzon 1 kg",
      brand: "Matarazzo",
      sectorSlug: "pastas-arroz-y-legumbres",
    });
    assert.equal(areProductsHardCompatible(a, c).compatible, false);

    // Distinto modificador (Zero vs Original) -> BLOQUEADO
    const colaOrig = makeProduct({
      id: "co",
      name: "Coca Cola Sabor Original 2.25 L",
      brand: "Coca-Cola",
    });
    const colaZero = makeProduct({
      id: "cz",
      name: "Coca Cola Zero 2.25 L",
      brand: "Coca-Cola",
    });
    assert.equal(areProductsHardCompatible(colaOrig, colaZero).compatible, false);

    // Entera vs Descremada -> BLOQUEADO
    const entera = makeProduct({
      id: "le",
      name: "Leche La Serenisima Entera 1 L",
      brand: "La Serenisima",
      sectorSlug: "lacteos-y-huevos",
    });
    const descremada = makeProduct({
      id: "ld",
      name: "Leche La Serenisima Descremada 1 L",
      brand: "La Serenisima",
      sectorSlug: "lacteos-y-huevos",
    });
    assert.equal(areProductsHardCompatible(entera, descremada).compatible, false);

    // Distinta marca -> BLOQUEADO
    const lucchetti = makeProduct({
      id: "lu",
      name: "Fideos Lucchetti Tirabuzon 500 g",
      brand: "Lucchetti",
      sectorSlug: "pastas-arroz-y-legumbres",
    });
    assert.equal(areProductsHardCompatible(a, lucchetti).compatible, false);

    // Shampoo vs Acondicionador -> BLOQUEADO
    const sh = makeProduct({
      id: "sh1",
      name: "Shampoo Sedal Hialuronico 340 ml",
      brand: "Sedal",
      sectorSlug: "perfumeria-y-aseo",
    });
    const ac = makeProduct({
      id: "ac1",
      name: "Acondicionador Sedal Hialuronico 340 ml",
      brand: "Sedal",
      sectorSlug: "perfumeria-y-aseo",
    });
    assert.equal(areProductsHardCompatible(sh, ac).compatible, false);

    // Perro vs Gato -> BLOQUEADO
    const perro = makeProduct({
      id: "pe",
      name: "Alimento Pedigree Perro Adulto 3 kg",
      brand: "Pedigree",
      sectorSlug: "mascotas",
    });
    const gato = makeProduct({
      id: "ga",
      name: "Alimento Pedigree Gato Adulto 3 kg",
      brand: "Pedigree",
      sectorSlug: "mascotas",
    });
    assert.equal(areProductsHardCompatible(perro, gato).compatible, false);

    // Con gas vs Sin gas -> BLOQUEADO
    const conGas = makeProduct({
      id: "cg",
      name: "Agua Villavicencio Con Gas 1.5 L",
      brand: "Villavicencio",
    });
    const sinGas = makeProduct({
      id: "sg",
      name: "Agua Villavicencio Sin Gas 1.5 L",
      brand: "Villavicencio",
    });
    assert.equal(areProductsHardCompatible(conGas, sinGas).compatible, false);
  });

  it("findDedupCandidatePairs propone pares genuinos priorizando menor distancia de edición", () => {
    const rows: DedupProductNode[] = [
      makeProduct({
        id: "p1",
        name: "Yerba Mate Playadito Suave 1 Kg",
        brand: "Playadito",
        sectorSlug: "desayuno-y-merienda",
        merchantCount: 3,
      }),
      makeProduct({
        id: "p2",
        name: "Yerba Mate Playadito Suave 1000 g",
        brand: "Playadito",
        sectorSlug: "desayuno-y-merienda",
        merchantCount: 1,
      }),
      makeProduct({
        id: "p3",
        name: "Yerba Mate Playadito Suave 500 g",
        brand: "Playadito",
        sectorSlug: "desayuno-y-merienda",
        merchantCount: 2,
      }),
    ];

    const pairs = findDedupCandidatePairs(rows);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].canonical.id, "p1");
    assert.equal(pairs[0].duplicate.id, "p2");
    assert.equal(pairs[0].editDistance, 0);
  });

  it("parseDedupJudgePayload valida estrictamente JSON de juez IA e ignora IDs fuera de rango", () => {
    const validRaw = JSON.stringify({
      decisions: [
        { pairId: "p1", sameProduct: true, reason: "mismo producto 1kg" },
        { pairId: "p2", sameProduct: false, reason: "distinto sabor" },
        { pairId: "p99", sameProduct: true, reason: "ignorado" },
      ],
    });
    const parsed = parseDedupJudgePayload(validRaw, ["p1", "p2"]);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].sameProduct, true);
    assert.equal(parsed[0].reason, "mismo producto 1kg");
    assert.equal(parsed[1].sameProduct, false);
  });
});

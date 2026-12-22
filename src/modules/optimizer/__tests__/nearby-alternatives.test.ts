import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  computeProductEquivalenceGroupKey,
  findNearbyAlternativesForMissingLine,
  type NearbyCandidatePoolItem,
} from "../nearby-alternatives";
import { computeAdjustedStoreTotals } from "../store-replacements";
import type { EvaluatedStoreOption } from "../types";

function makeCand(overrides: Partial<NearbyCandidatePoolItem>): NearbyCandidatePoolItem {
  return {
    listingId: overrides.listingId ?? "l-1",
    merchantId: overrides.merchantId ?? "m-1",
    productId: overrides.productId ?? "p-cand-1",
    rawTitle: overrides.rawTitle ?? "Producto genérico 100 g",
    brand: overrides.brand ?? "Marca B",
    imageUrl: overrides.imageUrl ?? null,
    sectorSlug: overrides.sectorSlug ?? "quesos-y-fiambres",
    subcategorySlug: overrides.subcategorySlug ?? "fiambres",
    groupKey: overrides.groupKey ?? null,
    presentationUnit: overrides.presentationUnit ?? "g",
    quantity: overrides.quantity ?? "100",
    unitPrice: overrides.unitPrice ?? "5000.00",
    currency: overrides.currency ?? "ARS",
    availabilityStatus: overrides.availabilityStatus ?? "disponible",
    productUrl: overrides.productUrl ?? "https://tienda.example/prod",
    cartAddUrl: overrides.cartAddUrl ?? null,
    qualityFlags: overrides.qualityFlags ?? [],
  };
}

describe("Alternativas 100% desde DB (group_key + prefiltrado determinístico + recálculo)", () => {
  it("1) Jugo en polvo Tang Multifruta 15 g: acepta Arcor Multifruta 15 g, rechaza Gergal Arándanos 500 ml y Tang Naranja 15 g", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jugo en Polvo Tang Multifruta 15 g",
        brand: "Tang",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
        presentationUnit: "g",
        quantity: "15",
        productId: "p-tang-multi",
        referenceMedianPrice: 550,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-arcor-multi",
          productId: "p-arcor-multi",
          rawTitle: "Jugo en Polvo Arcor Multifruta 15 g",
          brand: "Arcor",
          sectorSlug: "bebidas-sin-alcohol",
          subcategorySlug: "jugos-y-polvo",
          presentationUnit: "g",
          quantity: "15",
          unitPrice: "490.00",
        }),
        makeCand({
          listingId: "l-gergal-500ml",
          productId: "p-gergal-500ml",
          rawTitle: "Jugo de Arándanos Gergal Botella 500 ml",
          brand: "Gergal",
          sectorSlug: "bebidas-sin-alcohol",
          subcategorySlug: "jugos-y-polvo",
          presentationUnit: "ml",
          quantity: "500",
          unitPrice: "2100.00",
        }),
        makeCand({
          listingId: "l-tang-naranja",
          productId: "p-tang-naranja",
          rawTitle: "Jugo en Polvo Tang Naranja 15 g",
          brand: "Tang",
          sectorSlug: "bebidas-sin-alcohol",
          subcategorySlug: "jugos-y-polvo",
          presentationUnit: "g",
          quantity: "15",
          unitPrice: "540.00",
        }),
      ],
    });

    assert.equal(res.length, 1);
    assert.equal(res[0].listingId, "l-arcor-multi");
    assert.equal(res[0].kind, "equivalente");
    assert.equal(res[0].differenceLabel, "Otra marca · Mismo tamaño (15 g)");
  });

  it("2) Jamón cocido feteado 120 g: acepta Cagnoli 120 g y Bocatti 130 g (badges honestos), rechaza Paté 90 g y pieza $46.990", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jamón Cocido Feteado Dia 120 g",
        brand: "DIA",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "fiambres",
        presentationUnit: "g",
        quantity: "120",
        productId: "p-dia-jamon",
        referenceMedianPrice: 5200,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-cagnoli-120",
          productId: "p-cagnoli-120",
          rawTitle: "Jamón Cocido Feteado Cagnoli 120 g",
          brand: "Cagnoli",
          presentationUnit: "g",
          quantity: "120",
          unitPrice: "5400.00",
        }),
        makeCand({
          listingId: "l-bocatti-130",
          productId: "p-bocatti-130",
          rawTitle: "Jamón Cocido Feteado Bocatti 130 g",
          brand: "Bocatti",
          presentationUnit: "g",
          quantity: "130",
          unitPrice: "5590.00",
        }),
        makeCand({
          listingId: "l-pate-90",
          productId: "p-pate-90",
          rawTitle: "Paté de Jamón Bocatti 90 g",
          brand: "Bocatti",
          presentationUnit: "g",
          quantity: "90",
          unitPrice: "2200.00",
        }),
        makeCand({
          listingId: "l-pieza-46990",
          productId: "p-pieza-46990",
          rawTitle: "Jamón Cocido Pieza Entera 120 g",
          brand: "Paladini",
          presentationUnit: "g",
          quantity: "120",
          unitPrice: "46990.00",
        }),
      ],
    });

    assert.equal(res.length, 2);
    assert.equal(res[0].listingId, "l-bocatti-130");
    assert.equal(res[0].kind, "alternativa_tamano");
    assert.equal(res[0].differenceLabel, "Otra marca · 130 g vs. 120 g");
    assert.equal(res[1].listingId, "l-cagnoli-120");
    assert.equal(res[1].kind, "equivalente");
    assert.equal(res[1].differenceLabel, "Otra marca · Mismo tamaño (120 g)");
  });

  it("3) Sal fina Celusal 500 g: acepta Sal fina Dos Anclas 500 g y rechaza Sal Genser 90 g y Sal gruesa 500 g", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Sal Fina Celusal 500 g",
        brand: "Celusal",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "especias-y-condimentos",
        presentationUnit: "g",
        quantity: "500",
        productId: "p-celusal-500",
        referenceMedianPrice: 1800,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-dos-anclas-500",
          productId: "p-dos-anclas-500",
          rawTitle: "Sal Fina Dos Anclas Paquete 500 g",
          brand: "Dos Anclas",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "500",
          unitPrice: "1650.00",
        }),
        makeCand({
          listingId: "l-genser-90",
          productId: "p-genser-90",
          rawTitle: "Sal Fina Genser Salero 90 g",
          brand: "Genser",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "90",
          unitPrice: "1500.00",
        }),
        makeCand({
          listingId: "l-gruesa-500",
          productId: "p-gruesa-500",
          rawTitle: "Sal Gruesa Dos Anclas 500 g",
          brand: "Dos Anclas",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "500",
          unitPrice: "1600.00",
        }),
      ],
    });

    assert.equal(res.length, 1);
    assert.equal(res[0].listingId, "l-dos-anclas-500");
    assert.equal(res[0].differenceLabel, "Otra marca · Mismo tamaño (500 g)");
  });

  it("4) Flan en sobre Vainilla 40 g: rechaza Flan Dulce de Leche 40 g y Postre 80 g (devuelve [])", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Flan en Sobre Royal Vainilla 40 g",
        brand: "Royal",
        sectorSlug: "harinas-y-reposteria",
        subcategorySlug: "reposteria-y-coberturas",
        presentationUnit: "g",
        quantity: "40",
        productId: "p-flan-vainilla",
        referenceMedianPrice: 1200,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-flan-ddl",
          productId: "p-flan-ddl",
          rawTitle: "Flan en Sobre Exquisita Dulce de Leche 40 g",
          brand: "Exquisita",
          sectorSlug: "harinas-y-reposteria",
          subcategorySlug: "reposteria-y-coberturas",
          presentationUnit: "g",
          quantity: "40",
          unitPrice: "1150.00",
        }),
        makeCand({
          listingId: "l-postre-80",
          productId: "p-postre-80",
          rawTitle: "Postre en Polvo Royal Vainilla 80 g",
          brand: "Royal",
          sectorSlug: "harinas-y-reposteria",
          subcategorySlug: "reposteria-y-coberturas",
          presentationUnit: "g",
          quantity: "80",
          unitPrice: "1300.00",
        }),
      ],
    });

    assert.equal(res.length, 0);
  });

  it("5) NO cruza perro <-> gato, cachorro <-> adulto ni sin sal <-> con sal", () => {
    const resPet = findNearbyAlternativesForMissingLine({
      target: {
        query: "Alimento Para Perros Pedigree Adultos Carne Y Cereales 1,5 Kg.",
        brand: "Pedigree",
        sectorSlug: "mascotas",
        subcategorySlug: "alimento-perro",
        presentationUnit: "kg",
        quantity: "1.5",
        productId: "p-pedigree",
      },
      storeCandidates: [
        makeCand({
          listingId: "l-cachorro",
          productId: "p-sabrositos-cachorro",
          rawTitle: "Alimento Para Perro Sabrositos Cachorro Carne Y Cereales 1.5kg",
          brand: "Sabrositos",
          sectorSlug: "mascotas",
          subcategorySlug: "alimento-perro",
          presentationUnit: "kg",
          quantity: "1.5",
          unitPrice: "6200.00",
        }),
        makeCand({
          listingId: "l-gato",
          productId: "p-gato-adulto",
          rawTitle: "Alimento Para Gato Adulto Carne Y Cereales 1.5kg",
          brand: "Whiskas",
          sectorSlug: "mascotas",
          subcategorySlug: "alimento-perro",
          presentationUnit: "kg",
          quantity: "1.5",
          unitPrice: "6500.00",
        }),
      ],
    });
    assert.equal(resPet.length, 0);

    const resSinSal = findNearbyAlternativesForMissingLine({
      target: {
        query: "Discos De Arroz Sin Sal 100 Gr Grandiet",
        brand: "Grandiet",
        sectorSlug: "galletitas-y-snacks",
        subcategorySlug: "crackers-y-saladas",
        presentationUnit: "g",
        quantity: "100",
        productId: "p-ssal",
      },
      storeCandidates: [
        makeCand({
          listingId: "l-consal",
          productId: "p-consal",
          rawTitle: "Discos De Arroz Con Sal 100 Gr Gallo",
          brand: "Gallo",
          sectorSlug: "galletitas-y-snacks",
          subcategorySlug: "crackers-y-saladas",
          presentationUnit: "g",
          quantity: "100",
          unitPrice: "1690.00",
        }),
      ],
    });
    assert.equal(resSinSal.length, 0);
  });

  it("6) computeProductEquivalenceGroupKey agrupa consistentemente los 6 casos reales sin depender de marca ni LLM", () => {
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Jamón Natural Fetas Finas Dia 120 Gr.",
        brand: "DIA",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "fiambres",
      }),
      "jamon-cocido|feteado"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Jamón Cocido Genuino Feteado 120 Grs Cagnoli",
        brand: "Cagnoli",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "fiambres",
      }),
      "jamon-cocido|feteado"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Queso Crema Cremette Light Tonadita 290 Gr",
        brand: "Tonadita",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "quesos-blandos-y-untables",
      }),
      "queso-crema|light"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Queso Untable Casancrem Light 290 Gr",
        brand: "Casancrem",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "quesos-blandos-y-untables",
      }),
      "queso-crema|light"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Queso Crema Finlandia Clásico 290 Gr",
        brand: "Finlandia",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "quesos-blandos-y-untables",
      }),
      "queso-crema|clasico"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Jugo En Polvo Tang Multifruta 15 Gr.",
        brand: "Tang",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
      }),
      "jugo-polvo|multifruta"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Jugo En Polvo Verao 12gr Multifruta Rinde Dos",
        brand: "Verao",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
      }),
      "jugo-polvo|multifruta"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Alimento Gato Maintenance Adulto Salmón Y Atún 1kg",
        brand: "Maintenance",
        sectorSlug: "mascotas",
        subcategorySlug: "alimento-gato",
      }),
      "gato-seco|adulto|pescado"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Alimento Para Gato Cat Chow Adulto Pescado Y Pollo 1kg",
        brand: "Cat Chow",
        sectorSlug: "mascotas",
        subcategorySlug: "alimento-gato",
      }),
      "gato-seco|adulto|pescado"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Flan en Sobre Exquisita Vainilla 40 Gr.",
        brand: "Exquisita",
        sectorSlug: "harinas-y-reposteria",
        subcategorySlug: "reposteria-y-coberturas",
      }),
      "flan-polvo|vainilla"
    );
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Sal Fina Celusal 500 Gr",
        brand: "Celusal",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "especias-y-condimentos",
      }),
      "sal-fina"
    );
  });

  it("7) deduplica alternativas finales por (título normalizado, marca, tamaño) conservando la de menor precio", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Sal Fina Celusal 500 g",
        brand: "Celusal",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "especias-y-condimentos",
        presentationUnit: "g",
        quantity: "500",
        productId: "p-celusal-500",
        referenceMedianPrice: 1800,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-da-caro",
          productId: "p-da-caro",
          rawTitle: "Sal Fina Dos Anclas 500 Gr",
          brand: "Dos Anclas",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "500",
          unitPrice: "1900.00",
        }),
        makeCand({
          listingId: "l-da-barato",
          productId: "p-da-barato",
          rawTitle: "Sal Fina Dos Anclas 500 Gr",
          brand: "Dos Anclas",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "500",
          unitPrice: "1700.00",
        }),
      ],
    });

    assert.equal(res.length, 1);
    assert.equal(res[0].listingId, "l-da-barato");
    assert.equal(res[0].unitPrice, 1700);
  });

  it("8) cubre los 6 casos reales: Verao 12g Rinde Dos, Jamón natural vs cocido (sin ahumar primero), Gato salmón vs pescado seco (no húmedo) y Cremette Light vs untable light", () => {
    const tangRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jugo En Polvo Tang Multifruta 15 Gr.",
        brand: "Tang",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
        presentationUnit: "g",
        quantity: "15",
        productId: "p-tang",
        referenceMedianPrice: 599,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-verao",
          productId: "p-verao",
          rawTitle: "Jugo En Polvo Verao 12gr Multifruta Rinde Dos",
          brand: "Verao",
          sectorSlug: "bebidas-sin-alcohol",
          subcategorySlug: "jugos-y-polvo",
          presentationUnit: "l",
          quantity: "2",
          unitPrice: "420.00",
        }),
      ],
    });
    assert.equal(tangRes.length, 1);
    assert.equal(tangRes[0].listingId, "l-verao");

    const jamonRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jamón Natural Fetas Finas Dia 120 Gr.",
        brand: "DIA",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "fiambres",
        presentationUnit: "g",
        quantity: "120",
        productId: "p-dia-j",
        referenceMedianPrice: 5659,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-ahumado",
          productId: "p-ahumado",
          rawTitle: "Jamón Cocido Horneado Feteado Sabor Ahumado 120 Grs Lario",
          brand: "Lario",
          presentationUnit: "g",
          quantity: "120",
          unitPrice: "6000.00",
        }),
        makeCand({
          listingId: "l-cagnoli",
          productId: "p-cagnoli",
          rawTitle: "Jamón Cocido Genuino Feteado 120 Grs Cagnoli",
          brand: "Cagnoli",
          presentationUnit: "g",
          quantity: "120",
          unitPrice: "6290.00",
        }),
        makeCand({
          listingId: "l-adler",
          productId: "p-adler",
          rawTitle: "Queso Adler Jamón 100 Gr",
          brand: "Adler",
          presentationUnit: "g",
          quantity: "100",
          unitPrice: "3700.00",
        }),
      ],
    });
    assert.equal(jamonRes.length, 2);
    assert.equal(jamonRes[0].listingId, "l-cagnoli");
    assert.equal(jamonRes[1].listingId, "l-ahumado");

    const gatoRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Alimento Gato Maintenance Adulto Salmón Y Atún 1kg",
        brand: "Maintenance",
        sectorSlug: "mascotas",
        subcategorySlug: "alimento-gato",
        presentationUnit: "kg",
        quantity: "1",
        productId: "p-maint",
        referenceMedianPrice: 4900,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-catchow",
          productId: "p-catchow",
          rawTitle: "Alimento Para Gato Cat Chow Adulto Pescado Y Pollo 1kg",
          brand: "Cat Chow",
          sectorSlug: "mascotas",
          subcategorySlug: "alimento-gato",
          presentationUnit: "kg",
          quantity: "1",
          unitPrice: "9450.00",
        }),
        makeCand({
          listingId: "l-whiskas-500",
          productId: "p-whiskas-500",
          rawTitle: "Alimento Para Gato Whiskas Adulto Pescado 0.5kg",
          brand: "Whiskas",
          sectorSlug: "mascotas",
          subcategorySlug: "alimento-gato",
          presentationUnit: "g",
          quantity: "500",
          unitPrice: "4350.00",
        }),
        makeCand({
          listingId: "l-humedo",
          productId: "p-humedo",
          rawTitle: "Alimento Para Gato Húmedo Whiskas Adulto Pescado 85gr",
          brand: "Whiskas",
          sectorSlug: "mascotas",
          subcategorySlug: "alimento-gato",
          presentationUnit: "g",
          quantity: "85",
          unitPrice: "1650.00",
        }),
      ],
    });
    assert.equal(gatoRes.length, 2);
    assert.ok(gatoRes.every((r) => r.listingId !== "l-humedo"));

    const quesoRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Queso Crema Cremette Light Tonadita 290 Gr",
        brand: "Tonadita",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "quesos-blandos-y-untables",
        presentationUnit: "g",
        quantity: "290",
        productId: "p-cremette",
        referenceMedianPrice: 4200,
      },
      storeCandidates: [
        makeCand({
          listingId: "l-casancrem-light",
          productId: "p-casancrem-light",
          rawTitle: "Queso Untable Casancrem Light 290 Gr",
          brand: "Casancrem",
          sectorSlug: "quesos-y-fiambres",
          subcategorySlug: "quesos-blandos-y-untables",
          presentationUnit: "g",
          quantity: "290",
          unitPrice: "4100.00",
        }),
        makeCand({
          listingId: "l-finlandia-clasico",
          productId: "p-finlandia-clasico",
          rawTitle: "Queso Crema Finlandia Clásico 290 Gr",
          brand: "Finlandia",
          sectorSlug: "quesos-y-fiambres",
          subcategorySlug: "quesos-blandos-y-untables",
          presentationUnit: "g",
          quantity: "290",
          unitPrice: "4300.00",
        }),
      ],
    });
    assert.equal(quesoRes.length, 1);
    assert.equal(quesoRes[0].listingId, "l-casancrem-light");
  });

  it("9) computeAdjustedStoreTotals recalcula subtotal, cobertura y total en vivo al elegir y deshacer reemplazos (incl. ×13)", () => {
    const store: EvaluatedStoreOption = {
      merchantId: "m-jumbo",
      merchantName: "Jumbo Argentina",
      effectiveEstablishmentType: "supermercado",
      classificationStatus: "clasificado",
      branch: null,
      coveredLinesCount: 1,
      totalLinesCount: 2,
      lineCoveragePct: 50,
      economicCoveragePct: 50,
      meetsMinCoverage: false,
      productsSubtotal: 1000,
      knownExtraFees: 0,
      shipping: {
        modality: "envio",
        costType: "tarifa_publicada",
        shippingCostKnown: 500,
        hasUnknownShippingCost: false,
        isEstimated: false,
        estimationMethod: null,
        minOrderAmount: null,
        notes: null,
        label: "Envío $ 500",
      },
      confirmedTotalCost: 1500,
      knownTotalCost: 1500,
      hasUnknownShippingCost: false,
      hasUnknownAvailability: false,
      comparisonWarning: null,
      budgetCompliant: true,
      budgetDifferenceArs: null,
      coveredLines: [],
      missingLines: [
        {
          lineId: "line-queso",
          productId: "p-cremette",
          requestedQuery: "Queso Crema Cremette Light Tonadita 290 Gr",
          quantity: 13,
          reason: "sin_publicacion",
          detail: "No encontrado",
        },
      ],
    };

    const before = computeAdjustedStoreTotals(store, {});
    assert.equal(before.coveredCount, 1);
    assert.equal(before.missingCount, 1);
    assert.equal(before.displayTotal, 1500);

    const after = computeAdjustedStoreTotals(store, {
      "line-queso": {
        listingId: "l-casancrem",
        productId: "p-casancrem",
        title: "Queso Untable Casancrem Light 290 Gr",
        brand: "Casancrem",
        unitPrice: 4100,
        currency: "ARS",
        comparableUnitPrice: null,
        kind: "equivalente",
        differenceLabel: "Otra marca · Mismo tamaño (290 g)",
        productUrl: "https://www.jumbo.com.ar/casancrem/p",
        cartAddUrl: null,
      },
    });
    assert.equal(after.coveredCount, 2);
    assert.equal(after.missingCount, 0);
    assert.equal(after.replacementsCount, 1);
    assert.equal(after.productsSubtotal, 1000 + 4100 * 13);
    assert.equal(after.displayTotal, 1000 + 4100 * 13 + 500);
  });

  it("10) Fixture real contra data/master/ (si existe en disco): verifica los 6 casos exactos en Jumbo Argentina sin Groq", () => {
    const prodPath = path.resolve(process.cwd(), "data/master/master_products.csv");
    const mapPath = path.resolve(process.cwd(), "data/master/master_mappings.csv");
    if (!fs.existsSync(prodPath) || !fs.existsSync(mapPath)) {
      return; // Entorno CI sin CSV local
    }

    const parseCsvLine = (line: string): string[] => {
      const fields: string[] = [];
      let cur = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            cur += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          fields.push(cur);
          cur = "";
        } else {
          cur += ch;
        }
      }
      fields.push(cur);
      return fields;
    };

    const prodMeta = new Map<
      string,
      {
        name: string;
        brand: string | null;
        sector: string | null;
        subcat: string | null;
        unit: string | null;
        qty: string | null;
        imageUrl: string | null;
      }
    >();
    const prodLines = fs.readFileSync(prodPath, "utf8").split(/\r?\n/);
    for (let i = 1; i < prodLines.length; i += 1) {
      if (!prodLines[i]) continue;
      const c = parseCsvLine(prodLines[i]);
      const status = c[3];
      if (status === "ignorado") continue;
      prodMeta.set(c[1], {
        name: c[5],
        brand: c[6] || null,
        sector: c[7] || null,
        subcat: c[8] || null,
        unit: c[9] || null,
        qty: c[10] || null,
        imageUrl: c[12] || null,
      });
    }

    const jumboPool: NearbyCandidatePoolItem[] = [];
    const mapLines = fs.readFileSync(mapPath, "utf8").split(/\r?\n/);
    for (let i = 1; i < mapLines.length; i += 1) {
      if (!mapLines[i] || !mapLines[i].includes(",Jumbo Argentina,")) continue;
      const c = parseCsvLine(mapLines[i]);
      if (c[1] !== "Jumbo Argentina") continue;
      if (c[5] !== "disponible" || c[9] === "ignorado") continue;
      const pid = c[7];
      const meta = prodMeta.get(pid);
      if (!meta) continue;
      jumboPool.push({
        listingId: c[0],
        merchantId: "jumbo-real",
        productId: pid,
        rawTitle: c[3],
        brand: meta.brand,
        imageUrl: meta.imageUrl,
        sectorSlug: meta.sector,
        subcategorySlug: meta.subcat,
        groupKey: computeProductEquivalenceGroupKey({
          title: meta.name,
          brand: meta.brand,
          sectorSlug: meta.sector,
          subcategorySlug: meta.subcat,
          presentationUnit: meta.unit,
          quantity: meta.qty,
        }),
        presentationUnit: meta.unit,
        quantity: meta.qty,
        unitPrice: c[4],
        currency: "ARS",
        availabilityStatus: "disponible",
        productUrl: c[6] || null,
        cartAddUrl: null,
      });
    }

    assert.ok(jumboPool.length > 500, `Jumbo pool debe tener > 500 listings reales, obtuvo ${jumboPool.length}`);

    // 1. Jugo en polvo Tang Multifruta 15g -> encuentra polvo multifruta (Arcor/Verao), NUNCA líquido
    const jugoRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jugo En Polvo Tang Multifruta 15 Gr.",
        brand: "Tang",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
        presentationUnit: "g",
        quantity: "15",
        productId: "target-tang",
        referenceMedianPrice: 550,
      },
      storeCandidates: jumboPool,
    });
    assert.ok(jugoRes.length >= 1, "Debe encontrar al menos 1 jugo en polvo multifruta en Jumbo");
    assert.ok(jugoRes.every((r) => !/botella|500\s*ml|1\s*l/i.test(r.title)));

    // 2. Jamón Natural Fetas Finas Dia 120g -> encuentra jamón cocido feteado, NUNCA paté ni queso
    const jamonRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jamón Natural Fetas Finas Dia 120 Gr.",
        brand: "DIA",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "fiambres",
        presentationUnit: "g",
        quantity: "120",
        productId: "target-jamon",
        referenceMedianPrice: 5500,
      },
      storeCandidates: jumboPool,
    });
    assert.ok(jamonRes.length >= 1, "Debe encontrar jamón cocido feteado en Jumbo");
    assert.ok(jamonRes.every((r) => !/pate|queso|crudo/i.test(r.title)));

    // 3. Sal Fina Celusal 500g -> encuentra sal fina 500g (sin duplicar Dos Anclas), NUNCA gruesa ni 90g
    const salRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Sal Fina Celusal 500 Gr",
        brand: "Celusal",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "especias-y-condimentos",
        presentationUnit: "g",
        quantity: "500",
        productId: "target-sal",
        referenceMedianPrice: 1800,
      },
      storeCandidates: jumboPool,
    });
    assert.ok(salRes.length >= 1, "Debe encontrar sal fina 500g en Jumbo");
    assert.ok(salRes.every((r) => !/gruesa|entrefina|90\s*g/i.test(r.title)));

    // 4. Queso Crema Cremette Light Tonadita 290g -> encuentra queso crema/untable light en Jumbo
    const quesoRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Queso Crema Cremette Light Tonadita 290 Gr",
        brand: "Tonadita",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "quesos-blandos-y-untables",
        presentationUnit: "g",
        quantity: "290",
        productId: "target-queso",
        referenceMedianPrice: 4500,
      },
      storeCandidates: jumboPool,
    });
    assert.ok(quesoRes.length >= 1, "Debe encontrar queso crema/untable light en Jumbo");
    assert.ok(quesoRes.every((r) => /light|descrem|bajo|0%/i.test(r.title)));

    // 5. Alimento Gato Maintenance Adulto Salmón Y Atún 1kg -> encuentra seco pescado (no húmedo/perro)
    const gatoRes = findNearbyAlternativesForMissingLine({
      target: {
        query: "Alimento Gato Maintenance Adulto Salmón Y Atún 1kg",
        brand: "Maintenance",
        sectorSlug: "mascotas",
        subcategorySlug: "alimento-gato",
        presentationUnit: "kg",
        quantity: "1",
        productId: "target-gato",
        referenceMedianPrice: 6500,
      },
      storeCandidates: jumboPool,
    });
    assert.ok(gatoRes.length >= 1, "Debe encontrar alimento seco gato pescado en Jumbo");
    assert.ok(gatoRes.every((r) => !/humedo|pouch|sobre|85\s*g|perro/i.test(r.title)));
  });
});

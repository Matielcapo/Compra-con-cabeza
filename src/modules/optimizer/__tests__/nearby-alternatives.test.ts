import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  clearEquivalenceRamCache,
  findNearbyAlternativesForMissingLine,
  prefilterNearbyAlternativesStage1,
  resolveHybridNearbyAlternatives,
  type NearbyCandidatePoolItem,
} from "../nearby-alternatives";

function makeCand(overrides: Partial<NearbyCandidatePoolItem>): NearbyCandidatePoolItem {
  return {
    listingId: overrides.listingId ?? "l-1",
    merchantId: overrides.merchantId ?? "m-1",
    productId: overrides.productId ?? "p-cand-1",
    rawTitle: overrides.rawTitle ?? "Producto genérico 100 g",
    brand: overrides.brand ?? "Marca B",
    sectorSlug: overrides.sectorSlug ?? "quesos-y-fiambres",
    subcategorySlug: overrides.subcategorySlug ?? "fiambres",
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

describe("Nearby Alternatives Híbrido (Etapa 1 + Groq Judge + Fallback + Badges)", () => {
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
          unitPrice: "5590.00", // menor $/kg que Cagnoli (43000 vs 45000)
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
    // Ordenado por menor $/kg: Bocatti 130g ($43.000/kg) antes que Cagnoli 120g ($45.000/kg)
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

  it("6) Etapa 2 Groq mockeado: filtra con juez semántico, cachea en RAM en la 2da llamada y hace fallback limpio ante HTTP 429", async () => {
    clearEquivalenceRamCache();

    const target = {
      query: "Jugo en Polvo Tang Multifruta 15 g",
      brand: "Tang",
      sectorSlug: "bebidas-sin-alcohol",
      subcategorySlug: "jugos-y-polvo",
      presentationUnit: "g",
      quantity: "15",
      productId: "11111111-1111-4111-8111-111111111111",
      referenceMedianPrice: 550,
    };
    const pool: NearbyCandidatePoolItem[] = [
      makeCand({
        listingId: "l-arcor",
        productId: "22222222-2222-4222-8222-222222222222",
        rawTitle: "Jugo en Polvo Arcor Multifruta 15 g",
        brand: "Arcor",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
        presentationUnit: "g",
        quantity: "15",
        unitPrice: "480.00",
      }),
      makeCand({
        listingId: "l-naranja",
        productId: "33333333-3333-4333-8333-333333333333",
        rawTitle: "Jugo en Polvo Verao Naranja 15 g",
        brand: "Verao",
        sectorSlug: "bebidas-sin-alcohol",
        subcategorySlug: "jugos-y-polvo",
        presentationUnit: "g",
        quantity: "15",
        unitPrice: "450.00",
      }),
    ];

    const stage1 = prefilterNearbyAlternativesStage1({ target, storeCandidates: pool });
    assert.equal(stage1.length, 2);

    let fetchCalls = 0;
    const mockFetchOk: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  decisions: [
                    {
                      line_id: "line-1",
                      equivalent_ids: ["22222222-2222-4222-8222-222222222222"],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // Llamada 1: invoca Groq y aprueba solo Arcor Multifruta
    const first = await resolveHybridNearbyAlternatives(
      [{ lineId: "line-1", target, shortlisted: stage1 }],
      { apiKey: "test-key", fetchImpl: mockFetchOk }
    );
    assert.equal(first.usedGroq, true);
    assert.equal(fetchCalls, 1);
    assert.equal(first.suggestionsByLineId.get("line-1")?.length, 1);
    assert.equal(
      first.suggestionsByLineId.get("line-1")?.[0].productId,
      "22222222-2222-4222-8222-222222222222"
    );

    // Llamada 2: 100% cache hit en RAM (0 llamadas a Groq)
    const second = await resolveHybridNearbyAlternatives(
      [{ lineId: "line-1", target, shortlisted: stage1 }],
      { apiKey: "test-key", fetchImpl: mockFetchOk }
    );
    assert.equal(second.usedGroq, false);
    assert.equal(second.cacheHits, 2);
    assert.equal(fetchCalls, 1);
    assert.equal(second.suggestionsByLineId.get("line-1")?.length, 1);

    // Llamada 3 sin caché ante HTTP 429: hace fallback limpio a Etapa 1 + sabor
    clearEquivalenceRamCache();
    const mockFetch429: typeof fetch = async () =>
      new Response("rate limit", { status: 429 });
    const fallbackRes = await resolveHybridNearbyAlternatives(
      [{ lineId: "line-1", target, shortlisted: stage1 }],
      { apiKey: "test-key", fetchImpl: mockFetch429 }
    );
    assert.equal(fallbackRes.usedGroq, false);
    assert.equal(fallbackRes.groqFallbackReason, "groq_http_429");
    assert.equal(fallbackRes.suggestionsByLineId.get("line-1")?.length, 1);
    assert.equal(
      fallbackRes.suggestionsByLineId.get("line-1")?.[0].listingId,
      "l-arcor"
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
});

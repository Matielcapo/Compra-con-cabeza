import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  findNearbyAlternativesForMissingLine,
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
  };
}

describe("Nearby Alternatives en POST /api/optimize", () => {
  it("sugiere Guachines Entrerianos Jamón Natural 120g como equivalente (Otra marca · mismo tamaño) para Jamón Natural Dia 120 g", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Jamón Natural Fetas Finas Dia 120 Gr.",
        brand: "DIA",
        sectorSlug: "quesos-y-fiambres",
        subcategorySlug: "fiambres",
        presentationUnit: "g",
        quantity: "120",
        productId: "p-dia-jamon",
      },
      storeCandidates: [
        makeCand({
          listingId: "l-guachines",
          productId: "p-guachines",
          rawTitle: "Guachines Entrerianos Jamón Natural 120g",
          brand: "Guachines Entrerianos",
          presentationUnit: "g",
          quantity: "120",
          unitPrice: "5200.00",
        }),
        makeCand({
          listingId: "l-salame",
          productId: "p-salame",
          rawTitle: "Salame Picado Fino Paladini 120g",
          brand: "Paladini",
          presentationUnit: "g",
          quantity: "120",
          unitPrice: "4800.00",
        }),
      ],
    });

    assert.ok(res.length >= 1);
    assert.equal(res[0].listingId, "l-guachines");
    assert.equal(res[0].kind, "equivalente");
    assert.equal(res[0].differenceLabel, "Otra marca · mismo tamaño");
    assert.equal(res[0].comparableUnitPrice?.baseUnit, "kg");
  });

  it("NO cruza Cachorro <-> Adulto ni perro <-> gato ni ignora sin sal", () => {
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

  it("etiqueta diferencia de tamaño (3 kg vs. 1 kg) como alternativa_tamano e incluye $/kg comparable", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Alimento Gato Maintenance Adulto Salmón Y Atún 1kg",
        brand: "Maintenance",
        sectorSlug: "mascotas",
        subcategorySlug: "alimento-gato",
        presentationUnit: "kg",
        quantity: "1",
        productId: "p-maint-1kg",
      },
      storeCandidates: [
        makeCand({
          listingId: "l-gati-3kg",
          productId: "p-gati-3kg",
          rawTitle: "Alimento para Gatos Sabor Pescado y Salmón Adultos 3 Kg Gati",
          brand: "Gati",
          sectorSlug: "mascotas",
          subcategorySlug: "alimento-gato",
          presentationUnit: "kg",
          quantity: "3",
          unitPrice: "13500.00",
        }),
      ],
    });

    assert.equal(res.length, 1);
    assert.equal(res[0].kind, "alternativa_tamano");
    assert.equal(res[0].differenceLabel, "Otro tamaño (3 kg vs. 1 kg)");
    assert.equal(res[0].comparableUnitPrice?.baseUnit, "kg");
    assert.equal(res[0].comparableUnitPrice?.price, 4500);
  });
});

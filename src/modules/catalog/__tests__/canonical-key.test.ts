import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeStrictCanonicalProductKey,
  normalizeBrandAlias,
} from "@/modules/catalog/canonical-key";
import { findNearbyAlternativesForMissingLine } from "@/modules/optimizer/nearby-alternatives";

describe("canonical-key, brand aliases y exclusión de sales saborizadas", () => {
  it("unifica alias evidentes de marca (D.anclas -> Dos Anclas, L.PAULINA -> La Paulina)", () => {
    assert.equal(normalizeBrandAlias("D.anclas"), "Dos Anclas");
    assert.equal(normalizeBrandAlias("D.ANCLAS"), "Dos Anclas");
    assert.equal(normalizeBrandAlias("D. ANCLAS"), "Dos Anclas");
    assert.equal(normalizeBrandAlias("L.PAULINA"), "La Paulina");
    assert.equal(normalizeBrandAlias("LA SERENISIMA"), "La Serenísima");
  });

  it("genera la MISMA clave canónica para duplicados idénticos como Sal Fina Celusal 500 Gr y Sal Fina Dos Anclas 500 Gr", () => {
    const cel1 = computeStrictCanonicalProductKey({
      title: "Sal Fina Celusal 500 Gr",
      brand: "Celusal",
    });
    const cel2 = computeStrictCanonicalProductKey({
      title: "Sal Fina en Paquete Celusal 500 Gr",
      brand: null,
    });
    const cel3 = computeStrictCanonicalProductKey({
      title: "Sal fina Celusal caja 500 g",
      brand: "CELUSAL",
    });
    assert.ok(cel1);
    assert.equal(cel1, cel2);
    assert.equal(cel1, cel3);

    const da1 = computeStrictCanonicalProductKey({
      title: "Sal Fina Dos Anclas 500 Gr",
      brand: "D.anclas",
    });
    const da2 = computeStrictCanonicalProductKey({
      title: "Sal Fina Dos Anclas Paquete 500 g",
      brand: "Dos Anclas",
    });
    assert.ok(da1);
    assert.equal(da1, da2);
  });

  it("SEPARA variantes reales: Salero vs Paquete, Pack x2, Bajo Sodio, FPS 30 vs 40, Talle L vs M, 15 vs 18 años", () => {
    const celPkg = computeStrictCanonicalProductKey({
      title: "Sal Fina Celusal 500 Gr",
      brand: "Celusal",
    });
    const celSalero = computeStrictCanonicalProductKey({
      title: "Sal Celusal Fina Salero 500 gr",
      brand: "Celusal",
    });
    const celPack2 = computeStrictCanonicalProductKey({
      title: "Sal Fina Celusal 500 Gr x2",
      brand: "Celusal",
    });
    const celBajoSodio = computeStrictCanonicalProductKey({
      title: "Sal Fina Celusal Bajo Sodio 500 Gr",
      brand: "Celusal",
    });
    assert.notEqual(celPkg, celSalero);
    assert.notEqual(celPkg, celPack2);
    assert.notEqual(celPkg, celBajoSodio);

    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Protector Solar Dermaglós Fps 30 Emulsión 200ml" }),
      computeStrictCanonicalProductKey({ title: "Protector Solar Dermaglós Fps 40 Emulsión 200ml" })
    );
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Pañal Tena Slip L X 9 U" }),
      computeStrictCanonicalProductKey({ title: "Pañal Tena Slip M X 9 U" })
    );
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Whisky importado 15 años Singleton botella 700 ml" }),
      computeStrictCanonicalProductKey({ title: "Whisky importado 18 años Singleton botella 700 ml" })
    );
  });

  it("excluye Sal Con Pimienta Limon X 330 Gr Gavar como alternativa de Sal Fina Celusal 500 Gr y normaliza marca D.anclas", () => {
    const res = findNearbyAlternativesForMissingLine({
      target: {
        query: "Sal Fina Celusal 500 Gr",
        brand: "Celusal",
        sectorSlug: "aceites-y-condimentos",
        subcategorySlug: "especias-y-condimentos",
        presentationUnit: "g",
        quantity: "500",
        productId: "p-celusal-500",
        referenceMedianPrice: 1800,
      },
      storeCandidates: [
        {
          listingId: "l-dos-anclas",
          merchantId: "m-1",
          productId: "p-da-500",
          rawTitle: "Sal Fina Dos Anclas 500 Gr",
          brand: "D.anclas",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "500",
          unitPrice: "1700.00",
          currency: "ARS",
          availabilityStatus: "disponible",
          productUrl: "https://www.jumbo.com.ar/sal-dos-anclas/p",
          cartAddUrl: null,
        },
        {
          listingId: "l-gavar-pimienta-limon",
          merchantId: "m-1",
          productId: "p-gavar-330",
          rawTitle: "Sal Con Pimienta Limon X 330 Gr Gavar",
          brand: "Gavar",
          sectorSlug: "aceites-y-condimentos",
          subcategorySlug: "especias-y-condimentos",
          presentationUnit: "g",
          quantity: "330",
          unitPrice: "3100.00",
          currency: "ARS",
          availabilityStatus: "disponible",
          productUrl: "https://www.jumbo.com.ar/sal-gavar/p",
          cartAddUrl: null,
        },
      ],
    });

    assert.equal(res.length, 1);
    assert.equal(res[0].listingId, "l-dos-anclas");
    assert.equal(res[0].brand, "Dos Anclas");
  });
});

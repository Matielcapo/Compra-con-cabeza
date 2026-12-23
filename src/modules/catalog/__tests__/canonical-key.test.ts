import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeStrictCanonicalProductKey,
  normalizeBrandAlias,
} from "@/modules/catalog/canonical-key";
import { classifyProductSectorAndSubcategory } from "@/modules/catalog/sectors";
import { partitionSourcesByConnector } from "@/modules/ingestion/daily-sync";
import {
  discoverVtexExpansionNodes,
  normalizeVtexExternalId,
} from "@/modules/ingestion/vtex-expansion";
import {
  computeProductEquivalenceGroupKey,
  findNearbyAlternativesForMissingLine,
} from "@/modules/optimizer/nearby-alternatives";

describe("canonical-key (Paso 2), brand aliases y exclusión de sales saborizadas", () => {
  it("unifica alias evidentes de marca y descarta marcas genéricas", () => {
    assert.equal(normalizeBrandAlias("D.anclas"), "Dos Anclas");
    assert.equal(normalizeBrandAlias("D.ANCLAS"), "Dos Anclas");
    assert.equal(normalizeBrandAlias("L.PAULINA"), "La Paulina");
    assert.equal(normalizeBrandAlias("L.SERENIS."), "La Serenísima");
    assert.equal(normalizeBrandAlias("STA.JULIA"), "Santa Julia");
    assert.equal(normalizeBrandAlias("MR.MUSCULO"), "Mr. Músculo");
    assert.equal(normalizeBrandAlias("SEVEN.UP"), "7Up");
    assert.equal(normalizeBrandAlias("SIN MARCA"), null);
    assert.equal(normalizeBrandAlias("SIN MARCA."), null);
    assert.equal(normalizeBrandAlias("Generica"), null);
    assert.equal(normalizeBrandAlias("LAS 3NIÑAS"), "Las Tres Niñas");
    assert.equal(normalizeBrandAlias("HERSHEY"), "Hershey's");
    assert.equal(normalizeBrandAlias("HERSHEYS"), "Hershey's");
    assert.equal(normalizeBrandAlias("ESCORIHUELA GASCON"), "Familia Gascón");
    assert.equal(normalizeBrandAlias("FAMILIA GASCON"), "Familia Gascón");
    assert.equal(normalizeBrandAlias("ILKO DESING"), "Ilko Design");
  });

  it("clasifica accesorios no comestibles de mascotas fuera de alimento y sin group_key de balanceado", () => {
    const puerta = classifyProductSectorAndSubcategory({
      title: "Puerta Para Gatos Perros Vaiven 4 Posiciones Cumo",
    });
    assert.deepEqual(puerta, { sector: "mascotas", subcategory: "accesorios-mascotas" });

    const corralito = classifyProductSectorAndSubcategory({
      title: "Corralito Octogonal Plegable Para Mascotas Perros Gatos Cumo",
    });
    assert.deepEqual(corralito, { sector: "mascotas", subcategory: "accesorios-mascotas" });

    const gkPuerta = computeProductEquivalenceGroupKey({
      title: "Puerta Para Gatos Perros Vaiven 4 Posiciones Cumo",
      sectorSlug: "mascotas",
      subcategorySlug: "alimento-gato",
    });
    assert.ok(!gkPuerta?.startsWith("gato-seco|") && !gkPuerta?.startsWith("perro-seco|"));

    const gkCorralito = computeProductEquivalenceGroupKey({
      title: "Corralito Octogonal Plegable Para Mascotas Cumo",
      sectorSlug: "mascotas",
      subcategorySlug: "alimento-perro",
    });
    assert.ok(!gkCorralito?.startsWith("gato-seco|") && !gkCorralito?.startsWith("perro-seco|"));
  });

  it("normaliza external_id VTEX sin ceros a la izquierda y clasifica MOLDE GELATINA/FLAN y Flan Morixe 40g", () => {
    assert.equal(normalizeVtexExternalId("00276964"), "276964");
    assert.equal(normalizeVtexExternalId("276964"), "276964");
    assert.equal(normalizeVtexExternalId("0"), "0");

    const molde = classifyProductSectorAndSubcategory({
      title: "MOLDE GELATINA/FLAN",
      brand: "DESESPLAST",
    });
    assert.equal(molde.sector, "bazar-y-hogar");
    const gkMolde = computeProductEquivalenceGroupKey({
      title: "MOLDE GELATINA/FLAN",
      sectorSlug: "harinas-y-reposteria",
      subcategorySlug: "reposteria-y-coberturas",
    });
    assert.ok(!gkMolde?.startsWith("flan-polvo|"));

    const morixe = classifyProductSectorAndSubcategory({
      title: "Flan de vainilla Morixe Mágica en caja 40 grs",
      brand: "Morixe",
    });
    assert.deepEqual(morixe, {
      sector: "harinas-y-reposteria",
      subcategory: "reposteria-y-coberturas",
    });
    assert.equal(
      computeProductEquivalenceGroupKey({
        title: "Flan de vainilla Morixe Mágica en caja 40 grs",
        brand: "Morixe",
        sectorSlug: morixe.sector,
        subcategorySlug: morixe.subcategory,
      }),
      "flan-polvo|vainilla"
    );

    const royalLight = classifyProductSectorAndSubcategory({
      title: "FLAN LIGHT ROYAL VAIN PQX16G",
      brand: "Royal",
    });
    assert.deepEqual(royalLight, {
      sector: "harinas-y-reposteria",
      subcategory: "reposteria-y-coberturas",
    });

    const paletaVacuna = classifyProductSectorAndSubcategory({
      title: "Paleta Vacuna x kg",
    });
    assert.equal(paletaVacuna.sector, "carniceria-y-polleria");

    const jugueteHueso = classifyProductSectorAndSubcategory({
      title: "Juguete Hueso de Goma Perro",
    });
    assert.deepEqual(jugueteHueso, {
      sector: "mascotas",
      subcategory: "accesorios-mascotas",
    });
  });

  it("discoverVtexExpansionNodes no encola nodos padre cuando un descendiente de profundidad >= 3 fue agregado", () => {
    const tree = [
      {
        id: 1,
        name: "Almacén",
        children: [
          {
            id: 25,
            name: "Para Preparar",
            children: [
              { id: 183, name: "Flanes", children: [] },
              { id: 184, name: "Gelatinas", children: [] },
            ],
          },
        ],
      },
    ];
    const discovered = discoverVtexExpansionNodes(tree, "all");
    const ids = discovered.map((n) => n.id);
    assert.ok(ids.includes(183));
    assert.ok(ids.includes(184));
    assert.ok(!ids.includes(25), "No debe encolar nodo intermedio 25");
    assert.ok(!ids.includes(1), "No debe encolar nodo raíz 1 (Almacén)");
  });

  it("partitionSourcesByConnector omite conectores no registrados (master-csv-restore) y sepa-zip", () => {
    const { runnable, skipped } = partitionSourcesByConnector(
      [
        { id: "1", connectorKey: "master-csv-restore" },
        { id: "2", connectorKey: "vtex-catalog-api" },
        { id: "3", connectorKey: "sepa-zip" },
      ],
      (k) => k === "vtex-catalog-api"
    );
    assert.deepEqual(
      runnable.map((s) => s.id),
      ["2"]
    );
    assert.deepEqual(
      skipped.map((s) => s.id),
      ["1"]
    );
  });

  it("normaliza orden de palabras, unidades equivalentes (1,5 l = 1500 ml, 0,5 kg = 500 g) y marca repetida/faltante", () => {
    const knownBrandMap = new Map<string, string>([
      ["celusal", "Celusal"],
      ["dos anclas", "Dos Anclas"],
      ["coca cola", "Coca-Cola"],
    ]);

    // Orden de palabras + marca repetida/faltante + 0,5 kg vs 500 g
    const cel1 = computeStrictCanonicalProductKey({
      title: "Sal Fina Celusal 500 g",
      brand: "Celusal",
      knownBrandMap,
    });
    const cel2 = computeStrictCanonicalProductKey({
      title: "Celusal Sal Fina 0,5 kg",
      brand: "SIN MARCA",
      knownBrandMap,
    });
    const cel3 = computeStrictCanonicalProductKey({
      title: "Sal Fina en Paquete Celusal x 500 gr Contenido Neto",
      brand: null,
      knownBrandMap,
    });
    assert.ok(cel1);
    assert.equal(cel1, cel2);
    assert.equal(cel1, cel3);

    // 1,5 l = 1.5 lt = 1500 ml = 1500 cc
    const drink1 = computeStrictCanonicalProductKey({
      title: "Gaseosa Coca Cola Original 1,5 l",
      brand: "Coca-Cola",
    });
    const drink2 = computeStrictCanonicalProductKey({
      title: "Gaseosa Coca Cola Original Botella PET 1500 ml",
      brand: "Coca-Cola",
    });
    const drink3 = computeStrictCanonicalProductKey({
      title: "Gaseosa Original Coca Cola 1500 cc",
      brand: "Coca-Cola",
    });
    assert.ok(drink1);
    assert.equal(drink1, drink2);
    assert.equal(drink1, drink3);

    // Alias D.anclas == Dos Anclas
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

  it("bloquea falsos positivos: recarga/doypack vs frasco, x2 vs x1, 2u vs 4u, light vs común, 250 g vs 500 g y variantes", () => {
    // recarga / doypack vs frasco
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Café Instantáneo Nescafé Dolca Doypack 170 g", brand: "Nescafé" }),
      computeStrictCanonicalProductKey({ title: "Café Instantáneo Nescafé Dolca Frasco 170 g", brand: "Nescafé" })
    );
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Jabón Líquido Dove Recarga 250 ml", brand: "Dove" }),
      computeStrictCanonicalProductKey({ title: "Jabón Líquido Dove Dispenser 250 ml", brand: "Dove" })
    );

    // x2 vs x1 y 2u vs 4u
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Sal Fina Celusal 500 Gr", brand: "Celusal" }),
      computeStrictCanonicalProductKey({ title: "Sal Fina Celusal 500 Gr x2", brand: "Celusal" })
    );
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Postre Danette Dulce De Leche 2u 95g", brand: "Danette" }),
      computeStrictCanonicalProductKey({ title: "Postre Danette Dulce De Leche 4u 95g", brand: "Danette" })
    );

    // light vs común y 250 g vs 500 g
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Queso Crema Casancrem 290 g", brand: "Casancrem" }),
      computeStrictCanonicalProductKey({ title: "Queso Crema Casancrem Light 290 g", brand: "Casancrem" })
    );
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Sal Fina Celusal 250 Gr", brand: "Celusal" }),
      computeStrictCanonicalProductKey({ title: "Sal Fina Celusal 500 Gr", brand: "Celusal" })
    );

    // Salero vs Paquete y FPS 30 vs 40
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Sal Fina Celusal 500 Gr", brand: "Celusal" }),
      computeStrictCanonicalProductKey({ title: "Sal Celusal Fina Salero 500 gr", brand: "Celusal" })
    );
    assert.notEqual(
      computeStrictCanonicalProductKey({ title: "Protector Solar Dermaglós Fps 30 Emulsión 200ml" }),
      computeStrictCanonicalProductKey({ title: "Protector Solar Dermaglós Fps 40 Emulsión 200ml" })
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

import "dotenv/config";

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

import {
  checkPostgresAndPostGis,
  closePool,
  connectors,
  listings,
  merchantBranches,
  merchants,
  postgisSql,
  priceHistory,
  products,
  queryRaw,
  schema,
  shippingOptions,
  sources,
  volumePriceTiers,
  withTransaction,
} from "@/modules/db";
import { markStaleListings, recordPriceHistoryEntry } from "@/modules/pricing-history";
import { searchListings } from "@/modules/search-lists";

import { optimizeShoppingList } from "./index";

async function runPhase5Verification(): Promise<void> {
  console.log(
    "[phase5:verify] Iniciando QA integral, obsolescencia y análisis EXPLAIN de Fase 5..."
  );

  const health = await checkPostgresAndPostGis();
  console.log(
    `[OK] Base PostgreSQL + PostGIS operativa (${health.postgisVersion}).`
  );

  await withTransaction(
    async (client) => {
      const txDb = drizzle(client, { schema });

      const [connector] = await txDb
        .insert(connectors)
        .values({
          key: "phase5-qa-connector",
          name: "Conector QA Fase 5",
          version: "1.0.0",
          protocol: "structured_feed",
        })
        .returning();

      const [source] = await txDb
        .insert(sources)
        .values({
          connectorId: connector.id,
          name: "Fuente QA Fase 5",
          sourceType: "qa_tx",
          config: {},
        })
        .returning();

      // -----------------------------------------------------------------------
      // 1. Catálogo heterogéneo real-like (origen='prueba', revertido al final)
      // -----------------------------------------------------------------------
      const [mCadena] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Gran Cadena QA",
          establishmentType: "supermercado",
          classificationStatus: "clasificado",
          classificationConfidence: "0.9500",
          rawData: { qa: "cadena" },
        })
        .returning();

      const [mMayorista] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Mayorista Volumen QA",
          establishmentType: "mayorista",
          classificationStatus: "clasificado",
          classificationConfidence: "0.9300",
          rawData: { qa: "mayorista" },
        })
        .returning();

      const [mAlmacen] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Comercio Vecinal Sin Clasificar QA",
          establishmentType: null,
          classificationStatus: "pendiente_clasificacion",
          classificationConfidence: null,
          rawData: { qa: "almacen_pendiente", preserved: true },
        })
        .returning();

      const [mKiosco] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Kiosco Retiro Local QA",
          establishmentType: "kiosco",
          classificationStatus: "clasificado",
          classificationConfidence: "0.8800",
          rawData: { qa: "kiosco" },
        })
        .returning();

      const [bCadena] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: mCadena.id,
          name: "Sucursal Palermo",
          locality: "Palermo",
          province: "CABA",
          location: postgisSql.makePoint4326(-58.4305, -34.5889) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const [bKiosco] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: mKiosco.id,
          name: "Kiosco Centro",
          locality: "San Nicolás",
          province: "CABA",
          location: postgisSql.makePoint4326(-58.3816, -34.6037) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const now = new Date();
      const fiveDaysAgo = new Date(now.getTime() - 120 * 3600 * 1000);

      // 10 productos para probar frontera exacta 9/10 (90%) y 8/9 (88.89%) + FTS acentos/plurales
      const prodNames = [
        "Azúcar Común Tipo A 1 kg",
        "Leche Entera Larga Vida 1 l",
        "Arroz Largo Fino 1 kg",
        "Aceite de Girasol 900 ml",
        "Fideos Tallarines 500 g",
        "Yerba Mate con Palo 1 kg",
        "Harina de Trigo 000 1 kg",
        "Puré de Tomate 520 g",
        "Café Molido Torrado 500 g",
        "Galletitas de Agua 300 g",
      ];

      const createdProducts = [];
      for (const name of prodNames) {
        const [p] = await txDb
          .insert(products)
          .values({
            name,
            category: "Almacén",
            productType: "Básico",
            presentationUnit: "u",
            quantity: "1",
          })
          .returning();
        createdProducts.push(p);
      }

      // Gran Cadena: 10/10 productos (más caro) + envío estimado fundamentado explícito
      for (let i = 0; i < 10; i += 1) {
        await txDb.insert(listings).values({
          merchantId: mCadena.id,
          merchantBranchId: bCadena.id,
          sourceId: source.id,
          productId: createdProducts[i].id,
          rawTitle: prodNames[i],
          rawData: { idx: i, original: true },
          unitPrice: "2000.00",
          origen: "prueba",
          verificacion: "verificado",
          availabilityStatus: i === 9 ? "desconocido" : "disponible",
          observedAt: now,
        });
      }

      // Mayorista: 9/10 productos (90% exacto, más barato) con escala por volumen en ítem 0 + envío publicado $1500
      for (let i = 0; i < 9; i += 1) {
        const [l] = await txDb
          .insert(listings)
          .values({
            merchantId: mMayorista.id,
            sourceId: source.id,
            productId: createdProducts[i].id,
            rawTitle: prodNames[i],
            rawData: { idx: i, mayorista: true },
            unitPrice: "1500.00",
            origen: "prueba",
            verificacion: i === 0 ? "verificado" : "no_verificado",
            availabilityStatus: "disponible",
            observedAt: i === 0 ? fiveDaysAgo : now,
          })
          .returning();

        if (i === 0) {
          await txDb.insert(volumePriceTiers).values({
            listingId: l.id,
            minQuantity: 5,
            maxQuantity: null,
            unitPrice: "1200.00",
          });
          await recordPriceHistoryEntry(txDb, {
            listingId: l.id,
            productId: createdProducts[0].id,
            sourceId: source.id,
            price: "1500.00",
            origen: "prueba",
            verificacion: "verificado",
            recordedAt: fiveDaysAgo,
          });
        }
      }

      // Almacén pendiente_clasificacion: 8 productos con verificacion='desactualizado'
      for (let i = 0; i < 8; i += 1) {
        await txDb.insert(listings).values({
          merchantId: mAlmacen.id,
          sourceId: source.id,
          productId: createdProducts[i].id,
          rawTitle: prodNames[i],
          rawData: { almacen: true },
          unitPrice: "1600.00",
          origen: "prueba",
          verificacion: "desactualizado",
          availabilityStatus: "desconocido",
          observedAt: fiveDaysAgo,
        });
      }

      // Kiosco con retiro en local
      await txDb.insert(listings).values({
        merchantId: mKiosco.id,
        merchantBranchId: bKiosco.id,
        sourceId: source.id,
        productId: createdProducts[0].id,
        rawTitle: prodNames[0],
        rawData: { kiosco: true },
        unitPrice: "1700.00",
        origen: "prueba",
        verificacion: "verificado",
        availabilityStatus: "disponible",
        observedAt: now,
      });

      await txDb.insert(shippingOptions).values([
        {
          merchantId: mCadena.id,
          modality: "envio",
          costType: "estimacion_fundamentada",
          cost: "1800.00",
          estimationMethod: "tarifa_zonas_caba_qa_v1",
        },
        {
          merchantId: mMayorista.id,
          modality: "envio",
          costType: "tarifa_publicada",
          cost: "1500.00",
        },
        {
          merchantId: mKiosco.id,
          modality: "retiro_en_local",
          costType: "envio_gratis_confirmado",
          cost: "0.00",
        },
      ]);

      // 1a. Frontera exacta 9/10 = 90% -> Mayorista gana en costo (90%), Gran Cadena gana en cobertura (100%)
      const items10 = createdProducts.map((p, idx) => ({
        lineId: `line-${idx}`,
        query: p.name,
        quantity: idx === 0 ? 5 : 1,
        productId: p.id,
      }));
      const opt10 = await optimizeShoppingList(txDb, {
        items: items10,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
        origen: "prueba",
      });
      assert.equal(opt10.bestCostOption?.merchantId, mMayorista.id);
      assert.equal(opt10.bestCostOption?.lineCoveragePct, 90);
      assert.equal(opt10.highestCoverageOption?.merchantId, mCadena.id);
      assert.equal(opt10.highestCoverageOption?.lineCoveragePct, 100);
      assert.equal(opt10.highestCoverageOption?.shipping.isEstimated, true);
      assert.equal(
        opt10.highestCoverageOption?.shipping.estimationMethod,
        "tarifa_zonas_caba_qa_v1"
      );

      // 1b. Frontera exacta 8/9 = 88.89% -> filtrando solo Almacén (8 de 9 líneas) NO alcanza 90% -> blockingDiagnostics
      const items9 = createdProducts.slice(0, 9).map((p, idx) => ({
        lineId: `line9-${idx}`,
        query: p.name,
        quantity: 1,
        productId: p.id,
      }));
      const opt8889 = await optimizeShoppingList(txDb, {
        items: items9,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
        filters: { merchantIds: [mAlmacen.id] },
        origen: "prueba",
      });
      assert.equal(opt8889.bestCostOption, null);
      assert.equal(opt8889.highestCoverageOption?.lineCoveragePct, 88.89);
      assert.equal(opt8889.blockingDiagnostics[0]?.code, "min_coverage_not_met");

      // 1c. presupuesto_objetivo devuelve diferencia exacta
      const optTarget = await optimizeShoppingList(txDb, {
        items: items10,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
        budget: { mode: "presupuesto_objetivo", amountArs: 20_000 },
        origen: "prueba",
      });
      assert.ok(optTarget.bestCostOption);
      assert.equal(
        optTarget.bestCostOption.budgetDifferenceArs,
        Math.round((optTarget.bestCostOption.knownTotalCost - 20_000) * 100) / 100
      );
      console.log(
        "[OK] 1. Frontera exacta 90% vs 88.89%, catálogo heterogéneo y presupuesto_objetivo verificados."
      );

      // -----------------------------------------------------------------------
      // 2. FTS español: acentos, plurales y operadores especiales sin romper consulta
      // -----------------------------------------------------------------------
      const ftsAccent = await searchListings(txDb, {
        q: "azucar comun",
        origen: "prueba",
      });
      assert.ok(ftsAccent.total >= 3, "FTS español debe matchear 'azucar' con 'Azúcar'.");

      const ftsPlural = await searchListings(txDb, {
        q: "leches enteras",
        origen: "prueba",
      });
      assert.ok(ftsPlural.total >= 2, "FTS español debe matchear plural 'leches' con 'Leche'.");

      const ftsSpecialChars = await searchListings(txDb, {
        q: "azucar & | ! : ' \" ()",
        origen: "prueba",
      });
      assert.ok(
        ftsSpecialChars.total >= 1,
        "Operadores y signos especiales en q no deben romper websearch_to_tsquery."
      );
      console.log(
        "[OK] 2. FTS español (acentos azúcar/azucar, plurales leches/leche y caracteres especiales) verificado."
      );

      // -----------------------------------------------------------------------
      // 3. Obsolescencia de precios: markStaleListings (dryRun y ejecución real)
      // -----------------------------------------------------------------------
      const [staleTargetBefore] = await txDb
        .select()
        .from(listings)
        .where(eq(listings.merchantId, mMayorista.id))
        .limit(1);
      const historyBefore = await txDb
        .select()
        .from(priceHistory)
        .where(eq(priceHistory.listingId, staleTargetBefore.id));

      const dryRunRes = await markStaleListings(txDb, {
        thresholdHours: 72,
        origen: "prueba",
        dryRun: true,
        now,
      });
      assert.equal(dryRunRes.dryRun, true);
      assert.equal(dryRunRes.matchedCount, 1);
      assert.equal(dryRunRes.updatedCount, 0);

      const applyRes = await markStaleListings(txDb, {
        thresholdHours: 72,
        origen: "prueba",
        dryRun: false,
        now,
      });
      assert.equal(applyRes.updatedCount, 1);

      const [staleTargetAfter] = await txDb
        .select()
        .from(listings)
        .where(eq(listings.id, applyRes.affectedListingIds[0]))
        .limit(1);
      assert.equal(staleTargetAfter.verificacion, "desactualizado");
      assert.equal(staleTargetAfter.origen, "prueba");
      assert.deepEqual(staleTargetAfter.rawData, staleTargetBefore.rawData);

      const historyAfter = await txDb
        .select()
        .from(priceHistory)
        .where(eq(priceHistory.listingId, staleTargetBefore.id));
      assert.equal(
        historyAfter.length,
        historyBefore.length,
        "markStaleListings no debe inventar filas nuevas en price_history."
      );
      console.log(
        "[OK] 3. markStaleListings verificado (dryRun no muta; apply marca 'desactualizado' preservando origen, raw_data y price_history)."
      );

      // -----------------------------------------------------------------------
      // 4. Rendimiento e índices GIN / GIST (500 listings + 50 branches en transacción ROLLBACK)
      // -----------------------------------------------------------------------
      const bulkBranches = [];
      for (let i = 0; i < 50; i += 1) {
        const lat = -34.55 - (i % 10) * 0.02;
        const lng = -58.35 - Math.floor(i / 10) * 0.03;
        bulkBranches.push({
          merchantId: mCadena.id,
          name: `Sucursal Perf ${i}`,
          locality: "CABA",
          province: "CABA",
          location: postgisSql.makePoint4326(lng, lat) as unknown as {
            x: number;
            y: number;
          },
        });
      }
      await txDb.insert(merchantBranches).values(bulkBranches);

      const bulkListings = [];
      for (let i = 0; i < 500; i += 1) {
        bulkListings.push({
          merchantId: mCadena.id,
          sourceId: source.id,
          rawTitle:
            i % 10 === 0
              ? `Yerba Mate Despalada Perf ${i} 1 kg`
              : `Producto Almacén Genérico Perf ${i} 500 g`,
          rawData: { perf: i },
          unitPrice: (1000 + i).toFixed(2),
          origen: "prueba" as const,
          verificacion: "no_verificado" as const,
          availabilityStatus: "desconocido" as const,
          observedAt: now,
        });
      }
      await txDb.insert(listings).values(bulkListings);
      await queryRaw("ANALYZE listings; ANALYZE merchant_branches;", [], client);

      const t0Fts = performance.now();
      const explainFtsNormal = await queryRaw<{ "QUERY PLAN": string }>(
        `EXPLAIN (ANALYZE, FORMAT TEXT)
         SELECT id, unit_price
         FROM listings
         WHERE origen = 'prueba'
           AND search_vector @@ websearch_to_tsquery('spanish', 'yerba despalada')`,
        [],
        client
      );
      const ftsMs = performance.now() - t0Fts;

      const t0Geo = performance.now();
      const explainGeoNormal = await queryRaw<{ "QUERY PLAN": string }>(
        `EXPLAIN (ANALYZE, FORMAT TEXT)
         SELECT id
         FROM merchant_branches
         WHERE location && ST_Expand(ST_SetSRID(ST_MakePoint(-58.3816, -34.6037), 4326), 0.15)
           AND ST_DWithin(
             location::geography,
             ST_SetSRID(ST_MakePoint(-58.3816, -34.6037), 4326)::geography,
             15000
           )`,
        [],
        client
      );
      const geoMs = performance.now() - t0Geo;

      // Forzar evaluación de índices GIN/GIST (por si el planner elige Seq Scan en 50/500 filas)
      await queryRaw("SET LOCAL enable_seqscan = off;", [], client);
      const explainFtsIdx = await queryRaw<{ "QUERY PLAN": string }>(
        `EXPLAIN (FORMAT TEXT)
         SELECT id
         FROM listings
         WHERE search_vector @@ websearch_to_tsquery('spanish', 'yerba despalada')`,
        [],
        client
      );
      const explainGeoIdx = await queryRaw<{ "QUERY PLAN": string }>(
        `EXPLAIN (FORMAT TEXT)
         SELECT id
         FROM merchant_branches
         WHERE location && ST_Expand(ST_SetSRID(ST_MakePoint(-58.3816, -34.6037), 4326), 0.15)`,
        [],
        client
      );

      const ftsPlanText = explainFtsIdx.rows.map((r) => r["QUERY PLAN"]).join("\n");
      const geoPlanText = explainGeoIdx.rows.map((r) => r["QUERY PLAN"]).join("\n");

      assert.match(
        ftsPlanText,
        /idx_listings_search_vector_gin/,
        "El índice GIN idx_listings_search_vector_gin debe ser utilizable por el planner."
      );
      assert.match(
        geoPlanText,
        /idx_merchant_branches_location_gist/,
        "El índice GIST idx_merchant_branches_location_gist debe ser utilizable por el planner."
      );

      console.log(
        `[OK] 4. EXPLAIN sobre 500 listings + 50 sucursales verificado (FTS: ${ftsMs.toFixed(1)} ms, PostGIS: ${geoMs.toFixed(1)} ms).`
      );
      console.log("--- EXPLAIN FTS (plan normal) ---");
      console.log(explainFtsNormal.rows.map((r) => r["QUERY PLAN"]).join("\n"));
      console.log("--- EXPLAIN FTS (enable_seqscan=off -> GIN) ---");
      console.log(ftsPlanText);
      console.log("--- EXPLAIN PostGIS (plan normal) ---");
      console.log(explainGeoNormal.rows.map((r) => r["QUERY PLAN"]).join("\n"));
      console.log("--- EXPLAIN PostGIS (enable_seqscan=off -> GIST) ---");
      console.log(geoPlanText);
    },
    { rollbackOnSuccess: true }
  );

  console.log(
    "[phase5:verify] Todas las verificaciones de QA, obsolescencia y rendimiento pasaron (transacción revertida sin datos residuales)."
  );
}

runPhase5Verification()
  .catch((error: unknown) => {
    console.error("[phase5:verify] Falló la verificación de Fase 5:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

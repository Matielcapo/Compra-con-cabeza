import "dotenv/config";

import assert from "node:assert/strict";
import { drizzle } from "drizzle-orm/node-postgres";

import {
  checkPostgresAndPostGis,
  closePool,
  connectors,
  listings,
  merchantBranches,
  merchants,
  postgisSql,
  products,
  schema,
  shippingOptions,
  sources,
  volumePriceTiers,
  withTransaction,
} from "@/modules/db";
import {
  getPriceHistoryByListing,
  recordPriceHistoryEntry,
} from "@/modules/pricing-history";

import {
  getSearchFacets,
  getSearchSuggestions,
  PENDING_CLASSIFICATION_FILTER_VALUE,
  searchListings,
} from "./index";

async function runPhase3Verification(): Promise<void> {
  console.log("[phase3:verify] Iniciando verificación end-to-end de Fase 3...");

  const health = await checkPostgresAndPostGis();
  console.log(
    `[OK] Base PostgreSQL + PostGIS operativa (${health.postgisVersion}).`
  );

  // Toda la verificación corre en transacción revertida (ROLLBACK) sin dejar datos residuales
  await withTransaction(
    async (client) => {
      const txDb = drizzle(client, { schema });

      const [connector] = await txDb
        .insert(connectors)
        .values({
          key: "phase3-verify-connector",
          name: "Conector Verificación Fase 3",
          version: "1.0.0",
          protocol: "structured_feed",
        })
        .returning();

      const [source] = await txDb
        .insert(sources)
        .values({
          connectorId: connector.id,
          name: "Fuente Verificación Fase 3",
          sourceType: "verify_tx",
          config: {},
        })
        .returning();

      // 3 comercios:
      // A: Supermercado clasificado en CABA Centro (Obelisco)
      // B: Comercio en `pendiente_clasificacion` en Caballito (~5.3 km del Obelisco)
      // C: Mayorista clasificado en La Plata (~53 km del Obelisco, fuera de radio 15 km)
      const [merchantCaba] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Supermercado Centro Verif",
          establishmentType: "supermercado",
          classificationStatus: "clasificado",
          classificationConfidence: "0.9000",
          rawData: { verify: true },
        })
        .returning();

      const [merchantPending] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Comercial Sin Rubro Verif",
          establishmentType: null,
          classificationStatus: "pendiente_clasificacion",
          classificationConfidence: null,
          rawData: { verify: true },
        })
        .returning();

      const [merchantFar] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Mayorista Lejano La Plata Verif",
          establishmentType: "mayorista",
          classificationStatus: "clasificado",
          classificationConfidence: "0.9200",
          rawData: { verify: true },
        })
        .returning();

      const [branchCaba] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: merchantCaba.id,
          name: "Sucursal San Nicolás",
          locality: "San Nicolás",
          province: "CABA",
          location: postgisSql.makePoint4326(-58.3816, -34.6037) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const [branchPending] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: merchantPending.id,
          name: "Sucursal Caballito",
          locality: "Caballito",
          province: "CABA",
          location: postgisSql.makePoint4326(-58.4362, -34.6186) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const [branchFar] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: merchantFar.id,
          name: "Depósito La Plata",
          locality: "La Plata",
          province: "Buenos Aires",
          location: postgisSql.makePoint4326(-57.9545, -34.9214) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const [prodYerba] = await txDb
        .insert(products)
        .values({
          name: "Yerba Mate con Palo",
          category: "Infusiones",
          productType: "Yerba Mate",
          brand: "Andina",
          presentationUnit: "kg",
          quantity: "1",
        })
        .returning();

      const now = new Date();
      const twoHoursAgo = new Date(now.getTime() - 2 * 3600 * 1000);

      // Listing 1 (real, verificado, CABA, envío pago $2000 + retiro en local, 1 kg = $3800/kg)
      const [listingCaba] = await txDb
        .insert(listings)
        .values({
          merchantId: merchantCaba.id,
          merchantBranchId: branchCaba.id,
          sourceId: source.id,
          productId: prodYerba.id,
          rawTitle: "Yerba Mate con Palo Andina 1 kg",
          rawData: { brand: "Andina" },
          unitPrice: "3800.00",
          currency: "ARS",
          origen: "real",
          verificacion: "verificado",
          observedAt: now,
        })
        .returning();

      // Listing 2 (real, no_verificado, pendiente_clasificacion, Caballito, 500 g = $4200/kg, envío gratis confirmado)
      const [listingPending] = await txDb
        .insert(listings)
        .values({
          merchantId: merchantPending.id,
          merchantBranchId: branchPending.id,
          sourceId: source.id,
          productId: null,
          rawTitle: "Yerba Mate con Palo Serrana 500 gr",
          rawData: { brand: "Serrana" },
          unitPrice: "2100.00",
          currency: "ARS",
          origen: "real",
          verificacion: "no_verificado",
          observedAt: twoHoursAgo,
        })
        .returning();

      // Listing 3 (real, desactualizado, La Plata ~53 km, 1 kg = $3400/kg + escalas volumen, envío no_informado)
      const [listingFar] = await txDb
        .insert(listings)
        .values({
          merchantId: merchantFar.id,
          merchantBranchId: branchFar.id,
          sourceId: source.id,
          productId: prodYerba.id,
          rawTitle: "Yerba Mate con Palo Andina 1 kg Mayorista",
          rawData: { brand: "Andina" },
          unitPrice: "3400.00",
          currency: "ARS",
          origen: "real",
          verificacion: "desactualizado",
          observedAt: twoHoursAgo,
        })
        .returning();

      // Listing 4 (prueba — DEBE quedar excluido por defecto en búsquedas comerciales)
      await txDb.insert(listings).values({
        merchantId: merchantCaba.id,
        merchantBranchId: branchCaba.id,
        sourceId: source.id,
        productId: prodYerba.id,
        rawTitle: "Yerba Mate con Palo Andina 1 kg SOLO PRUEBA",
        rawData: { brand: "Andina" },
        unitPrice: "100.00",
        currency: "ARS",
        origen: "prueba",
        verificacion: "verificado",
        observedAt: now,
      });

      await txDb.insert(volumePriceTiers).values({
        listingId: listingFar.id,
        minQuantity: 6,
        maxQuantity: null,
        unitPrice: "3100.00",
      });

      await txDb.insert(shippingOptions).values([
        {
          merchantId: merchantCaba.id,
          listingId: listingCaba.id,
          modality: "envio",
          costType: "tarifa_publicada",
          cost: "2000.00",
        },
        {
          merchantId: merchantCaba.id,
          listingId: listingCaba.id,
          modality: "retiro_en_local",
          costType: "envio_gratis_confirmado",
          cost: "0.00",
        },
        {
          merchantId: merchantPending.id,
          listingId: listingPending.id,
          modality: "envio",
          costType: "envio_gratis_confirmado",
          cost: "0.00",
        },
        {
          merchantId: merchantFar.id,
          listingId: listingFar.id,
          modality: "envio",
          costType: "no_informado",
          cost: null,
        },
      ]);

      await recordPriceHistoryEntry(txDb, {
        listingId: listingCaba.id,
        productId: prodYerba.id,
        sourceId: source.id,
        price: "3800.00",
        origen: "real",
        verificacion: "verificado",
      });
      await recordPriceHistoryEntry(txDb, {
        listingId: listingCaba.id,
        productId: prodYerba.id,
        sourceId: source.id,
        price: "99.00",
        origen: "prueba",
        verificacion: "verificado",
      });

      // 1. Búsqueda FTS en español por defecto: solo origen='real' e incluye pendiente_clasificacion
      const openSearch = await searchListings(txDb, {
        q: "yerba mate",
        sort: "precio_asc",
      });
      assert.equal(openSearch.appliedOrigin, "real");
      assert.equal(
        openSearch.total,
        3,
        "Debe devolver los 3 listings 'real' (incluyendo pendiente_clasificacion) y excluir el de 'prueba'."
      );
      assert.ok(openSearch.items.every((item) => item.origen === "real"));
      assert.ok(
        openSearch.items.some(
          (item) => item.merchant.classificationStatus === "pendiente_clasificacion"
        ),
        "Los comercios en pendiente_clasificacion deben aparecer en la búsqueda abierta."
      );
      console.log(
        "[OK] 1. Búsqueda FTS en español excluye origen='prueba' por defecto e incluye comercios pendiente_clasificacion."
      );

      // 2. Sugerencias livianas (límite estricto <= 8, origen='real')
      const suggestions = await getSearchSuggestions(txDb, {
        q: "yerba",
        limit: 8,
      });
      assert.equal(suggestions.appliedOrigin, "real");
      assert.ok(suggestions.items.length >= 1 && suggestions.items.length <= 8);
      assert.ok(
        suggestions.items.every((s) => !s.text.includes("SOLO PRUEBA")),
        "Las sugerencias por defecto no deben filtrar datos origen='prueba'."
      );
      console.log(
        `[OK] 2. Sugerencias instantáneas livianas (${suggestions.items.length} ítems <= 8, solo origen='real').`
      );

      // 3. Ordenamiento independiente por precio unitario comparable ($/kg):
      //    Far ($3400/kg) < CABA ($3800/kg) < Pending ($4200/kg aunque su precio por paquete sea $2100)
      const byUnitPrice = await searchListings(txDb, {
        q: "yerba mate",
        sort: "precio_unitario_asc",
      });
      assert.equal(byUnitPrice.items[0].id, listingFar.id);
      assert.equal(byUnitPrice.items[1].id, listingCaba.id);
      assert.equal(byUnitPrice.items[2].id, listingPending.id);
      console.log(
        "[OK] 3. Ordenamiento independiente por precio comparable $/kg verificado."
      );

      // 4. Filtros acumulativos AND + filtro explícito de pendiente_clasificacion
      const pendingOnly = await searchListings(txDb, {
        q: "yerba mate",
        establishmentTypes: [PENDING_CLASSIFICATION_FILTER_VALUE],
        soloEnvioGratisConfirmado: true,
      });
      assert.equal(pendingOnly.total, 1);
      assert.equal(pendingOnly.items[0].id, listingPending.id);

      // Excluir envío pago (incluirEnvioPago = false) excluye listingCaba ($2000 envío)
      const noPaidShipping = await searchListings(txDb, {
        q: "yerba mate",
        incluirEnvioPago: false,
      });
      assert.equal(noPaidShipping.total, 2);
      assert.ok(noPaidShipping.items.every((i) => i.id !== listingCaba.id));

      // 5. Diagnóstico explícito de 0 resultados (sin relajar filtros silenciosamente)
      const zeroResults = await searchListings(txDb, {
        q: "yerba mate",
        soloRetiroEnLocal: true,
        soloEnvioGratisConfirmado: true, // CABA tiene retiro pero envío pago; Pending tiene envío gratis pero sin retiro -> 0
      });
      assert.equal(zeroResults.total, 0);
      assert.equal(zeroResults.items.length, 0);
      assert.ok(
        zeroResults.emptyDiagnostics.length >= 2,
        "Debe diagnosticar exactamente los filtros que bloquearon el resultado."
      );
      assert.ok(
        zeroResults.emptyDiagnostics.some(
          (d) =>
            d.filterKey === "soloRetiroEnLocal" &&
            d.matchingWithoutThisFilter === 1
        )
      );
      assert.ok(
        zeroResults.emptyDiagnostics.some(
          (d) =>
            d.filterKey === "soloEnvioGratisConfirmado" &&
            d.matchingWithoutThisFilter === 1
        )
      );
      console.log(
        "[OK] 4. Filtros acumulativos AND y diagnóstico de 0 resultados (sin relajar filtros) verificados."
      );

      // 6. Radio PostGIS 5–50 km sobre sucursales presenciales (Obelisco, 15 km -> CABA + Caballito, excluye La Plata ~53 km)
      const nearby = await searchListings(txDb, {
        q: "yerba mate",
        location: { lat: -34.6037, lng: -58.3816, radiusKm: 15 },
      });
      assert.equal(nearby.total, 2);
      assert.ok(nearby.items.every((i) => i.id !== listingFar.id));
      assert.ok(
        nearby.items.every(
          (i) =>
            i.branch !== null &&
            i.branch.distanceMeters !== null &&
            i.branch.distanceMeters <= 15_000
        )
      );
      console.log(
        "[OK] 5. Radio PostGIS presencial (15 km alrededor de CABA) incluye CABA/Caballito y excluye La Plata (~53 km)."
      );

      // 7. Facetas dinámicas + historial propio filtrado por origen='real'
      const facets = await getSearchFacets(txDb);
      assert.equal(facets.appliedOrigin, "real");
      assert.equal(facets.hasPendingClassificationMerchants, true);
      assert.ok(
        facets.establishmentTypes.some(
          (t) => t.value === PENDING_CLASSIFICATION_FILTER_VALUE
        )
      );
      assert.ok(facets.brands.some((b) => b.value === "Andina"));

      const historyReal = await getPriceHistoryByListing(txDb, listingCaba.id);
      assert.equal(historyReal.length, 1);
      assert.equal(historyReal[0].origen, "real");
      assert.equal(historyReal[0].price, "3800.00");
      console.log(
        "[OK] 6. Facetas dinámicas (incluyendo pendiente_clasificacion) e historial propio filtrado por origen='real' verificados."
      );
    },
    { rollbackOnSuccess: true }
  );

  console.log(
    "[phase3:verify] Todas las verificaciones end-to-end de Fase 3 pasaron (transacción revertida sin datos residuales)."
  );
}

runPhase3Verification()
  .catch((error: unknown) => {
    console.error("[phase3:verify] Falló la verificación de Fase 3:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

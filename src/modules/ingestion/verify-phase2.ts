import "dotenv/config";

import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

import { applyManualMerchantClassification } from "@/modules/classification";
import {
  checkPostgresAndPostGis,
  closePool,
  listings,
  merchantBranches,
  merchants,
  products,
  schema,
  shippingOptions,
  volumePriceTiers,
  withTransaction,
} from "@/modules/db";
import {
  getPriceHistoryByListing,
  getPriceHistoryByProduct,
  recordPriceHistoryEntry,
} from "@/modules/pricing-history";

import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  IngestionRunner,
  type ConnectorAdapter,
  type IngestionBatch,
} from "./index";

async function runPhase2Verification(): Promise<void> {
  console.log("[phase2:verify] Iniciando verificación end-to-end de Fase 2...");

  const health = await checkPostgresAndPostGis();
  console.log(
    `[OK] Base PostgreSQL + PostGIS operativa (${health.postgisVersion}).`
  );

  // Toda la verificación corre dentro de una transacción con rollbackOnSuccess=true
  // para garantizar cero datos residuales en la base.
  await withTransaction(
    async (client) => {
      const txDb = drizzle(client, { schema });

      // Mock HTTP controlado para el adaptador public-api (explícitamente origen='prueba')
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                sku: "API-YERBA-1KG",
                nombre: "Yerba Mate Elaborada con Palo 1 kg",
                marca: "Marca Prueba",
                precio: 3790.0,
                comercio: "Comercial Sin Rubro Definido SA",
                sucursal: {
                  nombre: "Local Caballito",
                  direccion: "Av. Rivadavia 5000",
                  localidad: "Caballito",
                  provincia: "CABA",
                  lat: -34.6186,
                  lng: -58.4362,
                },
                envios: [
                  {
                    modality: "retiro_en_local",
                    costType: "envio_gratis_confirmado",
                    cost: 0,
                  },
                  {
                    modality: "envio",
                    costType: "no_informado",
                    cost: null,
                  },
                ],
              },
              {
                sku: "API-PRECIO-INVALIDO",
                nombre: "Producto con precio negativo que debe omitirse",
                precio: -50,
                comercio: "Comercial Sin Rubro Definido SA",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );

      const connectorRegistry = createDefaultConnectorRegistry({
        fetchFn: mockFetch,
      });
      const sourceRegistry = new DbSourceRegistry(txDb, connectorRegistry);
      const runner = new IngestionRunner(
        txDb,
        connectorRegistry,
        sourceRegistry
      );

      // Producto base normalizado para verificar vinculación confiable vs incierta
      const [baseProduct] = await txDb
        .insert(products)
        .values({
          name: "Yerba Mate Elaborada con Palo",
          category: "Infusiones",
          productType: "Yerba Mate",
          brand: "Marca Prueba",
          presentationUnit: "kg",
          quantity: "1",
          attributes: { smoke: true },
        })
        .returning();

      // 1. Registro dinámico de fuentes sobre adaptadores existentes (sin tocar el núcleo)
      const schemaOrgSource = await sourceRegistry.registerSource({
        connectorKey: "schema-org-jsonld",
        name: "Fuente Schema.org Smoke Fase 2",
        sourceType: "html_jsonld",
        config: {
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          html: `<html><head><script type="application/ld+json">{
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "GroceryStore", "@id": "org-1", "name": "Supermercado Barrio Prueba" },
              {
                "@type": "Product",
                "sku": "SCHEMA-AZUCAR-1KG",
                "name": "Azúcar Común Tipo A 1 kg",
                "offers": {
                  "@type": "Offer",
                  "price": "1320.00",
                  "priceCurrency": "ARS",
                  "url": "https://ejemplo-prueba.invalid/azucar-1kg",
                  "shippingDetails": {
                    "@type": "OfferShippingDetails",
                    "shippingRate": { "@type": "MonetaryAmount", "value": "1800", "currency": "ARS" }
                  }
                }
              }
            ]
          }</script></head></html>`,
        },
      });

      const csvFeedSource = await sourceRegistry.registerSource({
        connectorKey: "structured-feed",
        name: "Fuente Feed CSV Mayorista Smoke Fase 2",
        sourceType: "csv_feed",
        config: {
          format: "csv",
          delimiter: ";",
          origen: "prueba",
          defaultVerificacion: "verificado",
          content: [
            "sku;titulo;precio;comercio;escalas;modalidad;tipo_envio;costo_envio;metodo_est",
            'CSV-YERBA-1KG;"Yerba Mate Elaborada con Palo 1 kg";3650,00;"Mayorista del Sur Prueba";"6-11:3400|12+:3200";envio;estimacion_fundamentada;2100;tarifa_tabla_amba_v1',
          ].join("\n"),
          mapping: {
            externalId: "sku",
            title: "titulo",
            price: "precio",
            merchantName: "comercio",
            volumeTiers: "escalas",
            shippingModality: "modalidad",
            shippingCostType: "tipo_envio",
            shippingCost: "costo_envio",
            shippingEstimationMethod: "metodo_est",
          },
        },
      });

      const publicApiSource = await sourceRegistry.registerSource({
        connectorKey: "public-api",
        name: "Fuente API Pública Mock Smoke Fase 2",
        sourceType: "public_api_mock",
        config: {
          endpoint: "https://api-publica-prueba.invalid/v1/catalogo",
          itemsPath: "items",
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          mapping: {
            externalId: "sku",
            title: "nombre",
            brand: "marca",
            price: "precio",
            merchantName: "comercio",
            branchName: "sucursal.nombre",
            branchAddress: "sucursal.direccion",
            branchLocality: "sucursal.localidad",
            branchProvince: "sucursal.provincia",
            branchLat: "sucursal.lat",
            branchLng: "sucursal.lng",
            shippingOptions: "envios",
          },
        },
      });

      const activeSources = await sourceRegistry.listActive();
      assert.ok(activeSources.length >= 3);
      console.log(
        "[OK] 1. Registro dinámico de 3 fuentes sobre conectores existentes sin modificar el núcleo."
      );

      // 2. Ejecutar los 3 adaptadores a través de IngestionRunner
      const reportJsonLd = await runner.runSource(schemaOrgSource.id);
      assert.equal(reportJsonLd.listingsInserted, 1);
      assert.equal(reportJsonLd.shippingOptionsInserted, 1);
      assert.equal(reportJsonLd.priceHistoryRecorded, 1);

      const reportCsv = await runner.runSource(csvFeedSource.id);
      assert.equal(reportCsv.listingsInserted, 1);
      assert.equal(reportCsv.volumeTiersInserted, 2);
      assert.equal(reportCsv.shippingOptionsInserted, 1);
      assert.equal(reportCsv.priceHistoryRecorded, 1);

      const reportApi = await runner.runSource(publicApiSource.id);
      assert.equal(reportApi.listingsInserted, 1);
      assert.equal(
        reportApi.listingsSkipped,
        1,
        "El registro con precio negativo debe omitirse sin abortar el lote."
      );
      assert.equal(reportApi.branchesInserted, 1);
      assert.equal(reportApi.shippingOptionsInserted, 2);
      assert.equal(reportApi.priceHistoryRecorded, 1);

      // Verificar PostGIS SRID=4326 de la sucursal insertada por public-api
      const [branchSridRow] = await txDb
        .select({
          srid: sql<number>`ST_SRID(${merchantBranches.location})`,
        })
        .from(merchantBranches)
        .limit(1);
      assert.equal(branchSridRow.srid, 4326);

      console.log(
        "[OK] 2. Ejecución de los 3 adaptadores (schema-org-jsonld, structured-feed, public-api), aislamiento de errores y PostGIS SRID=4326."
      );

      // 3. Verificar extensibilidad con un nuevo adaptador de protocolo sin tocar módulos centrales
      const customProtocolAdapter: ConnectorAdapter<{ readonly origen: "prueba" }> = {
        metadata: {
          key: "custom-protocol-smoke",
          name: "Adaptador de Protocolo Custom",
          version: "1.0.0",
          protocol: "custom_ndjson_v1",
        },
        validateConfig: () => ({ valid: true, errors: [] }),
        fetchBatch: async (ctx): Promise<IngestionBatch> => ({
          sourceId: ctx.source.id,
          connectorKey: "custom-protocol-smoke",
          origen: "prueba",
          defaultVerificacion: "desactualizado",
          fetchedAt: new Date(),
          merchants: [
            {
              externalRef: "custom-m1",
              name: "Almacén Vecinal Custom Prueba",
              rawData: { custom: true },
            },
          ],
          branches: [],
          listings: [
            {
              externalId: "CUSTOM-1",
              merchantExternalRef: "custom-m1",
              rawTitle: "Fideos Mostacholes 500 gr",
              unitPrice: "1180.00",
              currency: "ARS",
              origen: "prueba",
              verificacion: "desactualizado",
              observedAt: new Date(),
              rawData: { fromCustomProtocol: true },
            },
          ],
        }),
      };
      connectorRegistry.register(customProtocolAdapter);
      const customSource = await sourceRegistry.registerSource({
        connectorKey: "custom-protocol-smoke",
        name: "Fuente Protocolo Custom",
        sourceType: "custom_stream",
        config: { origen: "prueba" },
      });
      const reportCustom = await runner.runSource(customSource.id);
      assert.equal(reportCustom.listingsInserted, 1);
      console.log(
        "[OK] 3. Nuevo adaptador de protocolo enchufado dinámicamente sin modificar el núcleo."
      );

      // 4. Verificar clasificación de comercio incierto -> pendiente_clasificacion,
      //    publicación accesible y corrección manual sin pisar raw_data
      const [uncertainMerchant] = await txDb
        .select()
        .from(merchants)
        .where(eq(merchants.name, "Comercial Sin Rubro Definido SA"))
        .limit(1);
      assert.ok(uncertainMerchant);
      assert.equal(
        uncertainMerchant.classificationStatus,
        "pendiente_clasificacion"
      );
      assert.equal(uncertainMerchant.establishmentType, null);
      assert.ok(
        Object.keys(uncertainMerchant.rawData).length > 0,
        "raw_data del comercio debe preservarse."
      );

      const uncertainListings = await txDb
        .select()
        .from(listings)
        .where(eq(listings.merchantId, uncertainMerchant.id));
      assert.equal(
        uncertainListings.length,
        1,
        "Las publicaciones válidas de un comercio en pendiente_clasificacion no deben descartarse."
      );
      assert.equal(
        uncertainListings[0].productId,
        baseProduct.id,
        "La yerba con marca y medida exacta debe vincularse al producto base."
      );

      // Confirmar que un producto sin match en catálogo queda con product_id = null sin descartarse
      const [unmatchedListing] = await txDb
        .select()
        .from(listings)
        .where(eq(listings.externalId, "SCHEMA-AZUCAR-1KG"))
        .limit(1);
      assert.ok(unmatchedListing);
      assert.equal(unmatchedListing.productId, null);

      const rawDataBeforeOverride = JSON.stringify(uncertainMerchant.rawData);
      await applyManualMerchantClassification(txDb, {
        merchantId: uncertainMerchant.id,
        manualEstablishmentType: "autoservicio",
        notes: "Verificación manual de smoke test",
      });
      const [afterOverride] = await txDb
        .select()
        .from(merchants)
        .where(eq(merchants.id, uncertainMerchant.id))
        .limit(1);
      assert.equal(afterOverride.manualEstablishmentType, "autoservicio");
      assert.equal(afterOverride.establishmentType, null);
      assert.equal(
        afterOverride.classificationStatus,
        "pendiente_clasificacion"
      );
      assert.equal(JSON.stringify(afterOverride.rawData), rawDataBeforeOverride);
      console.log(
        "[OK] 4. Comercio incierto en pendiente_clasificacion, publicación preservada y corrección manual sin pisar raw_data."
      );

      // 5. Verificar volume_price_tiers y shipping_options persistidos
      const [csvListing] = await txDb
        .select()
        .from(listings)
        .where(eq(listings.externalId, "CSV-YERBA-1KG"))
        .limit(1);
      assert.ok(csvListing);
      const tiers = await txDb
        .select()
        .from(volumePriceTiers)
        .where(eq(volumePriceTiers.listingId, csvListing.id));
      assert.equal(tiers.length, 2);

      const apiShipping = await txDb
        .select()
        .from(shippingOptions)
        .where(eq(shippingOptions.listingId, uncertainListings[0].id));
      assert.equal(apiShipping.length, 2);
      const uninformedOpt = apiShipping.find((o) => o.costType === "no_informado");
      const pickupOpt = apiShipping.find((o) => o.modality === "retiro_en_local");
      assert.ok(uninformedOpt && uninformedOpt.cost === null);
      assert.ok(pickupOpt && pickupOpt.costType === "envio_gratis_confirmado");
      console.log(
        "[OK] 5. volume_price_tiers (2 escalas) y shipping_options (sin tarifas inventadas) verificados."
      );

      // 6. Verificar separación estricta de origen ('real' vs 'prueba') y verificacion en price_history
      //    Probamos un punto transaccional (revertido al final) con origen='real' + verificacion='no_verificado'
      //    y otro con origen='real' + verificacion='desactualizado' para confirmar ortogonalidad y aislamiento.
      await recordPriceHistoryEntry(txDb, {
        listingId: uncertainListings[0].id,
        productId: baseProduct.id,
        sourceId: publicApiSource.id,
        price: "3900.00",
        currency: "ARS",
        origen: "real",
        verificacion: "no_verificado",
      });
      await recordPriceHistoryEntry(txDb, {
        listingId: uncertainListings[0].id,
        productId: baseProduct.id,
        sourceId: publicApiSource.id,
        price: "3850.00",
        currency: "ARS",
        origen: "real",
        verificacion: "desactualizado",
      });

      // Consulta comercial por defecto -> SOLO origen = 'real' (nunca mezcla 'prueba')
      const defaultListingHistory = await getPriceHistoryByListing(
        txDb,
        uncertainListings[0].id
      );
      assert.equal(defaultListingHistory.length, 2);
      assert.ok(defaultListingHistory.every((p) => p.origen === "real"));
      assert.deepEqual(
        new Set(defaultListingHistory.map((p) => p.verificacion)),
        new Set(["no_verificado", "desactualizado"])
      );

      // Consulta explícita de prueba -> SOLO origen = 'prueba'
      const testListingHistory = await getPriceHistoryByListing(
        txDb,
        uncertainListings[0].id,
        { origen: "prueba" }
      );
      assert.equal(testListingHistory.length, 1);
      assert.equal(testListingHistory[0].origen, "prueba");

      const defaultProductHistory = await getPriceHistoryByProduct(
        txDb,
        baseProduct.id
      );
      assert.equal(defaultProductHistory.length, 2);
      assert.ok(defaultProductHistory.every((p) => p.origen === "real"));

      console.log(
        "[OK] 6. price_history separa estrictamente origen='real' (default) de origen='prueba' y preserva verificacion independiente."
      );
    },
    { rollbackOnSuccess: true }
  );

  console.log(
    "[phase2:verify] Todas las verificaciones end-to-end de Fase 2 pasaron (transacción revertida sin datos residuales)."
  );
}

runPhase2Verification()
  .catch((error: unknown) => {
    console.error("[phase2:verify] Falló la verificación de Fase 2:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

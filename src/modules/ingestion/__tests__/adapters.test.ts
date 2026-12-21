import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createDefaultConnectorRegistry,
  PublicApiAdapter,
  SchemaOrgJsonLdAdapter,
  StructuredFeedAdapter,
  type ConnectorAdapter,
  type IngestionBatch,
  type SourceDescriptor,
} from "../index";

describe("Adaptadores de ingesta y registro extensible (Fase 2)", () => {
  it("schema-org-jsonld extrae Product, Offer, AggregateOffer, Organization y preserva rawData", async () => {
    const html = `
      <!doctype html>
      <html lang="es-AR">
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "GroceryStore",
                  "@id": "org-prueba-1",
                  "name": "Autoservicio Barrio Norte Prueba",
                  "url": "https://ejemplo-prueba.invalid"
                },
                {
                  "@type": "Product",
                  "sku": "YERBA-1KG",
                  "name": "Yerba Mate con Palo 1 kg",
                  "brand": { "@type": "Brand", "name": "Marca Prueba" },
                  "offers": {
                    "@type": "Offer",
                    "price": "3850.50",
                    "priceCurrency": "ARS",
                    "availability": "https://schema.org/InStock",
                    "url": "https://ejemplo-prueba.invalid/yerba-1kg",
                    "shippingDetails": {
                      "@type": "OfferShippingDetails",
                      "shippingRate": {
                        "@type": "MonetaryAmount",
                        "value": "0",
                        "currency": "ARS"
                      }
                    }
                  }
                },
                {
                  "@type": "Product",
                  "sku": "ACEITE-900",
                  "name": "Aceite de Girasol 900 ml",
                  "offers": {
                    "@type": "AggregateOffer",
                    "lowPrice": "1990",
                    "highPrice": "2300",
                    "priceCurrency": "ARS"
                  }
                }
              ]
            }
          </script>
        </head>
        <body></body>
      </html>
    `;

    const adapter = new SchemaOrgJsonLdAdapter();
    const source: SourceDescriptor<
      Parameters<SchemaOrgJsonLdAdapter["fetchBatch"]>[0]["source"]["config"]
    > = {
      id: "src-jsonld-test",
      connectorKey: adapter.metadata.key,
      name: "Fuente HTML JSON-LD Prueba",
      sourceType: "html_schema_org",
      status: "activo",
      config: {
        html,
        origen: "prueba",
        defaultVerificacion: "no_verificado",
      },
      metadata: {},
    };

    const batch = await adapter.fetchBatch({ source, requestedAt: new Date() });

    assert.equal(batch.origen, "prueba");
    assert.equal(batch.merchants.length, 1);
    assert.equal(batch.merchants[0].name, "Autoservicio Barrio Norte Prueba");
    assert.equal(batch.merchants[0].establishmentTypeHint, "GroceryStore");
    assert.equal(batch.listings.length, 2);

    const yerba = batch.listings.find((l) => l.externalId === "YERBA-1KG");
    assert.ok(yerba);
    assert.equal(yerba.unitPrice, "3850.50");
    assert.equal(yerba.currency, "ARS");
    assert.equal(yerba.origen, "prueba");
    assert.equal(yerba.verificacion, "no_verificado");
    assert.equal(yerba.shippingOptions?.[0]?.costType, "envio_gratis_confirmado");
    assert.ok(yerba.rawData.schemaOrgProduct);
    assert.ok(yerba.rawData.schemaOrgOffer);

    const aceite = batch.listings.find((l) => l.externalId === "ACEITE-900");
    assert.ok(aceite);
    assert.equal(aceite.unitPrice, "1990.00");
  });

  it("structured-feed parsea CSV, JSON y XML con mapeo configurable y volume_price_tiers", async () => {
    const adapter = new StructuredFeedAdapter();

    // CSV
    const csv = [
      "sku;titulo;precio;comercio;escalas;modalidad_envio;tipo_envio;costo_envio",
      'ARROZ-1KG;"Arroz Largo Fino 1 kg";1450,00;"Distribuidora Mayorista Sur Prueba";"6-11:1350|12+:1250";envio;tarifa_publicada;2500',
    ].join("\n");

    const csvBatch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-csv",
        connectorKey: "structured-feed",
        name: "CSV Prueba",
        sourceType: "csv",
        status: "activo",
        metadata: {},
        config: {
          format: "csv",
          delimiter: ";",
          content: csv,
          origen: "prueba",
          defaultVerificacion: "verificado",
          mapping: {
            externalId: "sku",
            title: "titulo",
            price: "precio",
            merchantName: "comercio",
            volumeTiers: "escalas",
            shippingModality: "modalidad_envio",
            shippingCostType: "tipo_envio",
            shippingCost: "costo_envio",
          },
        },
      },
    });

    assert.equal(csvBatch.listings.length, 1);
    assert.equal(csvBatch.listings[0].unitPrice, "1450.00");
    assert.equal(csvBatch.listings[0].volumeTiers?.length, 2);
    assert.deepEqual(csvBatch.listings[0].volumeTiers?.[0], {
      minQuantity: 6,
      maxQuantity: 11,
      unitPrice: "1350.00",
    });
    assert.deepEqual(csvBatch.listings[0].volumeTiers?.[1], {
      minQuantity: 12,
      maxQuantity: null,
      unitPrice: "1250.00",
    });
    assert.equal(csvBatch.listings[0].shippingOptions?.[0]?.costType, "tarifa_publicada");
    assert.equal(csvBatch.listings[0].shippingOptions?.[0]?.cost, "2500.00");
    assert.ok(csvBatch.listings[0].rawData.originalRow);

    // JSON
    const jsonContent = JSON.stringify({
      catalogo: {
        items: [
          {
            id: "FIDEOS-500",
            nombre: "Fideos Tallarines 500 gr",
            precio: 1120.5,
            vendedor: "Almacén Central Prueba",
            escalas: [{ min: 10, max: 24, price: 990 }],
          },
        ],
      },
    });

    const jsonBatch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-json",
        connectorKey: "structured-feed",
        name: "JSON Prueba",
        sourceType: "json",
        status: "activo",
        metadata: {},
        config: {
          format: "json",
          itemsPath: "catalogo.items",
          content: jsonContent,
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          mapping: {
            externalId: "id",
            title: "nombre",
            price: "precio",
            merchantName: "vendedor",
            volumeTiers: "escalas",
          },
        },
      },
    });

    assert.equal(jsonBatch.listings.length, 1);
    assert.equal(jsonBatch.listings[0].unitPrice, "1120.50");
    assert.equal(jsonBatch.listings[0].volumeTiers?.[0]?.minQuantity, 10);

    // XML
    const xmlContent = `
      <catalogo>
        <productos>
          <producto>
            <codigo>LECHE-1L</codigo>
            <nombre>Leche Entera Larga Vida 1 L</nombre>
            <precio>1590.00</precio>
            <comercio>Kiosco Esquina Prueba</comercio>
            <escalas>
              <tier>
                <min>6</min>
                <price>1490.00</price>
              </tier>
            </escalas>
          </producto>
        </productos>
      </catalogo>
    `;

    const xmlBatch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-xml",
        connectorKey: "structured-feed",
        name: "XML Prueba",
        sourceType: "xml",
        status: "activo",
        metadata: {},
        config: {
          format: "xml",
          itemsPath: "catalogo.productos.producto",
          content: xmlContent,
          origen: "prueba",
          defaultVerificacion: "desactualizado",
          mapping: {
            externalId: "codigo",
            title: "nombre",
            price: "precio",
            merchantName: "comercio",
            volumeTiers: "escalas",
          },
        },
      },
    });

    assert.equal(xmlBatch.listings.length, 1);
    assert.equal(xmlBatch.listings[0].externalId, "LECHE-1L");
    assert.equal(xmlBatch.listings[0].verificacion, "desactualizado");
    assert.equal(xmlBatch.listings[0].volumeTiers?.[0]?.unitPrice, "1490.00");
  });

  it("public-api consume respuesta HTTP mockeada, rechaza headers sensibles y maneja errores HTTP", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/fail")) {
        return new Response("Internal Error", { status: 500, statusText: "Server Error" });
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              id: "API-101",
              title: "Azúcar Común Tipo A 1 kg",
              price: 1290,
              seller: { name: "Comercio Genérico Norte" },
              branch: {
                name: "Sucursal Belgrano",
                locality: "Belgrano",
                province: "CABA",
                lat: -34.5614,
                lng: -58.4565,
              },
              shipping: [
                { modality: "retiro_en_local", costType: "envio_gratis_confirmado", cost: 0 },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const adapter = new PublicApiAdapter({ fetchFn: mockFetch });

    // Debe rechazar encabezados con credenciales sensibles en source.config
    const badCfg = adapter.validateConfig({
      endpoint: "https://api-publica-prueba.invalid/v1/items",
      headers: { Authorization: "Bearer secreto" },
      mapping: { title: "title", price: "price" },
      origen: "prueba",
      defaultVerificacion: "no_verificado",
    });
    assert.equal(badCfg.valid, false);

    // Respuesta mockeada exitosa
    const batch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-api-1",
        connectorKey: "public-api",
        name: "API Pública Prueba",
        sourceType: "public_rest_api",
        status: "activo",
        metadata: {},
        config: {
          endpoint: "https://api-publica-prueba.invalid/v1/items",
          itemsPath: "results",
          timeoutMs: 5000,
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          mapping: {
            externalId: "id",
            title: "title",
            price: "price",
            merchantName: "seller.name",
            branchName: "branch.name",
            branchLocality: "branch.locality",
            branchProvince: "branch.province",
            branchLat: "branch.lat",
            branchLng: "branch.lng",
            shippingOptions: "shipping",
          },
        },
      },
    });

    assert.equal(batch.listings.length, 1);
    assert.equal(batch.branches.length, 1);
    assert.equal(batch.branches[0].latitude, -34.5614);
    assert.equal(batch.listings[0].shippingOptions?.[0]?.modality, "retiro_en_local");

    // Manejo controlado de error HTTP 500
    await assert.rejects(
      () =>
        adapter.fetchBatch({
          requestedAt: new Date(),
          source: {
            id: "src-api-fail",
            connectorKey: "public-api",
            name: "API Fail",
            sourceType: "public_rest_api",
            status: "activo",
            metadata: {},
            config: {
              endpoint: "https://api-publica-prueba.invalid/fail",
              mapping: { title: "title", price: "price" },
              origen: "prueba",
              defaultVerificacion: "no_verificado",
            },
          },
        }),
      /HTTP 500/
    );
  });

  it("permite enchufar un nuevo adaptador de protocolo sin modificar módulos centrales", async () => {
    const registry = createDefaultConnectorRegistry();
    const initialCount = registry.list().length;
    assert.equal(initialCount, 7);

    const customAdapter: ConnectorAdapter<{ readonly origen: "prueba" }> = {
      metadata: {
        key: "custom-ndjson-protocol",
        name: "Adaptador Custom NDJSON",
        version: "0.1.0",
        protocol: "ndjson_stream",
      },
      validateConfig: () => ({ valid: true, errors: [] }),
      fetchBatch: async (ctx): Promise<IngestionBatch> => ({
        sourceId: ctx.source.id,
        connectorKey: "custom-ndjson-protocol",
        origen: "prueba",
        defaultVerificacion: "no_verificado",
        fetchedAt: new Date(),
        merchants: [],
        branches: [],
        listings: [],
      }),
    };

    registry.register(customAdapter);
    assert.equal(registry.has("custom-ndjson-protocol"), true);
    assert.equal(registry.list().length, initialCount + 1);
  });
});

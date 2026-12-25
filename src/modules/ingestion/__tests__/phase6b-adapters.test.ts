import assert from "node:assert/strict";
import { describe, it } from "node:test";
import AdmZip from "adm-zip";

import {
  filterSourcesByTokens,
  parseDailySyncArgs,
} from "../daily-sync";
import {
  computeSnapshotChecksum,
  CsvSnapshotAdapter,
  decodeHtmlEntities,
  IngestionRunner,
  InMemoryConnectorRegistry,
  isSepaBranchInCabaOrAmba,
  normalizeGtin,
  normalizeWooCommerceMinorUnitPrice,
  parseProductPriceAndStockFromHtml,
  parseValidArgentinaCoords,
  SchemaOrgJsonLdAdapter,
  SepaZipAdapter,
  VtexCatalogApiAdapter,
  WebJsonLdRefreshAdapter,
  WooCommerceStoreApiAdapter,
  type IngestionBatch,
  type IngestionDbExecutor,
  type SourceDescriptor,
  type SourceRegistryContract,
} from "../index";
import {
  listings,
  merchantBranches,
  merchants,
  priceHistory,
  products,
  shippingOptions,
  volumePriceTiers,
} from "@/modules/db/schema";

function buildSubZipBuffer(files: Record<string, string>): Buffer {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.from(content, "utf8"));
  }
  return zip.toBuffer();
}

function buildOuterSepaZip(subZips: Record<string, Buffer>): Buffer {
  const outer = new AdmZip();
  for (const [name, buf] of Object.entries(subZips)) {
    outer.addFile(name, buf);
  }
  return outer.toBuffer();
}

/**
 * Ejecutor en memoria mínimo para validar idempotencia de `IngestionRunner.persistBatch`
 * y vinculación cruzada de productos por EAN-13 sin depender de red ni tocar DB productiva.
 */
function createInMemoryRunnerExecutor() {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  const state = {
    merchants: [] as Array<Record<string, unknown>>,
    branches: [] as Array<Record<string, unknown>>,
    products: [] as Array<Record<string, unknown>>,
    listings: [] as Array<Record<string, unknown>>,
    priceHistory: [] as Array<Record<string, unknown>>,
    volumeTiers: [] as Array<Record<string, unknown>>,
    shippingOptions: [] as Array<Record<string, unknown>>,
  };

  const getStore = (table: unknown) => {
    if (table === merchants) return state.merchants;
    if (table === merchantBranches) return state.branches;
    if (table === products) return state.products;
    if (table === listings) return state.listings;
    if (table === priceHistory) return state.priceHistory;
    if (table === volumePriceTiers) return state.volumeTiers;
    if (table === shippingOptions) return state.shippingOptions;
    throw new Error("Tabla no soportada en mock executor");
  };

  const executor = {
    select: () => ({
      from: (table: unknown) => {
        const rows = () => {
          const store = getStore(table);
          if (table === products) {
            return store.map((r) => ({
              id: r.id,
              gtin: (r.attributes as Record<string, unknown> | undefined)?.gtin,
            }));
          }
          return [...store];
        };
        return {
          where: () => {
            const data = rows();
            const promise = Promise.resolve(data) as Promise<unknown[]> & {
              limit: (n: number) => Promise<unknown[]>;
            };
            promise.limit = (n: number) => Promise.resolve(data.slice(0, n));
            return promise;
          },
          limit: (n: number) => Promise.resolve(rows().slice(0, n)),
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (input: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const items = Array.isArray(input) ? input : [input];
        const store = getStore(table);
        const inserted = items.map((item) => {
          const row = {
            id: nextId("row"),
            manualEstablishmentType: null,
            ...item,
          };
          store.push(row);
          return row;
        });
        const promise = Promise.resolve(inserted) as unknown as Promise<
          Array<Record<string, unknown>>
        > & {
          returning: () => Promise<Array<Record<string, unknown>>>;
        };
        promise.returning = () => Promise.resolve(inserted);
        return promise;
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          const store = getStore(table);
          if (
            store.length > 0 &&
            table === listings &&
            (patch.unitPrice !== undefined ||
              patch.availabilityStatus !== undefined ||
              patch.observedAt !== undefined)
          ) {
            store[0] = { ...store[0], ...patch };
          }
          return Promise.resolve([]);
        },
      }),
    }),
    delete: () => ({
      where: () => Promise.resolve([]),
    }),
  } as unknown as IngestionDbExecutor;

  return { executor, state };
}

describe("Fase 6B — Adaptadores enchufables e idempotencia", () => {
  it("woocommerce-store-api divide por currency_minor_unit, decodifica HTML, mapea stock 3 estados y bloquea SSRF", async () => {
    assert.equal(normalizeWooCommerceMinorUnitPrice("320000", 2), "3200.00");
    assert.equal(normalizeWooCommerceMinorUnitPrice("17600", 0), "17600.00");
    assert.equal(
      decodeHtmlEntities("Almendras &#8211; 500 g &amp; &quot;Naturales&quot; &#039;OK&#039;"),
      'Almendras – 500 g & "Naturales" \'OK\''
    );

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("dietetica-prueba.invalid")) {
        return new Response(
          JSON.stringify([
            {
              id: 101,
              name: "Almendras Non Pareil &#8211; 500 g &amp; Tostadas",
              sku: "7791234567890",
              permalink: "https://dietetica-prueba.invalid/producto/almendras-500g",
              is_in_stock: true,
              prices: {
                price: "320000",
                currency_code: "ARS",
                currency_minor_unit: 2,
              },
            },
            {
              id: 102,
              name: "Nueces Mariposa &#8211; Sin Stock",
              sku: "NUECES-250",
              permalink: "https://dietetica-prueba.invalid/producto/nueces-250g",
              is_in_stock: false,
              prices: {
                price: "450000",
                currency_code: "ARS",
                currency_minor_unit: 2,
              },
            },
            {
              id: 103,
              name: "Harina de Almendras 250 g",
              permalink: "https://dietetica-prueba.invalid/producto/harina-250g",
              prices: {
                price: "17600",
                currency_code: "ARS",
                currency_minor_unit: 0,
              },
            },
          ]),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "X-WP-TotalPages": "1",
            },
          }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new WooCommerceStoreApiAdapter({ fetchFn: mockFetch });

    // SSRF bloqueado
    const ssrfResult = adapter.validateConfig({
      baseUrl: "http://127.0.0.1:8080",
      origen: "prueba",
      defaultVerificacion: "no_verificado",
    });
    assert.equal(ssrfResult.valid, false);

    const ssrfPrivate = adapter.validateConfig({
      baseUrl: "http://192.168.0.15",
      origen: "prueba",
      defaultVerificacion: "no_verificado",
    });
    assert.equal(ssrfPrivate.valid, false);

    const source: SourceDescriptor<
      Parameters<WooCommerceStoreApiAdapter["fetchBatch"]>[0]["source"]["config"]
    > = {
      id: "src-wc-test",
      connectorKey: adapter.metadata.key,
      name: "Dietética Prueba WC",
      sourceType: "woocommerce_store_api",
      status: "activo",
      metadata: {},
      config: {
        baseUrl: "https://dietetica-prueba.invalid",
        perPage: 50,
        maxPages: 2,
        delayMs: 0,
        origen: "prueba",
        defaultVerificacion: "no_verificado",
        merchantName: "Dietética Prueba",
        merchantTypeHint: "dietetica",
      },
    };

    const batch = await adapter.fetchBatch({ source, requestedAt: new Date() });

    assert.equal(batch.listings.length, 3);
    const almendras = batch.listings.find((l) => l.externalId === "sku:7791234567890");
    const nueces = batch.listings.find((l) => l.externalId === "sku:NUECES-250");
    const harina = batch.listings.find((l) => l.externalId === "wc:103");

    assert.ok(almendras && nueces && harina);
    assert.equal(almendras.unitPrice, "3200.00");
    assert.equal(almendras.rawTitle, "Almendras Non Pareil – 500 g & Tostadas");
    assert.equal(almendras.availabilityStatus, "disponible");
    assert.equal(almendras.gtin, "7791234567890");
    assert.equal(almendras.shippingOptions?.[0]?.costType, "no_informado");
    assert.equal(almendras.shippingOptions?.[0]?.cost, null);

    assert.equal(nueces.unitPrice, "4500.00");
    assert.equal(nueces.availabilityStatus, "no_disponible");

    assert.equal(harina.unitPrice, "17600.00");
    assert.equal(harina.availabilityStatus, "desconocido");
  });

  it("sepa-zip filtra CABA/AMBA, mapea bultos con IVA, ignora coords incompletas, marca anomalías y comparte EAN-13", async () => {
    // Helpers puros de coordenadas y geografía
    assert.equal(parseValidArgentinaCoords("-34.6037", ""), null);
    assert.equal(parseValidArgentinaCoords("-34.6037", "0"), null);
    assert.deepEqual(parseValidArgentinaCoords("-34.6037", "-58.3816"), {
      lat: -34.6037,
      lng: -58.3816,
    });
    assert.equal(isSepaBranchInCabaOrAmba({ provinceCode: "AR-C", locality: "CABA" }), true);
    assert.equal(isSepaBranchInCabaOrAmba({ provinceCode: "AR-B", locality: "LANUS" }), true);
    assert.equal(isSepaBranchInCabaOrAmba({ provinceCode: "AR-M", locality: "MENDOZA" }), false);
    assert.equal(normalizeGtin("11111111111111"), null);
    assert.equal(normalizeGtin("7790070411710"), "7790070411710");

    const freshTs = new Date().toISOString();

    const chainA = buildSubZipBuffer({
      "comercio.csv": [
        "id_comercio|id_bandera|comercio_cuit|comercio_razon_social|comercio_bandera_nombre|comercio_bandera_url|comercio_ultima_actualizacion|comercio_version_sepa",
        `10|1|30589621499|MAYORISTA ALFA S.A.|Mayorista Alfa|https://alfa.invalid|${freshTs}|1.0`,
        `última actualización: ${freshTs}`,
      ].join("\n"),
      "sucursales.csv": [
        "id_comercio|id_bandera|id_sucursal|sucursales_nombre|sucursales_tipo|sucursales_calle|sucursales_numero|sucursales_latitud|sucursales_longitud|sucursales_localidad|sucursales_provincia|sucursales_codigo_postal",
        // Sucursal 1: longitud vacía -> NO debe inventar (lat, 0)
        "10|1|101|Alfa CABA Sin Long|Mayorista|Av. San Juan|1000|-34.621||CABA|AR-C|1147",
        // Sucursal 2: coordenadas válidas CABA (preferida cuando maxBranchesPerChain=1)
        "10|1|102|Alfa CABA Valida|Mayorista|Av. Rivadavia|5000|-34.6186|-58.4362|CABALLITO|AR-C|1405",
        `última actualización: ${freshTs}`,
      ].join("\n"),
      "productos.csv": [
        "id_comercio|id_bandera|id_sucursal|id_producto|productos_ean|productos_descripcion|productos_cantidad_presentacion|productos_unidad_medida_presentacion|productos_marca|productos_precio_lista|productos_precio_unitario_con_iva|productos_precio_unitario_sin_iva|productos_precio_bulto_con_iva|productos_precio_bulto_sin_iva|productos_unidad_venta|productos_precio_unitario_bulto_por_unidad_venta_con_iva|productos_leyenda_promo1",
        // Producto normal con EAN-13 compartido y bulto x 12
        "10|1|102|7790070411710|1|ARROZ LARGO FINO 1 KG|1.00|KG|MARCA ALFA|1850.00|1850.00|1528.93|20400.00|16859.50|12|1700.00|",
        // Placeholder estructural (9999999) -> verificacion='no_verificado' + posible_placeholder (sin umbrales fijos en ARS)
        "10|1|102|7790070999999|1|YERBA PLACEHOLDER 1 KG|1.00|KG|MARCA X|9999999.00|9999999.00|8264461.98|0|0|1|0|",
        // Sufijo ERP (z) posible discontinuado -> verificacion='no_verificado' + qualityFlags sin alterar monto
        "10|1|102|7790060043118|1|LUCCHETTI arroz parboil estuche 1KG. (z)|1.00|KG|LUCCHETTI|312.89|312.89|258.59|3128.90|2585.87|10|312.89|",
        // Sucursal sin longitud (si maxBranchesPerChain=2 también la probamos abajo)
        "10|1|101|7790070411710|1|ARROZ LARGO FINO 1 KG|1.00|KG|MARCA ALFA|1890.00|1890.00|1561.98|0|0|1|0|",
        `última actualización: ${freshTs}`,
      ].join("\n"),
    });

    const chainB = buildSubZipBuffer({
      "comercio.csv": [
        "id_comercio|id_bandera|comercio_cuit|comercio_razon_social|comercio_bandera_nombre|comercio_bandera_url|comercio_ultima_actualizacion|comercio_version_sepa",
        `20|1|30600000001|MAYORISTA BETA S.A.|Mayorista Beta|https://beta.invalid|${freshTs}|1.0`,
      ].join("\n"),
      "sucursales.csv": [
        "id_comercio|id_bandera|id_sucursal|sucursales_nombre|sucursales_tipo|sucursales_calle|sucursales_numero|sucursales_latitud|sucursales_longitud|sucursales_localidad|sucursales_provincia|sucursales_codigo_postal",
        "20|1|201|Beta Lanus|Mayorista|Av. Hipolito Yrigoyen|4500|-34.7061|-58.3905|LANUS|AR-B|1824",
      ].join("\n"),
      "productos.csv": [
        "id_comercio|id_bandera|id_sucursal|id_producto|productos_ean|productos_descripcion|productos_cantidad_presentacion|productos_unidad_medida_presentacion|productos_marca|productos_precio_lista|productos_precio_unitario_con_iva|productos_precio_unitario_sin_iva|productos_precio_bulto_con_iva|productos_precio_bulto_sin_iva|productos_unidad_venta|productos_precio_unitario_bulto_por_unidad_venta_con_iva",
        // Mismo EAN-13 que Mayorista Alfa!
        "20|1|201|7790070411710|1|ARROZ LARGO FINO 1 KG|1.00|KG|MARCA ALFA|1790.00|1790.00|1479.34|0|0|1|0",
      ].join("\n"),
    });

    const chainInterior = buildSubZipBuffer({
      "comercio.csv": [
        "id_comercio|id_bandera|comercio_cuit|comercio_razon_social|comercio_bandera_nombre|comercio_bandera_url|comercio_ultima_actualizacion|comercio_version_sepa",
        "30|1|30700000002|MAYORISTA MENDOZA S.A.|Mayorista Interior|https://mendoza.invalid|2026-12-18T07:00:00Z|1.0",
      ].join("\n"),
      "sucursales.csv": [
        "id_comercio|id_bandera|id_sucursal|sucursales_nombre|sucursales_tipo|sucursales_calle|sucursales_numero|sucursales_latitud|sucursales_longitud|sucursales_localidad|sucursales_provincia|sucursales_codigo_postal",
        "30|1|301|Sucursal Mendoza|Mayorista|Av. San Martin|100|-32.8895|-68.8458|MENDOZA|AR-M|5500",
      ].join("\n"),
      "productos.csv": [
        "id_comercio|id_bandera|id_sucursal|id_producto|productos_ean|productos_descripcion|productos_cantidad_presentacion|productos_unidad_medida_presentacion|productos_marca|productos_precio_lista|productos_precio_unitario_con_iva|productos_precio_unitario_sin_iva",
        "30|1|301|7790070411710|1|ARROZ LARGO FINO 1 KG|1.00|KG|MARCA ALFA|1500.00|1500.00|1239.67",
      ].join("\n"),
    });

    const outerZip = buildOuterSepaZip({
      "sepa_comercio_10.zip": chainA,
      "sepa_comercio_20.zip": chainB,
      "sepa_comercio_30.zip": chainInterior,
    });

    const mockFetch: typeof fetch = async () =>
      new Response(new Uint8Array(outerZip), {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Last-Modified": new Date().toUTCString(),
        },
      });

    const adapter = new SepaZipAdapter({ fetchFn: mockFetch });

    // Host no oficial rechazado por defecto
    assert.equal(
      adapter.validateConfig({
        zipUrl: "https://sitio-externo.invalid/sepa.zip",
        origen: "prueba",
      }).valid,
      false
    );

    const batch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-sepa-test",
        connectorKey: adapter.metadata.key,
        name: "SEPA Mayoristas Test",
        sourceType: "sepa_mayoristas_zip",
        status: "activo",
        metadata: {},
        config: {
          zipUrl: "https://datos.produccion.gob.ar/dataset/test/download/sepa_test.zip",
          origen: "prueba",
          maxBranchesPerChain: 2,
          filterCabaAmbaOnly: true,
        },
      },
    });

    // Solo 2 cadenas CABA/AMBA (Mendoza excluida)
    assert.equal(batch.merchants.length, 2);
    assert.equal(
      batch.merchants.some((m) => m.name.includes("Interior")),
      false
    );

    // Sucursal con longitud vacía conserva latitude=null, longitude=null (nunca (lat, 0))
    const sinLongBranch = batch.branches.find((b) => b.name === "Alfa CABA Sin Long");
    assert.ok(sinLongBranch);
    assert.equal(sinLongBranch.latitude, null);
    assert.equal(sinLongBranch.longitude, null);

    // Arroz con bulto x 12 en Alfa
    const alfaArroz = batch.listings.find(
      (l) => l.merchantExternalRef === "sepa:10:1" && l.gtin === "7790070411710" && l.volumeTiers?.length
    );
    assert.ok(alfaArroz);
    assert.equal(alfaArroz.unitPrice, "1850.00");
    assert.equal(alfaArroz.verificacion, "verificado");
    assert.equal(alfaArroz.availabilityStatus, "desconocido");
    assert.equal(alfaArroz.volumeTiers?.[0]?.minQuantity, 12);
    assert.equal(alfaArroz.volumeTiers?.[0]?.unitPrice, "1700.00");

    // Placeholder estructural 9999999 -> verificacion='no_verificado' + posible_placeholder
    const placeholder = batch.listings.find((l) => l.gtin === "7790070999999");
    assert.ok(placeholder);
    assert.equal(placeholder.unitPrice, "9999999.00");
    assert.equal(placeholder.verificacion, "no_verificado");
    assert.ok(
      Array.isArray(placeholder.rawData.qualityFlags) &&
        placeholder.rawData.qualityFlags.includes("posible_placeholder")
    );

    // Sufijo (z) -> verificacion='no_verificado' + possible_discontinued_erp_suffix_z preservando precio real
    const erpZ = batch.listings.find((l) => l.gtin === "7790060043118");
    assert.ok(erpZ);
    assert.equal(erpZ.unitPrice, "312.89");
    assert.equal(erpZ.verificacion, "no_verificado");
    assert.ok(
      Array.isArray(erpZ.rawData.qualityFlags) &&
        erpZ.rawData.qualityFlags.includes("possible_discontinued_erp_suffix_z")
    );

    // EAN-13 compartido entre Mayorista Alfa y Mayorista Beta
    const sharedEanMerchants = new Set(
      batch.listings
        .filter((l) => l.gtin === "7790070411710")
        .map((l) => l.merchantExternalRef)
    );
    assert.equal(sharedEanMerchants.size, 2);
  });

  it("schema-org-jsonld decodifica entidades HTML, usa offer.url como externalId cuando sku es null y marca envio no_informado", async () => {
    const adapter = new SchemaOrgJsonLdAdapter();
    const batch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-tn-test",
        connectorKey: adapter.metadata.key,
        name: "Tienda Prueba",
        sourceType: "html_schema_org",
        status: "activo",
        metadata: {},
        config: {
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          merchantFallbackName: "Dietética Callao &amp; Cía",
          html: `<html><head><script type="application/ld+json">{
            "@context": "https://schema.org",
            "@type": "Product",
            "name": "Granola Artesanal &#8211; 500 g &amp; Miel",
            "sku": null,
            "offers": {
              "@type": "Offer",
              "price": "5900",
              "priceCurrency": "ARS",
              "availability": "http://schema.org/InStock",
              "url": "https://tienda-prueba.invalid/productos/granola-500g/"
            }
          }</script></head></html>`,
        },
      },
    });

    assert.equal(batch.merchants[0].name, "Dietética Callao & Cía");
    assert.equal(batch.listings.length, 1);
    assert.equal(batch.listings[0].rawTitle, "Granola Artesanal – 500 g & Miel");
    assert.equal(
      batch.listings[0].externalId,
      "https://tienda-prueba.invalid/productos/granola-500g/"
    );
    assert.equal(batch.listings[0].availabilityStatus, "disponible");
    assert.equal(batch.listings[0].shippingOptions?.[0]?.costType, "no_informado");
    assert.equal(batch.listings[0].shippingOptions?.[0]?.cost, null);
  });

  it("IngestionRunner es idempotente al re-ejecutar el mismo batch y vincula EAN-13 compartido al mismo product_id", async () => {
    const { executor, state } = createInMemoryRunnerExecutor();
    const connectorRegistry = new InMemoryConnectorRegistry();
    const dummySourceRegistry = {} as SourceRegistryContract;
    const runner = new IngestionRunner(
      executor,
      connectorRegistry,
      dummySourceRegistry
    );

    const observedAt = new Date("2026-12-18T08:00:00Z");
    const batch: IngestionBatch = {
      sourceId: "src-idemp-1",
      connectorKey: "sepa-zip",
      origen: "prueba",
      defaultVerificacion: "verificado",
      fetchedAt: observedAt,
      merchants: [
        {
          externalRef: "sepa:10:1",
          name: "Mayorista Alfa",
          establishmentTypeHint: "mayorista",
          rawData: { sepa: true },
        },
        {
          externalRef: "sepa:20:1",
          name: "Mayorista Beta",
          establishmentTypeHint: "mayorista",
          rawData: { sepa: true },
        },
      ],
      branches: [],
      listings: [
        {
          externalId: "10:1:102:7790070411710",
          merchantExternalRef: "sepa:10:1",
          rawTitle: "Arroz Largo Fino 1 kg",
          gtin: "7790070411710",
          brand: "Alfa",
          unitPrice: "1850.00",
          currency: "ARS",
          origen: "prueba",
          verificacion: "verificado",
          availabilityStatus: "desconocido",
          observedAt,
          rawData: { gtin: "7790070411710" },
        },
        {
          externalId: "20:1:201:7790070411710",
          merchantExternalRef: "sepa:20:1",
          rawTitle: "Arroz Largo Fino 1 kg",
          gtin: "7790070411710",
          brand: "Alfa",
          unitPrice: "1790.00",
          currency: "ARS",
          origen: "prueba",
          verificacion: "verificado",
          availabilityStatus: "desconocido",
          observedAt,
          rawData: { gtin: "7790070411710" },
        },
      ],
    };

    const run1 = await runner.persistBatch(batch, observedAt);
    assert.equal(run1.merchantsInserted, 2);
    assert.equal(run1.listingsInserted, 2);
    assert.equal(run1.listingsUpdated, 0);
    assert.equal(run1.priceHistoryRecorded, 2);
    assert.equal(state.products.length, 1, "El mismo EAN-13 debe crear un único producto normalizado.");
    assert.equal(
      state.listings[0].productId,
      state.listings[1].productId,
      "Ambos mayoristas deben quedar vinculados al mismo product_id."
    );

    // Segunda corrida idéntica -> actualiza sin duplicar filas ni inflar price_history
    const run2 = await runner.persistBatch(batch, new Date("2026-12-18T09:00:00Z"));
    assert.equal(run2.merchantsInserted, 0);
    assert.equal(run2.merchantsUpdated, 2);
    assert.equal(run2.listingsInserted, 0);
    assert.equal(run2.listingsUpdated, 2);
    assert.equal(run2.priceHistoryRecorded, 0);
    assert.equal(state.listings.length, 2, "No deben duplicarse publicaciones en listings.");
    assert.equal(state.products.length, 1, "No deben duplicarse productos en products.");
  });

  it("price_only inyecta skipOutOfStock:false en vtex-catalog-api y emite SKU agotado con Price:0", async () => {
    let seenSkipOutOfStock: unknown = "unset";
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            productId: "684244",
            productName: "Flan dulce de leche Exquisita sobre 40 g.",
            brand: "Exquisita",
            categories: ["/Almacén/Para Preparar/Flanes/"],
            link: "https://tienda-vtex.invalid/flan-ddl-40g/p",
            items: [
              {
                itemId: "0071312",
                nameComplete: "Flan dulce de leche Exquisita sobre 40 g.",
                ean: "7790070413130",
                sellers: [
                  {
                    sellerId: "1",
                    sellerDefault: true,
                    commertialOffer: {
                      Price: 0,
                      AvailableQuantity: 0,
                      IsAvailable: false,
                    },
                  },
                ],
              },
            ],
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const realAdapter = new VtexCatalogApiAdapter({ fetchFn: mockFetch });
    const spyAdapter = {
      metadata: realAdapter.metadata,
      validateConfig: (c: unknown) => realAdapter.validateConfig(c),
      fetchBatch: async (ctx: Parameters<VtexCatalogApiAdapter["fetchBatch"]>[0]) => {
        seenSkipOutOfStock = ctx.source.config.skipOutOfStock;
        return realAdapter.fetchBatch(ctx);
      },
    };

    const connectorRegistry = new InMemoryConnectorRegistry();
    connectorRegistry.register(spyAdapter);

    const source: SourceDescriptor = {
      id: "src-vtex-price-only",
      connectorKey: "vtex-catalog-api",
      name: "Tienda VTEX Test",
      sourceType: "vtex_catalog_api",
      status: "activo",
      metadata: {},
      config: {
        baseUrl: "https://tienda-vtex.invalid",
        merchantName: "Tienda VTEX",
        merchantExternalRef: "vtex:tienda-vtex.invalid",
        origen: "prueba",
        defaultVerificacion: "no_verificado",
        queries: ["fq=alternateIds_Ean:7790070413130"],
        maxPagesPerQuery: 1,
        maxListingsPerRun: 10,
        delayMs: 0,
        skipOutOfStock: true,
      },
    };
    const mockSourceRegistry = {
      getById: async (id: string) => (id === source.id ? source : null),
    } as unknown as SourceRegistryContract;

    const { executor, state } = createInMemoryRunnerExecutor();
    const runner = new IngestionRunner(executor, connectorRegistry, mockSourceRegistry);

    // 1. Con runMode='price_only', runner inyecta skipOutOfStock:false y descarta el agotado nuevo ($0)
    const report = await runner.runSource(source.id, { runMode: "price_only" });
    assert.equal(seenSkipOutOfStock, false);
    assert.equal(report.listingsInserted, 0);
    assert.equal(report.listingsSkipped, 1);
    assert.equal(state.listings.length, 0);

    // 2. El adaptador directo con skipOutOfStock:false emite unitPrice='0.00' + reportedZeroPrice:true
    const directBatch = await realAdapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        ...source,
        config: { ...source.config, skipOutOfStock: false } as never,
      },
    });
    assert.equal(directBatch.listings.length, 1);
    assert.equal(directBatch.listings[0].externalId, "71312");
    assert.equal(directBatch.listings[0].availabilityStatus, "no_disponible");
    assert.equal(directBatch.listings[0].unitPrice, "0.00");
    assert.equal(directBatch.listings[0].rawData.reportedZeroPrice, true);
  });

  it("SKU no_disponible con Price:0 preserva último unit_price válido en listings y price_history sin duplicar si ya estaba agotado", async () => {
    const { executor, state } = createInMemoryRunnerExecutor();
    const runner = new IngestionRunner(
      executor,
      new InMemoryConnectorRegistry(),
      {} as SourceRegistryContract
    );

    const t1 = new Date("2026-12-20T07:00:00Z");
    const t2 = new Date("2026-12-21T07:00:00Z");
    const t3 = new Date("2026-12-22T07:00:00Z");

    // Carga inicial disponible a $1400.00
    const initialBatch: IngestionBatch = {
      sourceId: "src-vtex-oos",
      connectorKey: "vtex-catalog-api",
      origen: "prueba",
      defaultVerificacion: "no_verificado",
      fetchedAt: t1,
      merchants: [
        {
          externalRef: "vtex:test-chain",
          name: "Cadena Test",
          establishmentTypeHint: "supermercado",
          rawData: {},
        },
      ],
      branches: [],
      listings: [
        {
          externalId: "71312",
          merchantExternalRef: "vtex:test-chain",
          rawTitle: "Flan dulce de leche Exquisita sobre 40 g.",
          gtin: "7790070413130",
          unitPrice: "1400.00",
          currency: "ARS",
          origen: "prueba",
          verificacion: "no_verificado",
          availabilityStatus: "disponible",
          observedAt: t1,
          rawData: { platform: "vtex_catalog_api", itemId: "71312" },
        },
      ],
    };
    const r1 = await runner.persistBatch(initialBatch, t1, { runMode: "default" });
    assert.equal(r1.listingsInserted, 1);
    assert.equal(state.priceHistory.length, 1);
    assert.equal(state.listings[0].unitPrice, "1400.00");

    // Se agota con Price: 0 (tanto en unlocked como simulando locked en segunda prueba)
    const oosZeroBatch: IngestionBatch = {
      ...initialBatch,
      fetchedAt: t2,
      listings: [
        {
          ...initialBatch.listings[0],
          unitPrice: "0.00",
          availabilityStatus: "no_disponible",
          observedAt: t2,
          rawData: {
            platform: "vtex_catalog_api",
            itemId: "71312",
            reportedZeroPrice: true,
          },
        },
        // Nuevo SKU agotado con $0 -> debe descartarse
        {
          externalId: "99999",
          merchantExternalRef: "vtex:test-chain",
          rawTitle: "SKU Nuevo Agotado",
          unitPrice: "0.00",
          currency: "ARS",
          origen: "prueba",
          verificacion: "no_verificado",
          availabilityStatus: "no_disponible",
          observedAt: t2,
          rawData: { platform: "vtex_catalog_api", reportedZeroPrice: true },
        },
      ],
    };

    const r2 = await runner.persistBatch(oosZeroBatch, t2, { runMode: "price_only" });
    assert.equal(r2.listingsInserted, 0);
    assert.equal(r2.listingsUpdated, 1);
    assert.equal(r2.listingsSkipped, 1);
    assert.equal(r2.priceHistoryRecorded, 1);
    assert.equal(state.listings.length, 1);
    assert.equal(state.listings[0].availabilityStatus, "no_disponible");
    assert.equal(state.listings[0].unitPrice, "1400.00", "Nunca debe pisar unit_price con 0.00");
    assert.equal((state.listings[0].rawData as Record<string, unknown>).reportedZeroPrice, true);
    assert.equal(state.priceHistory.length, 2);
    assert.equal(state.priceHistory[1].price, "1400.00", "price_history debe guardar el último precio válido");

    // Re-ejecución estando YA no_disponible con Price: 0 -> NO duplica price_history ni pisa precio
    const oosRepeatBatch: IngestionBatch = {
      ...oosZeroBatch,
      fetchedAt: t3,
      listings: [{ ...oosZeroBatch.listings[0], observedAt: t3 }],
    };
    const r3 = await runner.persistBatch(oosRepeatBatch, t3, { runMode: "price_only" });
    assert.equal(r3.priceHistoryRecorded, 0);
    assert.equal(state.priceHistory.length, 2);
    assert.equal(state.listings[0].unitPrice, "1400.00");
    assert.equal(state.listings[0].availabilityStatus, "no_disponible");
  });

  it("bulk update en toUpdateFull y toUpdateLockedPrice usa execute() en bloque, hace fallback ante error y protege verificacion='verificado'", async () => {
    const { executor: baseExec, state } = createInMemoryRunnerExecutor();
    let executeCalls = 0;
    let failExecute = false;
    let rowUpdateCalls = 0;

    const bulkExecutor = {
      ...baseExec,
      execute: async () => {
        executeCalls += 1;
        if (failExecute) {
          throw new Error("simulated bulk update failure");
        }
        return { rows: [] };
      },
      update: (table: unknown) => {
        const inner = (baseExec.update as unknown as (t: unknown) => {
          set: (p: Record<string, unknown>) => { where: () => Promise<unknown[]> };
        })(table);
        return {
          set: (patch: Record<string, unknown>) => {
            const innerSet = inner.set(patch);
            return {
              where: () => {
                if (table === listings) rowUpdateCalls += 1;
                return innerSet.where();
              },
            };
          },
        };
      },
    } as unknown as IngestionDbExecutor;

    const runner = new IngestionRunner(
      bulkExecutor,
      new InMemoryConnectorRegistry(),
      {} as SourceRegistryContract
    );

    const t1 = new Date("2026-12-20T07:00:00Z");
    const t2 = new Date("2026-12-21T07:00:00Z");
    const t3 = new Date("2026-12-22T07:00:00Z");

    const baseBatch: IngestionBatch = {
      sourceId: "src-bulk-test",
      connectorKey: "vtex-catalog-api",
      origen: "prueba",
      defaultVerificacion: "verificado",
      fetchedAt: t1,
      merchants: [
        {
          externalRef: "vtex:bulk-chain",
          name: "Cadena Bulk",
          establishmentTypeHint: "supermercado",
          rawData: {},
        },
      ],
      branches: [],
      listings: [
        {
          externalId: "1001",
          merchantExternalRef: "vtex:bulk-chain",
          rawTitle: "Producto Unlocked 1",
          unitPrice: "1000.00",
          currency: "ARS",
          origen: "prueba",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: t1,
          rawData: { platform: "vtex_catalog_api" },
        },
        {
          externalId: "1002",
          merchantExternalRef: "vtex:bulk-chain",
          rawTitle: "Producto Locked 2",
          unitPrice: "2000.00",
          currency: "ARS",
          origen: "prueba",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: t1,
          rawData: { platform: "vtex_catalog_api" },
        },
      ],
    };

    const r1 = await runner.persistBatch(baseBatch, t1, { runMode: "default" });
    assert.equal(r1.listingsInserted, 2);
    // Bloquear el segundo listing para ejercitar `toUpdateLockedPrice`
    state.listings[1].mappingLocked = true;

    // 1. Entrante con `no_verificado` sobre listings `verificado` sin cambio de precio -> NO degrada ni inserta price_history
    const noChangeVerifBatch: IngestionBatch = {
      ...baseBatch,
      fetchedAt: t2,
      listings: baseBatch.listings.map((l) => ({
        ...l,
        verificacion: "no_verificado" as const,
        observedAt: t2,
      })),
    };
    const rVerif = await runner.persistBatch(noChangeVerifBatch, t2, {
      runMode: "price_only",
    });
    assert.equal(rVerif.priceHistoryRecorded, 0, "No debe registrar historial por no_verificado sobre verificado");
    assert.equal(state.listings[0].verificacion, "verificado");
    assert.equal(state.listings[1].verificacion, "verificado");

    // 2. Cambio real de precio en ambos -> usa `execute()` en bloque (1 call para full + 1 call para locked) sin updates fila-por-fila
    executeCalls = 0;
    rowUpdateCalls = 0;
    const priceChangeBatch: IngestionBatch = {
      ...baseBatch,
      fetchedAt: t2,
      listings: [
        {
          ...baseBatch.listings[0],
          unitPrice: "1100.00",
          verificacion: "no_verificado",
          observedAt: t2,
        },
        {
          ...baseBatch.listings[1],
          unitPrice: "2100.00",
          verificacion: "no_verificado",
          observedAt: t2,
        },
      ],
    };
    const rBulk = await runner.persistBatch(priceChangeBatch, t2, {
      runMode: "price_only",
    });
    assert.equal(rBulk.listingsUpdated, 2);
    assert.equal(rBulk.listingsFailed, 0);
    assert.equal(executeCalls, 2, "Debe ejecutar 1 bulk UPDATE para full y 1 para locked");
    assert.equal(rowUpdateCalls, 0, "No debe caer a updates fila-por-fila cuando bulk tiene éxito");
    assert.equal(rBulk.priceHistoryRecorded, 2);
    assert.equal(state.priceHistory[state.priceHistory.length - 1].verificacion, "verificado");

    // 3. Fallback fila-por-fila cuando bulk `execute()` falla
    failExecute = true;
    executeCalls = 0;
    rowUpdateCalls = 0;
    const fallbackBatch: IngestionBatch = {
      ...baseBatch,
      fetchedAt: t3,
      listings: [
        { ...baseBatch.listings[0], unitPrice: "1200.00", observedAt: t3 },
        { ...baseBatch.listings[1], unitPrice: "2200.00", observedAt: t3 },
      ],
    };
    const rFallback = await runner.persistBatch(fallbackBatch, t3, {
      runMode: "price_only",
    });
    assert.equal(rFallback.listingsUpdated, 2);
    assert.equal(rFallback.listingsFailed, 0);
    assert.equal(executeCalls, 2);
    assert.equal(rowUpdateCalls, 2, "Debe hacer fallback fila-por-fila si falla el lote");
  });

  it("daily-sync parsea --sources, --skip-finalize y --finalize-only y particiona exactamente las 11 fuentes VTEX en 3 grupos", () => {
    const parsed = parseDailySyncArgs([
      "--price-only",
      "--sources=jumbo,disco,vea",
      "--skip-finalize",
      "--dry-run",
    ]);
    assert.equal(parsed.runMode, "price_only");
    assert.deepEqual(parsed.sourcesFilter, ["jumbo", "disco", "vea"]);
    assert.equal(parsed.skipFinalize, true);
    assert.equal(parsed.finalizeOnly, false);
    assert.equal(parsed.dryRun, true);

    const parsedFin = parseDailySyncArgs(["--finalize-only", "--dry-run"]);
    assert.equal(parsedFin.finalizeOnly, true);
    assert.equal(parsedFin.dryRun, true);

    const all11 = [
      { name: "Carrefour (VTEX Catalog API)", config: { merchantName: "Carrefour", merchantExternalRef: "vtex:carrefour.com.ar" } },
      { name: "Jumbo Argentina (VTEX Catalog API)", config: { merchantName: "Jumbo Argentina", merchantExternalRef: "vtex:jumbo.com.ar" } },
      { name: "Disco Argentina (VTEX Catalog API)", config: { merchantName: "Disco Argentina", merchantExternalRef: "vtex:disco.com.ar" } },
      { name: "Vea Argentina (VTEX Catalog API)", config: { merchantName: "Vea Argentina", merchantExternalRef: "vtex:vea.com.ar" } },
      { name: "MasOnline (VTEX Catalog API)", config: { merchantName: "MasOnline", merchantExternalRef: "vtex:masonline.com.ar" } },
      { name: "Supermercados DIA (VTEX Catalog API)", config: { merchantName: "Supermercados DIA", merchantExternalRef: "vtex:diaonline.supermercadosdia.com.ar" } },
      { name: "Toledo Digital (VTEX Catalog API)", config: { merchantName: "Toledo Digital", merchantExternalRef: "vtex:toledodigital.com.ar" } },
      { name: "Cordiez (VTEX Catalog API)", config: { merchantName: "Cordiez", merchantExternalRef: "vtex:cordiez.com.ar" } },
      { name: "Josimar (VTEX Catalog API)", config: { merchantName: "Josimar", merchantExternalRef: "vtex:josimar.com.ar" } },
      { name: "Farmaplus (VTEX Catalog API)", config: { merchantName: "Farmaplus", merchantExternalRef: "vtex:farmaplus.com.ar" } },
      { name: "Puppis (VTEX Catalog API)", config: { merchantName: "Puppis", merchantExternalRef: "vtex:puppis.com.ar" } },
    ];

    const cencosud = filterSourcesByTokens(all11, ["jumbo", "disco", "vea"]);
    const grandes = filterSourcesByTokens(all11, ["carrefour", "masonline", "dia"]);
    const resto = filterSourcesByTokens(all11, ["cordiez", "toledo", "josimar", "farmaplus", "puppis"]);

    assert.equal(cencosud.length, 3);
    assert.equal(grandes.length, 3);
    assert.equal(resto.length, 5);
    const union = new Set([...cencosud, ...grandes, ...resto].map((s) => s.name));
    assert.equal(union.size, 11, "Los 3 grupos deben cubrir exactamente las 11 fuentes sin solapamiento");
    assert.equal(filterSourcesByTokens(all11, []).length, 11, "Sin filtro debe devolver todas");
  });

  it("CsvSnapshotAdapter valida checksum SHA-256 para evitar escrituras duplicadas sin cambios", async () => {
    const csv = [
      "external_id,raw_title,unit_price,source_url,gtin,brand",
      "pop-1,Yerba Mate Test 500g,3200.00,https://tienda-snap.invalid/p/1,7790070411710,MarcaX",
    ].join("\n");
    const checksum = computeSnapshotChecksum(csv);
    const mockFetch: typeof fetch = async () =>
      new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } });
    const adapter = new CsvSnapshotAdapter({ fetchFn: mockFetch });

    const baseSource: SourceDescriptor = {
      id: "src-snap-1",
      connectorKey: "csv-snapshot",
      name: "Snapshot No-VTEX Test",
      sourceType: "csv_snapshot",
      status: "activo",
      metadata: {},
      config: {
        merchantName: "Distribuidora Pop",
        merchantExternalRef: "snap:pop",
        csvUrl: "https://tienda-snap.invalid/catalog.csv",
        origen: "prueba",
        defaultVerificacion: "no_verificado",
      },
    };

    const first = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: baseSource as never,
    });
    assert.equal(first.listings.length, 1);
    assert.equal(first.metadata?.unchangedChecksum, false);
    assert.equal(first.metadata?.checksum, checksum);

    // Mismo checksum -> 0 listings (no infla price_history)
    const second = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        ...baseSource,
        config: { ...baseSource.config, lastChecksum: checksum },
      } as never,
    });
    assert.equal(second.listings.length, 0);
    assert.equal(second.metadata?.unchangedChecksum, true);
  });

  it("WebJsonLdRefreshAdapter parsea JSON-LD (multi-oferta #1), TiendaNube LS.variants y OpenGraph con corte limpio en 403", async () => {
    // 1. WooCommerce HTML con 2 ofertas JSON-LD (como Distribuidora Pop externalId '92270#1')
    const popHtml = `<html><head><script type="application/ld+json">{
      "@context":"https://schema.org","@type":"Product","name":"Chocolate Marroc",
      "offers":[
        {"@type":"Offer","price":"15000.00","priceCurrency":"ARS","availability":"https://schema.org/InStock","url":"https://pop.invalid/p?v=0"},
        {"@type":"Offer","price":"17136.00","priceCurrency":"ARS","availability":"https://schema.org/InStock","url":"https://pop.invalid/p?v=1"}
      ]
    }</script></head></html>`;
    const popParsed = parseProductPriceAndStockFromHtml(popHtml, { externalId: "92270#1" });
    assert.equal(popParsed?.unitPrice, "17136.00");
    assert.equal(popParsed?.availabilityStatus, "disponible");
    assert.equal(popParsed?.parserSource, "jsonld");

    // 2. TiendaNube LS.variants sin JSON-LD
    const tnHtml = `<html><head><meta property="og:title" content="Bocaditos 500g"></head><body><script>LS.variants = [{"id":1,"sku":"TN1589","price_number":8315,"available":true}];</script></body></html>`;
    const tnParsed = parseProductPriceAndStockFromHtml(tnHtml, { externalId: "TN1589" });
    assert.equal(tnParsed?.unitPrice, "8315.00");
    assert.equal(tnParsed?.availabilityStatus, "disponible");
    assert.equal(tnParsed?.parserSource, "tiendanube_ls");

    // 3. OpenGraph meta fallback
    const ogHtml = `<html><head><meta property="og:title" content="Mix Frutos"><meta property="product:price:amount" content="4250.50"><meta property="product:availability" content="out of stock"></head></html>`;
    const ogParsed = parseProductPriceAndStockFromHtml(ogHtml);
    assert.equal(ogParsed?.unitPrice, "4250.50");
    assert.equal(ogParsed?.availabilityStatus, "no_disponible");
    assert.equal(ogParsed?.parserSource, "opengraph");

    // 4. Adaptador fetchBatch con mock fetch + corte limpio ante 3x HTTP 403
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      if (url.includes("/ok")) return new Response(tnHtml, { status: 200 });
      return new Response("Forbidden", { status: 403 });
    };
    const adapter = new WebJsonLdRefreshAdapter({ fetchFn: mockFetch });
    const batch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-tn-refresh",
        connectorKey: "web-jsonld-refresh",
        name: "TiendaNube Test",
        sourceType: "web_jsonld_refresh",
        status: "activo",
        metadata: {},
        config: {
          baseUrl: "https://tn-test.invalid",
          merchantName: "TiendaNube Test",
          merchantExternalRef: "tn-test",
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          delayMs: 0,
          trackedListings: [
            { externalId: "TN1589", sourceUrl: "https://tn-test.invalid/ok", rawTitle: "Bocaditos 500g" },
            { externalId: "TN2", sourceUrl: "https://tn-test.invalid/b1", rawTitle: "B1" },
            { externalId: "TN3", sourceUrl: "https://tn-test.invalid/b2", rawTitle: "B2" },
            { externalId: "TN4", sourceUrl: "https://tn-test.invalid/b3", rawTitle: "B3" },
            { externalId: "TN5", sourceUrl: "https://tn-test.invalid/b4", rawTitle: "B4" },
          ],
        },
      },
    });
    assert.equal(batch.listings.length, 1);
    assert.equal(batch.listings[0].externalId, "TN1589");
    assert.equal(batch.listings[0].unitPrice, "8315.00");
    assert.equal(batch.metadata?.stoppedEarlyReason, "http_403");
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gzipSync } from "node:zlib";

import { formatArs, formatMissingReason } from "@/components/formatters";
import { normalizeArgentineMeasure } from "@/modules/catalog/normalize";
import {
  listings,
  merchantBranches,
  merchants,
  priceHistory,
  products,
  shippingOptions,
  volumePriceTiers,
} from "@/modules/db/schema";
import {
  ATYPICAL_ORIGIN_UNIT_FLAG,
  detectAtypicalOriginUnits,
  detectCrossMerchantPriceOutliers,
  detectSingleMerchantExtremeLowPrices,
} from "@/modules/pricing-history";
import {
  buildExpandedSpanishTsQuery,
  computeComparableUnitPrice,
  extractPrimaryRankingTerm,
} from "@/modules/search-lists";

import {
  createDefaultConnectorRegistry,
  IngestionRunner,
  InMemoryConnectorRegistry,
  isPathAllowedByRobots,
  maybeGunzipBuffer,
  parseRobotsTxt,
  parseSepaChainCsvs,
  parseSitemapXml,
  shouldRecordPriceHistoryOnUpdate,
  SitemapJsonLdAdapter,
  type IngestionBatch,
  type IngestionDbExecutor,
  type SourceDescriptor,
  type SourceRegistryContract,
} from "../index";

function createSmartHistoryMockExecutor() {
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
    throw new Error("Tabla no soportada en mock");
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
          return store.map((r) => ({ ...r }));
        };
        return {
          where: () => {
            const data = rows();
            const p = Promise.resolve(data) as Promise<unknown[]> & {
              limit: (n: number) => Promise<unknown[]>;
            };
            p.limit = (n: number) => Promise.resolve(data.slice(0, n));
            return p;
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
          const row = { id: nextId("row"), manualEstablishmentType: null, ...item };
          store.push(row);
          return row;
        });
        const p = Promise.resolve(inserted) as unknown as Promise<
          Array<Record<string, unknown>>
        > & {
          returning: () => Promise<Array<Record<string, unknown>>>;
        };
        p.returning = () => Promise.resolve(inserted);
        return p;
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          const store = getStore(table);
          for (const row of store) {
            Object.assign(row, patch);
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

describe("Fase 6C — sitemap-jsonld, smart price_history, outliers, SEPA sucursal y FTS abreviaturas", () => {
  it("el registro estándar expone los 6 conectores incluyendo sitemap-jsonld", () => {
    const registry = createDefaultConnectorRegistry();
    const keys = registry.list().map((m) => m.key);
    assert.equal(keys.length, 6);
    assert.ok(keys.includes("sitemap-jsonld"));
    assert.ok(keys.includes("sepa-zip"));
    assert.ok(keys.includes("woocommerce-store-api"));
  });

  it("sitemap-jsonld parsea sitemap_index + .xml.gz, respeta robots.txt, delayMs, SSRF y corta limpio en 429/403", async () => {
    // 1. robots.txt RFC 9309
    const robotsText = [
      "User-agent: AhrefsBot",
      "Disallow: /",
      "",
      "User-agent: *",
      "Disallow: /wp-json/",
      "Disallow: /privado/",
      "Allow: /producto/",
      "Crawl-delay: 1",
    ].join("\n");
    const parsedRobots = parseRobotsTxt(robotsText);
    assert.equal(isPathAllowedByRobots("/producto/arroz-1kg/", parsedRobots), true);
    assert.equal(isPathAllowedByRobots("/wp-json/wc/store/products", parsedRobots), false);
    assert.equal(isPathAllowedByRobots("/privado/secreto", parsedRobots), false);
    assert.equal(parsedRobots.crawlDelayMs, 1000);

    // 2. .xml.gz y sitemapindex
    const subXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset>
        <url><loc>https://tienda-test.invalid/producto/item-1/</loc></url>
        <url><loc>https://tienda-test.invalid/privado/oculto/</loc></url>
        <url><loc>https://tienda-test.invalid/producto/item-2/</loc></url>
        <url><loc>https://tienda-test.invalid/producto/item-3/</loc></url>
      </urlset>`;
    const gzBuf = gzipSync(Buffer.from(subXml, "utf8"));
    assert.equal(
      parseSitemapXml(maybeGunzipBuffer(gzBuf, "https://tienda-test.invalid/product-sitemap1.xml.gz")).locs.length,
      4
    );

    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sitemapindex>
        <sitemap><loc>https://tienda-test.invalid/post-sitemap.xml</loc></sitemap>
        <sitemap><loc>https://tienda-test.invalid/product-sitemap1.xml.gz</loc></sitemap>
      </sitemapindex>`;

    const sleepCalls: number[] = [];
    const fetchedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      fetchedUrls.push(url);

      if (url.endsWith("/robots.txt")) {
        return new Response(robotsText, { status: 200 });
      }
      if (url.endsWith("/sitemap_index.xml")) {
        return new Response(indexXml, { status: 200 });
      }
      if (url.endsWith("/product-sitemap1.xml.gz")) {
        return new Response(new Uint8Array(gzBuf), {
          status: 200,
          headers: { "Content-Type": "application/gzip" },
        });
      }
      if (url.endsWith("/producto/item-1/")) {
        const html = `<html><head><script type="application/ld+json">${JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name: "Yerba Mate &amp; Hierbas 500 g",
          gtin13: "7790070411710",
          brand: { "@type": "Brand", name: "Marca Test" },
          offers: {
            "@type": "Offer",
            price: "2850.00",
            priceCurrency: "ARS",
            availability: "https://schema.org/InStock",
            url,
            shippingDetails: {
              "@type": "OfferShippingDetails",
              shippingRate: { "@type": "MonetaryAmount", value: "3500", currency: "ARS" },
            },
          },
        })}</script></head></html>`;
        return new Response(html, { status: 200 });
      }
      if (url.endsWith("/producto/item-2/")) {
        // Simula rate-limit 429 -> debe cortar limpio sin pedir item-3
        return new Response("Too Many Requests", { status: 429 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new SitemapJsonLdAdapter({
      fetchFn: mockFetch,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    // SSRF bloqueado
    assert.equal(
      adapter.validateConfig({
        sitemapUrl: "http://127.0.0.1/sitemap.xml",
        origen: "prueba",
        defaultVerificacion: "no_verificado",
      }).valid,
      false
    );

    const source: SourceDescriptor<
      Parameters<SitemapJsonLdAdapter["fetchBatch"]>[0]["source"]["config"]
    > = {
      id: "src-sm-1",
      connectorKey: "sitemap-jsonld",
      name: "Tienda Test Sitemap",
      sourceType: "sitemap_jsonld",
      status: "activo",
      metadata: {},
      config: {
        sitemapUrl: "https://tienda-test.invalid/sitemap_index.xml",
        origen: "prueba",
        defaultVerificacion: "no_verificado",
        subSitemapIncludePatterns: ["product"],
        includePatterns: ["/producto/"],
        maxUrlsPerRun: 10,
        delayMs: 600,
        merchantFallbackName: "Tienda Test",
      },
    };

    const batch = await adapter.fetchBatch({ source, requestedAt: new Date() });
    assert.equal(batch.listings.length, 1);
    assert.equal(batch.listings[0].rawTitle, "Yerba Mate & Hierbas 500 g");
    assert.equal(batch.listings[0].unitPrice, "2850.00");
    assert.equal(batch.listings[0].gtin, "7790070411710");
    assert.equal(batch.listings[0].availabilityStatus, "disponible");
    assert.equal(batch.listings[0].shippingOptions?.[0]?.costType, "tarifa_publicada");
    assert.equal(batch.listings[0].shippingOptions?.[0]?.cost, "3500.00");
    // Respetó Crawl-delay (1000ms > 600ms)
    assert.deepEqual(sleepCalls, [1000]);
    // Cortó limpio en 429 sin pedir item-3 ni /privado/
    assert.equal(batch.metadata?.stoppedEarlyReason, "http_429");
    assert.equal(
      fetchedUrls.some((u) => u.includes("item-3") || u.includes("/privado/")),
      false
    );
  });

  it("smart price_history no inserta duplicados si solo cambia observedAt, pero sí registra si cambia precio/stock/verificacion", async () => {
    assert.equal(
      shouldRecordPriceHistoryOnUpdate(
        { unitPrice: "1500.00", currency: "ARS", verificacion: "verificado", availabilityStatus: "desconocido" },
        { unitPrice: "1500", currency: "ARS", verificacion: "verificado", availabilityStatus: "desconocido" }
      ),
      false
    );
    assert.equal(
      shouldRecordPriceHistoryOnUpdate(
        { unitPrice: "1500.00", currency: "ARS", verificacion: "verificado", availabilityStatus: "desconocido" },
        { unitPrice: "1600.00", currency: "ARS", verificacion: "verificado", availabilityStatus: "desconocido" }
      ),
      true
    );

    const { executor, state } = createSmartHistoryMockExecutor();
    const runner = new IngestionRunner(
      executor,
      new InMemoryConnectorRegistry(),
      {} as SourceRegistryContract
    );

    const makeBatch = (observedAt: Date, price: string): IngestionBatch => ({
      sourceId: "src-1",
      connectorKey: "sitemap-jsonld",
      origen: "prueba",
      defaultVerificacion: "no_verificado",
      fetchedAt: observedAt,
      merchants: [{ externalRef: "m:1", name: "Comercio Uno", rawData: {} }],
      branches: [],
      listings: [
        {
          externalId: "ext:1",
          merchantExternalRef: "m:1",
          rawTitle: "Arroz 1 kg",
          unitPrice: price,
          currency: "ARS",
          origen: "prueba",
          verificacion: "no_verificado",
          availabilityStatus: "disponible",
          observedAt,
          rawData: {},
        },
      ],
    });

    const day1 = new Date("2026-12-17T10:00:00Z");
    const day2 = new Date("2026-12-18T10:00:00Z");
    const day3 = new Date("2026-12-19T10:00:00Z");

    // Día 1: inserta listing + 1 fila en price_history
    const r1 = await runner.persistBatch(makeBatch(day1, "1500.00"));
    assert.equal(r1.listingsInserted, 1);
    assert.equal(r1.priceHistoryRecorded, 1);
    assert.equal(state.priceHistory.length, 1);

    // Día 2: MISMO precio/stock/verificacion, solo cambia observedAt -> 0 nuevas filas en price_history!
    const r2 = await runner.persistBatch(makeBatch(day2, "1500.00"));
    assert.equal(r2.listingsInserted, 0);
    assert.equal(r2.listingsUpdated, 1);
    assert.equal(r2.priceHistoryRecorded, 0);
    assert.equal(state.priceHistory.length, 1);
    assert.equal((state.listings[0].observedAt as Date).toISOString(), day2.toISOString());

    // Día 3: CAMBIA el precio -> registra 1 nueva fila en price_history!
    const r3 = await runner.persistBatch(makeBatch(day3, "1650.00"));
    assert.equal(r3.priceHistoryRecorded, 1);
    assert.equal(state.priceHistory.length, 2);
  });

  it("detectCrossMerchantPriceOutliers y detectSingleMerchantExtremeLowPrices detectan anomalías sin alterar montos", () => {
    const cross = detectCrossMerchantPriceOutliers([
      { id: "l1", productId: "p1", merchantId: "m1", rawTitle: "Gaseosa 2.25L", unitPrice: 2400, verificacion: "verificado", qualityFlags: [] },
      { id: "l2", productId: "p1", merchantId: "m2", rawTitle: "Gaseosa 2.25L", unitPrice: 2500, verificacion: "verificado", qualityFlags: [] },
      // Caja x 6 mal cargada como unidad (> 250% de mediana)
      { id: "l3", productId: "p1", merchantId: "m3", rawTitle: "Gaseosa 2.25L pack", unitPrice: 14500, verificacion: "verificado", qualityFlags: [] },
      // Ítem (z) excluido del cálculo de outliers cross-merchant
      { id: "l4", productId: "p1", merchantId: "m4", rawTitle: "Gaseosa 2.25L (z)", unitPrice: 300, verificacion: "no_verificado", qualityFlags: ["possible_discontinued_erp_suffix_z"] },
    ]);
    assert.equal(cross.length, 1);
    assert.equal(cross[0].listingId, "l3");
    assert.equal(cross[0].direction, "too_high");

    const single = detectSingleMerchantExtremeLowPrices([
      { id: "s1", productId: "p-solo-1", merchantId: "m1", rawTitle: "CHOC NESTLE CRUNCH U X100G", unitPrice: 90, verificacion: "verificado", qualityFlags: [] },
      { id: "s2", productId: "p-solo-2", merchantId: "m1", rawTitle: "YERBA LIEBIG C.PALO 500 kg", unitPrice: 3359.88, verificacion: "verificado", qualityFlags: [] },
      // Básicos legítimos y golosinas chicas NO se marcan
      { id: "s3", productId: "p-solo-3", merchantId: "m1", rawTitle: "ARROZ LARGO FINO 1 KG", unitPrice: 1150, verificacion: "verificado", qualityFlags: [] },
      { id: "s4", productId: "p-solo-4", merchantId: "m1", rawTitle: "CARAMELO SUGUS 5 g", unitPrice: 50, verificacion: "verificado", qualityFlags: [] },
    ]);
    assert.deepEqual(
      single.map((x) => x.listingId),
      ["s1"]
    );

    const atypicalUnits = detectAtypicalOriginUnits([
      { id: "u1", productId: "p-u1", merchantId: "m1", rawTitle: "YERBA LIEBIG C.PALO 500 kg", unitPrice: 3359.88, verificacion: "verificado", qualityFlags: [] },
      { id: "u2", productId: "p-u2", merchantId: "m1", rawTitle: "CREMA DE LECHE PAUST ILOLAY X200L", unitPrice: 3639.99, verificacion: "verificado", qualityFlags: [] },
      { id: "u3", productId: "p-u3", merchantId: "m1", rawTitle: "HARINA 0000 BOLSA 25 KG", unitPrice: 22000, verificacion: "verificado", qualityFlags: [] },
    ]);
    assert.deepEqual(
      atypicalUnits.map((x) => x.listingId),
      ["u1", "u2"]
    );

    // Suprime $/kg y $/l absurdos ante `unidad_atipica_origen` o resguardo defensivo (>=50 kg/l y < $50/kg)
    assert.equal(
      computeComparableUnitPrice({
        price: "3359.88",
        rawTitle: "YERBA LIEBIG C.PALO 500 kg",
      }),
      null
    );
    assert.equal(
      computeComparableUnitPrice({
        price: "3359.88",
        rawTitle: "YERBA LIEBIG C.PALO 500 g",
        qualityFlags: [ATYPICAL_ORIGIN_UNIT_FLAG],
      }),
      null
    );
  });

  it("normalizeArgentineMeasure y computeComparableUnitPrice soportan fracciones 1/2, 1/4 y 3/4", () => {
    const grasaMeasure = normalizeArgentineMeasure({
      title: "GRASA DOÑA FLORA 1/2 KG",
    });
    assert.ok(grasaMeasure);
    assert.equal(grasaMeasure.presentationUnit, "kg");
    assert.equal(grasaMeasure.numericQuantity, 0.5);

    const grasaUnitPrice = computeComparableUnitPrice({
      price: "2999.88",
      rawTitle: "GRASA DOÑA FLORA 1/2 KG",
    });
    assert.ok(grasaUnitPrice);
    assert.equal(grasaUnitPrice.baseUnit, "kg");
    assert.equal(grasaUnitPrice.price, 5999.76);

    const cuarto = normalizeArgentineMeasure({ title: "Yerba 1/4 kg" });
    assert.equal(cuarto?.numericQuantity, 0.25);
    assert.equal(cuarto?.presentationUnit, "kg");

    const tresCuartos = normalizeArgentineMeasure({ title: "Vino Botella 3/4 L" });
    assert.equal(tresCuartos?.numericQuantity, 0.75);
    assert.equal(tresCuartos?.presentationUnit, "l");
  });

  it("buildExpandedSpanishTsQuery expande abreviaturas SEPA de forma segura y extractPrimaryRankingTerm detecta accesorios", () => {
    const fideos = buildExpandedSpanishTsQuery("fideos");
    assert.ok(fideos && fideos.includes("fid") && fideos.includes("fideos"));

    const fidMatarazzo = buildExpandedSpanishTsQuery("fideos matarazzo");
    assert.equal(fidMatarazzo, "(fideos | fideo | fid) & matarazzo");

    const galletitas = buildExpandedSpanishTsQuery("galletitas lincoln");
    assert.ok(galletitas && galletitas.includes("gal") && galletitas.includes("galle") && galletitas.includes("& lincoln"));

    const deso = buildExpandedSpanishTsQuery("desodorante rexona");
    assert.ok(deso && deso.includes("deo") && deso.includes("& rexona"));

    // Consultas sin abreviatura o con comillas delegan a websearch_to_tsquery (null)
    assert.equal(buildExpandedSpanishTsQuery("cafe"), null);
    assert.equal(buildExpandedSpanishTsQuery('"fideos matarazzo"'), null);
    assert.equal(buildExpandedSpanishTsQuery("fideos -sin"), null);

    // Ranking de accesorios para "cafe" vs "filtro cafe"
    assert.deepEqual(extractPrimaryRankingTerm("café"), {
      primaryTerm: "cafe",
      penalizeAccessories: true,
    });
    assert.deepEqual(extractPrimaryRankingTerm("filtro cafe"), {
      primaryTerm: "filtro",
      penalizeAccessories: false,
    });
  });

  it("parseSepaChainCsvs prioriza sucursal del primer cordón sobre La Plata cuando maxBranchesPerChain=1", () => {
    const res = parseSepaChainCsvs({
      comercioCsv: [
        "id_comercio|id_bandera|comercio_cuit|comercio_razon_social|comercio_bandera_nombre|comercio_ultima_actualizacion",
        "99|1|30500000001|CADENA TEST S.A.|Cadena Test|2026-12-18T08:00:00Z",
      ].join("\n"),
      sucursalesCsv: [
        "id_comercio|id_bandera|id_sucursal|sucursales_nombre|sucursales_tipo|sucursales_latitud|sucursales_longitud|sucursales_localidad|sucursales_provincia",
        "99|1|1|Sucursal La Plata|Mayorista|-34.9068|-57.9993|TOLOSA|AR-B",
        "99|1|2|Sucursal Avellaneda|Mayorista|-34.6620|-58.3650|AVELLANEDA|AR-B",
      ].join("\n"),
      productosCsv: [
        "id_comercio|id_bandera|id_sucursal|id_producto|productos_descripcion|productos_precio_unitario_con_iva",
        "99|1|1|7790070411710|ARROZ 1 KG|1500.00",
        "99|1|2|7790070411710|ARROZ 1 KG|1490.00",
      ].join("\n"),
      origen: "prueba",
      filterCabaAmbaOnly: true,
      maxBranchesPerChain: 1,
      freshHoursThreshold: 72,
      minPlausiblePriceArs: 10,
      now: new Date("2026-12-18T10:00:00Z"),
    });

    assert.equal(res.branches.length, 1);
    assert.equal(res.branches[0].locality, "AVELLANEDA");
  });

  it("formatters de Fase 6C usan 'No encontrado' y decimales consistentes con alwaysShowCents", () => {
    assert.equal(formatMissingReason("sin_publicacion"), "No encontrado");
    assert.equal(
      formatArs(26459, "ARS", { alwaysShowCents: true }),
      "$ 26.459,00"
    );
    assert.equal(
      formatArs(35501.91, "ARS", { alwaysShowCents: true }),
      "$ 35.501,91"
    );
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { gzipSync } from "node:zlib";

import { formatArs, formatMissingReason, formatStoreName } from "@/components/formatters";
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
  DEFAULT_EXCLUDED_ANOMALY_FLAGS,
  detectCrossMerchantPriceOutliers,
  detectHistoricalPriceJumps,
  detectSingleMerchantUnitPriceOutliers,
  detectStructuralPlaceholders,
  DISCREPANT_PAIR_FLAG,
  HISTORICAL_JUMP_FLAG,
  isStructuralPlaceholderPrice,
  OUTLIER_HIGH_FLAG,
  OUTLIER_LOW_FLAG,
  PLACEHOLDER_PRICE_FLAG,
} from "@/modules/pricing-history";
import {
  buildExpandedSpanishTsQuery,
  computeComparableUnitPrice,
  DEFAULT_EXCLUDED_QUALITY_FLAGS,
  extractPrimaryRankingTerm,
  groupSearchItemsByProduct,
  type SearchResultItem,
} from "@/modules/search-lists";

import {
  createDefaultConnectorRegistry,
  IngestionRunner,
  InMemoryConnectorRegistry,
  isPathAllowedByRobots,
  maybeGunzipBuffer,
  normalizeGtin,
  parseRobotsTxt,
  parseSepaChainCsvs,
  parseSitemapXml,
  prioritizeSitemapUrls,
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
  it("el registro estándar expone los 9 conectores incluyendo sitemap-jsonld, vtex-catalog-api, csv-snapshot y web-jsonld-refresh", () => {
    const registry = createDefaultConnectorRegistry();
    const keys = registry.list().map((m) => m.key);
    assert.equal(keys.length, 9);
    assert.ok(keys.includes("sitemap-jsonld"));
    assert.ok(keys.includes("vtex-catalog-api"));
    assert.ok(keys.includes("csv-snapshot"));
    assert.ok(keys.includes("web-jsonld-refresh"));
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

  it("detección relativa, simétrica y estructural (sin umbrales fijos ARS): outlier bajo/alto, par N=2, salto histórico, placeholder y exclusión", () => {
    // 1. Placeholders estructurales (<=0 y dígitos repetidos de >= 6 cifras; $ 99.999 NO es placeholder)
    assert.equal(isStructuralPlaceholderPrice(0), true);
    assert.equal(isStructuralPlaceholderPrice(99999), false);
    assert.equal(isStructuralPlaceholderPrice(999999), true);
    assert.equal(isStructuralPlaceholderPrice(9999999), true);
    assert.equal(isStructuralPlaceholderPrice(111111), true);
    assert.equal(isStructuralPlaceholderPrice(1111111), true);
    assert.equal(isStructuralPlaceholderPrice(8888888), true);
    assert.equal(isStructuralPlaceholderPrice(9850), false);

    const placeholders = detectStructuralPlaceholders([
      { id: "ph1", productId: "p-ph", merchantId: "m1", rawTitle: "Aceite 900 ml", unitPrice: 9999999, verificacion: "verificado", qualityFlags: [] },
      { id: "ph2", productId: "p-ph", merchantId: "m2", rawTitle: "Aceite 900 ml", unitPrice: 2800, verificacion: "verificado", qualityFlags: [] },
    ]);
    assert.equal(placeholders.length, 1);
    assert.equal(placeholders[0].listingId, "ph1");
    assert.equal(placeholders[0].flag, PLACEHOLDER_PRICE_FLAG);

    // 2. Outlier simétrico N >= 3: bajo ($ 90 vs mediana $ 2.000) y alto/millonario ($ 850.000 vs mediana $ 8.500)
    const crossLow = detectCrossMerchantPriceOutliers([
      { id: "lo-1", productId: "p-low", merchantId: "m1", rawTitle: "Chocolate 100 g", unitPrice: 90, verificacion: "verificado", qualityFlags: [] },
      { id: "lo-2", productId: "p-low", merchantId: "m2", rawTitle: "Chocolate 100 g", unitPrice: 2000, verificacion: "verificado", qualityFlags: [] },
      { id: "lo-3", productId: "p-low", merchantId: "m3", rawTitle: "Chocolate 100 g", unitPrice: 2100, verificacion: "verificado", qualityFlags: [] },
      // Ítem (z) excluido del cálculo
      { id: "lo-z", productId: "p-low", merchantId: "m4", rawTitle: "Chocolate 100 g (z)", unitPrice: 300, verificacion: "no_verificado", qualityFlags: ["possible_discontinued_erp_suffix_z"] },
    ]);
    assert.equal(crossLow.outliers.length, 1);
    assert.equal(crossLow.outliers[0].listingId, "lo-1");
    assert.equal(crossLow.outliers[0].flag, OUTLIER_LOW_FLAG);

    const crossHigh = detectCrossMerchantPriceOutliers([
      { id: "hi-1", productId: "p-hi", merchantId: "m1", rawTitle: "Café Molido 500 g", unitPrice: 8500, verificacion: "verificado", qualityFlags: [] },
      { id: "hi-2", productId: "p-hi", merchantId: "m2", rawTitle: "Café Molido 500 g", unitPrice: 8900, verificacion: "verificado", qualityFlags: [] },
      { id: "hi-3", productId: "p-hi", merchantId: "m3", rawTitle: "Café Molido 500 g", unitPrice: 850000, verificacion: "verificado", qualityFlags: [] },
    ]);
    assert.equal(crossHigh.outliers.length, 1);
    assert.equal(crossHigh.outliers[0].listingId, "hi-3");
    assert.equal(crossHigh.outliers[0].flag, OUTLIER_HIGH_FLAG);

    // 3. Par N = 2 (unidad vs. caja/display): marca solo el display como outlier_relativo_alto
    const pairBox = detectCrossMerchantPriceOutliers([
      { id: "p2-u", productId: "p-pair-box", merchantId: "m1", rawTitle: "Pastillas Tic Tac 16 g", unitPrice: 1320, verificacion: "verificado", qualityFlags: [] },
      { id: "p2-b", productId: "p-pair-box", merchantId: "m2", rawTitle: "Pastillas Tic Tac Display x 12 Un", unitPrice: 14900, verificacion: "verificado", qualityFlags: [] },
    ]);
    assert.equal(pairBox.outliers.length, 1);
    assert.equal(pairBox.outliers[0].listingId, "p2-b");
    assert.equal(pairBox.outliers[0].flag, OUTLIER_HIGH_FLAG);
    assert.equal(pairBox.discrepantPairs.length, 0);

    // Par N = 2 sin señal de desempate -> par_discrepante (ambos en revisión)
    const pairUnknown = detectCrossMerchantPriceOutliers([
      { id: "pu-1", productId: "p-pair-unk", merchantId: "m1", rawTitle: "Artículo Genérico X", unitPrice: 1000, verificacion: "verificado", qualityFlags: [] },
      { id: "pu-2", productId: "p-pair-unk", merchantId: "m2", rawTitle: "Artículo Genérico X", unitPrice: 5000, verificacion: "verificado", qualityFlags: [] },
    ]);
    assert.equal(pairUnknown.outliers.length, 0);
    assert.equal(pairUnknown.discrepantPairs.length, 2);
    assert.equal(pairUnknown.discrepantPairs[0].flag, DISCREPANT_PAIR_FLAG);

    // 4. Salto histórico (x100 y ÷10)
    const prevMap = new Map([
      ["jh-1", { listingId: "jh-1", previousPrice: 2500, previousVerificacion: "verificado", recordedAt: new Date("2026-12-17T10:00:00Z") }],
      ["jh-2", { listingId: "jh-2", previousPrice: 2500, previousVerificacion: "verificado", recordedAt: new Date("2026-12-17T10:00:00Z") }],
      ["jh-ok", { listingId: "jh-ok", previousPrice: 2500, previousVerificacion: "verificado", recordedAt: new Date("2026-12-17T10:00:00Z") }],
    ]);
    const jumps = detectHistoricalPriceJumps(
      [
        { id: "jh-1", productId: "p1", merchantId: "m1", rawTitle: "Leche 1 L", unitPrice: 250000, verificacion: "verificado", qualityFlags: [] },
        { id: "jh-2", productId: "p2", merchantId: "m1", rawTitle: "Leche 1 L", unitPrice: 250, verificacion: "verificado", qualityFlags: [] },
        { id: "jh-ok", productId: "p3", merchantId: "m1", rawTitle: "Leche 1 L", unitPrice: 2700, verificacion: "verificado", qualityFlags: [] },
      ],
      prevMap
    );
    assert.deepEqual(
      jumps.map((j) => [j.listingId, j.flag]),
      [
        ["jh-1", HISTORICAL_JUMP_FLAG],
        ["jh-2", HISTORICAL_JUMP_FLAG],
      ]
    );

    // 5. Distribución estadística de $/kg para 1 solo comercio (SIN constantes en ARS):
    //    atrapa Choc Nestle Crunch ($900/kg), YERBA LIEBIG 500 kg ($6,72/kg) y error millonario ($900.000/kg)
    const singleCatalog = [
      // Familia chocolate (mediana ~$25.000/kg)
      { id: "c1", productId: "pc1", merchantId: "m1", rawTitle: "Chocolate Aguila 100 g", unitPrice: 2500, verificacion: "verificado", qualityFlags: [] },
      { id: "c2", productId: "pc2", merchantId: "m1", rawTitle: "Chocolate Milka 100 g", unitPrice: 2400, verificacion: "verificado", qualityFlags: [] },
      { id: "c3", productId: "pc3", merchantId: "m1", rawTitle: "Chocolate Cofler 100 g", unitPrice: 2300, verificacion: "verificado", qualityFlags: [] },
      { id: "c4", productId: "pc4", merchantId: "m1", rawTitle: "Chocolate Block 100 g", unitPrice: 2600, verificacion: "verificado", qualityFlags: [] },
      { id: "c5", productId: "pc5", merchantId: "m1", rawTitle: "Chocolate Shot 100 g", unitPrice: 2700, verificacion: "verificado", qualityFlags: [] },
      { id: "c-low", productId: "pc-low", merchantId: "m1", rawTitle: "CHOC NESTLE CRUNCH U X100G", unitPrice: 90, verificacion: "verificado", qualityFlags: [] },
      { id: "c-hi", productId: "pc-hi", merchantId: "m1", rawTitle: "CHOC ERROR MILLONARIO 100G", unitPrice: 90000, verificacion: "verificado", qualityFlags: [] },
      // Familia yerba (mediana ~$4.500/kg)
      { id: "y1", productId: "py1", merchantId: "m1", rawTitle: "Yerba Playadito 500 g", unitPrice: 2200, verificacion: "verificado", qualityFlags: [] },
      { id: "y2", productId: "py2", merchantId: "m1", rawTitle: "Yerba Taragui 500 g", unitPrice: 2300, verificacion: "verificado", qualityFlags: [] },
      { id: "y3", productId: "py3", merchantId: "m1", rawTitle: "Yerba Rosamonte 500 g", unitPrice: 2100, verificacion: "verificado", qualityFlags: [] },
      { id: "y4", productId: "py4", merchantId: "m1", rawTitle: "Yerba CBSe 500 g", unitPrice: 2400, verificacion: "verificado", qualityFlags: [] },
      { id: "y5", productId: "py5", merchantId: "m1", rawTitle: "Yerba Mañanita 500 g", unitPrice: 2250, verificacion: "verificado", qualityFlags: [] },
      { id: "y-typo", productId: "py-typo", merchantId: "m1", rawTitle: "YERBA LIEBIG C.PALO 500 kg", unitPrice: 3359.88, verificacion: "verificado", qualityFlags: [] },
    ];
    const singleRes = detectSingleMerchantUnitPriceOutliers(singleCatalog);
    assert.deepEqual(
      singleRes.unitOutliers.map((o) => [o.listingId, o.flag]),
      [
        ["c-low", OUTLIER_LOW_FLAG],
        ["c-hi", OUTLIER_HIGH_FLAG],
      ]
    );
    assert.deepEqual(
      singleRes.atypicalOriginUnits.map((o) => [o.listingId, o.flag]),
      [["y-typo", ATYPICAL_ORIGIN_UNIT_FLAG]]
    );

    // Suprime $/kg cuando está marcada `unidad_atipica_origen`
    assert.equal(
      computeComparableUnitPrice({
        price: "3359.88",
        rawTitle: "YERBA LIEBIG C.PALO 500 kg",
        qualityFlags: [ATYPICAL_ORIGIN_UNIT_FLAG],
      }),
      null
    );

    // 6. Exclusión por defecto en `groupSearchItemsByProduct` y lista compartida con `POST /api/optimize`
    assert.deepEqual([...DEFAULT_EXCLUDED_QUALITY_FLAGS], [...DEFAULT_EXCLUDED_ANOMALY_FLAGS]);
    const mkItem = (id: string, price: string, flags?: string[]): SearchResultItem => ({
      id,
      rawTitle: "Producto Test 500 g",
      rawDescription: null,
      sourceUrl: null,
      unitPrice: price,
      currency: "ARS",
      comparableUnitPrice: computeComparableUnitPrice({ price, rawTitle: "Producto Test 500 g" }),
      origen: "real",
      verificacion: flags ? "no_verificado" : "verificado",
      availabilityStatus: "desconocido",
      observedAt: "2026-12-18T10:00:00Z",
      fetchedAt: "2026-12-18T10:00:00Z",
      source: { id: "s1", name: "SEPA", sourceType: "sepa" },
      merchant: {
        id: `m-${id}`,
        name: `Comercio ${id}`,
        effectiveEstablishmentType: "mayorista",
        establishmentType: "mayorista",
        manualEstablishmentType: null,
        classificationStatus: "clasificado",
      },
      branch: null,
      product: { id: "prod-1", name: "Producto Test 500 g", brand: "Test", category: null, presentationUnit: "g", quantity: "500" },
      brand: "Test",
      qualityFlags: flags,
      volumeTiers: [],
      shippingOptions: [],
    });

    const grouped = groupSearchItemsByProduct([
      mkItem("ok", "2000.00"),
      mkItem("low", "90.00", [OUTLIER_LOW_FLAG]),
      mkItem("high", "850000.00", [OUTLIER_HIGH_FLAG]),
      mkItem("jump", "250000.00", [HISTORICAL_JUMP_FLAG]),
      mkItem("ph", "9999999.00", [PLACEHOLDER_PRICE_FLAG]),
    ]);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].offers.length, 1);
    assert.equal(grouped[0].minPrice, "2000.00");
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

    // "Doy Pack 450 ml" no debe interpretarse como pack de 450 unidades
    const doypack = normalizeArgentineMeasure({
      title: "Limpiador De Piso Drive Rosas y Jazmin Doy Pack 450 ml",
    });
    assert.equal(doypack?.presentationUnit, "ml");
    assert.equal(doypack?.numericQuantity, 450);
    assert.equal(doypack?.packCount, undefined);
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

  it("formatters de Fase 6C usan 'No encontrado', decimales consistentes y suavizan Jumbo Argentina", () => {
    assert.equal(formatMissingReason("sin_publicacion"), "No encontrado");
    assert.equal(
      formatArs(26459, "ARS", { alwaysShowCents: true }),
      "$ 26.459,00"
    );
    assert.equal(
      formatArs(35501.91, "ARS", { alwaysShowCents: true }),
      "$ 35.501,91"
    );
    assert.equal(formatStoreName("Jumbo Argentina"), "Jumbo");
    assert.equal(formatStoreName("Jumbo Argentina IO"), "Jumbo");
  });

  it("excluye no_disponible por defecto en groupSearchItemsByProduct conservando disponible y desconocido (SEPA), con opt-in includeOutOfStock", () => {
    const mk = (
      id: string,
      price: string,
      availabilityStatus: "disponible" | "no_disponible" | "desconocido"
    ): SearchResultItem => ({
      id,
      rawTitle: "Caldo Knorr Carne 12 un",
      rawDescription: null,
      sourceUrl: null,
      unitPrice: price,
      currency: "ARS",
      comparableUnitPrice: null,
      origen: "real",
      verificacion: "verificado",
      availabilityStatus,
      observedAt: "2026-12-18T10:00:00Z",
      fetchedAt: "2026-12-18T10:00:00Z",
      source: { id: "s1", name: "Test", sourceType: "sepa" },
      merchant: {
        id: `m-${id}`,
        name: `Comercio ${id}`,
        effectiveEstablishmentType: "supermercado",
        establishmentType: "supermercado",
        manualEstablishmentType: null,
        classificationStatus: "clasificado",
      },
      branch: null,
      product: {
        id: "prod-caldo",
        name: "Caldo Knorr Carne 12 un",
        brand: "Knorr",
        category: null,
        presentationUnit: "u",
        quantity: "12",
      },
      brand: "Knorr",
      volumeTiers: [],
      shippingOptions: [],
    });

    const items = [
      mk("jumbo-oos", "83.25", "no_disponible"),
      mk("sepa-unk", "2400.00", "desconocido"),
      mk("shop-ok", "2600.00", "disponible"),
    ];

    // Por defecto excluye no_disponible, conserva desconocido (SEPA) y disponible
    const defaultGroups = groupSearchItemsByProduct(items);
    assert.equal(defaultGroups.length, 1);
    assert.equal(defaultGroups[0].merchantCount, 2);
    assert.equal(defaultGroups[0].minPrice, "2400.00");
    assert.equal(
      defaultGroups[0].offers.some((o) => o.availabilityStatus === "no_disponible"),
      false
    );

    // Con includeOutOfStock: true aparecen las 3
    const withOos = groupSearchItemsByProduct(items, { includeOutOfStock: true });
    assert.equal(withOos[0].merchantCount, 3);
    assert.equal(withOos[0].minPrice, "83.25");
  });

  it("sitemap-jsonld consolida Jumbo Argentina / Jumbo Argentina IO en 1 solo comercio y 1 listing por URL prefiriendo GTIN-13 real", async () => {
    assert.equal(normalizeGtin("00001616"), null);
    assert.equal(normalizeGtin("7794000597532"), "7794000597532");

    const sitemapXml = `<urlset><url><loc>https://jumbo-test.invalid/caldo-knorr/p</loc></url></urlset>`;
    const pageHtml = `<html><head>
      <script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Product",
        name: "Caldo Knorr Carne",
        sku: "00001616",
        gtin: "00001616",
        offers: {
          "@type": "Offer",
          price: 83.25,
          priceCurrency: "ARS",
          availability: "https://schema.org/OutOfStock",
          seller: { "@type": "Organization", name: "Jumbo Argentina IO" },
        },
      })}</script>
      <script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Product",
        name: "Caldo Knorr Carne",
        sku: "1616",
        gtin13: "7794000597532",
        offers: {
          "@type": "Offer",
          price: 83.25,
          priceCurrency: "ARS",
          availability: "https://schema.org/OutOfStock",
          seller: { "@type": "Organization", name: "Jumbo Argentina" },
        },
      })}</script>
    </head></html>`;

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /", { status: 200 });
      if (url.endsWith("/sitemap.xml")) return new Response(sitemapXml, { status: 200 });
      return new Response(pageHtml, { status: 200 });
    };

    const adapter = new SitemapJsonLdAdapter({
      fetchFn: mockFetch,
      sleepFn: async () => undefined,
    });
    const batch = await adapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-jumbo-test",
        connectorKey: "sitemap-jsonld",
        name: "Jumbo Test",
        sourceType: "sitemap_jsonld",
        status: "activo",
        metadata: {},
        config: {
          sitemapUrl: "https://jumbo-test.invalid/sitemap.xml",
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          includePatterns: ["/p$"],
          maxUrlsPerRun: 5,
          delayMs: 0,
        },
      },
    });

    assert.equal(batch.merchants.length, 1);
    assert.equal(batch.merchants[0].name, "Jumbo Argentina");
    assert.equal(batch.listings.length, 1);
    assert.equal(batch.listings[0].gtin, "7794000597532");
  });

  it("prioritizeSitemapUrls prioriza URLs nuevas/activas y limita re-chequeo de agotadas al 20% del cupo", () => {
    const urls = Array.from({ length: 20 }, (_, i) => `https://tienda.invalid/p-${i + 1}/p`);
    const knownOos = urls.slice(0, 12); // primeras 12 ya agotadas en DB

    const { selected, deferredOutOfStock } = prioritizeSitemapUrls(urls, {
      knownOutOfStockUrls: knownOos,
      maxUrls: 10,
      outOfStockRecheckRatio: 0.2,
    });

    assert.equal(selected.length, 10);
    // 8 nuevas (p-13..p-20) + 2 agotadas para re-verificar (20% de 10)
    const oosSelected = selected.filter((u) => knownOos.includes(u));
    const freshSelected = selected.filter((u) => !knownOos.includes(u));
    assert.equal(freshSelected.length, 8);
    assert.equal(oosSelected.length, 2);
    assert.equal(deferredOutOfStock, 10);
  });

  it("el estado inicial SSR de SearchWorkspace y FiltersPanel muestra carga neutra (sin 'Sin comercios disponibles.' ni '0 productos')", () => {
    const root = process.cwd();
    const workspaceSrc = readFileSync(
      path.join(root, "src", "components", "SearchWorkspace.tsx"),
      "utf8"
    );
    const filtersSrc = readFileSync(
      path.join(root, "src", "components", "FiltersPanel.tsx"),
      "utf8"
    );
    assert.ok(workspaceSrc.includes("useState(true)"), "loadingSearch/loadingFacets deben arrancar en true");
    assert.ok(workspaceSrc.includes("Cargando productos..."));
    assert.ok(filtersSrc.includes("Cargando comercios..."));
  });
});

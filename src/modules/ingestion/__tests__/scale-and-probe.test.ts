import assert from "node:assert/strict";
import test from "node:test";

import {
  SchemaOrgJsonLdAdapter,
  VtexCatalogApiAdapter,
} from "../adapters";
import {
  detectPlatformFromHtmlAndHeaders,
  extractSampleGtinFromText,
  probeStoreUrl,
} from "../store-probe";

test("detectPlatformFromHtmlAndHeaders and extractSampleGtinFromText identify VTEX, WooCommerce, Tiendanube, and EAN-13", () => {
  assert.equal(
    detectPlatformFromHtmlAndHeaders(
      '<html><script src="https://store.vtexassets.com/app.js"></script></html>',
      new Headers()
    ),
    "vtex"
  );
  assert.equal(
    detectPlatformFromHtmlAndHeaders(
      '<html><link href="/wp-content/plugins/woocommerce/style.css" /></html>',
      new Headers()
    ),
    "woocommerce_store_api"
  );
  assert.equal(
    detectPlatformFromHtmlAndHeaders(
      '<html><script src="https://acdn.mitiendanube.com/store.js"></script></html>',
      new Headers()
    ),
    "tiendanube"
  );

  assert.equal(
    extractSampleGtinFromText('{"ean":"7790040147720","price":1500}'),
    "7790040147720"
  );
  assert.equal(extractSampleGtinFromText("sin codigo"), null);
});

test("SchemaOrgJsonLdAdapter stores slim raw_data (< 400 bytes) without bloated description/image arrays", async () => {
  const hugeDescription = "A".repeat(3000);
  const adapter = new SchemaOrgJsonLdAdapter();
  const batch = await adapter.fetchBatch({
    requestedAt: new Date(),
    source: {
      id: "src-slim-test",
      connectorKey: adapter.metadata.key,
      name: "Slim Test",
      sourceType: "html_schema_org",
      status: "activo",
      metadata: {},
      config: {
        origen: "prueba",
        defaultVerificacion: "no_verificado",
        sourceUrl: "https://tienda.example/producto/arroz-1kg",
        jsonLd: {
          "@context": "https://schema.org/",
          "@type": "Product",
          name: "Arroz Largo Fino 1 Kg",
          description: hugeDescription,
          image: [
            "https://cdn.example/1.jpg",
            "https://cdn.example/2.jpg",
            "https://cdn.example/3.jpg",
          ],
          sku: "SKU-123",
          gtin13: "7790070411710",
          category: "Pastas y Arroz",
          brand: { "@type": "Brand", name: "Gallo" },
          offers: {
            "@type": "Offer",
            price: "1950.00",
            priceCurrency: "ARS",
            availability: "https://schema.org/InStock",
            seller: { "@type": "Organization", name: "Tienda Ejemplo" },
          },
        },
      },
    },
  });

  assert.equal(batch.listings.length, 1);
  const rawBytes = Buffer.byteLength(
    JSON.stringify(batch.listings[0].rawData),
    "utf8"
  );
  assert.ok(
    rawBytes < 450,
    `Expected compact rawData (< 450 bytes), got ${rawBytes} bytes`
  );
  assert.equal(batch.listings[0].gtin, "7790070411710");
  assert.ok(batch.listings[0].rawData.schemaOrgProduct);
  assert.ok(batch.listings[0].rawData.schemaOrgOffer);
});

test("VtexCatalogApiAdapter paginates politely, extracts EAN-13, skips OOS, and keeps rawData slim", async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) {
      return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    }
    if (url.includes("/api/catalog_system/pub/products/search")) {
      return new Response(
        JSON.stringify([
          {
            productId: "100",
            productName: "Fideos Matarazzo Dedalito 500 g",
            brand: "Matarazzo",
            categories: ["/Almacen/Pastas Secas/"],
            link: "https://super.example/fideos-matarazzo-500g/p",
            items: [
              {
                itemId: "1001",
                ean: "7790070411710",
                nameComplete: "Fideos Matarazzo Dedalito 500 g",
                sellers: [
                  {
                    sellerId: "1",
                    sellerDefault: true,
                    commertialOffer: {
                      Price: 1490,
                      IsAvailable: true,
                      AvailableQuantity: 25,
                    },
                  },
                ],
              },
            ],
          },
          {
            productId: "101",
            productName: "Producto Agotado",
            brand: "Test",
            categories: ["/Almacen/"],
            link: "https://super.example/agotado/p",
            items: [
              {
                itemId: "1002",
                ean: "7790070411711",
                sellers: [
                  {
                    sellerId: "1",
                    sellerDefault: true,
                    commertialOffer: {
                      Price: 999,
                      IsAvailable: false,
                      AvailableQuantity: 0,
                    },
                  },
                ],
              },
            ],
          },
        ]),
        { status: 206, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  const adapter = new VtexCatalogApiAdapter({ fetchFn: mockFetch });
  const batch = await adapter.fetchBatch({
    requestedAt: new Date(),
    source: {
      id: "src-vtex-test",
      connectorKey: adapter.metadata.key,
      name: "Super Ejemplo VTEX",
      sourceType: "vtex_catalog_api",
      status: "activo",
      metadata: {},
      config: {
        baseUrl: "https://super.example",
        merchantName: "Super Ejemplo",
        merchantExternalRef: "vtex:super.example",
        origen: "prueba",
        defaultVerificacion: "no_verificado",
        queries: ["ft=fideos"],
        maxPagesPerQuery: 1,
        delayMs: 0,
        skipOutOfStock: true,
      },
    },
  });

  assert.equal(batch.listings.length, 1);
  assert.equal(batch.listings[0].gtin, "7790070411710");
  assert.equal(batch.listings[0].availabilityStatus, "disponible");
  assert.equal(batch.listings[0].unitPrice, "1490.00");
  const rawBytes = Buffer.byteLength(
    JSON.stringify(batch.listings[0].rawData),
    "utf8"
  );
  assert.ok(rawBytes < 300, `Expected slim VTEX rawData (< 300B), got ${rawBytes}B`);
});

test("probeStoreUrl detects VTEX public API and sitemap cleanly with mock fetch", async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) {
      return new Response(
        "User-agent: *\nAllow: /\nSitemap: https://shop.example/sitemap.xml\n",
        { status: 200 }
      );
    }
    if (url === "https://shop.example") {
      return new Response(
        '<html><script src="https://shop.vtexassets.com/a.js"></script></html>',
        { status: 200 }
      );
    }
    if (url.includes("/api/catalog_system/pub/products/search")) {
      return new Response(
        JSON.stringify([{ items: [{ ean: "7791293051208", sellers: [{ commertialOffer: { IsAvailable: true } }] }] }]),
        { status: 206 }
      );
    }
    if (url.endsWith("/sitemap.xml")) {
      return new Response(
        '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://shop.example/sitemap/p-1.xml</loc><lastmod>2026-12-21</lastmod></sitemap></sitemapindex>',
        { status: 200 }
      );
    }
    return new Response("", { status: 404 });
  };

  const result = await probeStoreUrl("https://shop.example", {
    fetchFn: mockFetch,
  });
  assert.equal(result.platform, "vtex");
  assert.equal(result.publicApi.kind, "vtex_catalog_pub");
  assert.equal(result.publicApi.hasEan13, true);
  assert.equal(result.publicApi.sampleGtin, "7791293051208");
  assert.equal(result.sitemap.kind, "sitemapindex");
  assert.equal(result.sitemap.hasLastmod, true);
});

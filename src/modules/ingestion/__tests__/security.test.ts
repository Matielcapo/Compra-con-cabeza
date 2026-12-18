import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  PublicApiAdapter,
  SchemaOrgJsonLdAdapter,
  StructuredFeedAdapter,
  validateOutboundUrl,
} from "../adapters";

describe("Fase 5 — Seguridad SSRF e higiene de parsers ante payloads hostiles", () => {
  it("bloquea protocolos no HTTP(S), hosts locales y rangos privados/link-local por SSRF", () => {
    const blockedUrls = [
      "http://localhost:3000/api",
      "http://sub.localhost/data",
      "http://127.0.0.1/admin",
      "http://127.0.0.55:8080/items",
      "http://[::1]/secret",
      "http://0.0.0.0/items",
      "http://10.0.0.1/internal",
      "http://172.16.0.1/internal",
      "http://172.31.255.254/internal",
      "http://192.168.1.10/router",
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://2130706433/",
      "file:///etc/passwd",
      "ftp://example.org/feed.csv",
      "https://user:pass@example.org/api",
    ];

    const adapter = new PublicApiAdapter();
    for (const endpoint of blockedUrls) {
      assert.equal(
        validateOutboundUrl(endpoint).valid,
        false,
        `Debe bloquear URL potencialmente SSRF: ${endpoint}`
      );
      const cfgCheck = adapter.validateConfig({
        endpoint,
        mapping: { title: "title", price: "price" },
        origen: "prueba",
        defaultVerificacion: "no_verificado",
      });
      assert.equal(cfgCheck.valid, false, `PublicApiAdapter debe rechazar ${endpoint}`);
    }

    // URL pública válida aceptada
    assert.equal(validateOutboundUrl("https://datos.ejemplo.org/api/v1").valid, true);

    // Opt-in explícito solo para tests locales
    const testAdapter = new PublicApiAdapter({ allowPrivateHostsForTest: true });
    assert.equal(
      testAdapter.validateConfig({
        endpoint: "http://127.0.0.1:4010/mock",
        mapping: { title: "title", price: "price" },
        origen: "prueba",
        defaultVerificacion: "no_verificado",
      }).valid,
      true
    );
  });

  it("maneja JSON-LD truncado/malformado y etiquetas <script> sin excepciones no controladas", async () => {
    const schemaAdapter = new SchemaOrgJsonLdAdapter();

    // HTML con bloque truncado, bloque con </script> literal (termina script en HTML5 -> descartado sin crash)
    // y bloque válido con <script> escapado en JSON
    const hostileHtml = `
      <html>
        <script type="application/ld+json">{ "@type": "Product", "name": "TRUNCADO</script>
        <script type="application/ld+json">{ "@type": "Product", "name": "Breakout </script><img src=x onerror=alert(1)>" }</script>
        <script type="application/ld+json">
          {
            "@type": "Product",
            "name": "Yerba \\u003cscript\\u003ealert(1)\\u003c/script\\u003e 1kg",
            "offers": { "@type": "Offer", "price": "2500", "priceCurrency": "ARS" }
          }
        </script>
      </html>
    `;

    const batch = await schemaAdapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-hostile-html",
        connectorKey: "schema-org-jsonld",
        name: "Fuente Hostil Prueba",
        sourceType: "html",
        status: "activo",
        metadata: {},
        config: {
          html: hostileHtml,
          origen: "prueba",
          defaultVerificacion: "no_verificado",
        },
      },
    });
    assert.equal(batch.listings.length, 1);
    assert.equal(batch.listings[0].unitPrice, "2500.00");

    // JSON-LD directo truncado -> devuelve lote vacío controlado sin crashear
    const brokenDirect = await schemaAdapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-broken-jsonld",
        connectorKey: "schema-org-jsonld",
        name: "Fuente JSON-LD Roto",
        sourceType: "jsonld",
        status: "activo",
        metadata: {},
        config: {
          jsonLd: '{"@type":"Product","name":',
          origen: "prueba",
          defaultVerificacion: "no_verificado",
        },
      },
    });
    assert.equal(brokenDirect.listings.length, 0);
  });

  it("maneja feeds CSV/JSON/XML truncados o con <script> de forma segura y controlada", async () => {
    const feedAdapter = new StructuredFeedAdapter();

    // JSON truncado -> lote vacío controlado sin excepción
    const brokenJson = await feedAdapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-broken-json",
        connectorKey: "structured-feed",
        name: "JSON Roto",
        sourceType: "json",
        status: "activo",
        metadata: {},
        config: {
          format: "json",
          content: '{"items":[{"title":"Arroz"',
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          mapping: { title: "title", price: "price" },
        },
      },
    });
    assert.equal(brokenJson.listings.length, 0);

    // XML malformado -> controlado sin excepción
    const brokenXml = await feedAdapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-broken-xml",
        connectorKey: "structured-feed",
        name: "XML Roto",
        sourceType: "xml",
        status: "activo",
        metadata: {},
        config: {
          format: "xml",
          itemsPath: "root.item",
          content: "<root><item><title>Sin cerrar",
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          mapping: { title: "title", price: "price" },
        },
      },
    });
    assert.ok(Array.isArray(brokenXml.listings));

    // CSV con comillas abiertas / payload <script> -> tratado como texto plano
    const hostileCsv = await feedAdapter.fetchBatch({
      requestedAt: new Date(),
      source: {
        id: "src-hostile-csv",
        connectorKey: "structured-feed",
        name: "CSV Hostil",
        sourceType: "csv",
        status: "activo",
        metadata: {},
        config: {
          format: "csv",
          content: 'titulo,precio\n"<script>alert(1)</script> Leche 1L",1500\n"Fila truncada,no-num',
          origen: "prueba",
          defaultVerificacion: "no_verificado",
          mapping: { title: "titulo", price: "precio" },
        },
      },
    });
    assert.ok(hostileCsv.listings.length >= 1);
    assert.equal(hostileCsv.listings[0].unitPrice, "1500.00");
  });
});

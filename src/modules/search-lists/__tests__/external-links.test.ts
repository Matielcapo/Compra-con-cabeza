import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  buildCopyShoppingListText,
  buildGoogleMapsBranchUrl,
  extractProductUrl,
  extractStoreOriginUrl,
  sanitizeExternalUrl,
} from "../external-links";

describe("external-links — validación segura y helpers «Ir a comprar»", () => {
  it("acepta http/https y rechaza protocolos peligrosos o URLs malformadas", () => {
    assert.equal(
      sanitizeExternalUrl("https://www.jumbo.com.ar/rollo-cocina/p"),
      "https://www.jumbo.com.ar/rollo-cocina/p"
    );
    assert.equal(
      sanitizeExternalUrl("HTTP://www.nini.com.ar"),
      "http://www.nini.com.ar/"
    );
    assert.equal(sanitizeExternalUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeExternalUrl("  JAVASCRIPT:void(0)"), null);
    assert.equal(sanitizeExternalUrl("data:text/html,<script>1</script>"), null);
    assert.equal(sanitizeExternalUrl("vbscript:msgbox(1)"), null);
    assert.equal(sanitizeExternalUrl("not-a-url"), null);
    assert.equal(sanitizeExternalUrl(""), null);
    assert.equal(sanitizeExternalUrl(null), null);
  });

  it("extractStoreOriginUrl devuelve el dominio oficial limpio sin ruta de producto", () => {
    assert.equal(
      extractStoreOriginUrl(
        "https://www.distribuidorapop.com.ar/producto/tabaco/cheetah-30gr/"
      ),
      "https://www.distribuidorapop.com.ar"
    );
    assert.equal(
      extractStoreOriginUrl("https://www.maxiconsumo.com/"),
      "https://www.maxiconsumo.com"
    );
    assert.equal(extractStoreOriginUrl("javascript:alert(1)"), null);
  });

  it("extractProductUrl distingue URL real de producto vs. portada raíz SEPA", () => {
    assert.equal(
      extractProductUrl("https://kiosco.ar/producto/almacen/ferrero-nutella-350g/"),
      "https://kiosco.ar/producto/almacen/ferrero-nutella-350g/"
    );
    assert.equal(
      extractProductUrl("https://www.jumbo.com.ar/rollo-cocina/p"),
      "https://www.jumbo.com.ar/rollo-cocina/p"
    );
    // Portadas raíz de SEPA NO deben ofrecerse como link de producto
    assert.equal(extractProductUrl("https://www.makro.com.ar"), null);
    assert.equal(extractProductUrl("https://www.makro.com.ar/"), null);
    assert.equal(extractProductUrl("HTTP://www.nini.com.ar"), null);
    assert.equal(extractProductUrl("javascript:alert(1)"), null);
  });

  it("buildGoogleMapsBranchUrl arma un link seguro de búsqueda en Google Maps", () => {
    const url = buildGoogleMapsBranchUrl({
      merchantName: "Maxiconsumo",
      locality: "Pacheco",
      province: "Buenos Aires",
    });
    assert.ok(url !== null);
    assert.ok(
      url.startsWith("https://www.google.com/maps/search/?api=1&query=")
    );
    assert.ok(decodeURIComponent(url).includes("Maxiconsumo"));
    assert.ok(decodeURIComponent(url).includes("Pacheco"));
    assert.equal(buildGoogleMapsBranchUrl({ merchantName: "" }), null);
  });

  it("buildCopyShoppingListText formatea la lista limpia con cantidades, subtotales y total", () => {
    const text = buildCopyShoppingListText({
      storeName: "Nini Mayorista",
      lines: [
        {
          title: "Matarazzo Fid. Dedalito 500 g",
          quantity: 2,
          lineSubtotalFormatted: "$ 3.056,44",
        },
        {
          title: "Cocinero Aceite Girasol 900 ml",
          quantity: 1,
          lineSubtotalFormatted: "$ 3.950,27",
        },
      ],
      totalFormatted: "$ 7.006,71",
      shippingNote: "retiro gratis",
      missingCount: 1,
    });

    assert.ok(text.includes("Lista para Nini Mayorista"));
    assert.ok(text.includes("- 2× Matarazzo Fid. Dedalito 500 g — $ 3.056,44"));
    assert.ok(text.includes("Total estimado: $ 7.006,71 (retiro gratis)"));
    assert.ok(text.includes("Faltantes en este comercio: 1 producto"));
  });

  it("componentes con links externos usan sanitizeExternalUrl y rel='noopener noreferrer'", () => {
    const files = [
      "src/components/OptimizationPanel.tsx",
      "src/components/ProductCard.tsx",
      "src/components/OfferCard.tsx",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      assert.ok(
        content.includes("sanitizeExternalUrl"),
        `${rel} debe validar URLs externas con sanitizeExternalUrl`
      );
      assert.ok(
        content.includes('rel="noopener noreferrer"'),
        `${rel} debe incluir rel="noopener noreferrer"`
      );
    }
  });
});

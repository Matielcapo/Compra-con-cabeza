import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  extractHtmlEan13Fallback,
  prioritizeSitemapUrls,
  scoreDailyGroceryUrl,
} from "@/modules/ingestion";
import {
  buildCopyShoppingListText,
  buildGoogleMapsBranchUrl,
  buildVerifiedCartAddUrl,
  buildVtexMultiSkuCart,
  extractProductUrl,
  extractStoreOriginUrl,
  getVtexCartHostConfig,
  resolveVtexCartItemParams,
  sanitizeExternalUrl,
  VTEX_CART_ALLOWLIST,
} from "../external-links";
import {
  computeComparableUnitPrice,
  extractWholesalePackInfo,
  isNonIndividualUnitCountTitle,
} from "../unit-price";
import {
  formatStoreName,
  formatVolumeTierTotalLabel,
} from "@/components/formatters";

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

  it("buildVerifiedCartAddUrl solo genera links de carrito en tiendas verificadas en vivo", () => {
    assert.equal(
      buildVerifiedCartAddUrl({
        merchantUrl: "https://diaonline.supermercadosdia.com.ar",
        externalId: "00021721",
        quantity: 2,
      }),
      "https://diaonline.supermercadosdia.com.ar/checkout/cart/add?sku=21721&qty=2&seller=1&redirect=true&sc=1"
    );
    assert.equal(
      buildVerifiedCartAddUrl({
        merchantUrl: "https://www.masonline.com.ar",
        externalId: "00000438",
        quantity: 1,
      }),
      "https://www.masonline.com.ar/checkout/cart/add?sku=438&qty=1&seller=1&redirect=true&sc=1"
    );
    assert.equal(
      buildVerifiedCartAddUrl({
        merchantUrl: "https://www.thefoodmarket.com.ar",
        externalId: "00152237",
        quantity: 3,
      }),
      "https://www.thefoodmarket.com.ar/checkout/cart/add?sku=152237&qty=3&seller=1&redirect=true&sc=1"
    );
    assert.equal(
      buildVerifiedCartAddUrl({
        merchantUrl: "https://companiadegolosinas.com",
        wcId: 10456,
        quantity: 2,
      }),
      "https://companiadegolosinas.com/?add-to-cart=10456&quantity=2"
    );
    assert.equal(
      buildVerifiedCartAddUrl({
        merchantUrl: "https://kiosco.ar",
        wcId: 4969,
        quantity: 2,
      }),
      "https://kiosco.ar/?add-to-cart=4969&quantity=2"
    );
    // Jumbo, Disco, Vea, Dietética Mari y SEPA NO deben generar add-to-cart (usan Comprar ↗ a la página)
    for (const blocked of [
      "https://www.jumbo.com.ar",
      "https://www.disco.com.ar",
      "https://www.vea.com.ar",
      "https://www.makro.com.ar",
    ]) {
      assert.equal(
        buildVerifiedCartAddUrl({
          merchantUrl: blocked,
          externalId: "320491",
          quantity: 1,
        }),
        null
      );
    }
    assert.equal(
      buildVerifiedCartAddUrl({
        merchantUrl: "https://dieteticamari.com",
        wcId: 18387,
        quantity: 1,
      }),
      null
    );
  });

  it("buildVtexMultiSkuCart soporta 11 directos + 2 requiresLogin, fallback de SKU, rechaza SKUs no numéricos y bloquea Jumbo/Disco/Vea", () => {
    // Allowlist exacta: 11 directos + 2 con login = 13
    const entries = Object.entries(VTEX_CART_ALLOWLIST);
    assert.equal(entries.length, 13);
    assert.equal(entries.filter(([, c]) => c.mode === "vtex_direct").length, 11);
    assert.equal(entries.filter(([, c]) => c.mode === "vtex_requires_login").length, 2);

    // Multi-SKU con 2+ ítems, qty > 1 y fallback rawData.itemId -> rawData.skuId -> externalId
    const multi = buildVtexMultiSkuCart("https://www.masonline.com.ar", [
      { rawData: { itemId: "0013420", seller: "1", sc: "1" }, externalId: "999999", quantity: 3 },
      { rawData: { skuId: "445566", sellerId: "2" }, externalId: "bad-id", quantity: 2 },
      { externalId: "007890", quantity: 1 },
      // Inválidos que deben omitirse sin romper el carrito
      { externalId: "wc:18401", quantity: 1 },
      { externalId: "TN1589", quantity: 1 },
      { externalId: "96618#0", quantity: 1 },
      { externalId: "sku:12345", quantity: 1 },
      { externalId: "https://www.masonline.com.ar/prod/p", quantity: 1 },
    ]);
    assert.equal(multi.supported, true);
    assert.equal(multi.mode, "vtex_direct");
    assert.equal(multi.requiresLogin, false);
    assert.equal(multi.includedCount, 3);
    assert.equal(multi.omittedCount, 5);
    assert.equal(
      multi.cartUrl,
      "https://www.masonline.com.ar/checkout/cart/add?sku=13420&qty=3&seller=1&sku=445566&qty=2&seller=2&sku=7890&qty=1&seller=1&redirect=true&sc=1"
    );

    // Carrefour apagado temporalmente (enabled: false); DIA activo con requiresLogin = true
    const carrefour = buildVtexMultiSkuCart("https://carrefour.com.ar", [
      { externalId: "71312", quantity: 2 },
    ]);
    assert.equal(carrefour.supported, false);
    assert.equal(carrefour.cartUrl, null);
    assert.equal(getVtexCartHostConfig("https://carrefour.com.ar"), null);
    const dia = buildVtexMultiSkuCart("https://diaonline.supermercadosdia.com.ar", [
      { externalId: "21721", quantity: 2 },
    ]);
    assert.equal(dia.supported, true);
    assert.equal(dia.mode, "vtex_requires_login");
    assert.equal(dia.requiresLogin, true);
    assert.equal(
      dia.cartUrl,
      "https://diaonline.supermercadosdia.com.ar/checkout/cart/add?sku=21721&qty=2&seller=1&redirect=true&sc=1"
    );
    assert.equal(
      getVtexCartHostConfig("https://diaonline.supermercadosdia.com.ar")?.requiresLogin,
      true
    );

    // Jumbo, Disco, Vea y tiendas no-VTEX bloqueadas para /checkout/cart/add
    for (const blocked of [
      "https://www.jumbo.com.ar",
      "https://www.disco.com.ar",
      "https://www.vea.com.ar",
      "https://kiosco.ar",
      "https://companiadegolosinas.com",
      "https://dieteticamari.com",
      "https://www.timoteopetshop.com.ar",
    ]) {
      const res = buildVtexMultiSkuCart(blocked, [{ externalId: "12345", quantity: 1 }]);
      assert.equal(res.supported, false);
      assert.equal(res.cartUrl, null);
    }

    // Rechazo estricto de SKUs no numéricos en resolveVtexCartItemParams
    for (const bad of ["wc:18401", "TN1589", "96618#0", "sku:55", "https://x.com/p", "0", ""]) {
      assert.equal(resolveVtexCartItemParams({ externalId: bad }), null);
    }

    // Partición automática en tandas si supera maxUrlLength
    const batched = buildVtexMultiSkuCart(
      "https://www.cordiez.com.ar",
      Array.from({ length: 10 }, (_, i) => ({ externalId: String(10000 + i), quantity: 1 })),
      180
    );
    assert.ok(batched.cartUrls.length >= 2);
    assert.equal(batched.includedCount, 10);
    for (const u of batched.cartUrls) {
      assert.ok(u.endsWith("&redirect=true&sc=1"));
    }

    // Proyección slim de raw_data en search-query y optimizer preserva los 5 campos VTEX del carrito
    for (const rel of [
      "src/modules/search-lists/search-query.ts",
      "src/modules/optimizer/service.ts",
    ]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      assert.ok(src.includes("jsonb_build_object("), `${rel} debe proyectar raw_data mínimo`);
      for (const key of ["'itemId'", "'skuId'", "'seller'", "'sellerId'", "'sc'"]) {
        assert.ok(src.includes(key), `${rel} debe preservar ${key} para carrito VTEX`);
      }
    }

    // Optimizer saltea FTS cuando todas las líneas traen productId explícito
    const optSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/modules/optimizer/service.ts"),
      "utf8"
    );
    assert.ok(
      optSrc.includes("const linesWithoutProductId = resolvedInputItems.filter((l) => !l.productId)"),
      "optimizer/service.ts debe saltear FTS para líneas con productId explícito"
    );
  });

  it("unidades: multiplica packs tipo '150ml 12u', respeta '1/2 KG', '10U' e ignora códigos modelo '91LT-32DA'", () => {
    const niveaPack = computeComparableUnitPrice({
      price: 50553,
      rawTitle: "Antitranspirante Nivea Men Dry Active 150ml 12u",
    });
    assert.ok(niveaPack !== null);
    assert.equal(niveaPack.baseUnit, "l");
    assert.equal(niveaPack.price, 28085);

    const grasa = computeComparableUnitPrice({
      price: 3205,
      rawTitle: "GRASA DOÑA FLORA 1/2 KG",
      presentationUnit: "kg",
      quantity: "2.0000",
    });
    assert.ok(grasa !== null);
    assert.equal(grasa.baseUnit, "kg");
    assert.equal(grasa.price, 6410);

    const fajitasMakro = computeComparableUnitPrice({
      price: 4050,
      rawTitle: "FAJITAS LUCCHETTI 10U",
    });
    assert.ok(fajitasMakro !== null);
    assert.equal(fajitasMakro.baseUnit, "u");
    assert.equal(fajitasMakro.price, 405);

    const tvModel = computeComparableUnitPrice({
      price: 355348.99,
      rawTitle: 'Led 32" JVC Smart TV VIDAA 91LT-32DA71252V',
    });
    assert.equal(tvModel, null);

    // SEPA parenthesized (x24un) mantiene precio por 1 unidad (no multiplica x 24)
    const sedalSepa = computeComparableUnitPrice({
      price: 234.12,
      rawTitle: "SEDAL Shampoo x10ml (x24un)",
    });
    assert.ok(sedalSepa !== null);
    assert.equal(sedalSepa.baseUnit, "l");
    assert.equal(sedalSepa.price, 23412);
  });

  it("formatStoreName alinea Farmacity Arg -> The Food Market y formatVolumeTierTotalLabel calcula total del bulto", () => {
    assert.equal(formatStoreName("Farmacity Arg"), "The Food Market");
    const totalLabel = formatVolumeTierTotalLabel(
      { minQuantity: 30, unitPrice: 847.72 },
      "ARS"
    );
    assert.ok(totalLabel?.includes("Bulto × 30 u:"));
    assert.ok(totalLabel?.includes("25.431,6"));
  });

  it("extractWholesalePackInfo detecta bultos SEPA reales (SEDAL 144 u., FRAGATA 1000 u.) y respeta unidad suelta (Makro)", () => {
    const sedal = extractWholesalePackInfo({
      rawData: { unidadVenta: 144, precioBultoConIva: 33713.28 },
      unitPrice: 234.12,
    });
    assert.deepEqual(sedal, { packQuantity: 144, packTotalPrice: 33713.28 });

    const fragata = extractWholesalePackInfo({
      rawData: { unidadVenta: 1, precioBultoConIva: 153420 },
      unitPrice: 153.42,
    });
    assert.deepEqual(fragata, { packQuantity: 1000, packTotalPrice: 153420 });

    const turronMakro = extractWholesalePackInfo({
      rawData: { unidadVenta: 1, precioBultoConIva: 220 },
      unitPrice: 220,
    });
    assert.equal(turronMakro, null);
  });

  it("suprime $/u absurdo en fósforos (FRAGATA 40 un) sin afectar unidades reales como fajitas 10U", () => {
    assert.equal(
      isNonIndividualUnitCountTitle("FRAGATA fosforos eco. 40 un (x10 un)"),
      true
    );
    const fragataUnit = computeComparableUnitPrice({
      price: 153.42,
      rawTitle: "FRAGATA fosforos eco. 40 un (x10 un)",
      presentationUnit: "u",
      quantity: "40",
    });
    assert.equal(fragataUnit, null);
  });

  it("pivote 100% online: APIs públicas exigen onlyOnlineInStock por defecto y sync:daily excluye sepa-zip", () => {
    const searchRoute = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/search/route.ts"),
      "utf8"
    );
    const facetsRoute = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/facets/route.ts"),
      "utf8"
    );
    const suggestionsRoute = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/search/suggestions/route.ts"),
      "utf8"
    );
    const optimizeRoute = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/optimize/route.ts"),
      "utf8"
    );
    const dailySync = fs.readFileSync(
      path.resolve(process.cwd(), "src/modules/ingestion/daily-sync.ts"),
      "utf8"
    );

    assert.ok(searchRoute.includes('parseBooleanParam(sp, "onlyOnlineInStock", true)'));
    assert.ok(facetsRoute.includes("onlyOnlineInStock: true"));
    assert.ok(suggestionsRoute.includes("onlyOnlineInStock: true"));
    assert.ok(optimizeRoute.includes("onlyOnlineInStock: true"));
    assert.ok(dailySync.includes('connectorKey !== "sepa-zip"'));
  });

  it("prioritizeSitemapUrls prioriza básicos diarios sobre electro/bazar y extractHtmlEan13Fallback extrae EAN-13 VTEX", () => {
    assert.equal(
      scoreDailyGroceryUrl("https://www.jumbo.com.ar/aceite-girasol-cocinero-900ml/p"),
      2
    );
    assert.equal(
      scoreDailyGroceryUrl("https://www.jumbo.com.ar/smart-tv-led-50-samsung/p"),
      -2
    );
    const urls = [
      "https://www.jumbo.com.ar/smart-tv-led-50-samsung/p",
      "https://www.jumbo.com.ar/articulo-generico-1/p",
      "https://www.jumbo.com.ar/arroz-gallo-oro-1-kg/p",
      "https://www.jumbo.com.ar/lavandina-ayudin-1-lt/p",
    ];
    const res = prioritizeSitemapUrls(urls, {
      maxUrls: 2,
      prioritizeDailyGrocery: true,
    });
    assert.deepEqual(res.selected, [
      "https://www.jumbo.com.ar/arroz-gallo-oro-1-kg/p",
      "https://www.jumbo.com.ar/lavandina-ayudin-1-lt/p",
    ]);

    assert.equal(
      extractHtmlEan13Fallback('{"sku":"14837","ean":"7790895000997"}'),
      "7790895000997"
    );
    assert.equal(extractHtmlEan13Fallback('{"sku":"14837"}'), null);
  });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { computeSplitPurchaseSummary } from "@/modules/optimizer/store-replacements";
import type { EvaluatedStoreOption } from "@/modules/optimizer/types";

import { sanitizeExternalUrl } from "../external-links";
import { SEARCH_SORT_OPTIONS } from "../types";
import { computeComparableUnitPrice } from "../unit-price";

test("WCAG AA baseline: skip link, landmarks, aria-live, focus-visible, sr-only, and reduced-motion exist", () => {
  const root = process.cwd();
  const layout = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
  const workspace = fs.readFileSync(
    path.join(root, "src/components/SearchWorkspace.tsx"),
    "utf8"
  );
  const subGrid = fs.readFileSync(
    path.join(root, "src/components/SubcategoryGrid.tsx"),
    "utf8"
  );
  const productCard = fs.readFileSync(
    path.join(root, "src/components/ProductCard.tsx"),
    "utf8"
  );
  const optPanel = fs.readFileSync(
    path.join(root, "src/components/OptimizationPanel.tsx"),
    "utf8"
  );
  const filtersPanel = fs.readFileSync(
    path.join(root, "src/components/FiltersPanel.tsx"),
    "utf8"
  );
  const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");

  assert.ok(layout.includes('href="#contenido-principal"'));
  assert.ok(layout.includes("Ir al contenido principal"));
  assert.ok(workspace.includes('id="contenido-principal"'));
  assert.ok(workspace.includes('aria-live="polite"'));
  assert.ok(workspace.includes('aria-current="page"'));
  assert.ok(workspace.includes('aria-label="Ruta de navegación"'));
  assert.ok(workspace.includes("mobile-list-fab-bar"));
  assert.ok(subGrid.includes('aria-current="page"'));
  assert.ok(productCard.includes("se abre en una pestaña nueva"));
  assert.ok(css.includes(":focus-visible"));
  assert.ok(css.includes("prefers-reduced-motion: reduce"));
  assert.ok(css.includes("font-variant-numeric: tabular-nums"));
  assert.ok(css.includes("--text-muted: #475569"));

  // Mini preview de imagen segura y sin CLS en ProductCard + copy 100% online en OptimizationPanel y FiltersPanel
  assert.ok(productCard.includes('loading="lazy"'));
  assert.ok(productCard.includes('decoding="async"'));
  assert.ok(productCard.includes('referrerPolicy="no-referrer"'));
  assert.ok(productCard.includes('alt=""'));
  assert.ok(productCard.includes("setImageFailed(true)"));
  assert.equal(optPanel.includes("Retiro en local"), false);
  assert.equal(optPanel.includes("Retiro a consultar"), false);
  assert.equal(filtersPanel.includes("Retiro en local"), false);
  assert.equal(filtersPanel.includes("Envío gratis"), false);
  assert.equal(filtersPanel.includes("Incluir envío pago"), false);
  assert.equal(workspace.includes("soloEnvioGratisConfirmado"), false);
  assert.ok(filtersPanel.includes("Bajaron de precio"));
  assert.ok(filtersPanel.includes("En 2+ tiendas"));
  assert.equal(filtersPanel.includes("Incluir sin stock"), false);
  assert.equal(workspace.includes("Solo con stock"), false);
  assert.ok(workspace.includes("quick-filters-bar"));
  assert.ok(workspace.includes("sector-back-pill"));
  assert.ok(workspace.includes("Volver a sectores"));
  assert.ok(workspace.includes("isSectorsTabActive"));
  assert.ok(subGrid.includes("sector-back-pill"));
  assert.ok(workspace.includes("Sin resultados con estos filtros."));
  assert.equal(workspace.includes("LocationSelector"), false);
  assert.equal(workspace.includes("radiusKm"), false);
  assert.equal(workspace.includes("hero-trust-strip"), false);
  assert.ok(workspace.includes("ResultSkeletonList"));
  assert.ok(workspace.includes("Café"));
  assert.ok(productCard.includes("badge-discount"));
  assert.ok(productCard.includes("product-store-count-pill"));
  assert.ok(css.includes(".filter-chip:focus-visible"));
  assert.ok(css.includes(".skeleton-card"));
  assert.deepEqual([...SEARCH_SORT_OPTIONS], [
    "relevancia",
    "precio_asc",
    "precio_unitario_asc",
    "mayor_descuento",
    "mas_tiendas",
    "reciente",
  ]);
});

test("computeComparableUnitPrice suprime unidades de origen absurdas como 500 Kg de yerba", () => {
  const absurd = computeComparableUnitPrice({
    price: 1747.85,
    rawTitle: "Yerba Mate Nobleza Gaucha Cimarrón 500 Kg",
  });
  assert.equal(absurd, null);

  const normal = computeComparableUnitPrice({
    price: 1747.85,
    rawTitle: "Yerba Mate Nobleza Gaucha Cimarrón 500 g",
  });
  assert.ok(normal !== null);
  assert.equal(normal.baseUnit, "kg");
  assert.equal(normal.price, 3495.7);
});

test("computeSplitPurchaseSummary calcula ahorro real en $ y % entre 1 comercio vs compra dividida", () => {
  const makeStore = (
    merchantId: string,
    merchantName: string,
    lines: Array<{ lineId: string; subtotal: number }>
  ): EvaluatedStoreOption =>
    ({
      merchantId,
      merchantName,
      totalLinesCount: 3,
      coveredLinesCount: lines.length,
      missingLinesCount: 3 - lines.length,
      productsSubtotal: lines.reduce((a, b) => a + b.subtotal, 0),
      knownTotalCost: lines.reduce((a, b) => a + b.subtotal, 0),
      confirmedTotalCost: lines.reduce((a, b) => a + b.subtotal, 0),
      hasUnknownShippingCost: true,
      knownExtraFees: 0,
      coveredLines: lines.map((l) => ({
        lineId: l.lineId,
        lineSubtotal: l.subtotal,
        appliedUnitPrice: l.subtotal,
        quantity: 1,
        currency: "ARS",
      })),
      missingLines: [],
    }) as unknown as EvaluatedStoreOption;

  const storeA = makeStore("m1", "Carrefour", [
    { lineId: "l1", subtotal: 2000 },
    { lineId: "l2", subtotal: 3000 },
  ]);
  const storeB = makeStore("m2", "Jumbo", [
    { lineId: "l1", subtotal: 2500 },
    { lineId: "l2", subtotal: 2000 },
    { lineId: "l3", subtotal: 1000 },
  ]);

  const split = computeSplitPurchaseSummary([storeA, storeB], storeA);
  assert.ok(split !== null);
  assert.equal(split.totalCost, 5000); // l1=2000 (A) + l2=2000 (B) + l3=1000 (B)
  assert.equal(split.coveredCount, 3);
  assert.equal(split.missingCount, 0);
  assert.equal(split.storesUsedCount, 2);
  // Sobre las 2 líneas comparables con storeA (l1+l2): storeA=5000 vs split=4000 -> ahorro $1000 (20%)
  assert.equal(split.savingsVsSingleArs, 1000);
  assert.equal(split.savingsVsSinglePct, 20);
});

test("SEO, OpenGraph, robots, sitemap y SiteFooter están configurados sin exponer /api/", () => {
  const root = process.cwd();
  const layout = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
  const robots = fs.readFileSync(path.join(root, "src/app/robots.ts"), "utf8");
  const sitemap = fs.readFileSync(path.join(root, "src/app/sitemap.ts"), "utf8");
  const footer = fs.readFileSync(
    path.join(root, "src/components/SiteFooter.tsx"),
    "utf8"
  );

  assert.ok(fs.existsSync(path.join(root, "src/app/icon.svg")));
  assert.ok(fs.existsSync(path.join(root, "src/app/opengraph-image.tsx")));
  assert.ok(fs.existsSync(path.join(root, "src/components/BrandLogo.tsx")));
  assert.ok(fs.existsSync(path.join(root, "src/components/ThemeToggle.tsx")));
  const themeToggle = fs.readFileSync(
    path.join(root, "src/components/ThemeToggle.tsx"),
    "utf8"
  );
  const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
  assert.ok(layout.includes("suppressHydrationWarning"));
  assert.ok(layout.includes("ccc-theme"));
  assert.ok(themeToggle.includes("Activar modo oscuro"));
  assert.ok(themeToggle.includes("Activar modo claro"));
  assert.ok(themeToggle.includes("aria-pressed"));
  assert.ok(themeToggle.includes("ccc-theme"));
  assert.ok(css.includes(':root[data-theme="dark"]'));
  assert.ok(css.includes(".theme-toggle-btn"));
  assert.ok(layout.includes("metadataBase"));
  assert.ok(layout.includes("openGraph"));
  assert.ok(layout.includes("summary_large_image"));
  assert.ok(layout.includes("Comprá con Cabeza"));
  assert.equal(layout.includes("Comparador de Precios"), false);
  assert.ok(layout.includes("SiteFooter"));
  assert.equal(layout.includes("CABA y AMBA"), false);
  assert.ok(robots.includes('"/api/"'));
  assert.equal(sitemap.includes("/api/"), false);
  assert.ok(footer.includes('role="contentinfo"'));
  assert.ok(footer.includes("Comprá con Cabeza"));
  assert.ok(footer.includes("Reportar un precio o sugerir tienda"));
  assert.equal(footer.includes("Enlaces útiles"), false);
  assert.equal(footer.includes("Volver al catálogo"), false);
  assert.equal(footer.includes("Metodología de comparación"), false);
  assert.ok(footer.includes('rel="noopener noreferrer"'));

  const sectorGrid = fs.readFileSync(
    path.join(root, "src/components/SectorGrid.tsx"),
    "utf8"
  );
  const sectorsRoute = fs.readFileSync(
    path.join(root, "src/app/api/sectors/route.ts"),
    "utf8"
  );
  assert.ok(sectorGrid.includes("CATALOG_SECTORS"));
  assert.equal(sectorGrid.includes("Cargando sectores..."), false);
  assert.equal(sectorGrid.includes("prod."), false);
  assert.equal(sectorGrid.includes("con stock disponible"), false);
  assert.ok(sectorsRoute.includes("unstable_cache"));
  assert.ok(sectorsRoute.includes("s-maxage=1800, stale-while-revalidate=86400"));
  assert.equal(sectorsRoute.includes("force-dynamic"), false);

  const listsPanel = fs.readFileSync(
    path.join(root, "src/components/ListsAndBudgetPanel.tsx"),
    "utf8"
  );
  const optPanel = fs.readFileSync(
    path.join(root, "src/components/OptimizationPanel.tsx"),
    "utf8"
  );
  const workspace = fs.readFileSync(
    path.join(root, "src/components/SearchWorkspace.tsx"),
    "utf8"
  );
  // Presupuesto movido a columna izquierda (BudgetCard en SearchWorkspace, fuera de ListsAndBudgetPanel)
  assert.ok(fs.existsSync(path.join(root, "src/components/BudgetCard.tsx")));
  assert.ok(workspace.includes("<BudgetCard"));
  assert.equal(listsPanel.includes('aria-label="Presupuesto"'), false);
  assert.ok(listsPanel.includes("list-secondary-actions"));

  // Paso 1 y Paso 2 del optimizador: Disponibles colapsado > 6, No disponibles compacto, menor cobertura
  assert.ok(optPanel.includes("setAvailableExpanded(adjusted.coveredCount <= 6)"));
  assert.ok(optPanel.includes("opt-missing-section"));
  assert.ok(optPanel.includes("opt-selected-badge"));
  assert.ok(optPanel.includes("opt-cart-legend"));
  assert.ok(optPanel.includes("opt-freshness-warn"));
  assert.ok(optPanel.includes("Buscar reemplazo"));
  assert.ok(optPanel.includes("comercios con menor cobertura"));
  assert.ok(optPanel.includes("Mayor cobertura"));
  assert.ok(optPanel.includes("Quitando..."));
  assert.ok(optPanel.includes("Sugerir equivalentes"));
  assert.ok(optPanel.includes("est.\n                        lista completa") || optPanel.includes("lista completa"));
  assert.ok(workspace.includes("itemsOverride: updated.items"));
  assert.ok(css.includes(':root[data-theme="dark"] .opt-selected-badge'));
  assert.ok(css.includes(':root[data-theme="dark"] .opt-freshness-warn'));
});

test("sanitizeExternalUrl permite solo http/https para imageUrl y rechaza javascript:/data:", () => {
  assert.equal(
    sanitizeExternalUrl("https://carrefourar.vtexassets.com/arquivos/ids/1234/img.jpg"),
    "https://carrefourar.vtexassets.com/arquivos/ids/1234/img.jpg"
  );
  assert.equal(sanitizeExternalUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeExternalUrl("data:image/svg+xml;base64,PHN2Zz4="), null);
  assert.equal(sanitizeExternalUrl(""), null);
  assert.equal(sanitizeExternalUrl(null), null);
});

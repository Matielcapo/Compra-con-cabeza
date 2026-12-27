import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  formatArs,
  formatAvailabilityLabel,
  formatBudgetModeLabel,
  formatEstablishmentType,
  formatFreshness,
  formatLocality,
  formatLocalityName,
  formatProductTitle,
  formatShippingBadge,
  formatStoreName,
  formatVolumeTierBadge,
  hasPossibleDiscontinuedSuffix,
  isUnitPriceInsidePackTitle,
} from "@/components/formatters";
import {
  DISCONTINUED_ERP_Z_FLAG,
  groupSearchItemsByProduct,
  isNonConsumableContainerTitle,
  type SearchResultItem,
} from "@/modules/search-lists";
import { computeComparableUnitPrice } from "@/modules/search-lists/unit-price";

const FORBIDDEN_VISIBLE_TERMS = [
  "no_verificado",
  "pendiente_clasificacion",
  "Pendiente de clasificación",
  "origen=",
  "origen:",
  "appliedOrigin",
  "IndexedDB",
  "schemaVersion",
  "no_informado",
  "minimizar_gasto",
  "presupuesto_maximo",
  "presupuesto_objetivo",
  "tarifa_publicada",
  "envio_gratis_confirmado",
  "estimacion_fundamentada",
  "PostGIS",
  "SRID",
  "configuración congelada",
  "Exportar JSON",
  "Exportar lista (JSON)",
  "Importar JSON",
  "Envío gratis confirmado",
  "lat, lng",
  "nunca se relajan",
  "no inventamos precios",
  "sin datos falsos",
  "autorización explícita",
];

/**
 * Extrae texto visible de JSX (nodos de texto entre `>` y `<`, más atributos visibles
 * `placeholder`, `title`, `aria-label` y metadatos `description`/`title`) ignorando lógica TS.
 */
function extractVisibleUiText(source: string): string {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ");

  const chunks: string[] = [];

  // 1. Texto entre > y < (evitando expresiones complejas de código TS)
  const jsxTextRegex = />([^<>{}]+)</g;
  let match: RegExpExecArray | null = jsxTextRegex.exec(withoutComments);
  while (match !== null) {
    const cleaned = match[1].replace(/\s+/g, " ").trim();
    if (cleaned.length > 0 && !/^=>|&&|\|\|/.test(cleaned)) {
      chunks.push(cleaned);
    }
    match = jsxTextRegex.exec(withoutComments);
  }

  // 2. Atributos visibles al usuario (`placeholder`, `title`, `aria-label`) y metadata
  const attrRegex =
    /(?:placeholder|title|aria-label|description)\s*[:=]\s*(?:"([^"]*)"|'([^']*)')/g;
  match = attrRegex.exec(withoutComments);
  while (match !== null) {
    const val = (match[1] ?? match[2] ?? "").trim();
    if (val.length > 0) chunks.push(val);
    match = attrRegex.exec(withoutComments);
  }

  // 3. Literales de string dentro de expresiones JSX simples (`{cond ? "A" : "B"}`)
  const ternaryLiteralRegex = /[?:]\s*"([^"\n]{3,140})"/g;
  match = ternaryLiteralRegex.exec(withoutComments);
  while (match !== null) {
    const val = match[1].trim();
    // Excluir clases CSS y claves técnicas
    if (
      val.length > 0 &&
      !/^(badge|btn|shipping-chip|opt-|pill-|menu-|error-box|success-box)/.test(val) &&
      !/^[a-z0-9_/-]+$/.test(val)
    ) {
      chunks.push(val);
    }
    match = ternaryLiteralRegex.exec(withoutComments);
  }

  return chunks.join("\n");
}

describe("Fase 7 — Copy de producto, formatters y auditoría de JSX sin jerga", () => {
  it("formatStoreName suaviza mayúsculas SEPA y preserva nombres propios bien escritos", () => {
    assert.equal(formatStoreName("HIPERMAYORISTA MAKRO"), "Makro");
    assert.equal(formatStoreName("MAYORISTA YAGUAR"), "Yaguar");
    assert.equal(formatStoreName("MAXICONSUMO"), "Maxiconsumo");
    assert.equal(
      formatStoreName("NINI Centro de compras mayoristas"),
      "Nini Mayorista"
    );
    assert.equal(formatStoreName("Dietética Mari"), "Dietética Mari");
    assert.equal(formatStoreName("Kiosco.ar"), "Kiosco.ar");
    assert.equal(formatStoreName("Dietética Lo de Pérez"), "Dietética Lo de Pérez");
  });

  it("formatProductTitle limpia títulos en MAYÚSCULAS preservando unidades y respeta títulos mixtos", () => {
    const fideos = formatProductTitle("FID MATARAZZO DEDALITO PQX500G");
    assert.equal(fideos, "Fid Matarazzo Dedalito Paq. x 500 g");

    const arroz = formatProductTitle("ARROZ LARGO FINO 1 KG");
    assert.equal(arroz, "Arroz Largo Fino 1 kg");

    const mixed = formatProductTitle("Almendras &#8211; 500 g &amp; Miel");
    assert.equal(mixed, "Almendras – 500 g & Miel");

    // Conserva (z) visible para transparencia y lo detecta con hasPossibleDiscontinuedSuffix
    assert.equal(
      formatProductTitle("GALLO arroz 00000 l.f. 500 g (z)"),
      "GALLO arroz 00000 l.f. 500 g (z)"
    );
    assert.equal(
      hasPossibleDiscontinuedSuffix("LUCCHETTI arroz parboil estuche 1KG. (z)"),
      true
    );
    assert.equal(
      hasPossibleDiscontinuedSuffix("MATARAZZO fid.codito 500 g"),
      false
    );
  });

  it("computeComparableUnitPrice extrae 500 g en 'GALLO arroz 00000 l.f. 500 g (z)' y devuelve null cuando falta unidad (PQX102, fid.tallar.15, fid.tallar.7)", () => {
    const gallo = computeComparableUnitPrice({
      price: "1132.18",
      rawTitle: "GALLO arroz 00000 l.f. 500 g (z)",
    });
    assert.ok(gallo);
    assert.equal(gallo.baseUnit, "kg");
    assert.equal(gallo.price, 2264.36);

    assert.equal(
      computeComparableUnitPrice({
        price: "1500.00",
        rawTitle: "ARROZ LARGO FINO PQX102",
      }),
      null
    );
    assert.equal(
      computeComparableUnitPrice({
        price: "460.88",
        rawTitle: "MATARAZZO fid.tallar.15 (z)",
      }),
      null
    );
    assert.equal(
      computeComparableUnitPrice({
        price: "472.98",
        rawTitle: "MATARAZZO fid.tallar.7 (z)",
      }),
      null
    );
  });

  it("formatArs formatea pesos argentinos sin decimales innecesarios", () => {
    assert.equal(formatArs(2900), "$ 2.900");
    assert.equal(formatArs("748.02"), "$ 748,02");
    assert.equal(formatArs(null), "A consultar");
  });

  it("formatFreshness devuelve textos tranquilos y marca desactualizados a partir de 7 días", () => {
    const now = new Date("2026-12-18T12:00:00Z").getTime();

    const today = formatFreshness(
      "2026-12-18T08:00:00Z",
      "SEPA Mayoristas CABA/AMBA",
      "verificado",
      now
    );
    assert.equal(today.label, "Hoy · SEPA");
    assert.equal(today.isStale, false);

    const fourDays = formatFreshness(
      "2026-12-14T08:00:00Z",
      "Dietetica Mari (WooCommerce)",
      "desactualizado",
      now
    );
    assert.equal(fourDays.label, "Hace 4 días · Dietetica Mari");
    assert.equal(fourDays.isStale, false);

    const stale = formatFreshness(
      "2026-12-10T08:00:00Z",
      "Dietetica Mari (WooCommerce)",
      "no_verificado",
      now
    );
    assert.equal(stale.label, "Hace 8 días · Dietetica Mari");
    assert.equal(stale.isStale, true);
  });

  it("formatShippingBadge, formatAvailabilityLabel, formatEstablishmentType y formatBudgetModeLabel usan copy humano", () => {
    assert.equal(
      formatShippingBadge({
        modality: "envio",
        costType: "envio_gratis_confirmado",
        cost: 0,
      }).label,
      "Envío gratis"
    );
    assert.equal(
      formatShippingBadge({
        modality: "envio",
        costType: "tarifa_publicada",
        cost: 3000,
      }).label,
      "Envío $ 3.000"
    );
    const est = formatShippingBadge({
      modality: "envio",
      costType: "estimacion_fundamentada",
      cost: 3000,
      estimationMethod: "tarifa_amba",
    });
    assert.equal(est.label, "Envío aprox. $ 3.000");
    assert.ok(est.tooltip?.includes("tarifa_amba"));

    assert.equal(
      formatShippingBadge({
        modality: "envio",
        costType: "no_informado",
        cost: null,
      }).label,
      "Envío a consultar"
    );
    const pickupFree = formatShippingBadge({
      modality: "retiro_en_local",
      costType: "envio_gratis_confirmado",
      cost: 0,
    });
    assert.equal(pickupFree.label, "Retiro gratis");
    assert.equal(pickupFree.label.toLowerCase().includes("envío"), false);

    const pickupZeroPublished = formatShippingBadge({
      modality: "retiro_en_local",
      costType: "tarifa_publicada",
      cost: "0.00",
    });
    assert.equal(pickupZeroPublished.label, "Retiro gratis");
    assert.equal(pickupZeroPublished.label.toLowerCase().includes("envío"), false);

    assert.equal(formatAvailabilityLabel("disponible", "card")?.label, "En stock");
    assert.equal(formatAvailabilityLabel("no_disponible", "card")?.label, "Sin stock");
    assert.equal(formatAvailabilityLabel("desconocido", "card"), null);
    assert.equal(
      formatAvailabilityLabel("desconocido", "optimizer")?.label,
      "Consultar stock"
    );

    assert.equal(formatEstablishmentType(null), null);
    assert.equal(formatEstablishmentType("__pendiente_clasificacion__"), null);
    assert.equal(formatEstablishmentType("mayorista"), "Mayorista");
    assert.equal(formatEstablishmentType("especializado_dietetica"), "Dietética");

    assert.equal(formatBudgetModeLabel("minimizar_gasto"), "Más barato");
    assert.equal(formatBudgetModeLabel("presupuesto_maximo"), "Tope máximo");
    assert.equal(formatBudgetModeLabel("presupuesto_objetivo"), "Gasto aproximado");
  });

  it("formatVolumeTierBadge omite precio duplicado cuando no hay descuento real y formatLocalityName capitaliza localidades", () => {
    const noDiscount = formatVolumeTierBadge(
      { minQuantity: 60, maxQuantity: null, unitPrice: "1398.99" },
      "1398.99"
    );
    assert.deepEqual(noDiscount, {
      label: "Bulto de 60 u.",
      hasDiscount: false,
    });

    const withDiscount = formatVolumeTierBadge(
      { minQuantity: 12, maxQuantity: null, unitPrice: "1250.00" },
      "1398.99"
    );
    assert.deepEqual(withDiscount, {
      label: "Llevando 12+ u.: $ 1.250 c/u",
      hasDiscount: true,
    });

    assert.equal(
      formatLocalityName("munro", "Buenos Aires"),
      "Munro, Buenos Aires"
    );
    assert.equal(
      formatLocalityName("TOLOSA", "Buenos Aires"),
      "Tolosa, Buenos Aires"
    );
    assert.equal(
      formatLocalityName("LOMAS DE ZAMORA", "BUENOS AIRES"),
      "Lomas de Zamora, Buenos Aires"
    );
    assert.equal(formatLocality("munro, Buenos Aires"), "Munro, Buenos Aires");
    assert.equal(formatLocality("TOLOSA, Buenos Aires"), "Tolosa, Buenos Aires");
    assert.equal(formatLocalityName("CABA", "CABA"), "CABA");
  });

  it("groupSearchItemsByProduct colapsa múltiples comercios en 1 producto y excluye (z) discontinuados por defecto", () => {
    const makeOffer = (
      id: string,
      merchantId: string,
      merchantName: string,
      unitPrice: string,
      productId: string | null,
      rawTitle: string,
      qualityFlags?: string[]
    ): SearchResultItem => ({
      id,
      rawTitle,
      rawDescription: null,
      sourceUrl: null,
      unitPrice,
      currency: "ARS",
      comparableUnitPrice: computeComparableUnitPrice({
        price: unitPrice,
        rawTitle,
      }),
      origen: "real",
      verificacion: qualityFlags ? "no_verificado" : "verificado",
      availabilityStatus: "desconocido",
      observedAt: "2026-12-18T10:00:00Z",
      fetchedAt: "2026-12-18T10:00:00Z",
      source: { id: "s1", name: "SEPA Mayoristas", sourceType: "sepa" },
      merchant: {
        id: merchantId,
        name: merchantName,
        effectiveEstablishmentType: "mayorista",
        establishmentType: "mayorista",
        manualEstablishmentType: null,
        classificationStatus: "clasificado",
      },
      branch: null,
      product: productId
        ? {
            id: productId,
            name: rawTitle,
            brand: "MATARAZZO",
            category: null,
            presentationUnit: "g",
            quantity: "500",
          }
        : null,
      brand: "MATARAZZO",
      qualityFlags,
      volumeTiers: [],
      shippingOptions: [],
    });

    const offers: SearchResultItem[] = [
      makeOffer("l-makro", "m1", "HIPERMAYORISTA MAKRO", "1760.01", "prod-dedalito", "FID MATARAZZO DEDALITO PQX500G"),
      makeOffer("l-yaguar", "m2", "MAYORISTA YAGUAR", "1549.01", "prod-dedalito", "Fideos Matarazzo Dedalito 500 g"),
      makeOffer("l-nini", "m3", "NINI Centro de compras mayoristas", "1528.22", "prod-dedalito", "MATARAZZO fid.dedalito 500 g"),
      // Oferta (z) con precio fantasma -> debe quedar excluida por defecto
      makeOffer("l-nini-z", "m3", "NINI Centro de compras mayoristas", "460.88", "prod-dedalito", "MATARAZZO fid.dedalito 500 g (z)", [DISCONTINUED_ERP_Z_FLAG]),
      // Oferta sin productId -> queda como grupo individual
      makeOffer("l-solo", "m4", "Dietética Mari", "2900.00", null, "Arroz Integral Orgánico 500 g"),
    ];

    const groups = groupSearchItemsByProduct(offers);
    assert.equal(groups.length, 2);

    const dedalito = groups.find((g) => g.productId === "prod-dedalito");
    assert.ok(dedalito);
    assert.equal(dedalito.merchantCount, 3);
    assert.equal(dedalito.minPrice, "1528.22");
    assert.equal(dedalito.maxPrice, "1760.01");
    assert.equal(dedalito.offers.length, 3);
    assert.equal(dedalito.minUnitPrice?.price, 3056.44);
    assert.equal(dedalito.title, "Fideos Matarazzo Dedalito 500 g");

    const solo = groups.find((g) => g.groupId === "l-solo");
    assert.ok(solo);
    assert.equal(solo.productId, null);
    assert.equal(solo.merchantCount, 1);
  });

  it("prioriza el peso del título sobre products.quantity, omite 'rinde 2L' y mantiene coherente $/kg en tarjetas agrupadas", () => {
    // Jugo Verao 10 Gr con products.quantity = 7 g (de otro comercio compartido por EAN-13) -> debe usar 10 g!
    const verao = computeComparableUnitPrice({
      price: "189.97",
      rawTitle: "Jugo Verao Manzana 10 Gr",
      presentationUnit: "g",
      quantity: "7",
    });
    assert.ok(verao);
    assert.equal(verao.baseUnit, "kg");
    assert.equal(verao.price, 18997);

    // Cubanito Smack 25 Gr con products.quantity = 27 g -> debe usar 25 g!
    const cubanito = computeComparableUnitPrice({
      price: "267.99",
      rawTitle: "Cubanito Smack Relleno 25 Gr",
      presentationUnit: "g",
      quantity: "27",
    });
    assert.ok(cubanito);
    assert.equal(cubanito.baseUnit, "kg");
    assert.equal(cubanito.price, 10719.6);

    // "rinde 2L 12 g" -> ignora "rinde 2L" y calcula $/kg sobre 12 g!
    const rinde = computeComparableUnitPrice({
      price: "375.09",
      rawTitle: "VERAO jugo pvo.multifruta rinde 2L 12 g",
    });
    assert.ok(rinde);
    assert.equal(rinde.baseUnit, "kg");
    assert.equal(rinde.price, 31257.5);

    // groupSearchItemsByProduct mantiene coherencia entre título mostrado, minPrice y minUnitPrice
    const baseItem = (
      id: string,
      merchantId: string,
      merchantName: string,
      unitPrice: string,
      rawTitle: string
    ): SearchResultItem => ({
      id,
      rawTitle,
      rawDescription: null,
      sourceUrl: null,
      unitPrice,
      currency: "ARS",
      comparableUnitPrice: computeComparableUnitPrice({
        price: unitPrice,
        rawTitle,
        presentationUnit: "g",
        quantity: "27",
      }),
      origen: "real",
      verificacion: "verificado",
      availabilityStatus: "desconocido",
      observedAt: "2026-12-18T10:00:00Z",
      fetchedAt: "2026-12-18T10:00:00Z",
      source: { id: "s1", name: "SEPA Mayoristas", sourceType: "sepa" },
      merchant: {
        id: merchantId,
        name: merchantName,
        effectiveEstablishmentType: "mayorista",
        establishmentType: "mayorista",
        manualEstablishmentType: null,
        classificationStatus: "clasificado",
      },
      branch: null,
      product: {
        id: "prod-cubanito",
        name: "CUBANITO SMACK MOUSSE CHOC X27G",
        brand: "SMACK",
        category: null,
        presentationUnit: "g",
        quantity: "27",
      },
      brand: "SMACK",
      volumeTiers: [],
      shippingOptions: [],
    });

    const grouped = groupSearchItemsByProduct([
      baseItem("l1", "m1", "Diarco", "267.99", "Cubanito Smack Relleno 25 Gr"),
      baseItem("l2", "m2", "Makro", "390.00", "CUBANITO SMACK MOUSSE CHOC X27G"),
    ]);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].title, "Cubanito Smack Relleno 25 Gr");
    assert.equal(grouped[0].minPrice, "267.99");
    assert.equal(grouped[0].minUnitPrice?.price, 10719.6);
  });

  it("evita $/l y $/kg en envases reutilizables de bazar sin afectar alimentos ni bebidas", () => {
    const bazarTitles = [
      "Taza Plastica Color 300ML",
      "Taza de Cafe Restaurant Porcelana 80cc",
      "TAZA RIGOLLEAU KENYA 235 ml",
      "Vaso Juliana 250cc",
      "Vaso Nadir Tequila 60ML",
      "Jarra Star 2.2 Lt + 6 Vasos",
      "Jarro Mug 350cc Blanco",
      "BOWL APILABLE FLINT 1100 CC",
      "BALDE TREYE 14LT",
      "Botella OKEY Acero Deportiva 500 CC",
      "Botella Okey Deportiva 550 Ml",
      "LUMILAGRO Termo Acero 1 L",
      "Tupper Hermetico 500 ml",
    ];
    for (const title of bazarTitles) {
      assert.equal(isNonConsumableContainerTitle(title), true, `Esperaba bazar: ${title}`);
      assert.equal(
        computeComparableUnitPrice({ price: "1999.00", rawTitle: title }),
        null,
        `No debía calcular $/l o $/kg para: ${title}`
      );
    }

    // Packs por unidad de bazar mantienen $/u
    const bowlPack = computeComparableUnitPrice({
      price: "9950.00",
      rawTitle: "BOWL OCTOGONAL COLOR 15CM X 10 UN",
    });
    assert.ok(bowlPack);
    assert.equal(bowlPack.baseUnit, "u");
    assert.equal(bowlPack.price, 995);

    // Consumibles reales conservan $/kg o $/l
    const consumableCases: Array<[string, "kg" | "l"]> = [
      ["Chocolate Georgalos Taza 100 Gr", "kg"],
      ["CHOCO TAZA AGUILA X100G", "kg"],
      ["Limpiador De Piso Echo en el balde Celeste DP 450 ml", "l"],
      ["Postre Nucrem balde 5.5Kg", "kg"],
      ["Jabon Liquido p/ Ropa Okey Botella 800 ml", "l"],
      ["ENE.ROCKSTAR BOTELLA 500CM3", "l"],
      ["Yerba Mate Playadito 500 g", "kg"],
      ["Amargo Terma Patagonico 1.35 Lt", "l"],
    ];
    for (const [title, expectedUnit] of consumableCases) {
      assert.equal(isNonConsumableContainerTitle(title), false, `No debía marcar como bazar: ${title}`);
      const res = computeComparableUnitPrice({ price: "2500.00", rawTitle: title });
      assert.ok(res, `Debía calcular precio comparable para: ${title}`);
      assert.equal(res.baseUnit, expectedUnit, `Unidad esperada ${expectedUnit} para: ${title}`);
    }
  });

  it("isUnitPriceInsidePackTitle detecta displays '(x24un)' / '(x 12un)' sin confundir cajas cerradas", () => {
    assert.equal(
      isUnitPriceInsidePackTitle("SEDAL sh.sachet ceram. x10ml (x24un)"),
      true
    );
    assert.equal(
      isUnitPriceInsidePackTitle("ALKA car.duros menta 29g (x 12un)"),
      true
    );
    assert.equal(
      isUnitPriceInsidePackTitle("Chocolate Águila Taza 60% Cacao 130g (Caja x 15u)"),
      false
    );
    assert.equal(isUnitPriceInsidePackTitle("Arroz Largo Fino 1 kg"), false);
  });

  it("ningún componente de src/components/ ni src/app/{page,layout}.tsx expone enums crudos ni jerga técnica en el JSX visible", () => {
    const projectRoot = process.cwd();
    const componentsDir = path.join(projectRoot, "src", "components");
    const filesToAudit = [
      ...readdirSync(componentsDir)
        .filter((f) => f.endsWith(".tsx"))
        .map((f) => path.join(componentsDir, f)),
      path.join(projectRoot, "src", "app", "page.tsx"),
      path.join(projectRoot, "src", "app", "layout.tsx"),
    ];

    const violations: string[] = [];

    for (const filePath of filesToAudit) {
      const content = readFileSync(filePath, "utf8");
      const visibleText = extractVisibleUiText(content);
      const visibleLower = visibleText.toLowerCase();

      for (const forbidden of FORBIDDEN_VISIBLE_TERMS) {
        if (visibleLower.includes(forbidden.toLowerCase())) {
          violations.push(
            `${path.relative(projectRoot, filePath)} contiene término prohibido visible: "${forbidden}"`
          );
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Se detectó jerga interna visible en la UI:\n${violations.join("\n")}`
    );
  });
});

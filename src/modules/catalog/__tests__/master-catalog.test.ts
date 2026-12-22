import assert from "node:assert/strict";
import test from "node:test";

import {
  computeProductPriority,
  MASTER_PRODUCTS_HEADERS,
  parseCsvRecords,
  serializeCsv,
  UTF8_BOM,
  validateMappingImportRow,
  validateProductImportRow,
} from "../master-csv";
import {
  findCanonicalExistingMerchant,
  normalizeMerchantWebsiteHost,
  planListingPersistenceAction,
  resolveIngestionRunMode,
} from "../../ingestion/runner";
import {
  areGtin14AndEan13Compatible,
  cleanVtexProductTitle,
  discoverVtexExpansionNodes,
  hasPackUnitDivergence,
  isExcludedNonSupermarketVtexNode,
} from "../../ingestion/vtex-expansion";
import { formatEstablishmentType, formatStoreName } from "../../../components/formatters";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";
const SAMPLE_LISTING_ID = "33333333-3333-4333-8333-333333333333";

test("master-csv: roundtrip RFC 4180 con UTF-8 BOM, comas, comillas y acentos", () => {
  const rows = [
    {
      priority: "P1_MULTI_TIENDA",
      product_id: SAMPLE_UUID_1,
      master_sku: "MASTER-0001",
      catalog_status: "curado",
      locked_by_master: "true",
      name: 'Yerba Mate "La Tranquera", Selección Especial 1 Kg',
      brand: "La Tranquera",
      sector_slug: "desayuno-y-merienda",
      subcategory_slug: "yerba-mate",
      presentation_unit: "kg",
      quantity: "1",
      gtin: "7790123456789",
      image_url: "https://ejemplo.com/yerba.jpg",
      stores_count: 3,
      min_price: "3490.00",
      max_price: "3890.00",
      sample_stores: "Carrefour | Día Online | Jumbo",
      action: "CURAR",
      notes: "Nota con coma, comillas \"dobles\" y\nsalto de línea",
    },
  ];

  const csv = serializeCsv(MASTER_PRODUCTS_HEADERS, rows, { bom: true });
  assert.ok(csv.startsWith(UTF8_BOM), "Debe comenzar con UTF-8 BOM para Excel");

  const parsed = parseCsvRecords(csv);
  assert.deepEqual(parsed.headers, [...MASTER_PRODUCTS_HEADERS]);
  assert.equal(parsed.rows.length, 1);
  assert.equal(
    parsed.rows[0].data.name,
    'Yerba Mate "La Tranquera", Selección Especial 1 Kg'
  );
  assert.equal(
    parsed.rows[0].data.notes,
    'Nota con coma, comillas "dobles" y\nsalto de línea'
  );
  assert.equal(parsed.rows[0].data.action, "CURAR");
});

test("master-csv: computeProductPriority clasifica P1, P2 y P3 correctamente", () => {
  assert.equal(
    computeProductPriority(2, "desayuno-y-merienda"),
    "P1_MULTI_TIENDA"
  );
  assert.equal(
    computeProductPriority(4, "carniceria-y-polleria"),
    "P1_MULTI_TIENDA"
  );
  assert.equal(computeProductPriority(1, "carniceria-y-polleria"), "P2_FRESCOS");
  assert.equal(
    computeProductPriority(1, "verduleria-y-fruteria"),
    "P2_FRESCOS"
  );
  assert.equal(computeProductPriority(1, "bebidas-sin-alcohol"), "P3_RESTO");
  assert.equal(computeProductPriority(1, null), "P3_RESTO");
});

test("master-csv: valida acciones CREATE, CURAR, MERGE_INTO, IGNORE y rechaza inválidos", () => {
  const noopRes = validateProductImportRow({ action: "" }, 2);
  assert.equal(noopRes.ok, true);
  if (noopRes.ok) assert.equal(noopRes.parsed.kind, "noop");

  const createOk = validateProductImportRow(
    {
      action: "CREATE",
      master_sku: "SKU-YERBA-1KG",
      name: "Yerba Mate Playadito 1 Kg",
      brand: "Playadito",
      sector_slug: "desayuno-y-merienda",
      subcategory_slug: "yerba-mate",
      presentation_unit: "kg",
      quantity: "1",
      image_url: "https://cdn.ejemplo.com/playadito.png",
    },
    3,
    { strict: true }
  );
  assert.equal(createOk.ok, true);
  if (createOk.ok) assert.equal(createOk.parsed.kind, "CREATE");

  const badSector = validateProductImportRow(
    {
      action: "CURAR",
      product_id: SAMPLE_UUID_1,
      sector_slug: "almacen",
    },
    4
  );
  assert.equal(badSector.ok, false);

  const badSub = validateProductImportRow(
    {
      action: "CURAR",
      product_id: SAMPLE_UUID_1,
      sector_slug: "carniceria-y-polleria",
      subcategory_slug: "yerba-mate",
    },
    5
  );
  assert.equal(badSub.ok, false);

  const badUrl = validateProductImportRow(
    {
      action: "CURAR",
      product_id: SAMPLE_UUID_1,
      image_url: "javascript:alert(1)",
    },
    6
  );
  assert.equal(badUrl.ok, false);

  const mergeOk = validateProductImportRow(
    {
      action: `MERGE_INTO:${SAMPLE_UUID_2}`,
      product_id: SAMPLE_UUID_1,
      notes: "Duplicado por typo",
    },
    7
  );
  assert.equal(mergeOk.ok, true);
  if (mergeOk.ok) {
    assert.equal(mergeOk.parsed.kind, "MERGE_INTO");
  }

  const selfMerge = validateProductImportRow(
    {
      action: `MERGE_INTO:${SAMPLE_UUID_1}`,
      product_id: SAMPLE_UUID_1,
    },
    8
  );
  assert.equal(selfMerge.ok, false);

  const ignoreOk = validateProductImportRow(
    {
      action: "IGNORE",
      product_id: SAMPLE_UUID_1,
    },
    9
  );
  assert.equal(ignoreOk.ok, true);
});

test("master-csv: valida acciones de mapping LOCK, REMAP, UNLINK, IGNORE", () => {
  const lockOk = validateMappingImportRow(
    {
      listing_id: SAMPLE_LISTING_ID,
      current_product_id: SAMPLE_UUID_1,
      action: "LOCK",
    },
    2
  );
  assert.equal(lockOk.ok, true);
  if (lockOk.ok) assert.equal(lockOk.parsed.kind, "LOCK");

  const remapMissingTarget = validateMappingImportRow(
    {
      listing_id: SAMPLE_LISTING_ID,
      action: "REMAP",
    },
    3
  );
  assert.equal(remapMissingTarget.ok, false);

  const remapOk = validateMappingImportRow(
    {
      listing_id: SAMPLE_LISTING_ID,
      target_product_id_or_sku: "MASTER-0001",
      action: "REMAP",
    },
    4
  );
  assert.equal(remapOk.ok, true);
  if (remapOk.ok) assert.equal(remapOk.parsed.kind, "REMAP");

  const unlinkOk = validateMappingImportRow(
    {
      listing_id: SAMPLE_LISTING_ID,
      action: "UNLINK",
    },
    5
  );
  assert.equal(unlinkOk.ok, true);

  const ignoreOk = validateMappingImportRow(
    {
      listing_id: SAMPLE_LISTING_ID,
      action: "IGNORE",
    },
    6
  );
  assert.equal(ignoreOk.ok, true);

  const badId = validateMappingImportRow(
    {
      listing_id: "no-es-uuid",
      action: "IGNORE",
    },
    7
  );
  assert.equal(badId.ok, false);
});

test("ingestion runner: locks de Catálogo Maestro protegen fichas curadas y modos price_only/new_as_pending", () => {
  const t1 = new Date("2026-12-20T10:00:00Z");
  const t2 = new Date("2026-12-21T10:00:00Z");

  const incoming = {
    productId: SAMPLE_UUID_2,
    rawTitle: "Título sucio del scraper",
    merchantBranchId: null,
    sourceUrl: "https://tienda.com/prod-1",
    unitPrice: "2500.00",
    currency: "ARS",
    verificacion: "no_verificado" as const,
    availabilityStatus: "disponible" as const,
    observedAt: t2,
  };

  // 1. SKU nuevo en distintos modos
  assert.deepEqual(planListingPersistenceAction(null, incoming, "price_only"), {
    action: "skip_new",
  });
  assert.deepEqual(
    planListingPersistenceAction(null, incoming, "new_as_pending"),
    { action: "insert_pending" }
  );
  assert.deepEqual(planListingPersistenceAction(null, incoming, "default"), {
    action: "insert_default",
  });

  // 2. Listing bloqueado con cambio de precio: actualiza SOLO precio/stock/historial (no pisa productId/rawTitle)
  const lockedExisting = {
    productId: SAMPLE_UUID_1,
    rawTitle: "Título original",
    merchantBranchId: null,
    sourceUrl: "https://tienda.com/prod-1",
    unitPrice: "2100.00",
    currency: "ARS",
    verificacion: "no_verificado" as const,
    availabilityStatus: "disponible" as const,
    observedAt: t1,
    mappingLocked: true,
    productLockedByMaster: false,
  };
  assert.deepEqual(
    planListingPersistenceAction(lockedExisting, incoming, "default"),
    { action: "update_locked_price", recordHistory: true }
  );

  // 3. Producto bloqueado sin cambio de precio (aunque cambie rawTitle o productId): solo refresca observedAt
  const lockedSamePrice = {
    ...lockedExisting,
    mappingLocked: false,
    productLockedByMaster: true,
    unitPrice: "2500.00",
  };
  assert.deepEqual(
    planListingPersistenceAction(lockedSamePrice, incoming, "default"),
    { action: "refresh_observed_at" }
  );

  // 4. Listing NO bloqueado con cambio de título: mantiene comportamiento normal (update_full)
  const unlockedExisting = {
    ...lockedSamePrice,
    productLockedByMaster: false,
  };
  assert.deepEqual(
    planListingPersistenceAction(unlockedExisting, incoming, "default"),
    { action: "update_full", recordHistory: false }
  );

  assert.equal(resolveIngestionRunMode("price_only"), "price_only");
  assert.equal(resolveIngestionRunMode("new_as_pending"), "new_as_pending");
});

test("ingestion runner: resuelve comercio canónico entre fuentes VTEX (Sitemap vs Catalog API) y evita duplicados en facetas", () => {
  assert.equal(
    normalizeMerchantWebsiteHost("https://www.jumbo.com.ar/productos"),
    "jumbo.com.ar"
  );
  assert.equal(
    normalizeMerchantWebsiteHost("https://diaonline.supermercadosdia.com.ar/"),
    "diaonline.supermercadosdia.com.ar"
  );

  const existing = [
    {
      id: SAMPLE_UUID_1,
      sourceId: "src-sitemap-jumbo",
      externalRef: "schemaorg:jumbo_argentina",
      name: "Jumbo Argentina",
      websiteUrl: "https://www.jumbo.com.ar",
      manualEstablishmentType: null,
    },
    {
      id: SAMPLE_UUID_2,
      sourceId: "src-sitemap-dia",
      externalRef: "schemaorg:supermercados_dia",
      name: "Supermercados DIA",
      websiteUrl: "https://diaonline.supermercadosdia.com.ar",
      manualEstablishmentType: null,
    },
  ];

  // Segunda fuente VTEX Catalog API debe resolver al mismo comercio canónico (nunca crear fila duplicada)
  const resolvedJumbo = findCanonicalExistingMerchant(existing, {
    sourceId: "src-vtex-api-jumbo",
    externalRef: "vtex:jumbo.com.ar",
    name: "Jumbo",
    websiteUrl: "https://www.jumbo.com.ar",
  });
  assert.equal(resolvedJumbo?.id, SAMPLE_UUID_1);

  const resolvedDia = findCanonicalExistingMerchant(existing, {
    sourceId: "src-vtex-api-dia",
    externalRef: "vtex:diaonline.supermercadosdia.com.ar",
    name: "Supermercados DIA",
    websiteUrl: "https://diaonline.supermercadosdia.com.ar",
  });
  assert.equal(resolvedDia?.id, SAMPLE_UUID_2);

  // Verificar rubros formateados para Kiosco.ar, Farmaplus y Pet Shop (Nutrican / Timoteo / Puppis)
  assert.equal(formatEstablishmentType("kiosco"), "Kiosco");
  assert.equal(formatEstablishmentType("petshop"), "Pet shop");
  assert.equal(formatEstablishmentType("farmacia"), "Farmacia");
  assert.equal(
    normalizeMerchantWebsiteHost("https://www.josimar.com.ar/almacen"),
    "josimar.com.ar"
  );
  assert.equal(
    normalizeMerchantWebsiteHost("https://www.toledodigital.com.ar"),
    "toledodigital.com.ar"
  );
  assert.equal(
    normalizeMerchantWebsiteHost("https://www.cordiez.com.ar"),
    "cordiez.com.ar"
  );
  assert.equal(
    normalizeMerchantWebsiteHost("https://www.farmaplus.com.ar"),
    "farmaplus.com.ar"
  );
  assert.equal(
    normalizeMerchantWebsiteHost("https://www.puppis.com.ar"),
    "puppis.com.ar"
  );

  // Verificación de unicidad de nombres de comercios mostrados en facetas
  const displayNames = existing.map((m) => formatStoreName(m.name));
  assert.equal(new Set(displayNames).size, displayNames.length);
});

test("vtex-expansion: limpia títulos dobles, excluye categorías no-supermercado y prioriza Tanda A antes de Tanda B", () => {
  assert.equal(
    cleanVtexProductTitle("Gaseosa Coca Cola 2.25 L Gaseosa Coca Cola 2.25 L."),
    "Gaseosa Coca Cola 2.25 L"
  );
  assert.equal(
    cleanVtexProductTitle("Atún\u00a0en  Aceite   170 g."),
    "Atún en Aceite 170 g"
  );
  assert.equal(
    cleanVtexProductTitle("Alimento Pro Plan Adulto 15 kg 15 kg"),
    "Alimento Pro Plan Adulto 15 kg"
  );
  assert.equal(
    cleanVtexProductTitle("Alimento Royal Canin Gato 1,5 Kg 1,5kg"),
    "Alimento Royal Canin Gato 1,5 Kg"
  );

  // Divergencia pack/bulto vs. unidad suelta
  assert.equal(
    hasPackUnitDivergence("Cerveza Corona Lata 410 ml", "Sixpack Cerveza Corona Lata 410 ml"),
    true
  );
  assert.equal(
    hasPackUnitDivergence("Nutrilon Profutura 1 Brick 200 ml", "Nutrilon Profutura 1 Pack x 24 u"),
    true
  );
  assert.equal(
    hasPackUnitDivergence("Cerveza Corona Lata 410 ml", "Cerveza Corona 410 ml"),
    false
  );

  // Compatibilidad segura GTIN-14 -> EAN-13 (solo si ratio <= 2x y sin divergencia pack/unidad)
  assert.equal(
    areGtin14AndEan13Compatible("07790070431509", "7790070431509", 2800, 2950, "Arroz 1kg", "Arroz 1 kg"),
    true
  );
  assert.equal(
    areGtin14AndEan13Compatible("17790070431506", "7790070431509", 2800, 28000, "Arroz 1kg", "Arroz 1kg Caja x 10 u"),
    false
  );

  assert.equal(isExcludedNonSupermarketVtexNode("Electrodomésticos > Heladeras"), true);
  assert.equal(isExcludedNonSupermarketVtexNode("Tecnología > Celulares"), true);
  assert.equal(isExcludedNonSupermarketVtexNode("Lácteos > Huevos"), false);

  const nodes = discoverVtexExpansionNodes([
    {
      id: 1,
      name: "Electrodomésticos",
      children: [{ id: 11, name: "Heladeras" }],
    },
    {
      id: 2,
      name: "Almacén",
      children: [
        { id: 21, name: "Aceites" },
        { id: 22, name: "Café" },
      ],
    },
    {
      id: 3,
      name: "Lácteos",
      children: [{ id: 31, name: "Huevos" }],
    },
  ]);

  assert.equal(nodes.some((n) => n.id === 11), false);
  assert.equal(nodes[0]?.id, 31); // Huevos (Tanda A rank 1)
  assert.equal(nodes[0]?.query, "fq=C:/3/31/");
  assert.equal(nodes[0]?.tanda, "A");
  assert.equal(nodes[1]?.id, 22); // Café (Tanda A rank 2)
  assert.equal(nodes[1]?.query, "fq=C:/2/22/");
  assert.equal(nodes[1]?.tanda, "A");
  assert.equal(nodes[2]?.id, 21); // Aceites (Tanda B)
  assert.equal(nodes[2]?.query, "fq=C:/2/21/");
  assert.equal(nodes[2]?.tanda, "B");
});

import "dotenv/config";

import { closePool, queryRaw } from "@/modules/db";
import { classifyProductSectorAndSubcategory } from "@/modules/catalog";
import { buildNormalizedProductCandidate } from "@/modules/catalog/normalize";
import { shouldBlockSameMerchantGtinCollision } from "@/modules/ingestion/runner";

// 1. Precios placeholder millonarios (Carrefour)
const PLACEHOLDER_LISTING_IDS = [
  "42c4b042-bc54-474d-8b30-aed75271f96b", // Espumador Smart-Tek MF1000 ($14.599.900)
  "647bbd94-3e55-4165-b81f-fbb00d5b207c", // Espumero Smart Tek MF850 ($13.099.900)
  "c34c7a6a-b1bb-463d-8a9a-02535caa5568", // Kettlebell Athletic 6 kg ($9.999.999)
  "da6b4f90-d082-4b13-9dc1-5d1d309a1965", // Vaso Negro Inter Miami ($99.999.999)
] as const;

const PLACEHOLDER_PRODUCT_IDS_IF_EMPTY = [
  "cc5d2874-3bb6-4adb-87c7-3042a257fe42",
  "ec4c49c8-58be-4067-a06c-b1940dbfa079",
] as const;

// 2. Bug $14.309,00 en MasOnline (NO tocar 409c209e-cd3d-4a2a-8896-1d7fc2ead52d Bic Flex 5)
const MASONLINE_BUG_LISTING_IDS = [
  "4d0141ce-daf1-4116-8088-c2834c8df7fa", // Chips Maretti Bruschette 140g
  "19a4ad47-eaba-4375-bef4-d54022f6b62b", // Mani King Salado Sin Piel 350 G
  "557e15de-7f0c-4a4e-ace5-0a58afc84599", // Nachos Macritas 110g
  "4f828810-09ea-45b8-a0bf-baa00fedafe0", // Papas Fritas Quento 82 G
] as const;

const COLGATE_PLAX_LISTING_ID = "93a5325f-87fb-45cc-8632-193ea4ef31c1";

// 3. Asignar sector a los 3 productos activos sin sector
const NULL_SECTOR_FIXES: ReadonlyArray<{
  readonly id: string;
  readonly sector: string;
  readonly subcategory: string;
}> = [
  {
    id: "f541050c-b9eb-481c-ad6c-0f8ee862e7ae",
    sector: "desayuno-y-merienda",
    subcategory: "cacao-y-chocolatadas",
  },
  {
    id: "251a3cdd-e238-48aa-817c-2977475eca38",
    sector: "desayuno-y-merienda",
    subcategory: "te-e-infusiones",
  },
  {
    id: "9e8c582e-99cb-44e5-b81f-755766726872",
    sector: "desayuno-y-merienda",
    subcategory: "te-e-infusiones",
  },
];

// 4. 8 fusiones GTIN-14 + 5 blandos seguros (winner <- loser)
const SURGICAL_MERGES: ReadonlyArray<{
  readonly winnerId: string;
  readonly loserId: string;
  readonly method: "gtin14_norm" | "manual_audit_merge";
  readonly reason: string;
}> = [
  // GTIN-14 (8)
  { winnerId: "f8d34ae7-871c-4bef-a15c-955c7195ede6", loserId: "a6db2565-623b-4384-83a3-7cd8948959d9", method: "gtin14_norm", reason: "Oblea Opera 92 g (auditoría CSV)" },
  { winnerId: "bab5813a-2501-48fb-ab97-f0434df2e209", loserId: "1783009d-5318-49ad-9a6d-7511f3581fd2", method: "gtin14_norm", reason: "Dove Go Fresh Granada 50 ml (auditoría CSV)" },
  { winnerId: "9cfecb7a-cbe6-4589-8171-312868f2a6d5", loserId: "7a72a342-64ca-4caa-8963-79c9919ec712", method: "gtin14_norm", reason: "Red Bull 355 ml (auditoría CSV)" },
  { winnerId: "85834250-cd6b-493e-be0e-9da6683c2a54", loserId: "c892e3de-8873-403b-aad9-4978f809e0cf", method: "gtin14_norm", reason: "Gum Classic 409 Suave (auditoría CSV)" },
  { winnerId: "8b9e809d-cdd4-4a18-93bf-7c43763175a7", loserId: "e48e275b-03c2-499d-a5e1-367743e201d5", method: "gtin14_norm", reason: "Grisines Bammi 145 g (auditoría CSV)" },
  { winnerId: "83aedeaf-29ba-44ee-8918-03dc85ece183", loserId: "0bb87fdc-bf1a-453f-addb-fc1faad921b2", method: "gtin14_norm", reason: "Kamado Kadú K25 (auditoría CSV)" },
  { winnerId: "d2096c90-4193-42ee-a82a-7e6b22602f35", loserId: "e27c620a-6a8c-47d7-8b8e-f5d52d9dd3da", method: "gtin14_norm", reason: "Kamado Kadú K23 (auditoría CSV)" },
  { winnerId: "6faab9ef-cea6-4463-a044-d220b9ffc8c7", loserId: "0a424e9d-c346-44a1-bd0c-69f8375e42aa", method: "gtin14_norm", reason: "Kamado Kadú K21 (auditoría CSV)" },
  // Blandos seguros (5)
  { winnerId: "3a9cffde-20f3-4e68-80ad-a668a04f51a0", loserId: "9b66367b-1a22-479b-a3f9-98018f8e1782", method: "manual_audit_merge", reason: "Avena Extra Fina Quaker (winner curado/locked)" },
  { winnerId: "d98e5a49-317e-4434-b4a9-8dfcb7239f58", loserId: "7696d56f-75bd-4465-987f-ff920be8bbf3", method: "manual_audit_merge", reason: "Mini Tostadas Twistos Queso 95 g (winner locked)" },
  { winnerId: "9287b171-a2be-44a5-bb30-d6dd47312acf", loserId: "e38d69fa-5344-44b8-a448-4ef1f3bb0f0b", method: "manual_audit_merge", reason: "Algabo Polvo Fécula 250 g (auditoría CSV)" },
  { winnerId: "0f4c0859-855f-4f77-8dac-8cf2d9bce731", loserId: "024d8304-ae57-4193-bb39-62be0c19e956", method: "manual_audit_merge", reason: "Medallones Casa Vegana Quinoa Andina 400 g (auditoría CSV)" },
  { winnerId: "f96790a7-b4c4-4d31-9bd8-9435abc9a51c", loserId: "6a6aa7f9-d206-439f-a380-0b962cae0efe", method: "manual_audit_merge", reason: "Waffles Belgas La Maison Gaufre 65 g (auditoría CSV)" },
];

// 5. Desagrupar mezclas por GTIN reutilizado y pack vs unidad
const GRAVE_MIXED_GTIN_PRODUCTS = [
  "2dfb8af2-1871-49a0-ac5c-aaa373efb729", // 20 perfumes Lattafa/Armaf/Al Haramain
  "41b834f2-faf5-45bf-ab59-88b7db98df85", // 8 ollas/sartenes Tefal + Doña Tina
  "6fd4f69b-0e04-470a-9661-fd3fe7c4be17", // GTIN falso 7800000000000 The Food Market
  "adc9c185-457f-4d1f-a3bf-ea383ef1624b", // Bolsa de dormir Foco + Kit carpa
] as const;

const GLASS_AND_PACK_UNGROUP_PRODUCTS = [
  "1474b06d-3c4d-45a5-9ee1-5460cf4bb4a3",
  "4a4200c0-dedd-4e53-8fc1-ef3c770ca0de",
  "de46c620-1d68-4324-a66b-4b04106433eb",
  "14953eb9-2615-49cc-8909-70ed7a25621d",
  "f4ce4b3d-bf8c-4939-bac5-3ac193b72062",
  "64105c2c-91d2-4836-823a-ce9853ceac1b",
  "95e91314-971f-49e6-8ad9-ea73c1268619",
  "783df419-5279-41db-8e2e-0fe59972bfaa",
  "0760fb80-6b3f-49e7-8742-e84524d755a2",
  "6a07e0fa-864c-43de-847e-e9d5fb39fa0c",
  "85d68fcc-f04d-4ab8-9682-fb2f8f4e5065",
  "a6224007-aa90-4c55-b908-6cba4aa42563",
  "1d7448d5-bc6b-4658-b628-3e188f815c74",
  "3a5347ad-27d6-4b11-90ce-fd5968913080",
  "ca577117-6a46-49fc-a79f-8b264c361252", // Encendedor BX7 uno vs x-50
  "592e57be-6dc3-4ba9-87c1-3708c43bd5dd", // Shark uno vs x-25
  "d9436b07-12d2-4143-82fd-d1c7bd189470", // Bon o Bon 15g vs 270g
  "4fd2ac11-5e46-4a0d-b935-4ee6e420c779", // Cebolla de Verdeo x Un vs por kg
  "957428f4-bd08-46dc-ad95-69980a037e29", // Batería Aston vs Cacerola 24cm
] as const;

const GLASS_SECTOR_FIX_IDS = [
  "1474b06d-3c4d-45a5-9ee1-5460cf4bb4a3",
  "64105c2c-91d2-4836-823a-ce9853ceac1b",
  "a6224007-aa90-4c55-b908-6cba4aa42563",
  "1d7448d5-bc6b-4658-b628-3e188f815c74",
  "3a5347ad-27d6-4b11-90ce-fd5968913080",
] as const;

// 6. Duplicados Carrefour con/sin punto final
const CARREFOUR_DUP_EXT_IDS = [
  "10114",
  "186121",
  "35126",
  "50066",
  "7373",
  "8960",
] as const;

const PACK_OR_SET_MARKER =
  /\b(?:set\s*(?:de\s*)?\d+|pack\s*x?\s*\d+|x\s*-?\s*(?:2|3|4|6|8|10|12|16|18|20|24|25|30|36|48|50)\b|bateria\s+de\s+cocina|270\s*g|por\s+kg|x\s*kg)\b/i;

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");

  // Auditar otros listings auto >= $9.000.000
  const otherMillionRes = await queryRaw<{
    id: string;
    store: string;
    raw_title: string;
    unit_price: string;
    external_id: string | null;
  }>(
    `
    SELECT l.id::text AS id, m.name AS store, l.raw_title, l.unit_price::text AS unit_price, l.external_id
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      AND l.mapping_status = 'auto'
      AND l.unit_price >= 9000000
      AND l.id <> ALL($1::uuid[])
    ORDER BY l.unit_price DESC
    `,
    [[...PLACEHOLDER_LISTING_IDS]]
  );

  // Inspeccionar Colgate Plax 700ml ($14.309) vs otros Colgate Plax 500-750ml
  const colgateBenchRes = await queryRaw<{
    store: string;
    raw_title: string;
    unit_price: string;
  }>(`
    SELECT m.name AS store, l.raw_title, l.unit_price::text AS unit_price
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      AND l.mapping_status <> 'ignorado'
      AND l.raw_title ~* 'colgate.*plax.*(500|700|750)'
    ORDER BY l.unit_price ASC
    LIMIT 12
  `);

  // Auditar Carrefour >= 3 listings auto por mismo product_id
  const carrefourMultiRes = await queryRaw<{
    product_id: string;
    product_name: string;
    cnt: number;
    min_p: string;
    max_p: string;
  }>(`
    SELECT p.id::text AS product_id, p.name AS product_name, COUNT(*)::int AS cnt,
           MIN(l.unit_price)::text AS min_p, MAX(l.unit_price)::text AS max_p
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.name = 'Carrefour'
    JOIN products p ON p.id = l.product_id AND p.catalog_status <> 'ignorado'
    WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      AND l.mapping_status = 'auto'
    GROUP BY p.id, p.name
    HAVING COUNT(*) >= 3
    ORDER BY COUNT(*) DESC
  `);

  // Auditar Dietética Lo de Pérez ext=7798067566975
  const loDePerezRes = await queryRaw<{
    id: string;
    raw_title: string;
    unit_price: string;
    external_id: string | null;
    product_id: string | null;
    mapping_status: string;
  }>(`
    SELECT l.id::text AS id, l.raw_title, l.unit_price::text AS unit_price, l.external_id, l.product_id::text AS product_id, l.mapping_status
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.name ILIKE '%Lo de P%'
    WHERE l.external_id = '7798067566975' AND l.is_active = true
  `);

  // Auditar 73 listings auto en productos ignorado
  const ignoredLinksRes = await queryRaw<{
    store: string;
    cnt: number;
    sample_titles: string;
  }>(`
    SELECT m.name AS store, COUNT(*)::int AS cnt,
           STRING_AGG(DISTINCT LEFT(l.raw_title, 45), ' | ') AS sample_titles
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    JOIN products p ON p.id = l.product_id AND p.catalog_status = 'ignorado'
    WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      AND l.mapping_status = 'auto'
    GROUP BY m.name
    ORDER BY cnt DESC
  `);

  // Auditar los 3 casos de precio suelto (Sec 7)
  const loose3Res = await queryRaw<{
    listing_id: string;
    store: string;
    raw_title: string;
    unit_price: string;
    product_id: string | null;
    quality_flags: unknown;
  }>(
    `
    SELECT l.id::text AS listing_id, m.name AS store, l.raw_title, l.unit_price::text AS unit_price,
           l.product_id::text AS product_id, l.raw_data->'qualityFlags' AS quality_flags
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id
    WHERE l.id = ANY($1::uuid[])
    `,
    [[
      "5c6335c8-1970-46b2-aca6-aae8903e97b0",
      "62ad8702-707e-4400-b2b6-90743891e3e0",
      "51b4986e-f259-449d-a99b-85d17fdd34b6",
    ]]
  );

  // Planificar desagrupaciones (Sección 5):
  // - Para los 4 GTINs mezclados graves: separar CADA listing divergente en un producto propio nuevo (y limpiar GTIN del producto base)
  // - Para los 19 productos pack-vs-unidad / vidrio: conservar el/los listing(s) base (menor precio / sin marcador de pack) en el product_id original y crear producto propio para cada listing con pack/set o precio >= 2x del mínimo
  // - Para los Carrefour >= 3 restantes con colisión de título/pack: separar los listings divergentes en productos propios
  const allTargetUngroupIds = [
    ...new Set([
      ...GRAVE_MIXED_GTIN_PRODUCTS,
      ...GLASS_AND_PACK_UNGROUP_PRODUCTS,
      ...carrefourMultiRes.rows.map((r) => r.product_id),
    ]),
  ];

  const ungroupPlan: Array<{
    readonly listingId: string;
    readonly fromProductId: string;
    readonly rawTitle: string;
    readonly brand: string | null;
    readonly imageUrl: string | null;
    readonly reason: string;
    readonly forceSector?: { readonly sector: string; readonly subcategory: string };
  }> = [];

  for (const pid of allTargetUngroupIds) {
    const lsRes = await queryRaw<{
      id: string;
      merchant_id: string;
      external_id: string | null;
      raw_title: string;
      brand: string | null;
      image_url: string | null;
      unit_price: string;
      mapping_locked: boolean;
    }>(
      `
      SELECT l.id::text AS id, l.merchant_id::text AS merchant_id, l.external_id, l.raw_title,
             COALESCE(l.raw_data->>'brand', p.brand) AS brand,
             p.image_url, l.unit_price::text AS unit_price, l.mapping_locked
      FROM listings l
      JOIN products p ON p.id = l.product_id
      WHERE l.product_id = $1::uuid
        AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
        AND l.mapping_status <> 'ignorado'
      ORDER BY l.unit_price ASC
      `,
      [pid]
    );
    if (lsRes.rows.length < 2) continue;

    const isGrave = (GRAVE_MIXED_GTIN_PRODUCTS as readonly string[]).includes(pid);
    const isGlassFix = (GLASS_SECTOR_FIX_IDS as readonly string[]).includes(pid);
    const anchor = lsRes.rows[0];
    const minPrice = Number(anchor.unit_price);

    for (let i = 1; i < lsRes.rows.length; i += 1) {
      const row = lsRes.rows[i];
      if (row.mapping_locked) continue;
      const price = Number(row.unit_price);
      const ratio = minPrice > 0 ? price / minPrice : 1;

      if (isGrave) {
        ungroupPlan.push({
          listingId: row.id,
          fromProductId: pid,
          rawTitle: row.raw_title,
          brand: row.brand,
          imageUrl: row.image_url,
          reason: "gtin_mezclado_grave",
        });
      } else {
        const hasPack = PACK_OR_SET_MARKER.test(row.raw_title) && !PACK_OR_SET_MARKER.test(anchor.raw_title);
        const sameMerchantDiv =
          row.merchant_id === anchor.merchant_id &&
          shouldBlockSameMerchantGtinCollision(
            row.raw_title,
            row.external_id,
            anchor.raw_title,
            anchor.external_id
          );
        if (hasPack || sameMerchantDiv || ratio >= 2.0) {
          ungroupPlan.push({
            listingId: row.id,
            fromProductId: pid,
            rawTitle: row.raw_title,
            brand: row.brand,
            imageUrl: row.image_url,
            reason: hasPack
              ? "pack_vs_unidad"
              : sameMerchantDiv
                ? "mismo_comercio_divergente"
                : `ratio_${ratio.toFixed(2)}x`,
            ...(isGlassFix
              ? {
                  forceSector: {
                    sector: "bazar-y-hogar",
                    subcategory: "cocina-y-utensilios",
                  },
                }
              : {}),
          });
        }
      }
    }
  }

  // Planificar deduplicación de los 6 pares Carrefour (external_id)
  const carrefourDupToIgnore: Array<{ id: string; externalId: string; rawTitle: string }> = [];
  for (const extId of CARREFOUR_DUP_EXT_IDS) {
    const dupRes = await queryRaw<{ id: string; raw_title: string; updated_at: string }>(
      `
      SELECT l.id::text AS id, l.raw_title, l.updated_at::text AS updated_at
      FROM listings l
      JOIN merchants m ON m.id = l.merchant_id AND m.name = 'Carrefour'
      WHERE l.external_id = $1 AND l.is_active = true AND l.mapping_status <> 'ignorado'
      ORDER BY (CASE WHEN l.raw_title LIKE '%.' THEN 1 ELSE 0 END) ASC, l.updated_at DESC
      `,
      [extId]
    );
    for (let i = 1; i < dupRes.rows.length; i += 1) {
      carrefourDupToIgnore.push({
        id: dupRes.rows[i].id,
        externalId: extId,
        rawTitle: dupRes.rows[i].raw_title,
      });
    }
  }

  const stats = {
    mode: apply ? "apply" : "dry-run",
    sec1_placeholdersTargeted: PLACEHOLDER_LISTING_IDS.length,
    sec1_otherMillionFound: otherMillionRes.rows,
    sec2_masOnlineBugTargeted: MASONLINE_BUG_LISTING_IDS.length,
    sec2_colgatePlaxBenchSample: colgateBenchRes.rows,
    sec3_nullSectorFixes: NULL_SECTOR_FIXES.length,
    sec4_mergesPlanned: SURGICAL_MERGES.length,
    sec5_ungroupListingsPlanned: ungroupPlan.length,
    sec5_carrefourMultiProductsFound: carrefourMultiRes.rows.length,
    sec5_glassSectorFixIds: GLASS_SECTOR_FIX_IDS.length,
    sec6_carrefourDupsToIgnore: carrefourDupToIgnore.length,
    sec6_loDePerezRows: loDePerezRes.rows,
    sec6_ignoredLinksByStore: ignoredLinksRes.rows,
    sec7_loose3Cases: loose3Res.rows,
    applied: {
      placeholdersIgnored: 0,
      placeholderProductsIgnored: 0,
      masOnlineIgnored: 0,
      sectorsAssigned: 0,
      mergesApplied: 0,
      ungroupedNewProducts: 0,
      glassSectorsFixed: 0,
      carrefourDupsIgnored: 0,
    },
  };

  if (apply) {
    await queryRaw("BEGIN");
    try {
      // 1. Placeholders millonarios Carrefour
      const r1 = await queryRaw(
        `UPDATE listings SET mapping_status = 'ignorado', updated_at = NOW() WHERE id = ANY($1::uuid[]) AND mapping_status <> 'ignorado'`,
        [[...PLACEHOLDER_LISTING_IDS]]
      );
      stats.applied.placeholdersIgnored = r1.rowCount ?? 0;

      for (const pid of PLACEHOLDER_PRODUCT_IDS_IF_EMPTY) {
        const rem = await queryRaw<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM listings WHERE product_id = $1::uuid AND is_active = true AND mapping_status <> 'ignorado' AND availability_status = 'disponible'`,
          [pid]
        );
        if ((rem.rows[0]?.c ?? 0) === 0) {
          const rp = await queryRaw(
            `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = $1::uuid AND catalog_status <> 'ignorado'`,
            [pid]
          );
          stats.applied.placeholderProductsIgnored += rp.rowCount ?? 0;
        }
      }

      // 2. MasOnline bug $14.309 (solo los 4 indicados)
      const r2 = await queryRaw(
        `UPDATE listings SET mapping_status = 'ignorado', updated_at = NOW() WHERE id = ANY($1::uuid[]) AND mapping_status <> 'ignorado'`,
        [[...MASONLINE_BUG_LISTING_IDS]]
      );
      stats.applied.masOnlineIgnored = r2.rowCount ?? 0;

      // 3. Asignar sector a los 3 productos sin sector
      for (const fix of NULL_SECTOR_FIXES) {
        const r3 = await queryRaw(
          `UPDATE products SET sector_slug = $1, subcategory_slug = $2, classification_source = 'rule', classified_at = NOW(), updated_at = NOW() WHERE id = $3::uuid AND sector_slug IS NULL`,
          [fix.sector, fix.subcategory, fix.id]
        );
        stats.applied.sectorsAssigned += r3.rowCount ?? 0;
      }

      // 4. 8 GTIN-14 + 5 blandos seguros (sin romper curado/locked en winners)
      for (const m of SURGICAL_MERGES) {
        const check = await queryRaw<{ id: string; catalog_status: string }>(
          `SELECT id::text AS id, catalog_status FROM products WHERE id IN ($1::uuid, $2::uuid)`,
          [m.winnerId, m.loserId]
        );
        const winner = check.rows.find((r) => r.id === m.winnerId);
        const loser = check.rows.find((r) => r.id === m.loserId);
        if (!winner || !loser || winner.catalog_status === "ignorado" || loser.catalog_status === "ignorado") {
          continue;
        }
        await queryRaw(
          `UPDATE listings SET product_id = $1::uuid, updated_at = NOW() WHERE product_id = $2::uuid`,
          [m.winnerId, m.loserId]
        );
        await queryRaw(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = $1::uuid`,
          [m.loserId]
        );
        await queryRaw(
          `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb) VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb)`,
          [m.loserId, m.winnerId, m.reason, m.method, JSON.stringify({ script: "surgical_cleanup_csv" })]
        );
        stats.applied.mergesApplied += 1;
      }

      // 5. Desagrupar mezclas GTIN y pack vs unidad
      // Limpiar GTIN contaminado de los 4 productos graves
      await queryRaw(
        `UPDATE products SET attributes = attributes - 'gtin', updated_at = NOW() WHERE id = ANY($1::uuid[])`,
        [[...GRAVE_MIXED_GTIN_PRODUCTS]]
      );

      for (const u of ungroupPlan) {
        const cand = buildNormalizedProductCandidate({
          rawTitle: u.rawTitle,
          brand: u.brand,
        });
        const classified = u.forceSector
          ? { sector: u.forceSector.sector, subcategory: u.forceSector.subcategory }
          : classifyProductSectorAndSubcategory({
              title: cand.cleanedTitle || u.rawTitle,
              brand: cand.brand,
            });
        const ins = await queryRaw<{ id: string }>(
          `
          INSERT INTO products (name, brand, sector_slug, subcategory_slug, classification_source, classified_at, presentation_unit, quantity, image_url, catalog_status, locked_by_master, attributes)
          VALUES ($1, $2, $3, $4, 'rule', NOW(), $5, $6::numeric, $7, 'borrador', false, $8::jsonb)
          RETURNING id::text AS id
          `,
          [
            cand.cleanedTitle || u.rawTitle,
            cand.brand,
            classified.sector,
            classified.subcategory,
            cand.presentationUnit,
            cand.quantity,
            u.imageUrl,
            JSON.stringify({ ungroupedFrom: u.fromProductId, reason: u.reason }),
          ]
        );
        const newPid = ins.rows[0].id;
        await queryRaw(
          `UPDATE listings SET product_id = $1::uuid, updated_at = NOW() WHERE id = $2::uuid`,
          [newPid, u.listingId]
        );
        stats.applied.ungroupedNewProducts += 1;
      }

      // Corregir sector de los 5 productos de vidrio indicados
      const rGlass = await queryRaw(
        `UPDATE products SET sector_slug = 'bazar-y-hogar', subcategory_slug = 'cocina-y-utensilios', classification_source = 'rule', classified_at = NOW(), updated_at = NOW() WHERE id = ANY($1::uuid[]) AND locked_by_master = false`,
        [[...GLASS_SECTOR_FIX_IDS]]
      );
      stats.applied.glassSectorsFixed = rGlass.rowCount ?? 0;

      // 6. Ignorar los 6 duplicados de Carrefour
      if (carrefourDupToIgnore.length > 0) {
        const rDup = await queryRaw(
          `UPDATE listings SET mapping_status = 'ignorado', updated_at = NOW() WHERE id = ANY($1::uuid[])`,
          [carrefourDupToIgnore.map((d) => d.id)]
        );
        stats.applied.carrefourDupsIgnored = rDup.rowCount ?? 0;
      }

      await queryRaw("COMMIT");
    } catch (err) {
      await queryRaw("ROLLBACK");
      throw err;
    }
  }

  console.log(JSON.stringify(stats, null, 2));
}

main()
  .catch((err) => {
    console.error("[surgical_cleanup_csv] Error fatal:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

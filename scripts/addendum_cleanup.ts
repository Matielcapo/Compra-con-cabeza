import "dotenv/config";

import { closePool, queryRaw } from "@/modules/db";
import { classifyProductSectorAndSubcategory } from "@/modules/catalog";
import { buildNormalizedProductCandidate } from "@/modules/catalog/normalize";

interface SplitListingSpec {
  readonly groupKey: string;
  readonly listingIds: readonly string[];
  readonly fromProductId: string;
  readonly overrideUnit?: string;
  readonly overrideQuantity?: number;
  readonly reason: string;
}

// 1. Deshacer las 6 falsas fusiones + B1 Ala Ecolavado 200g
const SPLIT_SPECS: readonly SplitListingSpec[] = [
  {
    groupKey: "pulpo_cal2_3kg",
    listingIds: ["0323d47c-6440-470c-b818-99f674d0d7a6"],
    fromProductId: "95a85e0f-f838-45a2-a6bf-83dabce7c82d",
    overrideUnit: "kg",
    overrideQuantity: 3,
    reason: "adenda_undo_pulpo_calibre2_3kg",
  },
  {
    groupKey: "hueso_L",
    listingIds: ["9ab2e1fb-4e24-4cc9-8f7a-88a6a5426538"],
    fromProductId: "6233e469-e7af-4c99-9573-077ef4929668",
    overrideUnit: "u",
    overrideQuantity: 1,
    reason: "adenda_undo_hueso_talle_L_vs_M",
  },
  {
    groupKey: "lavandina_2lt",
    listingIds: [
      "23a4cd20-d77a-405f-9883-feea67267fb0",
      "b12032ad-1b03-4fbb-9db8-eb9e397bd1f1",
    ],
    fromProductId: "4aa82f47-6d60-4cbd-a403-aa0d015f3309",
    overrideUnit: "l",
    overrideQuantity: 2,
    reason: "adenda_undo_lavandina_2lt_vs_4lt",
  },
  {
    groupKey: "danette_1u",
    listingIds: ["d9e42f47-1e6d-4bec-a351-e8df87dbe504"],
    fromProductId: "b469ae1f-fb0c-4466-a8ef-58c850e35591",
    overrideUnit: "g",
    overrideQuantity: 95,
    reason: "adenda_undo_danette_1u_vs_2u",
  },
  {
    groupKey: "pollo_bandeja_2kg",
    listingIds: ["0c320259-7765-4ccd-9959-fef650b7d5c2"],
    fromProductId: "d62a435a-fa78-4166-8667-d39f654c5fc6",
    overrideUnit: "kg",
    overrideQuantity: 2,
    reason: "adenda_undo_pollo_2kg",
  },
  {
    groupKey: "pollo_2_5kg",
    listingIds: ["092f8dce-e7e6-430e-8a0f-9e95852d9982"],
    fromProductId: "d62a435a-fa78-4166-8667-d39f654c5fc6",
    overrideUnit: "kg",
    overrideQuantity: 2.5,
    reason: "adenda_undo_pollo_2_5kg",
  },
  {
    groupKey: "sandia_2kg",
    listingIds: ["d030d1e5-5c94-455a-9b01-aa275d14e7f2"],
    fromProductId: "e04b14c3-32dc-40d0-bcd3-e440f8178e4b",
    overrideUnit: "kg",
    overrideQuantity: 2,
    reason: "adenda_undo_sandia_2kg",
  },
  {
    groupKey: "ala_ecolavado_200g",
    listingIds: ["b51dddd7-b56a-44dd-82d1-0f62b1db0768"],
    fromProductId: "8bc23e32-47fe-4e3a-9a0c-ce7f6a42ebaa",
    overrideUnit: "g",
    overrideQuantity: 200,
    reason: "adenda_b1_ala_200g_vs_400g",
  },
];

const COLGATE_PLAX_LISTING_ID = "93a5325f-87fb-45cc-8632-193ea4ef31c1";
const COLGATE_PLAX_PRODUCT_ID = "cda74f7d-4683-4a8e-9084-e272113d6141";

// A1, A18, A23, A24, A26 para reporte de timestamps (NO fusionar)
const TIMESTAMPS_REPORT_PRODUCT_IDS = [
  "00d69475-563a-4128-b14a-c321a109a3ae", // A1 Vea Cheddar $26.200
  "bd571ac2-c0cb-472b-a7db-f95dd5870328", // A18 Jumbo Trumpeter $31.100
  "3a9eb66e-4bb7-4fb9-a968-8917af2589e4", // A23 Cordiez Jamon Paladini $16.990
  "838817bd-cf0b-437f-b804-0a7e940644ca", // A24 Cordiez Jamon Cagnoli $13.990
  "6de8cc7b-e589-4c7a-b86c-4febad40f23d", // A26 Cordiez Jamon Feteado Paladini $16.990
] as const;

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");

  // Reporte corto A1, A18, A23, A24, A26
  const tsRes = await queryRaw<{
    product_id: string;
    store: string;
    raw_title: string;
    unit_price: string;
    observed_at: string;
    updated_at: string;
  }>(
    `
    SELECT l.product_id::text AS product_id, m.name AS store, l.raw_title, l.unit_price::text AS unit_price,
           l.observed_at::text AS observed_at, l.updated_at::text AS updated_at
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id
    WHERE l.product_id = ANY($1::uuid[]) AND l.is_active = true AND l.mapping_status <> 'ignorado'
    ORDER BY l.product_id, l.unit_price DESC
    `,
    [[...TIMESTAMPS_REPORT_PRODUCT_IDS]]
  );

  // 3. Detectar duplicados por LTRIM(external_id, '0')
  const paddedGroupsRes = await queryRaw<{
    id: string;
    merchant_id: string;
    store: string;
    external_id: string;
    norm_ext: string;
    unit_price: string;
    source_type: string;
    mapping_status: string;
    mapping_locked: boolean;
    observed_at: string;
    updated_at: string;
  }>(`
    WITH active_ext AS (
      SELECT
        l.id::text AS id,
        l.merchant_id::text AS merchant_id,
        m.name AS store,
        l.external_id,
        COALESCE(NULLIF(LTRIM(l.external_id, '0'), ''), '0') AS norm_ext,
        l.unit_price::text AS unit_price,
        s.source_type,
        l.mapping_status,
        l.mapping_locked,
        l.observed_at::text AS observed_at,
        l.updated_at::text AS updated_at
      FROM listings l
      JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
      JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
      WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
        AND l.mapping_status <> 'ignorado'
        AND l.external_id IS NOT NULL AND l.external_id ~ '^[0-9]+$'
    ),
    dup_keys AS (
      SELECT merchant_id, norm_ext
      FROM active_ext
      GROUP BY merchant_id, norm_ext
      HAVING COUNT(*) > 1
    )
    SELECT a.*
    FROM active_ext a
    JOIN dup_keys d ON d.merchant_id = a.merchant_id AND d.norm_ext = a.norm_ext
    ORDER BY
      a.merchant_id, a.norm_ext,
      a.mapping_locked DESC,
      (CASE WHEN a.mapping_status = 'curado' THEN 1 ELSE 0 END) DESC,
      (CASE WHEN a.source_type = 'vtex_catalog_api' THEN 1 ELSE 0 END) DESC,
      a.observed_at DESC,
      a.updated_at DESC,
      a.id ASC
  `);

  const paddedByKey = new Map<string, typeof paddedGroupsRes.rows>();
  for (const row of paddedGroupsRes.rows) {
    const k = `${row.merchant_id}::${row.norm_ext}`;
    const arr = paddedByKey.get(k) ?? [];
    arr.push(row);
    paddedByKey.set(k, arr);
  }

  const paddedLoserIds: string[] = [];
  const paddedByStore: Record<string, { pairs: number; diffPricePairs: number }> = {};
  for (const group of paddedByKey.values()) {
    const store = group[0].store;
    const prices = new Set(group.map((g) => g.unit_price));
    if (!paddedByStore[store]) paddedByStore[store] = { pairs: 0, diffPricePairs: 0 };
    paddedByStore[store].pairs += 1;
    if (prices.size > 1) paddedByStore[store].diffPricePairs += 1;
    for (let i = 1; i < group.length; i += 1) {
      if (!group[i].mapping_locked && group[i].mapping_status !== "curado") {
        paddedLoserIds.push(group[i].id);
      }
    }
  }

  // 4. Detectar productos exclusivos de tiendas pet-only (Puppis, Timoteo Pet Shop, Nutrican) + Golocan/Mon Ami fuera de mascotas
  const petOnlyOutsideRes = await queryRaw<{
    id: string;
    name: string;
    brand: string | null;
    sector_slug: string | null;
    subcategory_slug: string | null;
    locked_by_master: boolean;
    catalog_status: string;
    stores: string;
  }>(`
    SELECT
      p.id::text AS id,
      p.name,
      p.brand,
      p.sector_slug,
      p.subcategory_slug,
      p.locked_by_master,
      p.catalog_status,
      STRING_AGG(DISTINCT m.name, ', ') AS stores
    FROM products p
    JOIN listings l ON l.product_id = p.id AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado'
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE p.catalog_status <> 'ignorado'
      AND (p.sector_slug IS NULL OR p.sector_slug <> 'mascotas')
    GROUP BY p.id
    HAVING
      BOOL_AND(m.name IN ('Puppis', 'Timoteo Pet Shop', 'Nutrican'))
      OR (p.name ~* '\\m(golocan|mon ami)\\M' OR COALESCE(p.brand, '') ~* '\\m(golocan|mon ami)\\M')
  `);

  const petReclassifyPlan = petOnlyOutsideRes.rows
    .filter((r) => !r.locked_by_master && r.catalog_status !== "curado")
    .map((r) => {
      const c = classifyProductSectorAndSubcategory({
        title: r.name,
        brand: r.brand,
        merchantName: "Puppis",
      });
      return {
        id: r.id,
        name: r.name,
        fromSector: r.sector_slug,
        toSector: c.sector ?? "mascotas",
        toSubcategory: c.subcategory ?? "accesorios-mascotas",
      };
    });

  const petFromSectorCounts: Record<string, number> = {};
  for (const p of petReclassifyPlan) {
    const k = p.fromSector ?? "null";
    petFromSectorCounts[k] = (petFromSectorCounts[k] ?? 0) + 1;
  }

  // 7. Chequeo solo lectura: alimentos en `ignorado` con listings `auto` activos (excluyendo Distribuidora Pop tabaco y electro/vet)
  const ignoredFoodsRes = await queryRaw<{
    product_id: string;
    name: string;
    locked_by_master: boolean;
    listings_count: number;
    stores: string;
    merged_into_id: string | null;
    merged_into_name: string | null;
    merged_into_status: string | null;
    active_equiv_name: string | null;
  }>(`
    SELECT
      p.id::text AS product_id,
      p.name,
      p.locked_by_master,
      COUNT(DISTINCT l.id)::int AS listings_count,
      STRING_AGG(DISTINCT m.name, ', ') AS stores,
      ml.canonical_product_id::text AS merged_into_id,
      p2.name AS merged_into_name,
      p2.catalog_status AS merged_into_status,
      (
        SELECT p3.name
        FROM products p3
        WHERE p3.catalog_status <> 'ignorado'
          AND p3.id <> p.id
          AND p3.sector_slug = p.sector_slug
          AND similarity(lower(p3.name), lower(p.name)) > 0.55
        ORDER BY similarity(lower(p3.name), lower(p.name)) DESC
        LIMIT 1
      ) AS active_equiv_name
    FROM products p
    JOIN listings l ON l.product_id = p.id AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status = 'auto'
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true AND m.name <> 'Distribuidora Pop'
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    LEFT JOIN product_merge_log ml ON ml.merged_product_id = p.id
    LEFT JOIN products p2 ON p2.id = ml.canonical_product_id
    WHERE p.catalog_status = 'ignorado'
      AND p.name !~* '(termotanque|arenero autolimpiante|balanza vet|tabaco|filtros|papel ocb)'
    GROUP BY p.id, p.name, p.locked_by_master, ml.canonical_product_id, p2.name, p2.catalog_status
    ORDER BY listings_count DESC, p.name ASC
  `).catch(async () => {
    // Fallback si pg_trgm similarity() no está habilitada
    return queryRaw<{
      product_id: string;
      name: string;
      locked_by_master: boolean;
      listings_count: number;
      stores: string;
      merged_into_id: string | null;
      merged_into_name: string | null;
      merged_into_status: string | null;
      active_equiv_name: string | null;
    }>(`
      SELECT
        p.id::text AS product_id,
        p.name,
        p.locked_by_master,
        COUNT(DISTINCT l.id)::int AS listings_count,
        STRING_AGG(DISTINCT m.name, ', ') AS stores,
        ml.canonical_product_id::text AS merged_into_id,
        p2.name AS merged_into_name,
        p2.catalog_status AS merged_into_status,
        (
          SELECT p3.name
          FROM products p3
          WHERE p3.catalog_status <> 'ignorado'
            AND p3.id <> p.id
            AND LOWER(LEFT(p3.name, 16)) = LOWER(LEFT(p.name, 16))
          LIMIT 1
        ) AS active_equiv_name
      FROM products p
      JOIN listings l ON l.product_id = p.id AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status = 'auto'
      JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true AND m.name <> 'Distribuidora Pop'
      JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
      LEFT JOIN product_merge_log ml ON ml.merged_product_id = p.id
      LEFT JOIN products p2 ON p2.id = ml.canonical_product_id
      WHERE p.catalog_status = 'ignorado'
        AND p.name !~* '(termotanque|arenero autolimpiante|balanza vet|tabaco|filtros|papel ocb)'
      GROUP BY p.id, p.name, p.locked_by_master, ml.canonical_product_id, p2.name, p2.catalog_status
      ORDER BY listings_count DESC, p.name ASC
    `);
  });

  const activeListingsRes = await queryRaw<{ active_listings: number }>(`
    SELECT COUNT(*)::int AS active_listings
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      AND l.mapping_status <> 'ignorado' AND l.unit_price > 0
  `);

  const report = {
    mode: apply ? "apply" : "dry-run",
    sec1_colgateListingTargeted: COLGATE_PLAX_LISTING_ID,
    sec1_splitGroupsPlanned: SPLIT_SPECS.length,
    sec2_timestampsReport: tsRes.rows,
    sec3_paddedDuplicateGroups: paddedByKey.size,
    sec3_paddedLoserIdsPlanned: paddedLoserIds.length,
    sec3_paddedByStore: paddedByStore,
    sec4_petReclassifyTotal: petReclassifyPlan.length,
    sec4_petReclassifyFromSector: petFromSectorCounts,
    sec7_ignoredFoodsReadOnly: ignoredFoodsRes.rows,
    activeListingsBefore: activeListingsRes.rows[0]?.active_listings ?? 0,
    applied: {
      colgateListingIgnored: 0,
      colgateProductIgnored: 0,
      splitsCreated: 0,
      lavandina4ltFixed: 0,
      sandiaMerged: 0,
      ala400Fixed: 0,
      alaMerged: 0,
      vacioIgnored: 0,
      hindsFixed: 0,
      paddedDuplicatesIgnored: 0,
      petReclassified: 0,
    },
  };

  if (apply) {
    await queryRaw("BEGIN");
    try {
      // 0. Colgate Plax Ice Infinity 700ml ($14.309 MasOnline bug) -> ignorado
      const rColg = await queryRaw(
        `UPDATE listings SET mapping_status = 'ignorado', updated_at = NOW() WHERE id = $1::uuid AND mapping_status <> 'ignorado'`,
        [COLGATE_PLAX_LISTING_ID]
      );
      report.applied.colgateListingIgnored = rColg.rowCount ?? 0;
      const colgRem = await queryRaw<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM listings WHERE product_id = $1::uuid AND is_active = true AND mapping_status <> 'ignorado' AND availability_status = 'disponible'`,
        [COLGATE_PLAX_PRODUCT_ID]
      );
      if ((colgRem.rows[0]?.c ?? 0) === 0) {
        const rColgP = await queryRaw(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = $1::uuid AND catalog_status <> 'ignorado'`,
          [COLGATE_PLAX_PRODUCT_ID]
        );
        report.applied.colgateProductIgnored = rColgP.rowCount ?? 0;
      }

      // 1. Splits (6 falsas fusiones + Ala 200g)
      for (const spec of SPLIT_SPECS) {
        const lRes = await queryRaw<{
          id: string;
          raw_title: string;
          brand: string | null;
          image_url: string | null;
          sector_slug: string | null;
          subcategory_slug: string | null;
        }>(
          `
          SELECT l.id::text AS id, l.raw_title, COALESCE(l.raw_data->>'brand', p.brand) AS brand,
                 p.image_url, p.sector_slug, p.subcategory_slug
          FROM listings l
          JOIN products p ON p.id = l.product_id
          WHERE l.id = ANY($1::uuid[]) AND l.product_id = $2::uuid
          `,
          [[...spec.listingIds], spec.fromProductId]
        );
        if (lRes.rows.length === 0) continue;

        const sample = lRes.rows[0];
        const cand = buildNormalizedProductCandidate({
          rawTitle: sample.raw_title,
          brand: sample.brand,
        });
        const unit = spec.overrideUnit ?? cand.presentationUnit;
        const qty = spec.overrideQuantity !== undefined ? String(spec.overrideQuantity) : cand.quantity;

        const ins = await queryRaw<{ id: string }>(
          `
          INSERT INTO products (name, brand, sector_slug, subcategory_slug, classification_source, classified_at, presentation_unit, quantity, image_url, catalog_status, locked_by_master, attributes)
          VALUES ($1, $2, $3, $4, 'rule', NOW(), $5, $6::numeric, $7, 'borrador', false, $8::jsonb)
          RETURNING id::text AS id
          `,
          [
            cand.cleanedTitle || sample.raw_title,
            cand.brand,
            sample.sector_slug,
            sample.subcategory_slug,
            unit,
            qty,
            sample.image_url,
            JSON.stringify({ splitFrom: spec.fromProductId, reason: spec.reason }),
          ]
        );
        const newPid = ins.rows[0].id;
        await queryRaw(
          `UPDATE listings SET product_id = $1::uuid, updated_at = NOW() WHERE id = ANY($2::uuid[])`,
          [newPid, lRes.rows.map((r) => r.id)]
        );
        report.applied.splitsCreated += 1;
      }

      // Corregir Lavandina 4lt a l / 4
      const rLav = await queryRaw(
        `UPDATE products SET presentation_unit = 'l', quantity = 4, updated_at = NOW() WHERE id = '4aa82f47-6d60-4cbd-a403-aa0d015f3309'::uuid`
      );
      report.applied.lavandina4ltFixed = rLav.rowCount ?? 0;

      // Fusionar Sandía c7e529ff dentro de e04b14c3 (preservando locked_by_master)
      const sandiaCheck = await queryRaw<{ id: string; catalog_status: string }>(
        `SELECT id::text AS id, catalog_status FROM products WHERE id IN ('e04b14c3-32dc-40d0-bcd3-e440f8178e4b'::uuid, 'c7e529ff-acba-4428-bd6d-aab669aa62d7'::uuid)`
      );
      if (sandiaCheck.rows.length === 2 && sandiaCheck.rows.every((r) => r.catalog_status !== "ignorado")) {
        await queryRaw(
          `UPDATE listings SET product_id = 'e04b14c3-32dc-40d0-bcd3-e440f8178e4b'::uuid, updated_at = NOW() WHERE product_id = 'c7e529ff-acba-4428-bd6d-aab669aa62d7'::uuid`
        );
        await queryRaw(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = 'c7e529ff-acba-4428-bd6d-aab669aa62d7'::uuid`
        );
        await queryRaw(
          `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb) VALUES ('c7e529ff-acba-4428-bd6d-aab669aa62d7'::uuid, 'e04b14c3-32dc-40d0-bcd3-e440f8178e4b'::uuid, 'Sandía por Kg (adenda A27)', 'manual_audit_merge', '{"script":"addendum_cleanup"}'::jsonb)`
        );
        report.applied.sandiaMerged = 1;
      }

      // 2. B1 Ala Ecolavado 400g + merge e6aee6de -> 8bc23e32 (curado, locked)
      const rAla = await queryRaw(
        `UPDATE products SET quantity = 400, presentation_unit = 'g', updated_at = NOW() WHERE id = '8bc23e32-47fe-4e3a-9a0c-ce7f6a42ebaa'::uuid`
      );
      report.applied.ala400Fixed = rAla.rowCount ?? 0;

      const alaCheck = await queryRaw<{ id: string; catalog_status: string }>(
        `SELECT id::text AS id, catalog_status FROM products WHERE id IN ('8bc23e32-47fe-4e3a-9a0c-ce7f6a42ebaa'::uuid, 'e6aee6de-811d-4f70-9ce3-7e5a29c8fb8d'::uuid)`
      );
      if (alaCheck.rows.length === 2 && alaCheck.rows.every((r) => r.catalog_status !== "ignorado")) {
        await queryRaw(
          `UPDATE listings SET product_id = '8bc23e32-47fe-4e3a-9a0c-ce7f6a42ebaa'::uuid, updated_at = NOW() WHERE product_id = 'e6aee6de-811d-4f70-9ce3-7e5a29c8fb8d'::uuid`
        );
        await queryRaw(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = 'e6aee6de-811d-4f70-9ce3-7e5a29c8fb8d'::uuid`
        );
        await queryRaw(
          `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb) VALUES ('e6aee6de-811d-4f70-9ce3-7e5a29c8fb8d'::uuid, '8bc23e32-47fe-4e3a-9a0c-ce7f6a42ebaa'::uuid, 'Jabón Ala Ecolavado 400g (adenda B1)', 'manual_audit_merge', '{"script":"addendum_cleanup"}'::jsonb)`
        );
        report.applied.alaMerged = 1;
      }

      // A25 Vacío Novillo DIA $1.200 -> ignorado
      const rVac = await queryRaw(
        `UPDATE listings SET mapping_status = 'ignorado', updated_at = NOW() WHERE id = 'b8e2ba91-2b73-4f02-85ae-577b8761aad3'::uuid AND mapping_status <> 'ignorado'`
      );
      report.applied.vacioIgnored = rVac.rowCount ?? 0;
      const vacRem = await queryRaw<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM listings WHERE product_id = '5f9488d5-0537-4f38-8790-fc04424ff179'::uuid AND is_active = true AND mapping_status <> 'ignorado' AND availability_status = 'disponible'`
      );
      if ((vacRem.rows[0]?.c ?? 0) === 0) {
        await queryRaw(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = '5f9488d5-0537-4f38-8790-fc04424ff179'::uuid`
        );
      }

      // F1 #18 Hinds Delicious 60gr ml -> g
      const rHinds = await queryRaw(
        `UPDATE products SET presentation_unit = 'g', updated_at = NOW() WHERE id = '4a911300-16cf-4c50-91d3-51204508aa8a'::uuid`
      );
      report.applied.hindsFixed = rHinds.rowCount ?? 0;

      // 3. Ignorar duplicados padded LTRIM(external_id, '0')
      if (paddedLoserIds.length > 0) {
        const rPad = await queryRaw(
          `UPDATE listings SET mapping_status = 'ignorado', updated_at = NOW() WHERE id = ANY($1::uuid[]) AND mapping_status <> 'ignorado'`,
          [paddedLoserIds]
        );
        report.applied.paddedDuplicatesIgnored = rPad.rowCount ?? 0;
      }

      // 4. Reclasificar Puppis/pet-only + Golocan/Mon Ami hacia mascotas
      for (const p of petReclassifyPlan) {
        const rPet = await queryRaw(
          `UPDATE products SET sector_slug = $1, subcategory_slug = $2, classification_source = 'rule', classified_at = NOW(), updated_at = NOW() WHERE id = $3::uuid AND locked_by_master = false AND catalog_status <> 'curado'`,
          [p.toSector, p.toSubcategory, p.id]
        );
        report.applied.petReclassified += rPet.rowCount ?? 0;
      }

      await queryRaw("COMMIT");
    } catch (err) {
      await queryRaw("ROLLBACK");
      throw err;
    }
  }

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((err) => {
    console.error("[addendum_cleanup] Error fatal:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

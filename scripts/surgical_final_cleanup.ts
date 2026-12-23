import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

import { normalizeBrandAlias } from "@/modules/catalog";
import { closePool, getPool } from "@/modules/db";
import { computeProductEquivalenceGroupKey } from "@/modules/optimizer/nearby-alternatives";

const PET_NON_FOOD_SQL_REGEX =
  "\\m(puerta|vaiven|corralito|jaula|transportadora|cucha|colchoneta|cama|rascador|correa|collar|pretal|arnes|bebedero|comedero|plato|juguete|pelota|cepillo|peine|arenero|bandeja sanitaria|piedras sanitarias|bolsas? sanitarias?|panal|pañal)\\M";

interface PendingReviewFile {
  readonly pairs?: ReadonlyArray<{
    readonly reason: string;
    readonly productA: { id: string; name: string; brand: string | null; price: number | null };
    readonly productB: { id: string; name: string; brand: string | null; price: number | null };
  }>;
}

/**
 * Limpieza quirúrgica final (idempotente, en transacción atómica, con respaldo local + product_merge_log):
 * 1. Aliases exactos: LAS 3NIÑAS, HERSHEY/HERSHEYS, ESCORIHUELA GASCON, ILKO DESING.
 * 2. Fusiones verificadas sin marca (respetando GTINs distintos y sin tocar marcas propias de huevos/panes).
 * 3. Reclasificación de accesorios no comestibles de mascotas (fuera de alimento-gato/perro y sin group_key de alimento).
 * 4. Saneamiento de listings por bulto/set/kilo de `pending_merge_review.json` con `price_ratio > 2.5x`.
 */
async function main() {
  const pool = getPool();
  const client = await pool.connect();

  const backupLog: Record<string, unknown> = {
    executedAt: new Date().toISOString(),
    brandAliasesFixed: 0,
    merges: [] as Array<{ mergedId: string; canonicalId: string; mergedName: string; canonicalName: string; reason: string }>,
    petAccessoriesReclassified: [] as Array<{ id: string; name: string; newGroupKey: string | null }>,
    outlierListingsFlagged: [] as Array<{ listingId: string; title: string; price: number; refPrice: number; ratio: number }>,
  };

  try {
    await client.query("BEGIN");

    // ── 1. Aliases exactos de marca ────────────────────────────────────────────
    const brandAliasRows = await client.query<{ id: string; brand: string }>(`
      SELECT id::text, brand FROM products
      WHERE catalog_status <> 'ignorado'
        AND brand IS NOT NULL
        AND LOWER(TRIM(brand)) IN (
          'las 3niñas', 'las 3ninas', 'las 3 niñas', 'las tres ninas',
          'hershey', 'hersheys', 'hershey''s',
          'escorihuela gascon', 'escorihuela gascón', 'familia gascon',
          'ilko desing'
        )
    `);
    let brandAliasesFixed = 0;
    for (const r of brandAliasRows.rows) {
      const next = normalizeBrandAlias(r.brand);
      if (next && next !== r.brand) {
        await client.query(
          `UPDATE products SET brand = $1, updated_at = NOW() WHERE id = $2::uuid`,
          [next, r.id]
        );
        brandAliasesFixed += 1;
      }
    }
    backupLog.brandAliasesFixed = brandAliasesFixed;

    // Helper seguro de fusión: NUNCA fusiona si ambos tienen attributes->>'gtin' distinto
    const mergeEntries: Array<{
      mergedId: string;
      canonicalId: string;
      mergedName: string;
      canonicalName: string;
      reason: string;
    }> = [];
    const alreadyMerged = new Set<string>();

    const tryMergePair = async (
      canonicalId: string,
      mergedId: string,
      canonicalName: string,
      mergedName: string,
      reason: string
    ): Promise<boolean> => {
      if (canonicalId === mergedId || alreadyMerged.has(mergedId) || alreadyMerged.has(canonicalId)) {
        return false;
      }
      const gtinRes = await client.query<{ id: string; gtin: string | null }>(
        `SELECT id::text, NULLIF(TRIM(COALESCE(attributes->>'gtin', '')), '') AS gtin
         FROM products WHERE id = ANY($1::uuid[])`,
        [[canonicalId, mergedId]]
      );
      if (gtinRes.rows.length < 2) return false;
      const gA = gtinRes.rows.find((x) => x.id === canonicalId)?.gtin ?? null;
      const gB = gtinRes.rows.find((x) => x.id === mergedId)?.gtin ?? null;
      if (gA && gB && gA !== gB) return false;

      await client.query(
        `UPDATE listings SET product_id = $1::uuid, updated_at = NOW() WHERE product_id = $2::uuid`,
        [canonicalId, mergedId]
      );
      await client.query(
        `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb)
         VALUES ($1::uuid, $2::uuid, $3, 'surgical_final_cleanup', $4::jsonb)`,
        [mergedId, canonicalId, reason, JSON.stringify({ mergedName, canonicalName })]
      );
      await client.query(
        `UPDATE product_merge_log SET canonical_product_id = $1::uuid WHERE canonical_product_id = $2::uuid`,
        [canonicalId, mergedId]
      );
      await client.query(`DELETE FROM products WHERE id = $1::uuid`, [mergedId]);
      alreadyMerged.add(mergedId);
      mergeEntries.push({ mergedId, canonicalId, mergedName, canonicalName, reason });
      return true;
    };

    // ── 2a. 4 duplicados sin marca confirmados + Vacío/Tapa de nalga ───────────
    const verifiedTargets = [
      {
        reason: "surgical_papel_elegante",
        nameLike: "%papel higi%nico elegante hoja simple%4%30%",
        preferBrandLike: "elegante",
      },
      {
        reason: "surgical_cepillo_colgate",
        nameLike: "%cepillo dental extra clean medio cerdas multinivel%3%",
        preferBrandLike: "colgate",
      },
      {
        reason: "surgical_boligrafo_pen2paper",
        nameLike: "%bol%grafo punta redonda surtido%10%pen2paper%",
        preferBrandLike: "ubl",
      },
      {
        reason: "surgical_pan_smams",
        nameLike: "%pan de molde smams sin tacc con semillas%200%",
        preferBrandLike: "smams",
      },
      {
        reason: "surgical_vacio_novillito",
        nameLike: "vacio de novillito x kg",
        preferBrandLike: null,
      },
      {
        reason: "surgical_tapa_nalga_novillito",
        nameLike: "tapa de nalga de novillito x kg",
        preferBrandLike: null,
      },
    ];

    for (const spec of verifiedTargets) {
      const candRes = await client.query<{
        id: string;
        name: string;
        brand: string | null;
        listings: number;
      }>(
        `SELECT p.id::text, p.name, p.brand, COUNT(l.id)::int AS listings
         FROM products p
         LEFT JOIN listings l ON l.product_id = p.id AND l.is_active = true
         WHERE p.catalog_status <> 'ignorado'
           AND translate(LOWER(p.name), 'áéíóúüñ', 'aeiouun') LIKE $1
         GROUP BY p.id
         ORDER BY
           CASE WHEN $2::text IS NOT NULL AND LOWER(COALESCE(p.brand, '')) = $2::text THEN 0 ELSE 1 END,
           (p.brand IS NOT NULL) DESC,
           listings DESC`,
        [spec.nameLike, spec.preferBrandLike]
      );
      if (candRes.rows.length >= 2) {
        const canon = candRes.rows[0];
        for (const dup of candRes.rows.slice(1)) {
          // Para productos con marca preferida, solo fusionar fichas con brand IS NULL o igual marca
          if (
            spec.preferBrandLike &&
            dup.brand &&
            dup.brand.toLowerCase() !== spec.preferBrandLike
          ) {
            continue;
          }
          await tryMergePair(canon.id, dup.id, canon.name, dup.name, spec.reason);
        }
      }
    }

    // ── 2b. Frescos/balanza: VERDULERIA PROPIA / ELABORACION PROPIA / Frutas y Verduras vs brand IS NULL ──
    const freshPairsRes = await client.query<{
      canon_id: string;
      canon_name: string;
      dup_id: string;
      dup_name: string;
      p_canon: number | null;
      p_dup: number | null;
    }>(`
      WITH stats AS (
        SELECT
          p.id,
          p.name,
          p.brand,
          p.presentation_unit,
          p.quantity,
          p.sector_slug,
          translate(LOWER(TRIM(p.name)), 'áéíóúüñ', 'aeiouun') AS norm_name,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY l.unit_price::numeric) FILTER (
            WHERE l.is_active = true AND l.availability_status = 'disponible' AND l.unit_price > 0
          )::double precision AS med_price
        FROM products p
        LEFT JOIN listings l ON l.product_id = p.id
        WHERE p.catalog_status <> 'ignorado'
          AND p.sector_slug IN ('carniceria-y-polleria', 'verduleria-y-fruteria', 'panaderia-y-pasteleria')
        GROUP BY p.id
      )
      SELECT
        a.id::text AS canon_id,
        a.name AS canon_name,
        b.id::text AS dup_id,
        b.name AS dup_name,
        a.med_price AS p_canon,
        b.med_price AS p_dup
      FROM stats a
      INNER JOIN stats b
        ON a.norm_name = b.norm_name
       AND COALESCE(a.presentation_unit, '') = COALESCE(b.presentation_unit, '')
       AND COALESCE(a.quantity::text, '') = COALESCE(b.quantity::text, '')
       AND a.id <> b.id
      WHERE a.brand IS NULL
        AND LOWER(TRIM(COALESCE(b.brand, ''))) IN ('verduleria propia', 'verdulería propia', 'elaboracion propia', 'elaboración propia', 'frutas y verduras')
    `);

    for (const fp of freshPairsRes.rows) {
      if (fp.p_canon && fp.p_dup && fp.p_canon > 0 && fp.p_dup > 0) {
        const ratio = Math.max(fp.p_canon, fp.p_dup) / Math.min(fp.p_canon, fp.p_dup);
        if (ratio > 2.5) continue;
      }
      await tryMergePair(
        fp.canon_id,
        fp.dup_id,
        fp.canon_name,
        fp.dup_name,
        "surgical_fresh_own_label_to_null"
      );
    }

    backupLog.merges = mergeEntries;

    // ── 3. Reclasificar accesorios no comestibles de mascotas ──────────────────
    const petAccRows = await client.query<{
      id: string;
      name: string;
      brand: string | null;
      presentation_unit: string | null;
      quantity: string | null;
    }>(
      `SELECT id::text, name, brand, presentation_unit, quantity::text
       FROM products
       WHERE catalog_status <> 'ignorado'
         AND (
           subcategory_slug IN ('alimento-gato', 'alimento-perro')
           OR group_key LIKE 'gato-seco|%'
           OR group_key LIKE 'perro-seco|%'
         )
         AND name ~* $1`,
      [PET_NON_FOOD_SQL_REGEX]
    );

    const petReclassified: Array<{ id: string; name: string; newGroupKey: string | null }> = [];
    for (const pr of petAccRows.rows) {
      const newGk = computeProductEquivalenceGroupKey({
        title: pr.name,
        brand: pr.brand,
        sectorSlug: "mascotas",
        subcategorySlug: "accesorios-mascotas",
        presentationUnit: pr.presentation_unit,
        quantity: pr.quantity,
      });
      await client.query(
        `UPDATE products
         SET sector_slug = 'mascotas',
             subcategory_slug = 'accesorios-mascotas',
             group_key = $1,
             classification_source = 'rule',
             classified_at = NOW(),
             updated_at = NOW()
         WHERE id = $2::uuid`,
        [newGk, pr.id]
      );
      petReclassified.push({ id: pr.id, name: pr.name, newGroupKey: newGk });
    }
    backupLog.petAccessoriesReclassified = petReclassified;

    // ── 4. Saneamiento de precios atípicos (bulto / set / por kilo) desde pending_merge_review.json ──
    const reviewPath = path.resolve(process.cwd(), "data/master/pending_merge_review.json");
    const flaggedListings: Array<{
      listingId: string;
      title: string;
      price: number;
      refPrice: number;
      ratio: number;
    }> = [];

    if (fs.existsSync(reviewPath)) {
      const parsed = JSON.parse(fs.readFileSync(reviewPath, "utf8")) as PendingReviewFile;
      const ratioPairs = (parsed.pairs ?? []).filter((p) => p.reason.startsWith("price_ratio_"));
      const checkedHighIds = new Set<string>();

      for (const pair of ratioPairs) {
        const pA = pair.productA.price;
        const pB = pair.productB.price;
        if (!pA || !pB || pA <= 0 || pB <= 0) continue;
        const low = pA <= pB ? pair.productA : pair.productB;
        const high = pA <= pB ? pair.productB : pair.productA;
        const ratio = Math.round((high.price! / low.price!) * 100) / 100;
        if (ratio < 2.8) continue;
        if (checkedHighIds.has(high.id)) continue;
        checkedHighIds.add(high.id);

        // Marcar únicamente los listings del producto inflado cuyo precio sea >= 2.8x el precio unitario normal
        const threshold = low.price! * 2.8;
        const lRes = await client.query<{ id: string; raw_title: string; unit_price: string }>(
          `SELECT id::text, raw_title, unit_price::text
           FROM listings
           WHERE product_id = $1::uuid
             AND is_active = true
             AND mapping_status <> 'ignorado'
             AND unit_price::numeric >= $2::numeric`,
          [high.id, threshold.toFixed(2)]
        );

        for (const l of lRes.rows) {
          await client.query(
            `UPDATE listings
             SET verificacion = 'no_verificado',
                 mapping_status = 'ignorado',
                 raw_data = jsonb_set(
                   COALESCE(raw_data, '{}'::jsonb),
                   '{qualityFlags}',
                   CASE
                     WHEN COALESCE(raw_data->'qualityFlags', '[]'::jsonb) ? 'outlier_relativo_alto'
                       THEN COALESCE(raw_data->'qualityFlags', '[]'::jsonb)
                     ELSE COALESCE(raw_data->'qualityFlags', '[]'::jsonb) || '["outlier_relativo_alto"]'::jsonb
                   END,
                   true
                 ),
                 updated_at = NOW()
             WHERE id = $1::uuid`,
            [l.id]
          );
          flaggedListings.push({
            listingId: l.id,
            title: l.raw_title,
            price: Number(l.unit_price),
            refPrice: low.price!,
            ratio: Math.round((Number(l.unit_price) / low.price!) * 100) / 100,
          });
        }
      }
    }
    backupLog.outlierListingsFlagged = flaggedListings;

    await client.query("COMMIT");

    // Guardar respaldo local fuera de git
    const masterDir = path.resolve(process.cwd(), "data/master");
    fs.mkdirSync(masterDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupFile = path.join(masterDir, `surgical_final_cleanup_backup_${stamp}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(backupLog, null, 2), "utf8");

    console.log(
      JSON.stringify(
        {
          applied: true,
          brandAliasesFixed,
          mergedDuplicates: mergeEntries.length,
          mergesSample: mergeEntries.slice(0, 12).map((m) => `${m.mergedName} -> ${m.canonicalName}`),
          petAccessoriesReclassified: petReclassified.length,
          petSample: petReclassified.slice(0, 8).map((p) => p.name),
          outlierListingsFlagged: flaggedListings.length,
          outlierSample: flaggedListings.slice(0, 10).map((o) => `${o.title} ($${o.price} vs $${o.refPrice}, ${o.ratio}x)`),
        },
        null,
        2
      )
    );
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
    await closePool();
  }
}

main().catch((err) => {
  console.error("surgical_final_cleanup failed:", err);
  process.exitCode = 1;
});

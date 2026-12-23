import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

import {
  extractCanonicalKeyParts,
  isGenericBrand,
  normalizeBrandAlias,
} from "@/modules/catalog";
import { closePool, getPool } from "@/modules/db";
import { computeProductEquivalenceGroupKey } from "@/modules/optimizer/nearby-alternatives";

interface ProductRow {
  id: string;
  name: string;
  brand: string | null;
  sector_slug: string | null;
  subcategory_slug: string | null;
  presentation_unit: string | null;
  quantity: string | null;
  catalog_status: string;
  locked_by_master: boolean;
  created_at: Date;
  active_listings: number;
  stores_count: number;
  median_price: number | null;
}

/**
 * Fusión profunda e idempotente (Paso 2):
 * - Normaliza marcas abreviadas (`L.SERENIS.` -> `La Serenísima`, `D.anclas` -> `Dos Anclas`, etc.)
 *   y limpia marcas genéricas (`SIN MARCA`, `Generica`).
 * - Separa **Alta confianza** (fusiona con validación automática anti-falsos-positivos + `product_merge_log` + backup local)
 *   de **Dudosos** (guardados en `data/master/pending_merge_review.json` ordenados por impacto de supermercados).
 * - Salida compacta en consola (solo contadores + muestra de máx. 15 ejemplos).
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const pool = getPool();

  const res = await pool.query<ProductRow>(`
    SELECT
      p.id::text,
      p.name,
      p.brand,
      p.sector_slug,
      p.subcategory_slug,
      p.presentation_unit,
      p.quantity::text,
      p.catalog_status,
      p.locked_by_master,
      p.created_at,
      COUNT(l.id) FILTER (
        WHERE l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado'
      )::int AS active_listings,
      COUNT(DISTINCT l.merchant_id) FILTER (
        WHERE l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado'
      )::int AS stores_count,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY l.unit_price::numeric) FILTER (
        WHERE l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado' AND l.unit_price > 0
      )::double precision AS median_price
    FROM products p
    LEFT JOIN listings l ON l.product_id = p.id
    WHERE p.catalog_status <> 'ignorado'
    GROUP BY p.id
  `);

  const rows = res.rows;

  // 1. Construir mapa de marcas conocidas reales del catálogo (>= 2 productos) para resolver marcas vacías/genéricas
  const brandFreq = new Map<string, { display: string; count: number }>();
  for (const r of rows) {
    const clean = normalizeBrandAlias(r.brand);
    if (!clean) continue;
    const norm = clean
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (norm.length < 4) continue;
    const cur = brandFreq.get(norm);
    if (cur) {
      cur.count += 1;
    } else {
      brandFreq.set(norm, { display: clean, count: 1 });
    }
  }
  const knownBrandMap = new Map<string, string>();
  for (const [k, v] of brandFreq.entries()) {
    if (v.count >= 2) knownBrandMap.set(k, v.display);
  }

  // 2. Detectar alias y marcas genéricas a normalizar + extraer partes canónicas
  const brandUpdates: Array<{ id: string; oldBrand: string | null; newBrand: string | null }> = [];
  const enriched = rows.map((r) => {
    const parts = extractCanonicalKeyParts({
      title: r.name,
      brand: r.brand,
      presentationUnit: r.presentation_unit,
      quantity: r.quantity,
      knownBrandMap,
    });

    const targetBrand = parts?.brandDisplay ?? normalizeBrandAlias(r.brand);
    if (r.brand && isGenericBrand(r.brand)) {
      brandUpdates.push({ id: r.id, oldBrand: r.brand, newBrand: targetBrand });
    } else if (r.brand && targetBrand && targetBrand !== r.brand) {
      brandUpdates.push({ id: r.id, oldBrand: r.brand, newBrand: targetBrand });
    }

    return { row: r, parts };
  });

  // 3. Agrupar Alta Confianza por clave canónica estricta
  const strictGroups = new Map<string, typeof enriched>();
  for (const item of enriched) {
    if (!item.parts) continue;
    if (item.parts.brandKey === "_" && item.parts.baseTokens.length < 2) continue;
    const arr = strictGroups.get(item.parts.key) ?? [];
    arr.push(item);
    strictGroups.set(item.parts.key, arr);
  }

  const mergePlan: Array<{
    canonicalKey: string;
    canonicalId: string;
    canonicalName: string;
    canonicalBrand: string;
    canonicalSize: string;
    mergedId: string;
    mergedName: string;
    mergedBrand: string;
    mergedSize: string;
    priceRatio: number | null;
  }> = [];
  const mergedIdSet = new Set<string>();
  const doubtfulPairs: Array<{
    reason: string;
    impactStores: number;
    productA: { id: string; name: string; brand: string | null; stores: number; price: number | null };
    productB: { id: string; name: string; brand: string | null; stores: number; price: number | null };
  }> = [];

  for (const [key, members] of strictGroups.entries()) {
    if (members.length < 2) continue;

    members.sort((a, b) => {
      const aCur = a.row.catalog_status === "curado" ? 1 : 0;
      const bCur = b.row.catalog_status === "curado" ? 1 : 0;
      if (aCur !== bCur) return bCur - aCur;
      if (a.row.locked_by_master !== b.row.locked_by_master) {
        return a.row.locked_by_master ? -1 : 1;
      }
      if (a.row.active_listings !== b.row.active_listings) {
        return b.row.active_listings - a.row.active_listings;
      }
      return new Date(a.row.created_at).getTime() - new Date(b.row.created_at).getTime();
    });

    const canonical = members[0];
    const canonPrice = canonical.row.median_price;

    for (const dup of members.slice(1)) {
      let ratio: number | null = null;
      if (canonPrice && canonPrice > 0 && dup.row.median_price && dup.row.median_price > 0) {
        ratio =
          Math.round(
            (Math.max(canonPrice, dup.row.median_price) /
              Math.min(canonPrice, dup.row.median_price)) *
              100
          ) / 100;
        if (ratio > 2.5) {
          doubtfulPairs.push({
            reason: `price_ratio_${ratio}x`,
            impactStores: canonical.row.stores_count + dup.row.stores_count,
            productA: {
              id: canonical.row.id,
              name: canonical.row.name,
              brand: canonical.parts!.brandDisplay,
              stores: canonical.row.stores_count,
              price: canonical.row.median_price,
            },
            productB: {
              id: dup.row.id,
              name: dup.row.name,
              brand: dup.parts!.brandDisplay,
              stores: dup.row.stores_count,
              price: dup.row.median_price,
            },
          });
          continue;
        }
      }

      mergePlan.push({
        canonicalKey: key,
        canonicalId: canonical.row.id,
        canonicalName: canonical.row.name,
        canonicalBrand: canonical.parts!.brandKey,
        canonicalSize: canonical.parts!.sizeSignature,
        mergedId: dup.row.id,
        mergedName: dup.row.name,
        mergedBrand: dup.parts!.brandKey,
        mergedSize: dup.parts!.sizeSignature,
        priceRatio: ratio,
      });
      mergedIdSet.add(dup.row.id);
    }
  }

  // 4. Validación automática anti-falsos-positivos antes de aplicar
  const validationErrors: string[] = [];
  for (const m of mergePlan) {
    if (m.canonicalSize !== m.mergedSize) {
      validationErrors.push(`SIZE_MISMATCH: ${m.canonicalName} (${m.canonicalSize}) vs ${m.mergedName} (${m.mergedSize})`);
    }
    if (
      m.canonicalBrand !== "_" &&
      m.mergedBrand !== "_" &&
      m.canonicalBrand !== m.mergedBrand
    ) {
      validationErrors.push(`BRAND_MISMATCH: ${m.canonicalBrand} vs ${m.mergedBrand}`);
    }
  }
  if (validationErrors.length > 0) {
    throw new Error(`Validación anti-falsos-positivos falló:\n${validationErrors.slice(0, 5).join("\n")}`);
  }

  // 5. Detectar pares dudosos (mismo nombre base + tamaño, pero envase opuesto o una marca faltante)
  const doubtfulGroups = new Map<string, typeof enriched>();
  for (const item of enriched) {
    if (!item.parts || mergedIdSet.has(item.row.id)) continue;
    const arr = doubtfulGroups.get(item.parts.doubtfulKey) ?? [];
    arr.push(item);
    doubtfulGroups.set(item.parts.doubtfulKey, arr);
  }
  for (const members of doubtfulGroups.values()) {
    if (members.length < 2 || members.length > 6) continue;
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        const a = members[i];
        const b = members[j];
        if (!a.parts || !b.parts) continue;
        // Ignorar dos marcas reales distintas
        if (a.parts.brandKey !== "_" && b.parts.brandKey !== "_" && a.parts.brandKey !== b.parts.brandKey) {
          continue;
        }
        const reason =
          a.parts.containerClass !== b.parts.containerClass
            ? `container_${a.parts.containerClass}_vs_${b.parts.containerClass}`
            : a.parts.brandKey !== b.parts.brandKey
              ? "missing_brand_on_one"
              : "ambiguous_variant";
        doubtfulPairs.push({
          reason,
          impactStores: a.row.stores_count + b.row.stores_count,
          productA: {
            id: a.row.id,
            name: a.row.name,
            brand: a.parts.brandDisplay,
            stores: a.row.stores_count,
            price: a.row.median_price,
          },
          productB: {
            id: b.row.id,
            name: b.row.name,
            brand: b.parts.brandDisplay,
            stores: b.row.stores_count,
            price: b.row.median_price,
          },
        });
      }
    }
  }
  doubtfulPairs.sort((a, b) => b.impactStores - a.impactStores);

  // Guardar archivo de dudosos fuera de git
  const masterDir = path.resolve(process.cwd(), "data/master");
  fs.mkdirSync(masterDir, { recursive: true });
  const pendingReviewPath = path.join(masterDir, "pending_merge_review.json");
  fs.writeFileSync(
    pendingReviewPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), count: doubtfulPairs.length, pairs: doubtfulPairs }, null, 2),
    "utf8"
  );

  // Salida compacta en consola (máx. 15 ejemplos)
  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        validationPassed: true,
        totalActiveProducts: rows.length,
        brandAliasesToFix: brandUpdates.length,
        highConfidenceMerges: mergePlan.length,
        doubtfulSavedCount: doubtfulPairs.length,
        sampleMerges: mergePlan.slice(0, 15).map((m) => ({
          canon: m.canonicalName,
          merged: m.mergedName,
          size: m.canonicalSize,
          ratio: m.priceRatio,
        })),
      },
      null,
      2
    )
  );

  if (!apply) return;

  // Respaldo local de fusiones fuera de git
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(masterDir, `merged_products_pass2_backup_${stamp}.json`);
  fs.writeFileSync(
    backupPath,
    JSON.stringify({ createdAt: new Date().toISOString(), brandUpdatesCount: brandUpdates.length, mergePlan }, null, 2),
    "utf8"
  );

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const CHUNK = 300;
    for (let i = 0; i < brandUpdates.length; i += CHUNK) {
      const slice = brandUpdates.slice(i, i + CHUNK);
      await client.query(
        `UPDATE products AS p
         SET brand = v.new_brand, updated_at = NOW()
         FROM unnest($1::uuid[], $2::text[]) AS v(id, new_brand)
         WHERE p.id = v.id`,
        [slice.map((u) => u.id), slice.map((u) => u.newBrand)]
      );
    }

    for (let i = 0; i < mergePlan.length; i += CHUNK) {
      const slice = mergePlan.slice(i, i + CHUNK);
      const mergedIds = slice.map((m) => m.mergedId);
      const canonIds = slice.map((m) => m.canonicalId);
      const snapshots = slice.map((m) =>
        JSON.stringify({
          canonicalKey: m.canonicalKey,
          mergedName: m.mergedName,
          canonicalName: m.canonicalName,
          priceRatio: m.priceRatio,
        })
      );

      await client.query(
        `UPDATE listings AS l
         SET product_id = v.canon_id, updated_at = NOW()
         FROM unnest($1::uuid[], $2::uuid[]) AS v(merged_id, canon_id)
         WHERE l.product_id = v.merged_id`,
        [mergedIds, canonIds]
      );

      await client.query(
        `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb)
         SELECT v.merged_id, v.canon_id, 'deep_canonical_dedup_pass2', 'strict_canonical_key_v2', v.snap::jsonb
         FROM unnest($1::uuid[], $2::uuid[], $3::text[]) AS v(merged_id, canon_id, snap)`,
        [mergedIds, canonIds, snapshots]
      );

      await client.query(
        `UPDATE product_merge_log AS pml
         SET canonical_product_id = v.canon_id
         FROM unnest($1::uuid[], $2::uuid[]) AS v(merged_id, canon_id)
         WHERE pml.canonical_product_id = v.merged_id`,
        [mergedIds, canonIds]
      );

      await client.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [mergedIds]);
    }

    const affectedCanonIds = [...new Set(mergePlan.map((m) => m.canonicalId))];
    if (affectedCanonIds.length > 0) {
      const affectedRows = await client.query<{
        id: string;
        name: string;
        brand: string | null;
        sector_slug: string | null;
        subcategory_slug: string | null;
        presentation_unit: string | null;
        quantity: string | null;
      }>(
        `SELECT id::text, name, brand, sector_slug, subcategory_slug, presentation_unit, quantity::text
         FROM products WHERE id = ANY($1::uuid[])`,
        [affectedCanonIds]
      );
      const gkIds: string[] = [];
      const gkVals: string[] = [];
      for (const ar of affectedRows.rows) {
        const gk = computeProductEquivalenceGroupKey({
          title: ar.name,
          brand: ar.brand,
          sectorSlug: ar.sector_slug,
          subcategorySlug: ar.subcategory_slug,
          presentationUnit: ar.presentation_unit,
          quantity: ar.quantity,
        });
        if (gk) {
          gkIds.push(ar.id);
          gkVals.push(gk);
        }
      }
      if (gkIds.length > 0) {
        await client.query(
          `UPDATE products AS p
           SET group_key = v.gk, updated_at = NOW()
           FROM unnest($1::uuid[], $2::text[]) AS v(id, gk)
           WHERE p.id = v.id`,
          [gkIds, gkVals]
        );
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const afterStats = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM products WHERE catalog_status <> 'ignorado') AS active_products_after,
      (SELECT COUNT(*)::int FROM product_merge_log) AS total_merge_log_entries,
      pg_size_pretty(pg_database_size(current_database())) AS db_size_after
  `);

  console.log(
    JSON.stringify(
      {
        applied: true,
        brandAliasesUpdated: brandUpdates.length,
        mergedCount: mergePlan.length,
        doubtfulSavedCount: doubtfulPairs.length,
        afterStats: afterStats.rows[0],
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error("merge_identical_products failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

import {
  computeStrictCanonicalProductKey,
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
  median_price: number | null;
}

/**
 * Fusión agresiva e idempotente de productos idénticos por clave normalizada
 * (`marca_normalizada + nombre_base + peso/volumen + pack + modificadores + formato`),
 * normalización de alias de marca (`D.anclas` -> `Dos Anclas`, etc.),
 * respaldo local en `data/master/merged_products_backup_*.json` y registro en `product_merge_log`
 * para que ningún producto guardado en `localStorage` (`Mi lista`) quede huérfano.
 *
 * Uso:
 *   npx tsx scripts/merge_identical_products.ts --dry-run
 *   npx tsx scripts/merge_identical_products.ts --apply
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const pool = getPool();

  // 1. Cargar todos los productos activos (no ignorados) con cantidad de listings y precio mediano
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
      percentile_cont(0.5) WITHIN GROUP (ORDER BY l.unit_price::numeric) FILTER (
        WHERE l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado' AND l.unit_price > 0
      )::double precision AS median_price
    FROM products p
    LEFT JOIN listings l ON l.product_id = p.id
    WHERE p.catalog_status <> 'ignorado'
    GROUP BY p.id
  `);

  const rows = res.rows;

  // 2. Detectar alias de marca a normalizar en `products`
  const brandUpdates: Array<{ id: string; oldBrand: string; newBrand: string }> = [];
  for (const r of rows) {
    if (!r.brand) continue;
    const normalized = normalizeBrandAlias(r.brand);
    if (normalized && normalized !== r.brand) {
      brandUpdates.push({ id: r.id, oldBrand: r.brand, newBrand: normalized });
    }
  }

  // 3. Agrupar por clave canónica estricta
  const groups = new Map<string, ProductRow[]>();
  for (const r of rows) {
    const key = computeStrictCanonicalProductKey({
      title: r.name,
      brand: r.brand,
      presentationUnit: r.presentation_unit,
      quantity: r.quantity,
    });
    if (!key) continue;

    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
  }

  const mergePlan: Array<{
    canonicalKey: string;
    canonicalId: string;
    canonicalName: string;
    mergedId: string;
    mergedName: string;
    priceRatio: number | null;
  }> = [];
  let skippedByPriceRatio = 0;

  for (const [key, members] of groups.entries()) {
    if (members.length < 2) continue;

    // Elegir ficha canónica: curado > locked_by_master > más listings activos > más antiguo
    members.sort((a, b) => {
      const aCur = a.catalog_status === "curado" ? 1 : 0;
      const bCur = b.catalog_status === "curado" ? 1 : 0;
      if (aCur !== bCur) return bCur - aCur;
      if (a.locked_by_master !== b.locked_by_master) return a.locked_by_master ? -1 : 1;
      if (a.active_listings !== b.active_listings) return b.active_listings - a.active_listings;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });

    const canonical = members[0];
    const canonPrice = canonical.median_price;

    for (const dup of members.slice(1)) {
      let ratio: number | null = null;
      if (canonPrice && canonPrice > 0 && dup.median_price && dup.median_price > 0) {
        ratio =
          Math.round(
            (Math.max(canonPrice, dup.median_price) /
              Math.min(canonPrice, dup.median_price)) *
              100
          ) / 100;
        // Resguardo de seguridad: no fusionar si difieren > 2.5× (ej. unidad vs pack oculto o envase especial)
        if (ratio > 2.5) {
          skippedByPriceRatio += 1;
          continue;
        }
      }
      mergePlan.push({
        canonicalKey: key,
        canonicalId: canonical.id,
        canonicalName: canonical.name,
        mergedId: dup.id,
        mergedName: dup.name,
        priceRatio: ratio,
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        totalActiveProducts: rows.length,
        brandAliasesToFix: brandUpdates.length,
        brandAliasesSample: brandUpdates.slice(0, 10),
        duplicateProductsToMerge: mergePlan.length,
        skippedByPriceRatio,
        mergeSample: mergePlan.slice(0, 15),
      },
      null,
      2
    )
  );

  if (!apply) return;

  // 4. Respaldo local fuera de git en data/master/
  const backupDir = path.resolve(process.cwd(), "data/master");
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(backupDir, `merged_products_backup_${stamp}.json`);
  fs.writeFileSync(
    backupPath,
    JSON.stringify({ createdAt: new Date().toISOString(), brandUpdates, mergePlan }, null, 2),
    "utf8"
  );

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 4a. Normalizar alias de marca en `products`
    const CHUNK = 300;
    for (let i = 0; i < brandUpdates.length; i += CHUNK) {
      const slice = brandUpdates.slice(i, i + CHUNK);
      const ids = slice.map((u) => u.id);
      const brands = slice.map((u) => u.newBrand);
      await client.query(
        `UPDATE products AS p
         SET brand = v.new_brand, updated_at = NOW()
         FROM unnest($1::uuid[], $2::text[]) AS v(id, new_brand)
         WHERE p.id = v.id`,
        [ids, brands]
      );
    }

    // 4b. Ejecutar fusiones en bloques: mover listings, limpiar product_relations, loguear en product_merge_log, borrar fichas duplicadas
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

      // Mover listings al producto canónico
      await client.query(
        `UPDATE listings AS l
         SET product_id = v.canon_id, updated_at = NOW()
         FROM unnest($1::uuid[], $2::uuid[]) AS v(merged_id, canon_id)
         WHERE l.product_id = v.merged_id`,
        [mergedIds, canonIds]
      );

      // Registrar mapeo old_product_id -> canonical_product_id en product_merge_log
      await client.query(
        `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb)
         SELECT v.merged_id, v.canon_id, 'aggressive_canonical_dedup', 'strict_canonical_key', v.snap::jsonb
         FROM unnest($1::uuid[], $2::uuid[], $3::text[]) AS v(merged_id, canon_id, snap)`,
        [mergedIds, canonIds, snapshots]
      );

      // Actualizar cualquier merge_log previo que apuntaba al merged_id para evitar cadenas largas
      await client.query(
        `UPDATE product_merge_log AS pml
         SET canonical_product_id = v.canon_id
         FROM unnest($1::uuid[], $2::uuid[]) AS v(merged_id, canon_id)
         WHERE pml.canonical_product_id = v.merged_id`,
        [mergedIds, canonIds]
      );

      // Eliminar fichas sobrantes (product_relations hace ON DELETE CASCADE; product_merge_log conserva merged_product_id sin FK)
      await client.query(
        `DELETE FROM products WHERE id = ANY($1::uuid[])`,
        [mergedIds]
      );
    }

    // 4c. Recalcular group_key en los productos canónicos afectados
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
        backupPath,
        brandAliasesUpdated: brandUpdates.length,
        mergedCount: mergePlan.length,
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

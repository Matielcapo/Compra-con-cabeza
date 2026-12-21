import "dotenv/config";

import { eq, inArray, sql } from "drizzle-orm";

import { db, queryRaw } from "@/modules/db";
import { products } from "@/modules/db/schema";

const UA = "ComparadorPreciosAR/1.0 (open price aggregator; polite image backfill)";

function cleanImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    // Quitar querystrings pesadas innecesarias manteniendo rutas de CDN limpias
    return u.toString().slice(0, 500);
  } catch {
    return null;
  }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");

  // 1. Extraer image_url de listings que ya tengan schemaOrgProduct.image en raw_data (si hubiera)
  const existingJsonLd = await queryRaw<{ product_id: string; img: string }>(`
    SELECT DISTINCT ON (l.product_id)
      l.product_id::text AS product_id,
      COALESCE(
        NULLIF(trim(l.raw_data->>'imageUrl'), ''),
        NULLIF(trim(l.raw_data->'schemaOrgProduct'->>'image'), '')
      ) AS img
    FROM listings l
    JOIN products p ON p.id = l.product_id
    WHERE p.image_url IS NULL
      AND l.origen = 'real'
      AND l.availability_status = 'disponible'
      AND COALESCE(
        NULLIF(trim(l.raw_data->>'imageUrl'), ''),
        NULLIF(trim(l.raw_data->'schemaOrgProduct'->>'image'), '')
      ) ~ '^https?://'
  `);

  let updatedFromRaw = 0;
  if (!dryRun) {
    for (const r of existingJsonLd.rows) {
      const clean = cleanImageUrl(r.img);
      if (!clean) continue;
      await db
        .update(products)
        .set({ imageUrl: clean, updatedAt: new Date() })
        .where(eq(products.id, r.product_id));
      updatedFromRaw += 1;
    }
  }

  // 2. Backfill rápido vía VTEX Catalog API por itemId (50 SKUs por request usando fq=skuId:...)
  const vtexPending = await queryRaw<{
    product_id: string;
    origin: string;
    item_id: string;
  }>(`
    SELECT DISTINCT ON (p.id)
      p.id::text AS product_id,
      regexp_replace(l.source_url, '^(https?://[^/]+).*$', '\\1') AS origin,
      l.raw_data->>'itemId' AS item_id
    FROM products p
    JOIN listings l ON l.product_id = p.id
    JOIN sources s ON s.id = l.source_id
    WHERE p.image_url IS NULL
      AND l.origen = 'real'
      AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND s.source_type = 'vtex_catalog_api'
      AND l.raw_data->>'itemId' ~ '^[0-9]+$'
    ORDER BY p.id, l.observed_at DESC
  `);

  const byOrigin = new Map<string, Array<{ productId: string; itemId: string }>>();
  for (const r of vtexPending.rows) {
    const arr = byOrigin.get(r.origin) ?? [];
    arr.push({ productId: r.product_id, itemId: r.item_id });
    byOrigin.set(r.origin, arr);
  }

  let updatedFromVtex = 0;
  const vtexErrors: string[] = [];

  for (const [origin, list] of byOrigin.entries()) {
    // 25 SKUs por request; si ocurre HTTP 500 puntual, subdividir/saltar en vez de abortar toda la tienda
    let consecutiveErrors = 0;
    for (let i = 0; i < list.length; i += 25) {
      const chunk = list.slice(i, i + 25);
      const fq = chunk.map((c) => `fq=skuId:${encodeURIComponent(c.itemId)}`).join("&");
      const url = `${origin}/api/catalog_system/pub/products/search?${fq}&_from=0&_to=49`;
      if (i > 0) await new Promise((r) => setTimeout(r, 220));

      try {
        let res = await fetch(url, {
          headers: { "User-Agent": UA, Accept: "application/json" },
          signal: AbortSignal.timeout(12_000),
        });
        if (res.status === 403 || res.status === 429) {
          vtexErrors.push(`${origin}: HTTP ${res.status}`);
          break;
        }
        if (res.status >= 500) {
          // 1 reintento breve antes de saltar este chunk puntual
          await new Promise((r) => setTimeout(r, 500));
          res = await fetch(url, {
            headers: { "User-Agent": UA, Accept: "application/json" },
            signal: AbortSignal.timeout(12_000),
          });
          if (res.status >= 500) {
            consecutiveErrors += 1;
            vtexErrors.push(`${origin}: HTTP ${res.status} (chunk ${i})`);
            if (consecutiveErrors >= 4) break;
            continue;
          }
        }
        consecutiveErrors = 0;
        if (!res.ok && res.status !== 206) continue;

        const data = (await res.json()) as Array<{
          items?: Array<{
            itemId?: string;
            images?: Array<{ imageUrl?: string }>;
          }>;
        }>;
        const imgByItemId = new Map<string, string>();
        for (const prod of data) {
          for (const it of prod.items ?? []) {
            const img = cleanImageUrl(it.images?.[0]?.imageUrl);
            if (it.itemId && img) {
              imgByItemId.set(String(it.itemId), img);
            }
          }
        }

        const updates: Array<{ productId: string; imageUrl: string }> = [];
        for (const c of chunk) {
          const img = imgByItemId.get(c.itemId);
          if (img) updates.push({ productId: c.productId, imageUrl: img });
        }

        if (!dryRun && updates.length > 0) {
          // Batch update via unnest
          const pIds = updates.map((u) => u.productId);
          const urls = updates.map((u) => u.imageUrl);
          await queryRaw(
            `
            UPDATE products p
            SET image_url = v.img, updated_at = now()
            FROM unnest($1::uuid[], $2::text[]) AS v(pid, img)
            WHERE p.id = v.pid AND p.image_url IS NULL
          `,
            [pIds, urls]
          );
          updatedFromVtex += updates.length;
        }
      } catch (err) {
        vtexErrors.push(`${origin}: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }
    }
  }

  // 3. Backfill WooCommerce Store API (Kiosco.ar, Dietética Mari, Compañía de Golosinas)
  // Actualiza tanto `products.image_url` como `listings.raw_data.imageUrl` (para listings con product_id NULL)
  const wcOrigins = [
    "https://kiosco.ar",
    "https://dieteticamari.com",
    "https://companiadegolosinas.com",
  ];
  let updatedFromWc = 0;
  for (const origin of wcOrigins) {
    for (let page = 1; page <= 3; page += 1) {
      try {
        const res = await fetch(
          `${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`,
          { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) }
        );
        if (!res.ok) break;
        const arr = (await res.json()) as Array<{
          id?: number;
          permalink?: string;
          images?: Array<{ thumbnail?: string; src?: string }>;
        }>;
        if (!Array.isArray(arr) || arr.length === 0) break;

        for (const item of arr) {
          const img = cleanImageUrl(item.images?.[0]?.thumbnail || item.images?.[0]?.src);
          if (!img || !item.permalink) continue;
          if (!dryRun) {
            const resUpd = await queryRaw<{ id: string }>(
              `
              UPDATE products p
              SET image_url = $1, updated_at = now()
              FROM listings l
              WHERE l.product_id = p.id
                AND l.source_url = $2
                AND p.image_url IS NULL
              RETURNING p.id
            `,
              [img, item.permalink]
            );
            const resListing = await queryRaw<{ id: string }>(
              `
              UPDATE listings
              SET raw_data = jsonb_set(COALESCE(raw_data, '{}'::jsonb), '{imageUrl}', to_jsonb($1::text), true),
                  updated_at = now()
              WHERE source_url = $2
                AND (raw_data->>'imageUrl' IS NULL OR raw_data->>'imageUrl' = '')
              RETURNING id
            `,
              [img, item.permalink]
            );
            updatedFromWc += resUpd.rows.length + resListing.rows.length;
          }
        }
        if (arr.length < 100) break;
      } catch {
        break;
      }
    }
  }

  // Cobertura final por tienda
  const coverage = await queryRaw<{
    merchant: string;
    total_products: string;
    with_image: string;
    pct: string;
  }>(`
    SELECT
      m.name AS merchant,
      count(DISTINCT p.id)::text AS total_products,
      count(DISTINCT p.id) FILTER (WHERE p.image_url IS NOT NULL)::text AS with_image,
      round(100.0 * count(DISTINCT p.id) FILTER (WHERE p.image_url IS NOT NULL) / NULLIF(count(DISTINCT p.id), 0), 1)::text AS pct
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id
    JOIN sources s ON s.id = l.source_id
    JOIN products p ON p.id = l.product_id
    WHERE l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible'
      AND m.is_active = true AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    GROUP BY m.name
    ORDER BY count(DISTINCT p.id) DESC
  `);

  const dbSize = await queryRaw<{ mb: string }>(`
    SELECT round(pg_database_size(current_database()) / (1024.0 * 1024.0), 2)::text AS mb
  `);

  console.log(
    JSON.stringify(
      {
        dryRun,
        updatedFromRaw,
        updatedFromVtex,
        updatedFromWc,
        vtexErrors,
        dbMb: dbSize.rows[0]?.mb,
        coverageByStore: coverage.rows,
      },
      null,
      2
    )
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import "dotenv/config";

import { closePool, db } from "@/modules/db";
import { sql } from "drizzle-orm";

/**
 * Reasigna `listings.source_id` desde `master-csv-restore` hacia la fuente real
 * `vtex-catalog-api` de cada cadena VTEX (por host normalizado), sin borrar
 * `master-csv-restore` ni tocar `price_history` ni locks del Catálogo Maestro.
 *
 * Uso:
 *   npx tsx scripts/backfill_vtex_source_ids.ts --dry-run
 *   npx tsx scripts/backfill_vtex_source_ids.ts --apply
 */

function normalizeHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return null;
  }
}

async function main() {
  const apply = process.argv.includes("--apply");

  const masterRes = await db.execute(sql`
    SELECT s.id
    FROM sources s
    JOIN connectors c ON c.id = s.connector_id
    WHERE c.key = 'master-csv-restore'
    LIMIT 1
  `);
  const masterSourceId = (masterRes.rows[0] as { id?: string } | undefined)?.id;
  if (!masterSourceId) {
    console.log(JSON.stringify({ ok: true, message: "No existe fuente master-csv-restore." }));
    return;
  }

  const vtexSourcesRes = await db.execute(sql`
    SELECT s.id, s.name, s.config->>'baseUrl' AS base_url, s.config->>'merchantName' AS merchant_name
    FROM sources s
    JOIN connectors c ON c.id = s.connector_id
    WHERE c.key = 'vtex-catalog-api' AND s.status = 'activo'
  `);
  const sourceByHost = new Map<string, { id: string; name: string }>();
  for (const row of vtexSourcesRes.rows as Array<{
    id: string;
    name: string;
    base_url: string | null;
  }>) {
    const host = normalizeHost(row.base_url);
    if (host) sourceByHost.set(host, { id: row.id, name: row.name });
  }

  const candidatesRes = await db.execute(sql`
    SELECT m.id AS merchant_id, m.name AS merchant_name, m.website_url, COUNT(l.id)::int AS listings_count
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id
    WHERE l.source_id = ${masterSourceId}::uuid
    GROUP BY m.id, m.name, m.website_url
    ORDER BY listings_count DESC
  `);

  const plan: Array<{
    merchantId: string;
    merchantName: string;
    targetSourceId: string;
    targetSourceName: string;
    listingsCount: number;
  }> = [];
  const untouched: Array<{ merchantName: string; listingsCount: number }> = [];

  for (const row of candidatesRes.rows as Array<{
    merchant_id: string;
    merchant_name: string;
    website_url: string | null;
    listings_count: number;
  }>) {
    const host = normalizeHost(row.website_url);
    const target = host ? sourceByHost.get(host) : undefined;
    if (target) {
      plan.push({
        merchantId: row.merchant_id,
        merchantName: row.merchant_name,
        targetSourceId: target.id,
        targetSourceName: target.name,
        listingsCount: row.listings_count,
      });
    } else {
      untouched.push({
        merchantName: row.merchant_name,
        listingsCount: row.listings_count,
      });
    }
  }

  let updatedTotal = 0;
  if (apply) {
    for (const item of plan) {
      const upd = await db.execute(sql`
        UPDATE listings
        SET source_id = ${item.targetSourceId}::uuid
        WHERE source_id = ${masterSourceId}::uuid
          AND merchant_id = ${item.merchantId}::uuid
      `);
      updatedTotal += Number(upd.rowCount ?? item.listingsCount);
    }
  }

  console.log(
    JSON.stringify({
      mode: apply ? "apply" : "dry-run",
      masterSourceId,
      matchedChains: plan.length,
      plannedListings: plan.reduce((a, b) => a + b.listingsCount, 0),
      updatedListings: updatedTotal,
      untouchedNonVtexStores: untouched.length,
      untouchedListings: untouched.reduce((a, b) => a + b.listingsCount, 0),
      plan: plan.map((p) => ({
        merchant: p.merchantName,
        target: p.targetSourceName,
        count: p.listingsCount,
      })),
    })
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

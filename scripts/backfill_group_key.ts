import "dotenv/config";
import { sql } from "drizzle-orm";

import { closePool, db, products } from "@/modules/db";
import { computeProductEquivalenceGroupKey } from "@/modules/optimizer/nearby-alternatives";

async function main() {
  const apply = process.argv.includes("--apply");
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      brand: products.brand,
      sectorSlug: products.sectorSlug,
      subcategorySlug: products.subcategorySlug,
      presentationUnit: products.presentationUnit,
      quantity: products.quantity,
      groupKey: products.groupKey,
    })
    .from(products);

  const updates: Array<{ readonly id: string; readonly groupKey: string | null }> = [];
  let unchanged = 0;
  let clearedToNull = 0;

  for (const row of rows) {
    const computed = computeProductEquivalenceGroupKey({
      title: row.name,
      brand: row.brand,
      sectorSlug: row.sectorSlug,
      subcategorySlug: row.subcategorySlug,
      presentationUnit: row.presentationUnit,
      quantity: row.quantity,
    });
    if ((computed ?? null) === (row.groupKey ?? null)) {
      unchanged += 1;
      continue;
    }
    if (computed === null) clearedToNull += 1;
    updates.push({ id: row.id, groupKey: computed });
  }

  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        totalProducts: rows.length,
        toUpdate: updates.length,
        unchanged,
        clearedToNull,
        sample: updates.slice(0, 10),
      },
      null,
      2
    )
  );

  if (apply && updates.length > 0) {
    const CHUNK = 500;
    for (let i = 0; i < updates.length; i += CHUNK) {
      const slice = updates.slice(i, i + CHUNK);
      const valuesSql = slice.map((u) => sql`(${u.id}::uuid, ${u.groupKey}::text)`);
      await db.execute(sql`
        UPDATE products AS p
        SET group_key = v.gk, updated_at = NOW()
        FROM (VALUES ${sql.join(valuesSql, sql`, `)}) AS v(id, gk)
        WHERE p.id = v.id
      `);
    }
    console.log(`Updated ${updates.length} products with deterministic group_key.`);
  }
}

main()
  .catch((err) => {
    console.error("backfill_group_key failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

import "dotenv/config";

import { eq, inArray, sql } from "drizzle-orm";

import { classifyProductSector } from "@/modules/catalog/sectors";
import { db } from "@/modules/db";
import { listings, merchants, products, sources } from "@/modules/db/schema";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const rows = await db
    .select({
      productId: products.id,
      productName: products.name,
      productBrand: products.brand,
      productCategory: products.category,
      currentSector: products.sectorSlug,
      rawTitle: listings.rawTitle,
      rawData: listings.rawData,
      merchantName: merchants.name,
    })
    .from(products)
    .innerJoin(listings, eq(listings.productId, products.id))
    .innerJoin(merchants, eq(listings.merchantId, merchants.id))
    .innerJoin(sources, eq(listings.sourceId, sources.id))
    .where(
      sql`${listings.origen} = 'real' AND ${sources.sourceType} <> 'sepa_mayoristas_zip'`
    );

  const bestByProduct = new Map<
    string,
    {
      currentSector: string | null;
      nextSector: string | null;
    }
  >();

  for (const r of rows) {
    if (bestByProduct.has(r.productId)) continue;
    const rawBrand =
      typeof r.rawData?.brand === "string" ? r.rawData.brand : null;
    const rawCategories = Array.isArray(r.rawData?.categories)
      ? r.rawData.categories.filter((c): c is string => typeof c === "string")
      : [];

    const nextSector = classifyProductSector({
      title: r.rawTitle || r.productName,
      brand: r.productBrand ?? rawBrand,
      category: r.productCategory,
      rawCategories,
      merchantName: r.merchantName,
    });

    bestByProduct.set(r.productId, {
      currentSector: r.currentSector,
      nextSector,
    });
  }

  const bySlug = new Map<string, string[]>();
  const toClear: string[] = [];
  let unchanged = 0;

  for (const [productId, info] of bestByProduct.entries()) {
    if (info.currentSector === info.nextSector) {
      unchanged += 1;
      continue;
    }
    if (info.nextSector) {
      const list = bySlug.get(info.nextSector) ?? [];
      list.push(productId);
      bySlug.set(info.nextSector, list);
    } else {
      toClear.push(productId);
    }
  }

  let updated = 0;
  if (!dryRun) {
    for (const [slug, ids] of bySlug.entries()) {
      for (let i = 0; i < ids.length; i += 250) {
        const chunk = ids.slice(i, i + 250);
        await db
          .update(products)
          .set({ sectorSlug: slug, updatedAt: new Date() })
          .where(inArray(products.id, chunk));
        updated += chunk.length;
      }
    }
    for (let i = 0; i < toClear.length; i += 250) {
      const chunk = toClear.slice(i, i + 250);
      await db
        .update(products)
        .set({ sectorSlug: null, updatedAt: new Date() })
        .where(inArray(products.id, chunk));
      updated += chunk.length;
    }
  }

  console.log(
    JSON.stringify(
      {
        dryRun,
        totalOnlineProductsEvaluated: bestByProduct.size,
        unchanged,
        updated: dryRun ? bestByProduct.size - unchanged : updated,
        clearedToNull: toClear.length,
        assignedBySector: Object.fromEntries(
          [...bySlug.entries()].map(([k, v]) => [k, v.length])
        ),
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

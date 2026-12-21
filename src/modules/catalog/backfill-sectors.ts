import "dotenv/config";

import { and, eq, inArray, sql } from "drizzle-orm";

import { classifyProductSectorAndSubcategory } from "@/modules/catalog/sectors";
import { db } from "@/modules/db";
import { listings, merchants, products, sources } from "@/modules/db/schema";

import { canOverwriteClassification } from "./ai-classifier";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const rows = await db
    .select({
      productId: products.id,
      productName: products.name,
      productBrand: products.brand,
      productCategory: products.category,
      currentSector: products.sectorSlug,
      currentSubcategory: products.subcategorySlug,
      classificationSource: products.classificationSource,
      rawTitle: listings.rawTitle,
      rawData: listings.rawData,
      merchantName: merchants.name,
    })
    .from(products)
    .innerJoin(listings, eq(listings.productId, products.id))
    .innerJoin(merchants, eq(listings.merchantId, merchants.id))
    .innerJoin(sources, eq(listings.sourceId, sources.id))
    .where(
      sql`${listings.origen} = 'real' AND ${sources.sourceType} <> 'sepa_mayoristas_zip' AND ${products.lockedByMaster} = false AND ${products.catalogStatus} NOT IN ('curado', 'ignorado')`
    );

  const bestByProduct = new Map<
    string,
    {
      currentSector: string | null;
      currentSubcategory: string | null;
      currentSource: string | null;
      nextSector: string | null;
      nextSubcategory: string | null;
    }
  >();

  for (const r of rows) {
    if (bestByProduct.has(r.productId)) continue;
    if (!canOverwriteClassification(r.classificationSource, "rule")) {
      continue;
    }

    const rawBrand =
      typeof r.rawData?.brand === "string" ? r.rawData.brand : null;
    const rawCategories = Array.isArray(r.rawData?.categories)
      ? r.rawData.categories.filter((c): c is string => typeof c === "string")
      : [];

    const classified = classifyProductSectorAndSubcategory({
      title: r.rawTitle || r.productName,
      brand: r.productBrand ?? rawBrand,
      category: r.productCategory,
      rawCategories,
      merchantName: r.merchantName,
    });

    bestByProduct.set(r.productId, {
      currentSector: r.currentSector,
      currentSubcategory: r.currentSubcategory,
      currentSource: r.classificationSource,
      nextSector: classified.sector,
      nextSubcategory: classified.subcategory,
    });
  }

  const byPair = new Map<string, { sector: string; sub: string; ids: string[] }>();
  const toClear: string[] = [];
  let unchanged = 0;

  for (const [productId, info] of bestByProduct.entries()) {
    if (
      info.currentSector === info.nextSector &&
      info.currentSubcategory === info.nextSubcategory &&
      info.currentSource === "rule"
    ) {
      unchanged += 1;
      continue;
    }
    if (info.nextSector && info.nextSubcategory) {
      const key = `${info.nextSector}::${info.nextSubcategory}`;
      const bucket = byPair.get(key) ?? {
        sector: info.nextSector,
        sub: info.nextSubcategory,
        ids: [],
      };
      bucket.ids.push(productId);
      byPair.set(key, bucket);
    } else {
      toClear.push(productId);
    }
  }

  let updated = 0;
  const now = new Date();
  if (!dryRun) {
    for (const bucket of byPair.values()) {
      for (let i = 0; i < bucket.ids.length; i += 250) {
        const chunk = bucket.ids.slice(i, i + 250);
        await db
          .update(products)
          .set({
            sectorSlug: bucket.sector,
            subcategorySlug: bucket.sub,
            classificationSource: "rule",
            classifiedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              inArray(products.id, chunk),
              eq(products.lockedByMaster, false),
              sql`${products.catalogStatus} NOT IN ('curado', 'ignorado')`,
              sql`COALESCE(${products.classificationSource}, '') NOT IN ('manual', 'ai')`
            )
          );
        updated += chunk.length;
      }
    }
    for (let i = 0; i < toClear.length; i += 250) {
      const chunk = toClear.slice(i, i + 250);
      await db
        .update(products)
        .set({
          sectorSlug: null,
          subcategorySlug: null,
          classificationSource: "rule",
          classifiedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            inArray(products.id, chunk),
            sql`COALESCE(${products.classificationSource}, '') NOT IN ('manual', 'ai')`
          )
        );
      updated += chunk.length;
    }
  }

  const bySectorCount: Record<string, number> = {};
  for (const b of byPair.values()) {
    bySectorCount[b.sector] = (bySectorCount[b.sector] ?? 0) + b.ids.length;
  }

  console.log(
    JSON.stringify(
      {
        dryRun,
        totalOnlineProductsEvaluated: bestByProduct.size,
        unchanged,
        updated: dryRun ? bestByProduct.size - unchanged : updated,
        clearedToNull: toClear.length,
        assignedBySector: bySectorCount,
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

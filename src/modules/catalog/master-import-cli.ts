import "dotenv/config";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { eq, sql } from "drizzle-orm";

import { closePool, db } from "@/modules/db";
import { listings, productMergeLog, products } from "@/modules/db/schema";

import {
  parseCsvRecords,
  UUID_RE,
  validateMappingImportRow,
  validateProductImportRow,
  type ParsedMappingAction,
  type ParsedProductAction,
} from "./master-csv";

function parseArgValue(prefix: string): string | null {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : null;
}

interface ImportErrorItem {
  readonly file: "products" | "mappings";
  readonly rowNumber: number;
  readonly reason: string;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const dryRun = !apply;
  const strict = process.argv.includes("--strict");
  const productsArg = parseArgValue("--products=");
  const mappingsArg = parseArgValue("--mappings=");

  if (!productsArg && !mappingsArg) {
    throw new Error(
      "Debe indicar --products=<ruta.csv> y/o --mappings=<ruta.csv>. Ejemplo: npm run catalog:import-master -- --dry-run --products=data/master/master_products.csv"
    );
  }

  const errors: ImportErrorItem[] = [];
  const productActions: Array<{
    readonly rowNumber: number;
    readonly parsed: Exclude<ParsedProductAction, { kind: "noop" }>;
  }> = [];
  const mappingActions: Array<{
    readonly rowNumber: number;
    readonly parsed: Exclude<ParsedMappingAction, { kind: "noop" }>;
  }> = [];

  let productRowsScanned = 0;
  let productNoops = 0;
  let mappingRowsScanned = 0;
  let mappingNoops = 0;

  if (productsArg) {
    const content = await readFile(path.resolve(productsArg), "utf8");
    const parsedCsv = parseCsvRecords(content);
    productRowsScanned = parsedCsv.rows.length;
    for (const row of parsedCsv.rows) {
      const res = validateProductImportRow(row.data, row.rowNumber, { strict });
      if (!res.ok) {
        errors.push({
          file: "products",
          rowNumber: res.rowNumber,
          reason: res.reason,
        });
      } else if (res.parsed.kind === "noop") {
        productNoops += 1;
      } else {
        productActions.push({ rowNumber: row.rowNumber, parsed: res.parsed });
      }
    }
  }

  if (mappingsArg) {
    const content = await readFile(path.resolve(mappingsArg), "utf8");
    const parsedCsv = parseCsvRecords(content);
    mappingRowsScanned = parsedCsv.rows.length;
    for (const row of parsedCsv.rows) {
      const res = validateMappingImportRow(row.data, row.rowNumber);
      if (!res.ok) {
        errors.push({
          file: "mappings",
          rowNumber: res.rowNumber,
          reason: res.reason,
        });
      } else if (res.parsed.kind === "noop") {
        mappingNoops += 1;
      } else {
        mappingActions.push({ rowNumber: row.rowNumber, parsed: res.parsed });
      }
    }
  }

  const productCounts = {
    CREATE: 0,
    CURAR: 0,
    UPDATE: 0,
    MERGE_INTO: 0,
    IGNORE: 0,
  };
  const mappingCounts = {
    LOCK: 0,
    REMAP: 0,
    UNLINK: 0,
    IGNORE: 0,
  };

  for (const a of productActions) {
    productCounts[a.parsed.kind] += 1;
  }
  for (const a of mappingActions) {
    mappingCounts[a.parsed.kind] += 1;
  }

  // Cargar mapa de productos existentes (id y master_sku) para validar referencias
  const existingProducts = await db
    .select({
      id: products.id,
      masterSku: products.masterSku,
      name: products.name,
      brand: products.brand,
      attributes: products.attributes,
    })
    .from(products);

  const productById = new Map(existingProducts.map((p) => [p.id, p]));
  const productIdBySku = new Map<string, string>();
  for (const p of existingProducts) {
    if (p.masterSku) {
      productIdBySku.set(p.masterSku.toLowerCase(), p.id);
    }
  }

  // Registrar SKUs que serán creados en esta corrida para permitir referencias desde mappings
  const pendingCreatedSkus = new Set<string>();
  for (const a of productActions) {
    if (a.parsed.kind === "CREATE" && a.parsed.masterSku) {
      pendingCreatedSkus.add(a.parsed.masterSku.toLowerCase());
    }
  }

  const resolveProductRef = (
    id: string | null,
    sku: string | null
  ): string | null => {
    if (id && productById.has(id)) return id;
    if (sku) {
      const found = productIdBySku.get(sku.toLowerCase());
      if (found) return found;
    }
    return null;
  };

  const resolveRefString = (ref: string): string | "PENDING_SKU" | null => {
    if (UUID_RE.test(ref) && productById.has(ref)) return ref;
    const bySku = productIdBySku.get(ref.toLowerCase());
    if (bySku) return bySku;
    if (pendingCreatedSkus.has(ref.toLowerCase())) return "PENDING_SKU";
    return null;
  };

  // Validar existencia de referencias en DB antes de aplicar
  for (const a of productActions) {
    if (a.parsed.kind === "CURAR" || a.parsed.kind === "UPDATE" || a.parsed.kind === "IGNORE") {
      const resolved = resolveProductRef(a.parsed.productId, a.parsed.masterSku);
      if (!resolved) {
        errors.push({
          file: "products",
          rowNumber: a.rowNumber,
          reason: `Producto no encontrado (product_id='${a.parsed.productId ?? ""}', master_sku='${a.parsed.masterSku ?? ""}').`,
        });
      }
    } else if (a.parsed.kind === "MERGE_INTO") {
      const src = resolveProductRef(
        a.parsed.sourceProductId,
        a.parsed.sourceMasterSku
      );
      const dst = resolveRefString(a.parsed.targetRef);
      if (!src) {
        errors.push({
          file: "products",
          rowNumber: a.rowNumber,
          reason: `Producto origen para MERGE_INTO no encontrado.`,
        });
      }
      if (!dst) {
        errors.push({
          file: "products",
          rowNumber: a.rowNumber,
          reason: `Producto destino para MERGE_INTO no encontrado ('${a.parsed.targetRef}').`,
        });
      }
      if (src && dst && dst !== "PENDING_SKU" && src === dst) {
        errors.push({
          file: "products",
          rowNumber: a.rowNumber,
          reason: `MERGE_INTO origen y destino resuelven al mismo producto ('${src}').`,
        });
      }
    }
  }

  for (const a of mappingActions) {
    if (a.parsed.kind === "REMAP" || (a.parsed.kind === "LOCK" && a.parsed.targetRef)) {
      const ref = a.parsed.targetRef!;
      const dst = resolveRefString(ref);
      if (!dst) {
        errors.push({
          file: "mappings",
          rowNumber: a.rowNumber,
          reason: `Producto destino no encontrado para ${a.parsed.kind}: '${ref}'.`,
        });
      }
    }
  }

  let writesApplied = 0;

  if (!dryRun) {
    if (errors.length > 0 && strict) {
      throw new Error(
        `Abortado en modo --strict por ${errors.length} error(es) de validación.`
      );
    }
    if (errors.length > 0) {
      throw new Error(
        `No se aplicó ningún cambio porque existen ${errors.length} error(es) de validación. Corregí el CSV y reintentá.`
      );
    }

    const now = new Date();
    await db.transaction(async (tx) => {
      // 1. Procesar CREATE primero para habilitar sus master_sku
      for (const a of productActions) {
        if (a.parsed.kind !== "CREATE") continue;
        const p = a.parsed;
        const [inserted] = await tx
          .insert(products)
          .values({
            masterSku: p.masterSku,
            name: p.name,
            brand: p.brand,
            sectorSlug: p.sectorSlug,
            subcategorySlug: p.subcategorySlug,
            presentationUnit: p.presentationUnit,
            quantity: p.quantity,
            imageUrl: p.imageUrl,
            attributes: p.gtin ? { gtin: p.gtin } : {},
            catalogStatus: "curado",
            lockedByMaster: true,
            classificationSource: "manual",
            classifiedAt: now,
            curatedAt: now,
            updatedAt: now,
          })
          .returning({ id: products.id, masterSku: products.masterSku });

        productById.set(inserted.id, {
          id: inserted.id,
          masterSku: inserted.masterSku,
          name: p.name,
          brand: p.brand,
          attributes: p.gtin ? { gtin: p.gtin } : {},
        });
        if (inserted.masterSku) {
          productIdBySku.set(inserted.masterSku.toLowerCase(), inserted.id);
        }
        writesApplied += 1;
      }

      // 2. Procesar CURAR, UPDATE, IGNORE, MERGE_INTO
      for (const a of productActions) {
        if (a.parsed.kind === "CREATE") continue;

        if (a.parsed.kind === "CURAR" || a.parsed.kind === "UPDATE") {
          const p = a.parsed;
          const targetId = resolveProductRef(p.productId, p.masterSku)!;
          const existing = productById.get(targetId)!;
          const nextAttrs: Record<string, unknown> = {
            ...(existing.attributes ?? {}),
          };
          if (p.gtin) nextAttrs.gtin = p.gtin;

          const patch: Record<string, unknown> = {
            lockedByMaster: true,
            classificationSource: "manual",
            classifiedAt: now,
            curatedAt: now,
            updatedAt: now,
            attributes: nextAttrs,
          };
          if (p.kind === "CURAR") {
            patch.catalogStatus = "curado";
          } else if (p.catalogStatus) {
            patch.catalogStatus = p.catalogStatus;
          }
          if (p.masterSku) patch.masterSku = p.masterSku;
          if (p.name) patch.name = p.name;
          if (p.brand !== null) patch.brand = p.brand;
          if (p.sectorSlug) patch.sectorSlug = p.sectorSlug;
          if (p.subcategorySlug) patch.subcategorySlug = p.subcategorySlug;
          if (p.presentationUnit !== null) {
            patch.presentationUnit = p.presentationUnit;
          }
          if (p.quantity !== null) patch.quantity = p.quantity;
          if (p.imageUrl !== null) patch.imageUrl = p.imageUrl;

          await tx
            .update(products)
            .set(patch)
            .where(eq(products.id, targetId));

          if (p.masterSku) {
            productIdBySku.set(p.masterSku.toLowerCase(), targetId);
          }
          writesApplied += 1;
        } else if (a.parsed.kind === "IGNORE") {
          const targetId = resolveProductRef(
            a.parsed.productId,
            a.parsed.masterSku
          )!;
          await tx
            .update(products)
            .set({
              catalogStatus: "ignorado",
              lockedByMaster: true,
              updatedAt: now,
            })
            .where(eq(products.id, targetId));
          writesApplied += 1;
        } else if (a.parsed.kind === "MERGE_INTO") {
          const srcId = resolveProductRef(
            a.parsed.sourceProductId,
            a.parsed.sourceMasterSku
          )!;
          const resolvedDst = resolveRefString(a.parsed.targetRef);
          const dstId =
            resolvedDst && resolvedDst !== "PENDING_SKU"
              ? resolvedDst
              : productIdBySku.get(a.parsed.targetRef.toLowerCase())!;
          const srcInfo = productById.get(srcId);
          const dstInfo = productById.get(dstId);

          await tx.insert(productMergeLog).values({
            mergedProductId: srcId,
            canonicalProductId: dstId,
            reason: a.parsed.notes ?? "Fusión manual vía Catálogo Maestro CSV",
            method: "master_csv",
            snapshotJsonb: {
              sourceName: srcInfo?.name ?? null,
              sourceBrand: srcInfo?.brand ?? null,
              targetName: dstInfo?.name ?? null,
              targetBrand: dstInfo?.brand ?? null,
            },
          });

          await tx
            .update(listings)
            .set({
              productId: dstId,
              mappingStatus: "curado",
              mappingLocked: true,
              updatedAt: now,
            })
            .where(eq(listings.productId, srcId));

          await tx
            .update(products)
            .set({
              catalogStatus: "ignorado",
              lockedByMaster: true,
              updatedAt: now,
            })
            .where(eq(products.id, srcId));

          writesApplied += 1;
        }
      }

      // 3. Procesar mappings (LOCK, REMAP, UNLINK, IGNORE)
      for (const a of mappingActions) {
        const m = a.parsed;
        if (m.kind === "LOCK") {
          const dstId = m.targetRef
            ? (resolveRefString(m.targetRef) as string)
            : null;
          const setPatch: Record<string, unknown> = {
            mappingStatus: "curado",
            mappingLocked: true,
            updatedAt: now,
          };
          if (dstId && dstId !== "PENDING_SKU") {
            setPatch.productId = dstId;
          }
          await tx
            .update(listings)
            .set(setPatch)
            .where(eq(listings.id, m.listingId));
          writesApplied += 1;
        } else if (m.kind === "REMAP") {
          const dstId =
            (UUID_RE.test(m.targetRef) && productById.has(m.targetRef)
              ? m.targetRef
              : productIdBySku.get(m.targetRef.toLowerCase()))!;
          await tx
            .update(listings)
            .set({
              productId: dstId,
              mappingStatus: "curado",
              mappingLocked: true,
              updatedAt: now,
            })
            .where(eq(listings.id, m.listingId));
          writesApplied += 1;
        } else if (m.kind === "UNLINK") {
          await tx
            .update(listings)
            .set({
              productId: sql`NULL`,
              mappingStatus: "pendiente",
              mappingLocked: false,
              updatedAt: now,
            })
            .where(eq(listings.id, m.listingId));
          writesApplied += 1;
        } else if (m.kind === "IGNORE") {
          await tx
            .update(listings)
            .set({
              mappingStatus: "ignorado",
              mappingLocked: true,
              updatedAt: now,
            })
            .where(eq(listings.id, m.listingId));
          writesApplied += 1;
        }
      }
    });
  }

  console.log(
    JSON.stringify(
      {
        action: "catalog:import-master",
        mode: dryRun ? "dry-run" : "apply",
        strict,
        products: {
          rowsScanned: productRowsScanned,
          noops: productNoops,
          actionsPlanned: productActions.length,
          byAction: productCounts,
        },
        mappings: {
          rowsScanned: mappingRowsScanned,
          noops: mappingNoops,
          actionsPlanned: mappingActions.length,
          byAction: mappingCounts,
        },
        errorsCount: errors.length,
        errors: errors.slice(0, 50),
        writesApplied,
      },
      null,
      2
    )
  );

  if (errors.length > 0 && dryRun) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("[catalog:import-master] Error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

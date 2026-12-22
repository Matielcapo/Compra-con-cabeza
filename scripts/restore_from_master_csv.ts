import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";

import {
  closePool,
  connectors,
  db,
  listings,
  merchants,
  products,
  sources,
} from "@/modules/db";
import { computeProductEquivalenceGroupKey } from "@/modules/optimizer/nearby-alternatives";

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function readCsvRecords(filePath: string): Array<Record<string, string>> {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const out: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i += 1) {
    const vals = parseCsvLine(lines[i]);
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      rec[headers[c]] = (vals[c] ?? "").trim();
    }
    out.push(rec);
  }
  return out;
}

function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function extractOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/**
 * Restaura en forma idempotente `master_products.csv`, `master_mappings.csv` y `pending_inbox.csv`
 * en una base PostgreSQL nueva (preservando UUIDs, catalog_status, locks, precios, stock y group_key).
 *
 * Uso:
 *   npx tsx scripts/restore_from_master_csv.ts --dry-run
 *   npx tsx scripts/restore_from_master_csv.ts --apply
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const baseDir = path.resolve(process.cwd(), "data/master");
  const productsFile = path.join(baseDir, "master_products.csv");
  const mappingsFile = path.join(baseDir, "master_mappings.csv");
  const pendingFile = path.join(baseDir, "pending_inbox.csv");

  const productRows = readCsvRecords(productsFile);
  const mappingRows = readCsvRecords(mappingsFile);
  const pendingRows = fs.existsSync(pendingFile) ? readCsvRecords(pendingFile) : [];

  const merchantOrigins = new Map<string, string | null>();
  for (const r of [...mappingRows, ...pendingRows]) {
    const mName = r.merchant_name;
    if (!mName) continue;
    if (!merchantOrigins.has(mName)) {
      merchantOrigins.set(mName, extractOrigin(r.source_url));
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        productsCsv: productRows.length,
        mappingsCsv: mappingRows.length,
        pendingCsv: pendingRows.length,
        uniqueMerchants: merchantOrigins.size,
      },
      null,
      2
    )
  );

  if (!apply) return;

  // 1. Connector + Source genérico de restauración
  const [connRow] = await db
    .insert(connectors)
    .values({
      key: "master-csv-restore",
      name: "Master CSV Restore",
      version: "1.0.0",
      protocol: "csv",
      isActive: true,
    })
    .onConflictDoNothing()
    .returning({ id: connectors.id });

  let connectorId = connRow?.id;
  if (!connectorId) {
    const existingConn = await db
      .select({ id: connectors.id })
      .from(connectors)
      .where(sql`${connectors.key} = 'master-csv-restore'`)
      .limit(1);
    connectorId = existingConn[0].id;
  }

  let sourceId: string;
  const existingSrc = await db
    .select({ id: sources.id })
    .from(sources)
    .where(sql`${sources.name} = 'master-csv-restore'`)
    .limit(1);
  if (existingSrc[0]) {
    sourceId = existingSrc[0].id;
  } else {
    const [srcRow] = await db
      .insert(sources)
      .values({
        connectorId: connectorId!,
        name: "master-csv-restore",
        sourceType: "feed_estructurado",
        status: "activo",
      })
      .returning({ id: sources.id });
    sourceId = srcRow.id;
  }

  // 2. Upsert merchants
  const merchantIdByName = new Map<string, string>();
  for (const [name, origin] of merchantOrigins.entries()) {
    const extRef = slugify(name);
    const existing = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(sql`LOWER(${merchants.name}) = LOWER(${name})`)
      .limit(1);

    if (existing[0]) {
      merchantIdByName.set(name, existing[0].id);
    } else {
      const [inserted] = await db
        .insert(merchants)
        .values({
          sourceId,
          externalRef: extRef,
          name,
          websiteUrl: origin,
          isActive: true,
        })
        .returning({ id: merchants.id });
      merchantIdByName.set(name, inserted.id);
    }
  }

  // 3. Upsert products en bloques de 500
  const PROD_CHUNK = 500;
  for (let i = 0; i < productRows.length; i += PROD_CHUNK) {
    const chunk = productRows.slice(i, i + PROD_CHUNK);
    await db
      .insert(products)
      .values(
        chunk.map((r) => {
          const qty = r.quantity && Number(r.quantity) > 0 ? r.quantity : null;
          const status =
            r.catalog_status === "curado" || r.catalog_status === "ignorado"
              ? r.catalog_status
              : "borrador";
          const groupKey = computeProductEquivalenceGroupKey({
            title: r.name,
            brand: r.brand || null,
            sectorSlug: r.sector_slug || null,
            subcategorySlug: r.subcategory_slug || null,
            presentationUnit: r.presentation_unit || null,
            quantity: qty,
          });
          return {
            id: r.product_id,
            name: r.name,
            brand: r.brand || null,
            sectorSlug: r.sector_slug || null,
            subcategorySlug: r.subcategory_slug || null,
            groupKey,
            masterSku: r.master_sku || null,
            catalogStatus: status,
            lockedByMaster: r.locked_by_master === "true",
            presentationUnit: r.presentation_unit || null,
            quantity: qty,
            imageUrl: r.image_url || null,
            attributes: r.gtin ? { gtin: r.gtin } : {},
          };
        })
      )
      .onConflictDoNothing();
  }

  // 4. Upsert listings (mappings + pending_inbox) en bloques de 500
  const allListingRows = [...mappingRows, ...pendingRows];
  const LIST_CHUNK = 500;
  for (let i = 0; i < allListingRows.length; i += LIST_CHUNK) {
    const chunk = allListingRows.slice(i, i + LIST_CHUNK);
    const values = chunk
      .map((r) => {
        const merchantId = merchantIdByName.get(r.merchant_name);
        if (!merchantId) return null;
        const unitPrice = Number(r.unit_price) > 0 ? r.unit_price : "0.01";
        const avail =
          r.availability_status === "disponible" ||
          r.availability_status === "no_disponible"
            ? r.availability_status
            : "desconocido";
        const mapStatus =
          r.mapping_status === "aprobado" ||
          r.mapping_status === "ignorado" ||
          r.mapping_status === "pendiente"
            ? r.mapping_status
            : "auto";
        return {
          id: r.listing_id,
          sourceId: sourceId!,
          merchantId,
          productId: r.current_product_id || null,
          externalId: r.external_id || null,
          rawTitle: r.raw_title,
          sourceUrl: r.source_url || null,
          unitPrice,
          currency: "ARS",
          origen: "real" as const,
          verificacion: "verificado" as const,
          availabilityStatus: avail as "disponible" | "no_disponible" | "desconocido",
          mappingStatus: mapStatus,
          mappingLocked: r.mapping_locked === "true",
          observedAt: new Date(),
          isActive: true,
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    if (values.length > 0) {
      await db.insert(listings).values(values).onConflictDoNothing();
    }
  }

  console.log(
    `Restored ${productRows.length} products and ${allListingRows.length} listings across ${merchantIdByName.size} merchants.`
  );
}

main()
  .catch((err) => {
    console.error("restore_from_master_csv failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

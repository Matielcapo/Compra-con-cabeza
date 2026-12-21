import "dotenv/config";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { closePool, queryRaw } from "@/modules/db";

import {
  computeProductPriority,
  MASTER_MAPPINGS_HEADERS,
  MASTER_PRODUCTS_HEADERS,
  PENDING_INBOX_HEADERS,
  serializeCsv,
  type MasterPriority,
} from "./master-csv";
import { isValidSectorSlug } from "./sectors";

function parseArgValue(prefix: string): string | null {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : null;
}

function normalizePriorityFilter(raw: string | null): MasterPriority | null {
  if (!raw) return null;
  const u = raw.trim().toUpperCase();
  if (u === "P1" || u === "P1_MULTI_TIENDA") return "P1_MULTI_TIENDA";
  if (u === "P2" || u === "P2_FRESCOS") return "P2_FRESCOS";
  if (u === "P3" || u === "P3_RESTO") return "P3_RESTO";
  throw new Error(
    `Filtro --priority inválido: '${raw}'. Valores aceptados: P1, P2, P3.`
  );
}

const PRIORITY_RANK: Record<MasterPriority, number> = {
  P1_MULTI_TIENDA: 1,
  P2_FRESCOS: 2,
  P3_RESTO: 3,
};

async function main(): Promise<void> {
  const sectorFilter = parseArgValue("--sector=");
  if (sectorFilter && !isValidSectorSlug(sectorFilter)) {
    throw new Error(`Filtro --sector inválido: '${sectorFilter}'.`);
  }
  const priorityFilter = normalizePriorityFilter(parseArgValue("--priority="));
  const outDir = path.resolve(parseArgValue("--out-dir=") ?? "data/master");

  await mkdir(outDir, { recursive: true });

  // 1. Exportar productos únicos con al menos 1 listing online disponible
  const productQuery = await queryRaw<{
    product_id: string;
    master_sku: string | null;
    catalog_status: string;
    locked_by_master: boolean;
    name: string;
    brand: string | null;
    sector_slug: string | null;
    subcategory_slug: string | null;
    presentation_unit: string | null;
    quantity: string | null;
    gtin: string | null;
    image_url: string | null;
    stores_count: string;
    min_price: string;
    max_price: string;
    sample_stores: string;
  }>(
    `
    SELECT
      p.id AS product_id,
      p.master_sku,
      p.catalog_status,
      p.locked_by_master,
      p.name,
      p.brand,
      p.sector_slug,
      p.subcategory_slug,
      p.presentation_unit,
      p.quantity::text AS quantity,
      p.attributes->>'gtin' AS gtin,
      p.image_url,
      COUNT(DISTINCT l.merchant_id)::text AS stores_count,
      MIN(l.unit_price)::text AS min_price,
      MAX(l.unit_price)::text AS max_price,
      STRING_AGG(DISTINCT m.name, ' | ' ORDER BY m.name) AS sample_stores
    FROM products p
    JOIN listings l ON l.product_id = p.id
    JOIN merchants m ON m.id = l.merchant_id
    JOIN sources s ON s.id = l.source_id
    WHERE l.origen = 'real'
      AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND l.source_url ~ '^https?://[^/]+/.+'
      AND m.is_active = true
      AND s.status = 'activo'
      AND s.source_type <> 'sepa_mayoristas_zip'
      ${sectorFilter ? `AND p.sector_slug = $1` : ""}
    GROUP BY
      p.id, p.master_sku, p.catalog_status, p.locked_by_master,
      p.name, p.brand, p.sector_slug, p.subcategory_slug,
      p.presentation_unit, p.quantity, p.attributes, p.image_url
    `,
    sectorFilter ? [sectorFilter] : []
  );

  const productRowsWithPriority = productQuery.rows
    .map((r) => {
      const storesCount = Number(r.stores_count);
      const priority = computeProductPriority(storesCount, r.sector_slug);
      return {
        priority,
        product_id: r.product_id,
        master_sku: r.master_sku ?? "",
        catalog_status: r.catalog_status,
        locked_by_master: r.locked_by_master ? "true" : "false",
        name: r.name,
        brand: r.brand ?? "",
        sector_slug: r.sector_slug ?? "",
        subcategory_slug: r.subcategory_slug ?? "",
        presentation_unit: r.presentation_unit ?? "",
        quantity: r.quantity ?? "",
        gtin: r.gtin ?? "",
        image_url: r.image_url ?? "",
        stores_count: storesCount,
        min_price: r.min_price,
        max_price: r.max_price,
        sample_stores: r.sample_stores ?? "",
        action: "",
        notes: "",
      };
    })
    .filter((r) => !priorityFilter || r.priority === priorityFilter)
    .sort((a, b) => {
      const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (pDiff !== 0) return pDiff;
      if (b.stores_count !== a.stores_count) {
        return b.stores_count - a.stores_count;
      }
      return a.name.localeCompare(b.name, "es-AR");
    });

  const byPriority: Record<MasterPriority, number> = {
    P1_MULTI_TIENDA: 0,
    P2_FRESCOS: 0,
    P3_RESTO: 0,
  };
  for (const r of productRowsWithPriority) {
    byPriority[r.priority] += 1;
  }

  // 2. Exportar todos los listings online disponibles (incluyendo product_id IS NULL)
  const mappingsQuery = await queryRaw<{
    listing_id: string;
    merchant_name: string;
    external_id: string | null;
    raw_title: string;
    unit_price: string;
    availability_status: string;
    source_url: string | null;
    current_product_id: string | null;
    current_master_sku: string | null;
    mapping_status: string;
    mapping_locked: boolean;
    sector_slug: string | null;
  }>(
    `
    SELECT
      l.id AS listing_id,
      m.name AS merchant_name,
      l.external_id,
      l.raw_title,
      l.unit_price::text AS unit_price,
      l.availability_status::text AS availability_status,
      l.source_url,
      l.product_id AS current_product_id,
      p.master_sku AS current_master_sku,
      l.mapping_status,
      l.mapping_locked,
      p.sector_slug
    FROM listings l
    JOIN merchants m ON m.id = l.merchant_id
    JOIN sources s ON s.id = l.source_id
    LEFT JOIN products p ON p.id = l.product_id
    WHERE l.origen = 'real'
      AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND l.source_url ~ '^https?://[^/]+/.+'
      AND m.is_active = true
      AND s.status = 'activo'
      AND s.source_type <> 'sepa_mayoristas_zip'
      ${sectorFilter ? `AND (p.sector_slug = $1 OR l.product_id IS NULL)` : ""}
    ORDER BY m.name ASC, l.raw_title ASC
    `,
    sectorFilter ? [sectorFilter] : []
  );

  const mappingRows = mappingsQuery.rows.map((r) => ({
    listing_id: r.listing_id,
    merchant_name: r.merchant_name,
    external_id: r.external_id ?? "",
    raw_title: r.raw_title,
    unit_price: r.unit_price,
    availability_status: r.availability_status,
    source_url: r.source_url ?? "",
    current_product_id: r.current_product_id ?? "",
    current_master_sku: r.current_master_sku ?? "",
    mapping_status: r.mapping_status,
    mapping_locked: r.mapping_locked ? "true" : "false",
    target_product_id_or_sku: "",
    action: "",
    notes: "",
  }));

  const pendingRows = mappingRows.filter(
    (r) => r.current_product_id === "" || r.mapping_status === "pendiente"
  );

  const productsPath = path.join(outDir, "master_products.csv");
  const mappingsPath = path.join(outDir, "master_mappings.csv");
  const pendingPath = path.join(outDir, "pending_inbox.csv");

  await writeFile(
    productsPath,
    serializeCsv(MASTER_PRODUCTS_HEADERS, productRowsWithPriority, { bom: true }),
    "utf8"
  );
  await writeFile(
    mappingsPath,
    serializeCsv(MASTER_MAPPINGS_HEADERS, mappingRows, { bom: true }),
    "utf8"
  );
  await writeFile(
    pendingPath,
    serializeCsv(PENDING_INBOX_HEADERS, pendingRows, { bom: true }),
    "utf8"
  );

  console.log(
    JSON.stringify(
      {
        action: "catalog:export-master",
        filters: {
          sector: sectorFilter,
          priority: priorityFilter,
        },
        productsTotal: productRowsWithPriority.length,
        byPriority,
        mappingsTotal: mappingRows.length,
        pendingInboxTotal: pendingRows.length,
        outputFiles: {
          products: productsPath,
          mappings: mappingsPath,
          pendingInbox: pendingPath,
        },
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error("[catalog:export-master] Error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

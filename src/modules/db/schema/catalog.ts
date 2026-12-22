import { type SQL, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { tsvector } from "./custom-types";
import { productRelationTypeEnum } from "./enums";

/**
 * Producto normalizado base del catálogo.
 * Incluye columna `tsvector` generada en español + índice `GIN` para PostgreSQL FTS.
 */
export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    category: text("category"),
    sectorSlug: text("sector_slug"),
    subcategorySlug: text("subcategory_slug"),
    groupKey: text("group_key"),
    classificationSource: text("classification_source"),
    classifiedAt: timestamp("classified_at", { withTimezone: true }),
    masterSku: text("master_sku"),
    catalogStatus: text("catalog_status").notNull().default("borrador"),
    lockedByMaster: boolean("locked_by_master").notNull().default(false),
    curatedAt: timestamp("curated_at", { withTimezone: true }),
    imageUrl: text("image_url"),
    productType: text("product_type"),
    brand: text("brand"),
    presentationUnit: text("presentation_unit"),
    quantity: numeric("quantity", { precision: 12, scale: 4 }),
    attributes: jsonb("attributes")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    searchVector: tsvector("search_vector")
      .generatedAlwaysAs(
        (): SQL =>
          sql`to_tsvector('spanish', coalesce(name, '') || ' ' || coalesce(brand, '') || ' ' || coalesce(category, '') || ' ' || coalesce(product_type, '') || ' ' || coalesce(presentation_unit, ''))`
      )
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_products_category").on(table.category),
    index("idx_products_sector_slug")
      .on(table.sectorSlug)
      .where(sql`${table.sectorSlug} IS NOT NULL`),
    index("idx_products_sector_subcategory")
      .on(table.sectorSlug, table.subcategorySlug)
      .where(sql`${table.sectorSlug} IS NOT NULL`),
    index("idx_products_subcat_group_key")
      .on(table.subcategorySlug, table.groupKey)
      .where(sql`${table.groupKey} IS NOT NULL`),
    index("idx_products_brand").on(table.brand),
    index("idx_products_product_type").on(table.productType),
    index("idx_products_search_vector_gin").using("gin", table.searchVector),
    uniqueIndex("uq_products_master_sku")
      .on(table.masterSku)
      .where(sql`${table.masterSku} IS NOT NULL`),
    index("idx_products_catalog_status").on(table.catalogStatus),
    check(
      "chk_products_quantity_positive",
      sql`${table.quantity} IS NULL OR ${table.quantity} > 0`
    ),
    check(
      "chk_products_catalog_status",
      sql`${table.catalogStatus} IN ('borrador', 'curado', 'ignorado')`
    ),
  ]
);

/**
 * Vínculos explícitos entre productos para futuras sustituciones
 * (`equivalente` o `alternativa`), sin lógica de sustitución en Fase 1.
 */
export const productRelations = pgTable(
  "product_relations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    relatedProductId: uuid("related_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    relationType: productRelationTypeEnum("relation_type").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_product_relations_pair_type").on(
      table.productId,
      table.relatedProductId,
      table.relationType
    ),
    index("idx_product_relations_related_product_id").on(
      table.relatedProductId
    ),
    check(
      "chk_product_relations_not_self",
      sql`${table.productId} <> ${table.relatedProductId}`
    ),
  ]
);

/**
 * Auditoría reversible de fusiones de productos duplicados (`0004_images_and_dedup.sql`).
 */
export const productMergeLog = pgTable(
  "product_merge_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mergedProductId: uuid("merged_product_id").notNull(),
    canonicalProductId: uuid("canonical_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    method: text("method").notNull(),
    snapshotJsonb: jsonb("snapshot_jsonb")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_product_merge_log_canonical").on(table.canonicalProductId),
    index("idx_product_merge_log_merged").on(table.mergedProductId),
  ]
);

import { type SQL, sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { products } from "./catalog";
import { tsvector } from "./custom-types";
import {
  availabilityStatusEnum,
  dataOriginEnum,
  deliveryModalityEnum,
  shippingCostTypeEnum,
  verificationStatusEnum,
} from "./enums";
import { merchantBranches, merchants, sources } from "./registry";

/**
 * Publicaciones / ofertas vinculadas a comercio, fuente y opcionalmente producto normalizado.
 * Almacena `origen` (`real` | `prueba`) y `verificacion` (`verificado` | `no_verificado` | `desactualizado`)
 * como campos obligatorios y estrictamente separados.
 */
export const listings = pgTable(
  "listings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    merchantBranchId: uuid("merchant_branch_id").references(
      () => merchantBranches.id,
      { onDelete: "set null" }
    ),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "restrict" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    mappingStatus: text("mapping_status").notNull().default("auto"),
    mappingLocked: boolean("mapping_locked").notNull().default(false),
    externalId: text("external_id"),
    rawTitle: text("raw_title").notNull(),
    rawDescription: text("raw_description"),
    rawData: jsonb("raw_data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    sourceUrl: text("source_url"),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("ARS"),
    origen: dataOriginEnum("origen").notNull(),
    verificacion: verificationStatusEnum("verificacion").notNull(),
    availabilityStatus: availabilityStatusEnum("availability_status")
      .notNull()
      .default("desconocido"),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    isActive: boolean("is_active").notNull().default(true),
    searchVector: tsvector("search_vector")
      .generatedAlwaysAs(
        (): SQL =>
          sql`to_tsvector('spanish', coalesce(raw_title, '') || ' ' || coalesce(raw_description, ''))`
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
    index("idx_listings_merchant_id").on(table.merchantId),
    index("idx_listings_merchant_branch_id").on(table.merchantBranchId),
    index("idx_listings_source_id").on(table.sourceId),
    index("idx_listings_product_id").on(table.productId),
    index("idx_listings_origen_verificacion").on(
      table.origen,
      table.verificacion
    ),
    index("idx_listings_availability_status").on(table.availabilityStatus),
    index("idx_listings_observed_at").on(table.observedAt),
    index("idx_listings_search_vector_gin").using("gin", table.searchVector),
    index("idx_listings_mapping_pending")
      .on(table.mappingStatus)
      .where(sql`${table.mappingStatus} = 'pendiente'`),
    check("chk_listings_unit_price_non_negative", sql`${table.unitPrice} >= 0`),
    check(
      "chk_listings_mapping_status",
      sql`${table.mappingStatus} IN ('auto', 'curado', 'pendiente', 'ignorado')`
    ),
  ]
);

/**
 * Escalas mayoristas por volumen vinculadas a una publicación/oferta.
 */
export const volumePriceTiers = pgTable(
  "volume_price_tiers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    minQuantity: integer("min_quantity").notNull(),
    maxQuantity: integer("max_quantity"),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_volume_price_tiers_listing_min_qty").on(
      table.listingId,
      table.minQuantity
    ),
    check(
      "chk_volume_price_tiers_min_qty_positive",
      sql`${table.minQuantity} >= 1`
    ),
    check(
      "chk_volume_price_tiers_max_gte_min",
      sql`${table.maxQuantity} IS NULL OR ${table.maxQuantity} >= ${table.minQuantity}`
    ),
    check(
      "chk_volume_price_tiers_unit_price_non_negative",
      sql`${table.unitPrice} >= 0`
    ),
  ]
);

/**
 * Serie temporal propia de precios históricos.
 * Preserva `source_id`, `origen`, `verificacion`, `price` y `recorded_at`.
 */
export const priceHistory = pgTable(
  "price_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "restrict" }),
    price: numeric("price", { precision: 14, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("ARS"),
    origen: dataOriginEnum("origen").notNull(),
    verificacion: verificationStatusEnum("verificacion").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_price_history_listing_recorded_at").on(
      table.listingId,
      table.recordedAt
    ),
    index("idx_price_history_product_recorded_at").on(
      table.productId,
      table.recordedAt
    ),
    index("idx_price_history_source_id").on(table.sourceId),
    index("idx_price_history_origen_verificacion").on(
      table.origen,
      table.verificacion
    ),
    check("chk_price_history_price_non_negative", sql`${table.price} >= 0`),
  ]
);

/**
 * Opciones de entrega por comercio y/o publicación.
 * Reglas de integridad validadas por la base de datos:
 * - Si `cost_type = 'no_informado'`, `cost` es obligatoriamente NULL.
 * - Si `cost_type = 'estimacion_fundamentada'`, `estimation_method` es obligatorio.
 * - Si `cost_type = 'tarifa_publicada'`, `cost` es obligatorio y >= 0.
 * - Si `cost_type = 'envio_gratis_confirmado'`, `cost` debe ser NULL o 0.
 */
export const shippingOptions = pgTable(
  "shipping_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    listingId: uuid("listing_id").references(() => listings.id, {
      onDelete: "cascade",
    }),
    merchantBranchId: uuid("merchant_branch_id").references(
      () => merchantBranches.id,
      { onDelete: "set null" }
    ),
    modality: deliveryModalityEnum("modality").notNull(),
    costType: shippingCostTypeEnum("cost_type").notNull(),
    cost: numeric("cost", { precision: 14, scale: 2 }),
    currency: text("currency").notNull().default("ARS"),
    estimationMethod: text("estimation_method"),
    minOrderAmount: numeric("min_order_amount", { precision: 14, scale: 2 }),
    notes: text("notes"),
    rawData: jsonb("raw_data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_shipping_options_merchant_id").on(table.merchantId),
    index("idx_shipping_options_listing_id").on(table.listingId),
    index("idx_shipping_options_modality_cost_type").on(
      table.modality,
      table.costType
    ),
    check(
      "chk_shipping_options_cost_non_negative",
      sql`${table.cost} IS NULL OR ${table.cost} >= 0`
    ),
    check(
      "chk_shipping_options_cost_null_when_uninformed",
      sql`${table.costType} <> 'no_informado' OR ${table.cost} IS NULL`
    ),
    check(
      "chk_shipping_options_cost_required_when_published",
      sql`${table.costType} <> 'tarifa_publicada' OR ${table.cost} IS NOT NULL`
    ),
    check(
      "chk_shipping_options_free_shipping_zero_or_null",
      sql`${table.costType} <> 'envio_gratis_confirmado' OR (${table.cost} IS NULL OR ${table.cost} = 0)`
    ),
    check(
      "chk_shipping_options_estimation_method_required",
      sql`${table.costType} <> 'estimacion_fundamentada' OR (${table.estimationMethod} IS NOT NULL AND length(btrim(${table.estimationMethod})) > 0)`
    ),
    check(
      "chk_shipping_options_min_order_non_negative",
      sql`${table.minOrderAmount} IS NULL OR ${table.minOrderAmount} >= 0`
    ),
  ]
);

/**
 * Snapshots diarios reproducibles del índice propio de inflación de góndola a 30 días.
 * No es IPC oficial; excluye envíos y promociones bancarias.
 */
export const inflationSnapshots30d = pgTable(
  "inflation_snapshots_30d",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    snapshotDate: date("snapshot_date").notNull(),
    status: text("status").notNull(),
    windowDays: integer("window_days").notNull().default(30),
    toleranceHours: integer("tolerance_hours").notNull().default(48),
    sampleDays: integer("sample_days").notNull().default(0),
    historyMinAt: timestamp("history_min_at", { withTimezone: true }),
    historyMaxAt: timestamp("history_max_at", { withTimezone: true }),
    merchantsCount: integer("merchants_count").notNull().default(0),
    productsMatched: integer("products_matched").notNull().default(0),
    productsEligible: integer("products_eligible").notNull().default(0),
    coveragePct: numeric("coverage_pct", { precision: 6, scale: 2 })
      .notNull()
      .default("0"),
    medianVariationPct: numeric("median_variation_pct", {
      precision: 8,
      scale: 2,
    }),
    weightedVariationPct: numeric("weighted_variation_pct", {
      precision: 8,
      scale: 2,
    }),
    outliersExcluded: integer("outliers_excluded").notNull().default(0),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_inflation_snapshots_30d_snapshot_date").on(
      table.snapshotDate
    ),
    index("idx_inflation_snapshots_30d_status_date").on(
      table.status,
      table.snapshotDate
    ),
    check(
      "chk_inflation_snapshots_30d_status",
      sql`${table.status} IN ('ok', 'insufficient_history')`
    ),
    check(
      "chk_inflation_snapshots_30d_window_positive",
      sql`${table.windowDays} >= 1`
    ),
    check(
      "chk_inflation_snapshots_30d_tolerance_non_negative",
      sql`${table.toleranceHours} >= 0`
    ),
    check(
      "chk_inflation_snapshots_30d_coverage_range",
      sql`${table.coveragePct} >= 0 AND ${table.coveragePct} <= 100`
    ),
  ]
);

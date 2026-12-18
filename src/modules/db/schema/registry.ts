import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  geometry,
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

import { classificationStatusEnum, sourceStatusEnum } from "./enums";

/**
 * Registro dinámico de adaptadores/conectores soportados por la plataforma.
 * Permite incorporar nuevos protocolos sin modificar el núcleo.
 */
export const connectors = pgTable(
  "connectors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    version: text("version").notNull(),
    protocol: text("protocol").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    metadata: jsonb("metadata")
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
    uniqueIndex("uq_connectors_key").on(table.key),
    index("idx_connectors_protocol").on(table.protocol),
    index("idx_connectors_is_active").on(table.isActive),
  ]
);

/**
 * Fuentes concretas vinculadas dinámicamente a un conector registrado.
 */
export const sources = pgTable(
  "sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    connectorId: uuid("connector_id")
      .notNull()
      .references(() => connectors.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    sourceType: text("source_type").notNull(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: sourceStatusEnum("status").notNull().default("activo"),
    metadata: jsonb("metadata")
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
    index("idx_sources_connector_id").on(table.connectorId),
    index("idx_sources_status").on(table.status),
    index("idx_sources_source_type").on(table.sourceType),
  ]
);

/**
 * Comercios registrados dinámicamente (sin listas cerradas ni hardcodeadas).
 * Preserva `raw_data` original intacto y permite clasificación progresiva
 * y correcciones manuales posteriores sin sobrescribir el dato de origen.
 */
export const merchants = pgTable(
  "merchants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id").references(() => sources.id, {
      onDelete: "set null",
    }),
    externalRef: text("external_ref"),
    name: text("name").notNull(),
    legalName: text("legal_name"),
    taxId: text("tax_id"),
    websiteUrl: text("website_url"),
    rawData: jsonb("raw_data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    establishmentType: text("establishment_type"),
    classificationStatus: classificationStatusEnum("classification_status")
      .notNull()
      .default("pendiente_clasificacion"),
    classificationConfidence: numeric("classification_confidence", {
      precision: 5,
      scale: 4,
    }),
    manualEstablishmentType: text("manual_establishment_type"),
    manualOverrideAt: timestamp("manual_override_at", { withTimezone: true }),
    manualOverrideNotes: text("manual_override_notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_merchants_source_id").on(table.sourceId),
    index("idx_merchants_classification_status").on(table.classificationStatus),
    index("idx_merchants_establishment_type").on(table.establishmentType),
    index("idx_merchants_is_active").on(table.isActive),
    check(
      "chk_merchants_classification_confidence_range",
      sql`${table.classificationConfidence} IS NULL OR (${table.classificationConfidence} >= 0 AND ${table.classificationConfidence} <= 1)`
    ),
  ]
);

/**
 * Sucursales o puntos físicos/zonas de cobertura de comercios.
 * Incluye columna geoespacial PostGIS `geometry(Point, 4326)` con índice `GIST`.
 */
export const merchantBranches = pgTable(
  "merchant_branches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name"),
    addressLine: text("address_line"),
    locality: text("locality"),
    province: text("province"),
    postalCode: text("postal_code"),
    countryCode: text("country_code").notNull().default("AR"),
    location: geometry("location", { type: "point", mode: "xy", srid: 4326 }),
    coverageRadiusMeters: integer("coverage_radius_meters"),
    rawData: jsonb("raw_data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_merchant_branches_merchant_id").on(table.merchantId),
    index("idx_merchant_branches_locality").on(table.locality),
    index("idx_merchant_branches_location_gist").using("gist", table.location),
    check(
      "chk_merchant_branches_coverage_radius_positive",
      sql`${table.coverageRadiusMeters} IS NULL OR ${table.coverageRadiusMeters} >= 0`
    ),
  ]
);

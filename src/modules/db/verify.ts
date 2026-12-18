import "dotenv/config";

import assert from "node:assert/strict";
import type { PoolClient } from "pg";

import {
  checkPostgresAndPostGis,
  closePool,
  DATA_ORIGIN_VALUES,
  FTS_SPANISH_CONFIG,
  POSTGIS_SRID_WGS84,
  queryRaw,
  VERIFICATION_STATUS_VALUES,
  withTransaction,
} from "./index";

const EXPECTED_TABLES = [
  "connectors",
  "sources",
  "merchants",
  "merchant_branches",
  "products",
  "product_relations",
  "listings",
  "volume_price_tiers",
  "price_history",
  "shipping_options",
] as const;

const EXPECTED_INDEXES = [
  "idx_merchant_branches_location_gist",
  "idx_products_search_vector_gin",
  "idx_listings_search_vector_gin",
] as const;

async function verifyMigrationsAndSchema(client: PoolClient): Promise<void> {
  const migrationsCheck = await queryRaw<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM drizzle.__drizzle_migrations`,
    [],
    client
  );
  const appliedCount = Number.parseInt(migrationsCheck.rows[0]?.count ?? "0", 10);
  assert.ok(
    appliedCount >= 1,
    "No se encontraron migraciones aplicadas en drizzle.__drizzle_migrations."
  );

  const tablesRes = await queryRaw<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    [],
    client
  );
  const existingTables = new Set(tablesRes.rows.map((r) => r.tablename));
  for (const table of EXPECTED_TABLES) {
    assert.ok(
      existingTables.has(table),
      `Falta la tabla esperada en el esquema public: ${table}`
    );
  }

  const indexesRes = await queryRaw<{ indexname: string; indexdef: string }>(
    `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
    [],
    client
  );
  const indexMap = new Map(
    indexesRes.rows.map((r) => [r.indexname, r.indexdef])
  );
  for (const idx of EXPECTED_INDEXES) {
    assert.ok(indexMap.has(idx), `Falta el índice esperado: ${idx}`);
  }
  assert.match(
    indexMap.get("idx_merchant_branches_location_gist") ?? "",
    /USING gist/i,
    "idx_merchant_branches_location_gist debe ser un índice GIST."
  );
  assert.match(
    indexMap.get("idx_products_search_vector_gin") ?? "",
    /USING gin/i,
    "idx_products_search_vector_gin debe ser un índice GIN."
  );
  assert.match(
    indexMap.get("idx_listings_search_vector_gin") ?? "",
    /USING gin/i,
    "idx_listings_search_vector_gin debe ser un índice GIN."
  );

  console.log(
    `[OK] Migraciones (${appliedCount}), ${EXPECTED_TABLES.length} tablas e índices GIST/GIN verificados.`
  );
}

async function verifyEnumsSeparation(client: PoolClient): Promise<void> {
  const enumRes = await queryRaw<{ enum_name: string; enum_label: string }>(
    `SELECT t.typname AS enum_name, e.enumlabel AS enum_label
     FROM pg_type t
     JOIN pg_enum e ON e.enumtypid = t.oid
     JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public'
       AND t.typname IN ('data_origin', 'verification_status')
     ORDER BY t.typname, e.enumsortorder`,
    [],
    client
  );

  const grouped = new Map<string, string[]>();
  for (const row of enumRes.rows) {
    const list = grouped.get(row.enum_name) ?? [];
    list.push(row.enum_label);
    grouped.set(row.enum_name, list);
  }

  assert.deepEqual(
    grouped.get("data_origin"),
    [...DATA_ORIGIN_VALUES],
    "El enum data_origin no coincide con ['real', 'prueba']."
  );
  assert.deepEqual(
    grouped.get("verification_status"),
    [...VERIFICATION_STATUS_VALUES],
    "El enum verification_status no coincide con ['verificado', 'no_verificado', 'desactualizado']."
  );

  // Confirmar ortogonalidad a nivel de tipos en PostgreSQL (sin persistir precios falsos):
  // un origen 'real' puede combinarse con 'no_verificado' o 'desactualizado'.
  const orthoRes = await queryRaw<{
    origin: string;
    v_unverified: string;
    v_stale: string;
  }>(
    `SELECT
      'real'::data_origin AS origin,
      'no_verificado'::verification_status AS v_unverified,
      'desactualizado'::verification_status AS v_stale`,
    [],
    client
  );
  assert.equal(orthoRes.rows[0]?.origin, "real");
  assert.equal(orthoRes.rows[0]?.v_unverified, "no_verificado");
  assert.equal(orthoRes.rows[0]?.v_stale, "desactualizado");

  // Confirmar que PostgreSQL rechaza valores inválidos en ambos enums
  await client.query("SAVEPOINT sp_invalid_origin");
  let invalidOriginRejected = false;
  try {
    await queryRaw(`SELECT 'invalido'::data_origin`, [], client);
  } catch {
    invalidOriginRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT sp_invalid_origin");
  }
  assert.ok(
    invalidOriginRejected,
    "PostgreSQL debería rechazar valores inválidos para data_origin."
  );

  await client.query("SAVEPOINT sp_invalid_verif");
  let invalidVerifRejected = false;
  try {
    await queryRaw(`SELECT 'invalido'::verification_status`, [], client);
  } catch {
    invalidVerifRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT sp_invalid_verif");
  }
  assert.ok(
    invalidVerifRejected,
    "PostgreSQL debería rechazar valores inválidos para verification_status."
  );

  console.log(
    "[OK] Enums data_origin y verification_status separados y validados por PostgreSQL."
  );
}

async function verifyPostGisFtsAndConstraints(
  client: PoolClient
): Promise<void> {
  // Todos los registros transitorios de este smoke test se marcan explícitamente
  // como origen = 'prueba' y la transacción completa se revierte con ROLLBACK.
  const connectorRes = await queryRaw<{ id: string }>(
    `INSERT INTO connectors (key, name, version, protocol)
     VALUES ('smoke_test_connector', 'Conector Smoke Test', '0.0.1', 'test_protocol')
     RETURNING id`,
    [],
    client
  );
  const connectorId = connectorRes.rows[0].id;

  const sourceRes = await queryRaw<{ id: string }>(
    `INSERT INTO sources (connector_id, name, source_type, config)
     VALUES ($1, 'Fuente Smoke Test', 'smoke_test', '{}'::jsonb)
     RETURNING id`,
    [connectorId],
    client
  );
  const sourceId = sourceRes.rows[0].id;

  const merchantRes = await queryRaw<{ id: string }>(
    `INSERT INTO merchants (source_id, name, raw_data)
     VALUES ($1, 'Comercio Smoke Test', '{"nota":"solo_prueba"}'::jsonb)
     RETURNING id`,
    [sourceId],
    client
  );
  const merchantId = merchantRes.rows[0].id;

  // 1. Prueba PostGIS: Obelisco (CABA) y punto cercano en Microcentro (~550m)
  const branchRes = await queryRaw<{ id: string }>(
    `INSERT INTO merchant_branches (merchant_id, name, locality, province, location)
     VALUES (
       $1,
       'Sucursal Smoke Test CABA',
       'San Nicolás',
       'CABA',
       ST_SetSRID(ST_MakePoint(-58.381592, -34.603722), $2)
     )
     RETURNING id`,
    [merchantId, POSTGIS_SRID_WGS84],
    client
  );
  const branchId = branchRes.rows[0].id;

  const geoRes = await queryRaw<{
    id: string;
    srid: number;
    distance_m: number;
  }>(
    `SELECT
       id,
       ST_SRID(location) AS srid,
       ST_Distance(
         location::geography,
         ST_SetSRID(ST_MakePoint(-58.37723, -34.6083), $1)::geography
       ) AS distance_m
     FROM merchant_branches
     WHERE id = $2
       AND ST_DWithin(
         location::geography,
         ST_SetSRID(ST_MakePoint(-58.37723, -34.6083), $1)::geography,
         1500
       )`,
    [POSTGIS_SRID_WGS84, branchId],
    client
  );

  assert.equal(geoRes.rows.length, 1, "La consulta PostGIS ST_DWithin debe encontrar la sucursal.");
  assert.equal(geoRes.rows[0].srid, POSTGIS_SRID_WGS84, "El SRID de location debe ser 4326.");
  assert.ok(
    geoRes.rows[0].distance_m > 0 && geoRes.rows[0].distance_m < 1500,
    "La distancia calculada por PostGIS debe estar entre 0 y 1500 metros."
  );
  console.log(
    `[OK] PostGIS operativo (SRID=${geoRes.rows[0].srid}, distancia=${geoRes.rows[0].distance_m.toFixed(1)} m).`
  );

  // 2. Prueba PostgreSQL Full Text Search en español (products + listings)
  const productRes = await queryRaw<{ id: string }>(
    `INSERT INTO products (name, category, product_type, brand, presentation_unit, quantity, attributes)
     VALUES ('Azúcar común tipo A', 'Almacén', 'Azúcar', 'Genérica Prueba', 'kg', 1, '{"smoke":true}'::jsonb)
     RETURNING id`,
    [],
    client
  );
  const productId = productRes.rows[0].id;

  const productFtsRes = await queryRaw<{ id: string }>(
    `SELECT id
     FROM products
     WHERE id = $1
       AND search_vector @@ plainto_tsquery($2, 'azucar comun')`,
    [productId, FTS_SPANISH_CONFIG],
    client
  );
  assert.equal(
    productFtsRes.rows.length,
    1,
    "FTS en español sobre products.search_vector debe matchear 'azucar comun' contra 'Azúcar común'."
  );

  const listingRes = await queryRaw<{ id: string }>(
    `INSERT INTO listings (
       merchant_id, merchant_branch_id, source_id, product_id,
       raw_title, raw_description, unit_price, currency,
       origen, verificacion, observed_at
     )
     VALUES (
       $1, $2, $3, $4,
       'Yerba mate elaborada con palo 1kg (smoke test)',
       'Publicación sintética exclusivamente para validación técnica',
       3500.00, 'ARS',
       'prueba', 'no_verificado', NOW()
     )
     RETURNING id`,
    [merchantId, branchId, sourceId, productId],
    client
  );
  const listingId = listingRes.rows[0].id;

  const listingFtsRes = await queryRaw<{ id: string }>(
    `SELECT id
     FROM listings
     WHERE id = $1
       AND search_vector @@ websearch_to_tsquery($2, 'yerba elaborada')`,
    [listingId, FTS_SPANISH_CONFIG],
    client
  );
  assert.equal(
    listingFtsRes.rows.length,
    1,
    "FTS en español sobre listings.search_vector debe matchear 'yerba elaborada'."
  );

  await queryRaw(
    `INSERT INTO price_history (listing_id, product_id, source_id, price, currency, origen, verificacion)
     VALUES ($1, $2, $3, 3500.00, 'ARS', 'prueba', 'desactualizado')`,
    [listingId, productId, sourceId],
    client
  );

  console.log(
    "[OK] PostgreSQL Full Text Search en español (products + listings) y separación origen='prueba' verificados."
  );

  // 3. Prueba constraints CHECK de shipping_options
  await client.query("SAVEPOINT sp_shipping_uninformed_cost");
  let uninformedRejected = false;
  try {
    await queryRaw(
      `INSERT INTO shipping_options (merchant_id, listing_id, modality, cost_type, cost)
       VALUES ($1, $2, 'envio', 'no_informado', 1500.00)`,
      [merchantId, listingId],
      client
    );
  } catch {
    uninformedRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT sp_shipping_uninformed_cost");
  }
  assert.ok(
    uninformedRejected,
    "shipping_options debe rechazar cost no nulo cuando cost_type = 'no_informado'."
  );

  await client.query("SAVEPOINT sp_shipping_estimation_missing");
  let estimationRejected = false;
  try {
    await queryRaw(
      `INSERT INTO shipping_options (merchant_id, listing_id, modality, cost_type, cost, estimation_method)
       VALUES ($1, $2, 'envio', 'estimacion_fundamentada', 2000.00, NULL)`,
      [merchantId, listingId],
      client
    );
  } catch {
    estimationRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT sp_shipping_estimation_missing");
  }
  assert.ok(
    estimationRejected,
    "shipping_options debe rechazar estimation_method nulo cuando cost_type = 'estimacion_fundamentada'."
  );

  await queryRaw(
    `INSERT INTO shipping_options (merchant_id, listing_id, modality, cost_type, cost, estimation_method)
     VALUES
       ($1, $2, 'envio', 'no_informado', NULL, NULL),
       ($1, $2, 'envio', 'estimacion_fundamentada', 2200.00, 'tarifa_base_distancia_caba_v1')`,
    [merchantId, listingId],
    client
  );

  console.log(
    "[OK] Constraints de integridad de shipping_options verificados (no_informado y estimacion_fundamentada)."
  );
}

async function main(): Promise<void> {
  console.log("[db:verify] Iniciando verificación técnica de Fase 1...");

  const health = await checkPostgresAndPostGis();
  console.log(`[OK] Conexión PostgreSQL + PostGIS (${health.postgisVersion}).`);

  await withTransaction(
    async (client) => {
      await verifyMigrationsAndSchema(client);
      await verifyEnumsSeparation(client);
      await verifyPostGisFtsAndConstraints(client);
    },
    { rollbackOnSuccess: true }
  );

  console.log(
    "[db:verify] Todas las verificaciones pasaron (transacción de smoke test revertida sin dejar datos residuales)."
  );
}

main()
  .catch((error: unknown) => {
    console.error("[db:verify] Falló la verificación técnica:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

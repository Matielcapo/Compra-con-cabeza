import { type SQL, sql } from "drizzle-orm";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPool } from "./client";

/** Configuración de diccionario PostgreSQL Full Text Search para español. */
export const FTS_SPANISH_CONFIG = "spanish" as const;

/** SRID estándar WGS 84 utilizado en PostGIS. */
export const POSTGIS_SRID_WGS84 = 4326 as const;

/**
 * Ejecuta una consulta SQL parametrizada directa sobre el pool o cliente activo.
 */
export async function queryRaw<TRow extends QueryResultRow = QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
  client?: PoolClient
): Promise<QueryResult<TRow>> {
  const executor = client ?? getPool();
  return executor.query<TRow>(text, [...params]);
}

/**
 * Ejecuta una función dentro de una transacción PostgreSQL explícita.
 * Permite opcionalmente forzar rollback (útil para smoke tests no destructivos).
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  options?: { rollbackOnSuccess?: boolean }
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    if (options?.rollbackOnSuccess) {
      await client.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
    }
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Verifica conectividad a PostgreSQL y obtiene la versión instalada de PostGIS.
 */
export async function checkPostgresAndPostGis(client?: PoolClient): Promise<{
  serverTime: string;
  postgresVersion: string;
  postgisVersion: string;
}> {
  const result = await queryRaw<{
    server_time: string;
    postgres_version: string;
    postgis_version: string;
  }>(
    `SELECT
      NOW()::text AS server_time,
      version() AS postgres_version,
      PostGIS_Version() AS postgis_version`,
    [],
    client
  );

  const row = result.rows[0];
  if (!row || !row.postgis_version) {
    throw new Error(
      "PostGIS no respondió una versión válida al ejecutar SELECT PostGIS_Version()."
    );
  }

  return {
    serverTime: row.server_time,
    postgresVersion: row.postgres_version,
    postgisVersion: row.postgis_version,
  };
}

/**
 * Helpers de expresiones SQL para PostGIS (compatibles con Drizzle `sql`).
 */
export const postgisSql = {
  /** Construye un punto PostGIS `geometry(Point, 4326)` a partir de longitud y latitud. */
  makePoint4326(lng: number, lat: number): SQL {
    return sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), ${POSTGIS_SRID_WGS84})`;
  },

  /** Distancia esférica exacta en metros casteando a `geography`. */
  distanceMeters(geomColumn: SQL, lng: number, lat: number): SQL {
    return sql<number>`ST_Distance(${geomColumn}::geography, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), ${POSTGIS_SRID_WGS84})::geography)`;
  },

  /** Predicado espacial `ST_DWithin` en metros sobre `geography` (aprovecha índice GIST si se filtra sobre geometry o cast). */
  withinMeters(
    geomColumn: SQL,
    lng: number,
    lat: number,
    radiusMeters: number
  ): SQL {
    return sql<boolean>`ST_DWithin(${geomColumn}::geography, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), ${POSTGIS_SRID_WGS84})::geography, ${radiusMeters})`;
  },
} as const;

/**
 * Helpers de expresiones SQL para PostgreSQL Full Text Search en español.
 */
export const ftsSpanishSql = {
  /** Convierte un texto arbitrario a `tsvector` usando el diccionario español. */
  toTsVector(textExpr: SQL): SQL {
    return sql`to_tsvector(${FTS_SPANISH_CONFIG}, ${textExpr})`;
  },

  /** Construye una `tsquery` tolerante (`plainto_tsquery`) en español. */
  plainQuery(searchText: string): SQL {
    return sql`plainto_tsquery(${FTS_SPANISH_CONFIG}, ${searchText})`;
  },

  /** Construye una `tsquery` estilo buscador (`websearch_to_tsquery`) en español. */
  websearchQuery(searchText: string): SQL {
    return sql`websearch_to_tsquery(${FTS_SPANISH_CONFIG}, ${searchText})`;
  },

  /** Predicado `tsvector @@ websearch_to_tsquery('spanish', searchText)`. */
  matches(vectorColumn: SQL, searchText: string): SQL {
    return sql<boolean>`${vectorColumn} @@ websearch_to_tsquery(${FTS_SPANISH_CONFIG}, ${searchText})`;
  },

  /** Ranking de relevancia `ts_rank_cd` en español. */
  rank(vectorColumn: SQL, searchText: string): SQL {
    return sql<number>`ts_rank_cd(${vectorColumn}, websearch_to_tsquery(${FTS_SPANISH_CONFIG}, ${searchText}))`;
  },
} as const;

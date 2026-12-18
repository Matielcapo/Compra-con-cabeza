import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

const DEFAULT_LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:5432/comparador_precios";

interface DbGlobalCache {
  __comparadorPgPool?: Pool;
  __comparadorDrizzleDb?: Database;
}

const globalCache = globalThis as unknown as DbGlobalCache;

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL || DEFAULT_LOCAL_DATABASE_URL;
}

export function createPoolConfig(): PoolConfig {
  return {
    connectionString: getDatabaseUrl(),
    max: parsePositiveInt(process.env.DB_POOL_MAX, 10),
    idleTimeoutMillis: parsePositiveInt(process.env.DB_IDLE_TIMEOUT_MS, 20_000),
    connectionTimeoutMillis: parsePositiveInt(
      process.env.DB_CONNECTION_TIMEOUT_MS,
      10_000
    ),
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  };
}

export function getPool(): Pool {
  if (!globalCache.__comparadorPgPool) {
    const createdPool = new Pool(createPoolConfig());
    // Evitar caídas por cierre de conexiones inactivas del pooler (ej. Neon durante ingestas HTTP largas)
    createdPool.on("error", (err) => {
      console.warn("[db:pool] Conexión inactiva reiniciada:", err.message);
    });
    globalCache.__comparadorPgPool = createdPool;
  }
  return globalCache.__comparadorPgPool;
}

export function getDb(): Database {
  if (!globalCache.__comparadorDrizzleDb) {
    globalCache.__comparadorDrizzleDb = drizzle(getPool(), { schema });
  }
  return globalCache.__comparadorDrizzleDb;
}

export async function closePool(): Promise<void> {
  if (globalCache.__comparadorPgPool) {
    await globalCache.__comparadorPgPool.end();
    globalCache.__comparadorPgPool = undefined;
    globalCache.__comparadorDrizzleDb = undefined;
  }
}

export const pool = getPool();
export const db = getDb();

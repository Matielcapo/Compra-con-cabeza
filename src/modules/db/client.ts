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

/**
 * Normaliza `DATABASE_URL` eliminando espacios, comillas envolventes o un prefijo
 * accidental `DATABASE_URL=` copiado al pegarlo en dashboards como Vercel.
 */
export function sanitizeDatabaseUrl(raw: string | undefined): string {
  if (!raw) return DEFAULT_LOCAL_DATABASE_URL;
  let cleaned = raw.trim();
  if (/^DATABASE_URL\s*=/i.test(cleaned)) {
    cleaned = cleaned.replace(/^DATABASE_URL\s*=\s*/i, "").trim();
  }
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned || DEFAULT_LOCAL_DATABASE_URL;
}

export function getDatabaseUrl(): string {
  return sanitizeDatabaseUrl(process.env.DATABASE_URL);
}

function isSupabaseRemoteUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname.endsWith(".supabase.co") ||
      parsed.hostname.endsWith(".supabase.com")
    );
  } catch {
    return false;
  }
}

export function createPoolConfig(explicitUrl?: string): PoolConfig {
  const connectionString =
    explicitUrl !== undefined
      ? sanitizeDatabaseUrl(explicitUrl)
      : getDatabaseUrl();
  const isVercel = process.env.VERCEL === "1";
  const defaultMax = isVercel ? 5 : 10;

  const config: PoolConfig = {
    connectionString,
    max: parsePositiveInt(process.env.DB_POOL_MAX, defaultMax),
    idleTimeoutMillis: parsePositiveInt(
      process.env.DB_IDLE_TIMEOUT_MS,
      isVercel ? 10_000 : 20_000
    ),
    connectionTimeoutMillis: parsePositiveInt(
      process.env.DB_CONNECTION_TIMEOUT_MS,
      10_000
    ),
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  };

  if (isSupabaseRemoteUrl(connectionString)) {
    config.ssl = { rejectUnauthorized: false };
  }

  return config;
}

export function getPool(): Pool {
  if (!globalCache.__comparadorPgPool) {
    const createdPool = new Pool(createPoolConfig());
    // Evitar caídas por cierre de conexiones inactivas del pooler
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

import "dotenv/config";

import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import { closePool, getDb, getPool } from "./client";

async function runMigrations(): Promise<void> {
  const migrationsFolder = path.resolve(
    process.cwd(),
    "src/modules/db/migrations"
  );

  console.log("[db:migrate] Asegurando extensiones base (postgis, pgcrypto)...");
  const pool = getPool();
  await pool.query("CREATE EXTENSION IF NOT EXISTS postgis;");
  await pool.query("CREATE EXTENSION IF NOT EXISTS pgcrypto;");

  console.log(`[db:migrate] Aplicando migraciones desde ${migrationsFolder}...`);
  await migrate(getDb(), { migrationsFolder });
  console.log("[db:migrate] Migraciones aplicadas correctamente.");
}

runMigrations()
  .catch((error: unknown) => {
    console.error("[db:migrate] Error al aplicar migraciones:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

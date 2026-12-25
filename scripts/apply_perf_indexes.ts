import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

import { closePool, pool } from "@/modules/db";

/**
 * Ejecuta cada sentencia `CREATE INDEX CONCURRENTLY IF NOT EXISTS` de
 * `scripts/create_perf_indexes_concurrently.sql` fuera de transacción.
 *
 * Uso:
 *   npx tsx scripts/apply_perf_indexes.ts --dry-run
 *   npx tsx scripts/apply_perf_indexes.ts --apply
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const sqlPath = path.resolve(
    process.cwd(),
    "scripts/create_perf_indexes_concurrently.sql"
  );
  const rawSql = fs.readFileSync(sqlPath, "utf8");
  const statements = rawSql
    .split(";")
    .map((s) =>
      s
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim()
    )
    .filter((s) => s.length > 0);

  if (!apply) {
    console.log(
      JSON.stringify({ mode: "dry-run", statementsCount: statements.length, statements }, null, 2)
    );
    return;
  }

  for (const stmt of statements) {
    const t0 = Date.now();
    await pool.query(stmt);
    console.log(
      JSON.stringify({ ok: true, ms: Date.now() - t0, statement: stmt.split("\n")[0] })
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

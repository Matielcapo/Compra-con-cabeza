import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createPoolConfig, sanitizeDatabaseUrl } from "../client";

describe("db/client — sanitización de DATABASE_URL y compatibilidad Supabase Pooler", () => {
  it("limpia comillas envolventes, espacios y prefijo accidental DATABASE_URL=", () => {
    assert.equal(
      sanitizeDatabaseUrl('  "postgresql://postgres.ref:pass@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"  '),
      "postgresql://postgres.ref:pass@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
    );
    assert.equal(
      sanitizeDatabaseUrl('DATABASE_URL="postgresql://user:pass@localhost:5432/db"'),
      "postgresql://user:pass@localhost:5432/db"
    );
  });

  it("activa SSL compatible en hosts Supabase y mantiene localhost sin SSL forzado", () => {
    const supaCfg = createPoolConfig(
      "postgresql://postgres.ref:pass@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
    );
    assert.deepEqual(supaCfg.ssl, { rejectUnauthorized: false });

    const localCfg = createPoolConfig("postgresql://postgres:postgres@localhost:5432/db");
    assert.equal(localCfg.ssl, undefined);
  });
});

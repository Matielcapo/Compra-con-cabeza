import "dotenv/config";
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/modules/db/schema/index.ts",
  out: "./src/modules/db/migrations",
  extensionsFilters: ["postgis"],
  strict: true,
  verbose: true,
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://postgres:postgres@localhost:5432/comparador_precios",
  },
});

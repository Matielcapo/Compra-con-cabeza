import { customType } from "drizzle-orm/pg-core";

/**
 * Tipo de columna PostgreSQL `tsvector` para Full Text Search nativo.
 */
export const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

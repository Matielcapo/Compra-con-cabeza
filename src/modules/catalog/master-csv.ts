import { CATALOG_SECTORS, isValidSectorSlug } from "./sectors";

export const UTF8_BOM = "\uFEFF";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MasterPriority = "P1_MULTI_TIENDA" | "P2_FRESCOS" | "P3_RESTO";

export const MASTER_PRODUCTS_HEADERS = [
  "priority",
  "product_id",
  "master_sku",
  "catalog_status",
  "locked_by_master",
  "name",
  "brand",
  "sector_slug",
  "subcategory_slug",
  "presentation_unit",
  "quantity",
  "gtin",
  "image_url",
  "stores_count",
  "min_price",
  "max_price",
  "sample_stores",
  "action",
  "notes",
] as const;

export const MASTER_MAPPINGS_HEADERS = [
  "listing_id",
  "merchant_name",
  "external_id",
  "raw_title",
  "unit_price",
  "availability_status",
  "source_url",
  "current_product_id",
  "current_master_sku",
  "mapping_status",
  "mapping_locked",
  "target_product_id_or_sku",
  "action",
  "notes",
] as const;

export const PENDING_INBOX_HEADERS = MASTER_MAPPINGS_HEADERS;

const SUBCATEGORIES_BY_SECTOR = new Map<string, Set<string>>(
  CATALOG_SECTORS.map((s) => [
    s.slug,
    new Set(s.subcategories.map((sub) => sub.slug)),
  ])
);

export function isValidSubcategoryForSector(
  sectorSlug: string,
  subcategorySlug: string
): boolean {
  const subs = SUBCATEGORIES_BY_SECTOR.get(sectorSlug);
  return Boolean(subs && subs.has(subcategorySlug));
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function computeProductPriority(
  storesCount: number,
  sectorSlug: string | null
): MasterPriority {
  if (storesCount >= 2) return "P1_MULTI_TIENDA";
  if (
    sectorSlug === "carniceria-y-polleria" ||
    sectorSlug === "verduleria-y-fruteria"
  ) {
    return "P2_FRESCOS";
  }
  return "P3_RESTO";
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (
    str.includes(",") ||
    str.includes('"') ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeCsv(
  headers: readonly string[],
  rows: ReadonlyArray<Record<string, unknown>>,
  options?: { readonly bom?: boolean }
): string {
  const lines: string[] = [headers.map((h) => escapeCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(","));
  }
  const body = `${lines.join("\r\n")}\r\n`;
  return options?.bom === false ? body : `${UTF8_BOM}${body}`;
}

/**
 * Parser RFC 4180 estricto con soporte UTF-8 BOM, comillas escapadas (`""`)
 * y saltos de línea dentro de campos entrecomillados.
 */
export function parseCsvRecords(content: string): {
  readonly headers: string[];
  readonly rows: Array<{
    readonly rowNumber: number;
    readonly data: Record<string, string>;
  }>;
} {
  const clean = content.startsWith(UTF8_BOM) ? content.slice(1) : content;
  const matrix: Array<{ readonly rowNumber: number; readonly cells: string[] }> =
    [];

  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") lineNumber += 1;
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      currentField = "";
      if (
        currentRow.length > 1 ||
        (currentRow.length === 1 && currentRow[0].trim() !== "")
      ) {
        matrix.push({ rowNumber: rowStartLine, cells: currentRow });
      }
      currentRow = [];
      lineNumber += 1;
      rowStartLine = lineNumber;
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new Error(`CSV mal formado: comilla sin cerrar en línea ${rowStartLine}.`);
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (
      currentRow.length > 1 ||
      (currentRow.length === 1 && currentRow[0].trim() !== "")
    ) {
      matrix.push({ rowNumber: rowStartLine, cells: currentRow });
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = matrix[0].cells.map((h) => h.trim());
  const rows: Array<{
    readonly rowNumber: number;
    readonly data: Record<string, string>;
  }> = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const entry = matrix[i];
    const data: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      data[headers[c]] = (entry.cells[c] ?? "").trim();
    }
    rows.push({ rowNumber: entry.rowNumber, data });
  }

  return { headers, rows };
}

export type ParsedProductAction =
  | { readonly kind: "noop" }
  | {
      readonly kind: "CREATE";
      readonly masterSku: string | null;
      readonly name: string;
      readonly brand: string | null;
      readonly sectorSlug: string | null;
      readonly subcategorySlug: string | null;
      readonly presentationUnit: string | null;
      readonly quantity: string | null;
      readonly gtin: string | null;
      readonly imageUrl: string | null;
      readonly notes: string | null;
    }
  | {
      readonly kind: "CURAR" | "UPDATE";
      readonly productId: string | null;
      readonly masterSku: string | null;
      readonly name: string | null;
      readonly brand: string | null;
      readonly sectorSlug: string | null;
      readonly subcategorySlug: string | null;
      readonly presentationUnit: string | null;
      readonly quantity: string | null;
      readonly gtin: string | null;
      readonly imageUrl: string | null;
      readonly catalogStatus: "borrador" | "curado" | "ignorado" | null;
      readonly notes: string | null;
    }
  | {
      readonly kind: "MERGE_INTO";
      readonly sourceProductId: string | null;
      readonly sourceMasterSku: string | null;
      readonly targetRef: string;
      readonly notes: string | null;
    }
  | {
      readonly kind: "IGNORE";
      readonly productId: string | null;
      readonly masterSku: string | null;
      readonly notes: string | null;
    };

export type RowValidationResult<T> =
  | { readonly ok: true; readonly parsed: T }
  | { readonly ok: false; readonly rowNumber: number; readonly reason: string };

function emptyToNull(v: string | undefined): string | null {
  const t = (v ?? "").trim();
  return t.length > 0 ? t : null;
}

export function validateProductImportRow(
  data: Record<string, string>,
  rowNumber: number,
  options?: { readonly strict?: boolean }
): RowValidationResult<ParsedProductAction> {
  const rawAction = (data.action ?? "").trim();
  if (!rawAction) {
    return { ok: true, parsed: { kind: "noop" } };
  }

  const upperAction = rawAction.toUpperCase();
  const productId = emptyToNull(data.product_id);
  const masterSku = emptyToNull(data.master_sku);
  const name = emptyToNull(data.name);
  const brand = emptyToNull(data.brand);
  const sectorSlug = emptyToNull(data.sector_slug);
  const subcategorySlug = emptyToNull(data.subcategory_slug);
  const presentationUnit = emptyToNull(data.presentation_unit);
  const quantity = emptyToNull(data.quantity);
  const gtin = emptyToNull(data.gtin);
  const imageUrl = emptyToNull(data.image_url);
  const notes = emptyToNull(data.notes);
  const rawCatalogStatus = emptyToNull(data.catalog_status);

  if (productId && !UUID_RE.test(productId)) {
    return {
      ok: false,
      rowNumber,
      reason: `product_id inválido ('${productId}' no es UUID).`,
    };
  }

  if (upperAction.startsWith("MERGE_INTO:")) {
    const targetRef = rawAction.slice("MERGE_INTO:".length).trim();
    if (!targetRef) {
      return {
        ok: false,
        rowNumber,
        reason: "MERGE_INTO requiere un product_id o master_sku destino.",
      };
    }
    if (!productId && !masterSku) {
      return {
        ok: false,
        rowNumber,
        reason: "MERGE_INTO requiere product_id o master_sku de origen.",
      };
    }
    if (
      (productId && targetRef.toLowerCase() === productId.toLowerCase()) ||
      (masterSku && targetRef.toLowerCase() === masterSku.toLowerCase())
    ) {
      return {
        ok: false,
        rowNumber,
        reason: "MERGE_INTO no puede fusionar un producto consigo mismo.",
      };
    }
    return {
      ok: true,
      parsed: {
        kind: "MERGE_INTO",
        sourceProductId: productId,
        sourceMasterSku: masterSku,
        targetRef,
        notes,
      },
    };
  }

  if (upperAction === "IGNORE") {
    if (!productId && !masterSku) {
      return {
        ok: false,
        rowNumber,
        reason: "IGNORE requiere product_id o master_sku.",
      };
    }
    return {
      ok: true,
      parsed: { kind: "IGNORE", productId, masterSku, notes },
    };
  }

  if (
    upperAction !== "CREATE" &&
    upperAction !== "CURAR" &&
    upperAction !== "UPDATE"
  ) {
    return {
      ok: false,
      rowNumber,
      reason: `Acción no soportada en master_products.csv: '${rawAction}'.`,
    };
  }

  if (sectorSlug && !isValidSectorSlug(sectorSlug)) {
    return {
      ok: false,
      rowNumber,
      reason: `sector_slug inválido: '${sectorSlug}'.`,
    };
  }

  if (subcategorySlug) {
    if (!sectorSlug) {
      return {
        ok: false,
        rowNumber,
        reason: `subcategory_slug '${subcategorySlug}' requiere sector_slug.`,
      };
    }
    if (!isValidSubcategoryForSector(sectorSlug, subcategorySlug)) {
      return {
        ok: false,
        rowNumber,
        reason: `subcategory_slug '${subcategorySlug}' no pertenece al sector '${sectorSlug}'.`,
      };
    }
  }

  if (imageUrl && !isValidHttpUrl(imageUrl)) {
    return {
      ok: false,
      rowNumber,
      reason: `image_url inválida (solo http/https): '${imageUrl}'.`,
    };
  }

  if (quantity !== null) {
    const num = Number(quantity);
    if (!Number.isFinite(num) || num <= 0) {
      return {
        ok: false,
        rowNumber,
        reason: `quantity inválida (debe ser número > 0): '${quantity}'.`,
      };
    }
  }

  if (upperAction === "CREATE") {
    if (!name) {
      return {
        ok: false,
        rowNumber,
        reason: "CREATE requiere un nombre de producto (`name`).",
      };
    }
    if (options?.strict && (!sectorSlug || !subcategorySlug)) {
      return {
        ok: false,
        rowNumber,
        reason: "En modo --strict, CREATE requiere sector_slug y subcategory_slug.",
      };
    }
    return {
      ok: true,
      parsed: {
        kind: "CREATE",
        masterSku,
        name,
        brand,
        sectorSlug,
        subcategorySlug,
        presentationUnit,
        quantity,
        gtin,
        imageUrl,
        notes,
      },
    };
  }

  if (!productId && !masterSku) {
    return {
      ok: false,
      rowNumber,
      reason: `${upperAction} requiere product_id o master_sku.`,
    };
  }

  let catalogStatus: "borrador" | "curado" | "ignorado" | null = null;
  if (rawCatalogStatus) {
    if (
      rawCatalogStatus !== "borrador" &&
      rawCatalogStatus !== "curado" &&
      rawCatalogStatus !== "ignorado"
    ) {
      return {
        ok: false,
        rowNumber,
        reason: `catalog_status inválido: '${rawCatalogStatus}'.`,
      };
    }
    catalogStatus = rawCatalogStatus;
  }

  if (options?.strict && upperAction === "CURAR" && (!sectorSlug || !subcategorySlug)) {
    return {
      ok: false,
      rowNumber,
      reason: "En modo --strict, CURAR requiere sector_slug y subcategory_slug.",
    };
  }

  return {
    ok: true,
    parsed: {
      kind: upperAction,
      productId,
      masterSku,
      name,
      brand,
      sectorSlug,
      subcategorySlug,
      presentationUnit,
      quantity,
      gtin,
      imageUrl,
      catalogStatus,
      notes,
    },
  };
}

export type ParsedMappingAction =
  | { readonly kind: "noop" }
  | {
      readonly kind: "LOCK";
      readonly listingId: string;
      readonly targetRef: string | null;
      readonly notes: string | null;
    }
  | {
      readonly kind: "REMAP";
      readonly listingId: string;
      readonly targetRef: string;
      readonly notes: string | null;
    }
  | {
      readonly kind: "UNLINK";
      readonly listingId: string;
      readonly notes: string | null;
    }
  | {
      readonly kind: "IGNORE";
      readonly listingId: string;
      readonly notes: string | null;
    };

export function validateMappingImportRow(
  data: Record<string, string>,
  rowNumber: number
): RowValidationResult<ParsedMappingAction> {
  const rawAction = (data.action ?? "").trim();
  if (!rawAction) {
    return { ok: true, parsed: { kind: "noop" } };
  }

  const upperAction = rawAction.toUpperCase();
  const listingId = emptyToNull(data.listing_id);
  const targetRef = emptyToNull(data.target_product_id_or_sku);
  const currentProductId = emptyToNull(data.current_product_id);
  const notes = emptyToNull(data.notes);

  if (!listingId || !UUID_RE.test(listingId)) {
    return {
      ok: false,
      rowNumber,
      reason: `listing_id inválido o ausente ('${listingId ?? ""}').`,
    };
  }

  if (upperAction === "REMAP") {
    if (!targetRef) {
      return {
        ok: false,
        rowNumber,
        reason: "REMAP requiere target_product_id_or_sku.",
      };
    }
    return {
      ok: true,
      parsed: { kind: "REMAP", listingId, targetRef, notes },
    };
  }

  if (upperAction === "LOCK") {
    if (!targetRef && !currentProductId) {
      return {
        ok: false,
        rowNumber,
        reason: "LOCK requiere current_product_id o target_product_id_or_sku.",
      };
    }
    return {
      ok: true,
      parsed: { kind: "LOCK", listingId, targetRef, notes },
    };
  }

  if (upperAction === "UNLINK") {
    return {
      ok: true,
      parsed: { kind: "UNLINK", listingId, notes },
    };
  }

  if (upperAction === "IGNORE") {
    return {
      ok: true,
      parsed: { kind: "IGNORE", listingId, notes },
    };
  }

  return {
    ok: false,
    rowNumber,
    reason: `Acción no soportada en master_mappings.csv: '${rawAction}'.`,
  };
}

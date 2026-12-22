import {
  AVAILABILITY_STATUS_VALUES,
  DATA_ORIGIN_VALUES,
  DELIVERY_MODALITY_VALUES,
  SHIPPING_COST_TYPE_VALUES,
  VERIFICATION_STATUS_VALUES,
  type AvailabilityStatus,
  type DataOrigin,
  type DeliveryModality,
  type ShippingCostType,
  type VerificationStatus,
} from "@/modules/db/schema/enums";
import type {
  RawShippingOptionRecord,
  RawVolumeTierRecord,
} from "@/modules/ingestion/contracts";

export type FetchLike = typeof fetch;

const VALID_ORIGINS = new Set<string>(DATA_ORIGIN_VALUES);
const VALID_VERIFICATIONS = new Set<string>(VERIFICATION_STATUS_VALUES);
const VALID_AVAILABILITY = new Set<string>(AVAILABILITY_STATUS_VALUES);
const VALID_MODALITIES = new Set<string>(DELIVERY_MODALITY_VALUES);
const VALID_COST_TYPES = new Set<string>(SHIPPING_COST_TYPE_VALUES);

/**
 * Normaliza disponibilidad explícita desde Schema.org, feeds o APIs a los 3 estados.
 * Si falta o no es concluyente devuelve estrictamente `'desconocido'` (nunca `'disponible'`).
 */
export function parseAvailabilityStatus(value: unknown): AvailabilityStatus {
  if (typeof value === "boolean") {
    return value ? "disponible" : "no_disponible";
  }
  if (typeof value !== "string") return "desconocido";
  const normalized = value
    .replace(/^https?:\/\/schema\.org\//i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  if (VALID_AVAILABILITY.has(normalized)) {
    return normalized as AvailabilityStatus;
  }
  if (
    [
      "instock",
      "in_stock",
      "in stock",
      "en_stock",
      "en stock",
      "available",
      "limitedavailability",
      "onlineonly",
      "instoreonly",
      "si",
      "true",
    ].includes(normalized)
  ) {
    return "disponible";
  }
  if (
    [
      "outofstock",
      "out_of_stock",
      "out of stock",
      "sin_stock",
      "sin stock",
      "agotado",
      "soldout",
      "sold_out",
      "discontinued",
      "unavailable",
      "no",
      "false",
    ].includes(normalized)
  ) {
    return "no_disponible";
  }
  return "desconocido";
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidOrigin(value: unknown): value is DataOrigin {
  return typeof value === "string" && VALID_ORIGINS.has(value);
}

export function isValidVerification(value: unknown): value is VerificationStatus {
  return typeof value === "string" && VALID_VERIFICATIONS.has(value);
}

/**
 * Extrae un valor de un objeto usando una ruta con puntos (ej. "price.amount" o "offers.0.price").
 */
export function getByPath(obj: unknown, path?: string): unknown {
  if (!path || path.trim().length === 0) return undefined;
  const segments = path.split(".").filter((s) => s.length > 0);
  let current: unknown = obj;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number.parseInt(segment, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
    } else if (isPlainObject(current)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

export function asNonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  laquo: "«",
  raquo: "»",
};

/**
 * Decodifica entidades HTML comunes (numéricas decimales/hex y nombradas básicas)
 * de forma segura como texto plano (ej. `&#8211;`, `&amp;`, `&quot;`, `&#039;`).
 */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&([a-z]+);/gi, (full, name: string) => {
      return NAMED_HTML_ENTITIES[name.toLowerCase()] ?? full;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Detecta GTINs de relleno o sintéticos no pesables (ej. `7800000000000`, `1230000000000`,
 * `9999999999911`, `0000000079xxx` o secuencias `123456789...`).
 */
export function isPlaceholderGtin(digits: string): boolean {
  // Un solo dígito repetido (ej. 0000000000000, 11111111111111)
  if (/^(\d)\1+$/.test(digits)) return true;
  // 7 o más dígitos idénticos seguidos (ej. 9999999999911, 7800000000000, 0000000079123)
  // Excluye códigos pesables reales `2...` salvo que tengan >= 9 ceros seguidos
  if (digits.startsWith("2")) {
    if (/0{9,}/.test(digits) || /([1-9])\1{6,}/.test(digits)) return true;
  } else if (/(\d)\1{6,}/.test(digits)) {
    return true;
  }
  // Secuencias crecientes/decrecientes sintéticas al inicio del código
  if (
    digits.startsWith("12345678") ||
    digits.startsWith("01234567") ||
    digits.startsWith("98765432")
  ) {
    return true;
  }
  // SKUs internos VTEX rellenos con ceros a la izquierda de 8 dígitos (ej. 00001616)
  if (digits.length === 8 && digits.startsWith("00")) return true;
  return false;
}

/**
 * Normaliza un código GTIN/EAN (8, 12, 13 o 14 dígitos) descartando placeholders
 * repetitivos, secuencias sintéticas o códigos con >= 7 ceros/dígitos repetidos.
 */
export function normalizeGtin(value: unknown): string | null {
  const raw = asNonEmptyString(value);
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  if (isPlaceholderGtin(digits)) return null;
  return digits;
}

/**
 * Parsea un precio decimal tolerando formato argentino ("1.250,50" o "1250.50" o "$ 1250").
 * Devuelve string con 2 decimales o `null` si es inválido o negativo.
 */
export function parseMoneyString(value: unknown): string | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return value.toFixed(2);
  }
  if (typeof value !== "string") return null;

  let cleaned = value.replace(/[^0-9.,-]/g, "").trim();
  if (cleaned.length === 0) return null;

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  if (hasComma && hasDot) {
    // Determinar separador decimal por la última aparición
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    cleaned = cleaned.replace(",", ".");
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed.toFixed(2);
}

export function parseDateOrFallback(value: unknown, fallback: Date): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return fallback;
}

/**
 * Parser CSV compatible con RFC 4180 (comillas, escape `""`, saltos de línea CRLF/LF y delimitador configurable).
 */
export function parseCsvRecords(
  csvText: string,
  delimiter = ","
): Record<string, string>[] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, ""); // remover BOM UTF-8 si existe

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField.trim());
      currentField = "";
    } else if (ch === "\r" && next === "\n") {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((row) =>
    row.some((cell) => cell.trim().length > 0)
  );
  if (nonEmptyRows.length < 2) return [];

  const headers = nonEmptyRows[0].map((h) => h.trim());
  const records: Record<string, string>[] = [];

  for (let r = 1; r < nonEmptyRows.length; r += 1) {
    const row = nonEmptyRows[r];
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const header = headers[c];
      if (!header) continue;
      record[header] = row[c] ?? "";
    }
    records.push(record);
  }

  return records;
}

/**
 * Parsea escalas mayoristas por volumen desde:
 * - Array de objetos ({ minQuantity / min_quantity / min, maxQuantity / max_quantity / max, unitPrice / unit_price / price })
 * - JSON serializado en string (común en CSV)
 * - Formato compacto delimitado: "6:950|12:900" o "6-11:950;12+:900"
 */
export function parseVolumeTiers(raw: unknown): RawVolumeTierRecord[] {
  if (raw === null || raw === undefined || raw === "") return [];

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return [];
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        return parseVolumeTiers(JSON.parse(trimmed));
      } catch {
        return [];
      }
    }

    const tiers: RawVolumeTierRecord[] = [];
    const parts = trimmed.split(/[|;]/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const [qtySpec, priceSpec] = part.split(":").map((s) => s.trim());
      if (!qtySpec || !priceSpec) continue;
      const price = parseMoneyString(priceSpec);
      if (price === null) continue;

      const rangeMatch = qtySpec.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        const minQuantity = Number.parseInt(rangeMatch[1], 10);
        const maxQuantity = Number.parseInt(rangeMatch[2], 10);
        if (minQuantity >= 1 && maxQuantity >= minQuantity) {
          tiers.push({ minQuantity, maxQuantity, unitPrice: price });
        }
        continue;
      }

      const openMatch = qtySpec.match(/^(\d+)\+?$/);
      if (openMatch) {
        const minQuantity = Number.parseInt(openMatch[1], 10);
        if (minQuantity >= 1) {
          tiers.push({ minQuantity, maxQuantity: null, unitPrice: price });
        }
      }
    }
    return tiers;
  }

  const list = Array.isArray(raw) ? raw : isPlainObject(raw) ? [raw] : [];
  const tiers: RawVolumeTierRecord[] = [];

  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const minRaw = item.minQuantity ?? item.min_quantity ?? item.min ?? item.desde;
    const maxRaw = item.maxQuantity ?? item.max_quantity ?? item.max ?? item.hasta;
    const priceRaw = item.unitPrice ?? item.unit_price ?? item.price ?? item.precio;

    const minQuantity = Number.parseInt(String(minRaw ?? ""), 10);
    const maxQuantity =
      maxRaw !== undefined && maxRaw !== null && String(maxRaw).trim() !== ""
        ? Number.parseInt(String(maxRaw), 10)
        : null;
    const unitPrice = parseMoneyString(priceRaw);

    if (
      Number.isInteger(minQuantity) &&
      minQuantity >= 1 &&
      (maxQuantity === null || (Number.isInteger(maxQuantity) && maxQuantity >= minQuantity)) &&
      unitPrice !== null
    ) {
      tiers.push({ minQuantity, maxQuantity, unitPrice });
    }
  }

  return tiers;
}

/**
 * Parsea opciones de entrega explícitas desde feeds/APIs sin inventar tarifas.
 */
export function parseExplicitShippingOptions(
  raw: unknown
): RawShippingOptionRecord[] {
  if (raw === null || raw === undefined || raw === "") return [];

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        return parseExplicitShippingOptions(JSON.parse(trimmed));
      } catch {
        return [];
      }
    }
    return [];
  }

  const list = Array.isArray(raw) ? raw : isPlainObject(raw) ? [raw] : [];
  const options: RawShippingOptionRecord[] = [];

  for (const item of list) {
    if (!isPlainObject(item)) continue;

    const rawModality = asNonEmptyString(item.modality ?? item.modalidad);
    const rawCostType = asNonEmptyString(item.costType ?? item.cost_type ?? item.tipo_costo);

    if (!rawModality || !VALID_MODALITIES.has(rawModality)) continue;
    if (!rawCostType || !VALID_COST_TYPES.has(rawCostType)) continue;

    const modality = rawModality as DeliveryModality;
    const costType = rawCostType as ShippingCostType;

    const rawCost = item.cost ?? item.costo ?? item.price;
    const parsedCost =
      rawCost !== undefined && rawCost !== null && String(rawCost).trim() !== ""
        ? parseMoneyString(rawCost)
        : null;

    options.push({
      modality,
      costType,
      cost: costType === "no_informado" ? null : parsedCost,
      currency: asNonEmptyString(item.currency ?? item.moneda) ?? "ARS",
      estimationMethod: asNonEmptyString(
        item.estimationMethod ?? item.estimation_method ?? item.metodo_estimacion
      ),
      minOrderAmount: parseMoneyString(
        item.minOrderAmount ?? item.min_order_amount ?? item.compra_minima
      ),
      notes: asNonEmptyString(item.notes ?? item.notas),
      rawData: item,
    });
  }

  return options;
}

export function buildShippingOptionFromFlatFields(input: {
  readonly modality?: unknown;
  readonly costType?: unknown;
  readonly cost?: unknown;
  readonly currency?: unknown;
  readonly estimationMethod?: unknown;
  readonly notes?: unknown;
  readonly rawData: Record<string, unknown>;
}): RawShippingOptionRecord | null {
  const modalityStr = asNonEmptyString(input.modality);
  const costTypeStr = asNonEmptyString(input.costType);
  if (!modalityStr && !costTypeStr) return null;

  const modality: DeliveryModality =
    modalityStr && VALID_MODALITIES.has(modalityStr)
      ? (modalityStr as DeliveryModality)
      : "envio";

  if (!costTypeStr || !VALID_COST_TYPES.has(costTypeStr)) {
    return null;
  }

  const costType = costTypeStr as ShippingCostType;
  const cost =
    costType === "no_informado" ? null : parseMoneyString(input.cost);

  return {
    modality,
    costType,
    cost,
    currency: asNonEmptyString(input.currency) ?? "ARS",
    estimationMethod: asNonEmptyString(input.estimationMethod),
    notes: asNonEmptyString(input.notes),
    rawData: input.rawData,
  };
}

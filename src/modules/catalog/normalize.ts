/**
 * Helpers de limpieza y normalización básica de productos y unidades
 * de uso habitual en Argentina (g, kg, ml, l, u, pack).
 */

export type NormalizedUnit = "g" | "kg" | "ml" | "l" | "u" | "pack";

export interface NormalizedMeasure {
  readonly quantity: string;
  readonly numericQuantity: number;
  readonly presentationUnit: NormalizedUnit;
  readonly packCount?: number;
}

export interface NormalizedProductCandidate {
  readonly cleanedTitle: string;
  readonly brand: string | null;
  readonly category: string | null;
  readonly productType: string | null;
  readonly presentationUnit: NormalizedUnit | null;
  readonly quantity: string | null;
  readonly normalizedKey: string;
  readonly attributes: Record<string, unknown>;
}

const UNIT_ALIASES: Readonly<Record<string, NormalizedUnit>> = {
  g: "g",
  gr: "g",
  grs: "g",
  gramo: "g",
  gramos: "g",
  kg: "kg",
  kgr: "kg",
  kgrs: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogramo: "kg",
  kilogramos: "kg",
  ml: "ml",
  cc: "ml",
  cm3: "ml",
  mililitro: "ml",
  mililitros: "ml",
  l: "l",
  lt: "l",
  lts: "l",
  litro: "l",
  litros: "l",
  u: "u",
  un: "u",
  unid: "u",
  unidad: "u",
  unidades: "u",
  pack: "pack",
  packs: "pack",
  pck: "pack",
  bulto: "pack",
  caja: "pack",
};

/**
 * Limpia espacios repetidos, saltos de línea y signos redundantes en títulos.
 */
export function cleanProductTitle(rawTitle: string): string {
  return rawTitle
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—•|/]+|[\s\-–—•|/]+$/g, "")
    .trim();
}

/**
 * Normaliza nombres de marca (trim y colapso de espacios).
 */
export function cleanBrandName(rawBrand: string | null | undefined): string | null {
  if (!rawBrand) return null;
  const cleaned = rawBrand
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Convierte una cadena a clave comparable sin tildes ni puntuación ruidosa.
 */
export function toComparableKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Normaliza un token de unidad argentino a su representación canónica.
 */
export function normalizeUnitToken(
  rawUnit: string | null | undefined
): NormalizedUnit | null {
  if (!rawUnit) return null;
  const key = rawUnit
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return UNIT_ALIASES[key] ?? null;
}

function parseLocaleDecimal(rawNumber: string): number | null {
  const normalized = rawNumber.replace(",", ".").trim();
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function formatQuantity(value: number): string {
  // Evita ceros innecesarios a la derecha manteniendo hasta 4 decimales (`numeric(12,4)`)
  return Number(value.toFixed(4)).toString();
}

/**
 * Extrae y normaliza unidad y cantidad desde un título o campos explícitos.
 * Soporta formatos argentinos como "1,5 L", "500 grs", "1000cc", "x 6 u", "pack x12", "docena".
 */
export function normalizeArgentineMeasure(input: {
  readonly title?: string;
  readonly unit?: string | null;
  readonly quantity?: number | string | null;
}): NormalizedMeasure | null {
  // 1. Campos explícitos si fueron provistos por la fuente
  if (input.unit && input.quantity !== undefined && input.quantity !== null) {
    const unit = normalizeUnitToken(input.unit);
    const qty =
      typeof input.quantity === "number"
        ? input.quantity
        : parseLocaleDecimal(String(input.quantity));
    if (unit && qty !== null && Number.isFinite(qty) && qty > 0) {
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: unit,
      };
    }
  }

  const text = input.title ?? "";
  if (text.trim().length === 0) return null;

  // 2. Detección de pack explícito (ej. "pack x6", "pack 12", "x 6 u")
  const packMatch = text.match(
    /\b(?:pack|bulto|caja)\s*(?:x\s*)?(\d+)\b/i
  );
  const packCount = packMatch ? Number.parseInt(packMatch[1], 10) : undefined;

  // 3. Peso / volumen prioritario (ej. "1,5 lts", "500 gr", "900 ml", "1 kg", "750cc")
  //    Itera todas las coincidencias para saltar falsos positivos como "00000 l.f." (harinas/arroces),
  //    rendimientos preparados como "rinde 2L 12 g", y abreviaturas con punto como "l.f." ("largo fino").
  const weightVolRegex =
    /(\d+(?:[.,]\d+)?)\s*(kg|kgrs?|kilos?|kilogramos?|grs?|g|gramos?|lts?|l|litros?|ml|cc|cm3|mililitros?)\b(?!\.[a-z])/gi;
  for (const wvMatch of text.matchAll(weightVolRegex)) {
    const matchIndex = wvMatch.index ?? 0;
    const prefix = text.slice(Math.max(0, matchIndex - 16), matchIndex);
    if (/\brinde\s*(?:hasta\s*)?$/i.test(prefix)) {
      continue;
    }
    const qty = parseLocaleDecimal(wvMatch[1]);
    const unit = normalizeUnitToken(wvMatch[2]);
    if (qty !== null && unit) {
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: unit,
        ...(packCount && packCount > 1 ? { packCount } : {}),
      };
    }
  }

  // 4. Unidades explícitas (ej. "x 12 u", "6 unid", "24 unidades")
  const unitRegex =
    /(?:\bx\s*)?(\d+(?:[.,]\d+)?)\s*(unidades|unidad|unid|un|u)\b/i;
  const unitMatch = text.match(unitRegex);
  if (unitMatch) {
    const qty = parseLocaleDecimal(unitMatch[1]);
    if (qty !== null) {
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: "u",
        ...(packCount && packCount > 1 ? { packCount } : {}),
      };
    }
  }

  // 5. Pack sin peso/volumen (ej. "Pack x 6")
  if (packCount && packCount > 0) {
    return {
      quantity: formatQuantity(packCount),
      numericQuantity: packCount,
      presentationUnit: "pack",
      packCount,
    };
  }

  // 6. Expresión común argentina "x6" / "x 12" o "docena"
  const xCountMatch = text.match(/\bx\s*(\d+)\b/i);
  if (xCountMatch) {
    const qty = Number.parseInt(xCountMatch[1], 10);
    if (qty > 0) {
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: "u",
      };
    }
  }

  if (/\bdocena\b/i.test(text)) {
    return {
      quantity: "12",
      numericQuantity: 12,
      presentationUnit: "u",
    };
  }

  return null;
}

/**
 * Construye un candidato normalizado a partir del título crudo y metadatos opcionales.
 */
export function buildNormalizedProductCandidate(input: {
  readonly rawTitle: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly productType?: string | null;
  readonly unit?: string | null;
  readonly quantity?: number | string | null;
  readonly attributes?: Record<string, unknown>;
}): NormalizedProductCandidate {
  const cleanedTitle = cleanProductTitle(input.rawTitle);
  const brand = cleanBrandName(input.brand);
  const measure = normalizeArgentineMeasure({
    title: cleanedTitle,
    unit: input.unit,
    quantity: input.quantity,
  });

  const attributes: Record<string, unknown> = {
    ...(input.attributes ?? {}),
    ...(measure?.packCount ? { packCount: measure.packCount } : {}),
  };

  return {
    cleanedTitle,
    brand,
    category: input.category?.trim() || null,
    productType: input.productType?.trim() || null,
    presentationUnit: measure?.presentationUnit ?? null,
    quantity: measure?.quantity ?? null,
    normalizedKey: toComparableKey(cleanedTitle),
    attributes,
  };
}

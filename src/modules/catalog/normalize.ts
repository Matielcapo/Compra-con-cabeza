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
  uni: "u",
  unid: "u",
  unidad: "u",
  unidades: "u",
  ud: "u",
  uds: "u",
  rollo: "u",
  rollos: "u",
  saquito: "u",
  saquitos: "u",
  capsula: "u",
  capsulas: "u",
  sobre: "u",
  sobres: "u",
  comprimido: "u",
  comprimidos: "u",
  feta: "u",
  fetas: "u",
  panal: "u",
  panales: "u",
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

  // 2. Detección de pack explícito (ej. "pack x6", "pack 12", "caja x 15u").
  //    Evitar falsos positivos como "Doy Pack 450 ml" (donde 450 es volumen del doypack, no cantidad de unidades).
  const textWithoutDoyPack = text.replace(/\bdoy\s*pack\b/gi, "doypack");
  const packMatch = textWithoutDoyPack.match(
    /\b(?:pack|bulto|caja)\s*(?:x\s*)?(\d+)\b(?!\s*(?:kg|kgrs?|kilos?|kilogramos?|grs?|g|gramos?|lts?|l|litros?|ml|cc|cm3|mililitros?)\b)/i
  );
  const packCount = packMatch ? Number.parseInt(packMatch[1], 10) : undefined;

  // 2B. Fracciones frecuentes argentinas antes de unidad (ej. "1/2 KG", "1/4 kg", "3/4 L")
  //     Debe evaluarse antes de `weightVolRegex` para que "1/2 KG" no capture solo "2 KG".
  const fractionWeightVolRegex =
    /(?:^|[\s(xX\-])(1\s*\/\s*2|1\s*\/\s*4|3\s*\/\s*4)\s*(kg|kgrs?|kilos?|kilogramos?|grs?|g|gramos?|lts?|l|litros?|ml|cc|cm3|mililitros?)\b(?!\.[a-z])/gi;
  for (const fracMatch of text.matchAll(fractionWeightVolRegex)) {
    const matchIndex = fracMatch.index ?? 0;
    const prefix = text.slice(Math.max(0, matchIndex - 16), matchIndex + 1);
    if (/\brinde\s*(?:hasta\s*)?$/i.test(prefix)) {
      continue;
    }
    const rawFrac = fracMatch[1].replace(/\s+/g, "");
    const qty =
      rawFrac === "1/2" ? 0.5 : rawFrac === "1/4" ? 0.25 : rawFrac === "3/4" ? 0.75 : null;
    const unit = normalizeUnitToken(fracMatch[2]);
    if (qty !== null && unit) {
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: unit,
        ...(packCount && packCount > 1 ? { packCount } : {}),
      };
    }
  }

  // 3. Peso / volumen prioritario (ej. "1,5 lts", "500 gr", "900 ml", "1 kg", "750cc")
  //    Itera todas las coincidencias para saltar falsos positivos como "00000 l.f." (harinas/arroces),
  //    códigos de modelo con guion ("91LT-32DA71252V"), rendimientos preparados ("rinde 2L 12 g"),
  //    y abreviaturas con punto como "l.f." ("largo fino").
  //    En lavandinas/hipoclorito ("25g 2lt", "25g cl/l 4lt"), priorizar volumen (l/ml/cc) sobre concentración (g).
  const isBleachOrHypochlorite = /\b(?:lavandina|hipoclorito|cloro)\b/i.test(text);
  const weightVolRegex =
    /(\d+(?:[.,]\d+)?)\s*(kg|kgrs?|kilos?|kilogramos?|grs?|g|gramos?|lts?|l|litros?|ml|cc|cm3|mililitros?)\b(?!\.[a-z]|-[a-z0-9])/gi;
  const allWvMatches = [...text.matchAll(weightVolRegex)];
  const orderedWvMatches = isBleachOrHypochlorite
    ? [
        ...allWvMatches.filter((m) => {
          const u = normalizeUnitToken(m[2]);
          return u === "l" || u === "ml";
        }),
        ...allWvMatches.filter((m) => {
          const u = normalizeUnitToken(m[2]);
          return u !== "l" && u !== "ml";
        }),
      ]
    : allWvMatches;
  for (const wvMatch of orderedWvMatches) {
    const matchIndex = wvMatch.index ?? 0;
    const prefix = text.slice(Math.max(0, matchIndex - 16), matchIndex);
    if (/\brinde\s*(?:hasta\s*)?$/i.test(prefix)) {
      continue;
    }
    const qty = parseLocaleDecimal(wvMatch[1]);
    const unit = normalizeUnitToken(wvMatch[2]);
    if (qty !== null && unit) {
      let effectivePackCount = packCount;
      // Detectar multiplicador de pack al final fuera de paréntesis (ej. "150ml 12u", "500g x 20u").
      // Solo para medidas individuales en g/ml (evita multiplicar paquetes totales tipo "2KG 48 un")
      // y no aplicar cuando viene entre paréntesis como "(x24un)" de SEPA (donde el precio es por 1 unidad).
      if (!effectivePackCount && (unit === "g" || unit === "ml")) {
        const afterMatch = text.slice(matchIndex + wvMatch[0].length);
        const afterWithoutParens = afterMatch.replace(/\([^)]*\)/g, " ");
        const trailingPackMatch = afterWithoutParens.match(
          /^\s*(?:x\s*)?(\d+)\s*(?:u|un|unid|unidades)\b/i
        );
        if (trailingPackMatch) {
          const parsedCount = Number.parseInt(trailingPackMatch[1], 10);
          if (parsedCount >= 2 && parsedCount <= 500) {
            effectivePackCount = parsedCount;
          }
        }
      }
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: unit,
        ...(effectivePackCount && effectivePackCount > 1
          ? { packCount: effectivePackCount }
          : {}),
      };
    }
  }

  // 3B. Formatos pegados de rollos/unidades por longitud o hojas (ej. "4UX30MT", "6Ux50M", "4U X 30MTS", "8R X 50M")
  const stuckRollUnitRegex =
    /(?:^|[\s(xX/\-])(\d+)\s*(?:u|un|uni|unid|r|rollos?)\s*x\s*\d+(?:[.,]\d+)?\s*(?:mt|mts|m|metros?|hojas?|panos?)\b/i;
  const stuckRollMatch = text.match(stuckRollUnitRegex);
  if (stuckRollMatch) {
    const qty = parseLocaleDecimal(stuckRollMatch[1]);
    if (qty !== null) {
      return {
        quantity: formatQuantity(qty),
        numericQuantity: qty,
        presentationUnit: "u",
        ...(packCount && packCount > 1 ? { packCount } : {}),
      };
    }
  }

  // 4. Unidades explícitas (ej. "x 12 u", "X12U", "8UNI.", "6 unid", "24 unidades", "20 saquitos", "30 rollos")
  const unitRegex =
    /(?:^|[\s(/\-\[])(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(unidades|unidad|unid|uni|uds|ud|un|u|rollos?|saquitos?|c[aá]psulas?|sobres?|comprimidos?|fetas?|pa[nñ]ales?)\b(?!\.[a-z]|-[a-z0-9])/i;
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

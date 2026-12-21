import { and, eq, inArray, sql } from "drizzle-orm";

import { normalizeArgentineMeasure } from "@/modules/catalog/normalize";
import type { Database } from "@/modules/db";
import { listings, priceHistory, type DataOrigin } from "@/modules/db/schema";
import { isNonConsumableContainerTitle } from "@/modules/search-lists/unit-price";

export const CROSS_MERCHANT_OUTLIER_FLAG = "cross_merchant_price_outlier";
export const OUTLIER_LOW_FLAG = "outlier_relativo_bajo";
export const OUTLIER_HIGH_FLAG = "outlier_relativo_alto";
export const DISCREPANT_PAIR_FLAG = "par_discrepante";
export const HISTORICAL_JUMP_FLAG = "salto_historico";
export const PLACEHOLDER_PRICE_FLAG = "posible_placeholder";
export const ATYPICAL_ORIGIN_UNIT_FLAG = "unidad_atipica_origen";
export const DISCONTINUED_Z_FLAG = "possible_discontinued_erp_suffix_z";
export const LEGACY_LOW_PRICE_FLAG = "precio_atipico_bajo";

/**
 * Banderas de anomalías que se excluyen por defecto en `groupBy=product` y `POST /api/optimize`
 * (sin borrar ni alterar montos en la base de datos).
 */
export const DEFAULT_EXCLUDED_ANOMALY_FLAGS = [
  DISCONTINUED_Z_FLAG,
  LEGACY_LOW_PRICE_FLAG,
  OUTLIER_LOW_FLAG,
  OUTLIER_HIGH_FLAG,
  HISTORICAL_JUMP_FLAG,
  PLACEHOLDER_PRICE_FLAG,
] as const;

export type QualityDbExecutor = Pick<Database, "select" | "update"> & {
  readonly execute?: Database["execute"];
};

export interface OutlierCandidateRow {
  readonly id: string;
  readonly productId: string | null;
  readonly merchantId: string;
  readonly rawTitle: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly productType?: string | null;
  readonly unitPrice: number;
  readonly verificacion: string;
  readonly observedAt?: Date;
  readonly qualityFlags: readonly string[];
}

export interface PreviousPricePoint {
  readonly listingId: string;
  readonly previousPrice: number;
  readonly previousVerificacion: string;
  readonly recordedAt: Date;
}

export interface DetectedFlagEntry {
  readonly listingId: string;
  readonly flag:
    | typeof OUTLIER_LOW_FLAG
    | typeof OUTLIER_HIGH_FLAG
    | typeof DISCREPANT_PAIR_FLAG
    | typeof HISTORICAL_JUMP_FLAG
    | typeof PLACEHOLDER_PRICE_FLAG
    | typeof ATYPICAL_ORIGIN_UNIT_FLAG;
  readonly rawTitle: string;
  readonly unitPrice: number;
  readonly reason: string;
  readonly referenceValue?: number;
  readonly ratio?: number;
}

export interface FlagQualityOutliersOptions {
  readonly origen?: DataOrigin;
  readonly dryRun?: boolean;
  readonly minRatio?: number;
  readonly maxRatio?: number;
  readonly historicalMinRatio?: number;
  readonly historicalMaxRatio?: number;
  /** Si se indica (> 0), evalúa solo publicaciones actualizadas en las últimas N horas (y sus pares del mismo product_id) para escalar a 50k+ filas sin cargar toda la tabla. */
  readonly sinceHours?: number;
  /** Si es true, limita la evaluación a publicaciones online activas (`availability_status = 'disponible'`). */
  readonly onlyAvailable?: boolean;
}

export interface FlagQualityOutliersResult {
  readonly dryRun: boolean;
  readonly origen: DataOrigin;
  readonly placeholders: readonly DetectedFlagEntry[];
  readonly crossMerchantOutliers: readonly DetectedFlagEntry[];
  readonly discrepantPairs: readonly DetectedFlagEntry[];
  readonly historicalJumps: readonly DetectedFlagEntry[];
  readonly singleMerchantUnitOutliers: readonly DetectedFlagEntry[];
  readonly atypicalOriginUnits: readonly DetectedFlagEntry[];
  readonly updatedByFlag: Readonly<Record<string, number>>;
}

function computeQuantile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return Number.NaN;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return computeQuantile(sorted, 0.5);
}

function stripAccentsLower(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Detecta valores estructuralmente inválidos o placeholders evidentes
 * (`<= 0` y secuencias de dígitos idénticos de `>= 6` cifras como `999999`, `9999999`,
 * `111111`, `8888888`) sin depender de umbrales fijos en ARS afectados por la inflación
 * y sin marcar precios reales de 5 cifras como `$ 99.999`.
 */
export function isStructuralPlaceholderPrice(price: number): boolean {
  if (!Number.isFinite(price) || price <= 0) return true;
  const intPart = Math.floor(price).toString();
  // 6 o más dígitos idénticos repetidos (999999, 9999999, 111111, 8888888, etc.)
  if (/^([1-9])\1{5,}$/.test(intPart)) return true;
  return false;
}

/**
 * 1. Detector de placeholders estructurales (`<= 0`, `9999999`, `1111111`, `8888888`).
 */
export function detectStructuralPlaceholders(
  rows: readonly OutlierCandidateRow[]
): DetectedFlagEntry[] {
  const detected: DetectedFlagEntry[] = [];
  for (const row of rows) {
    if (isStructuralPlaceholderPrice(row.unitPrice)) {
      detected.push({
        listingId: row.id,
        flag: PLACEHOLDER_PRICE_FLAG,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        reason: `Precio estructuralmente inválido o placeholder (${row.unitPrice}).`,
      });
    }
  }
  return detected;
}

/**
 * Extrae el precio comparable crudo (`$/kg` o `$/l`) desde el título sin aplicar
 * ningún umbral fijo en ARS, excluyendo recipientes reutilizables de bazar.
 */
function extractRawUnitPricePerBase(row: {
  readonly rawTitle: string;
  readonly unitPrice: number;
}): { readonly baseUnit: "kg" | "l"; readonly pricePerBase: number; readonly unit: "g" | "kg" | "ml" | "l"; readonly qty: number } | null {
  if (!Number.isFinite(row.unitPrice) || row.unitPrice <= 0) return null;
  if (isNonConsumableContainerTitle(row.rawTitle)) return null;

  const measure = normalizeArgentineMeasure({ title: row.rawTitle });
  if (!measure) return null;

  let qty = measure.numericQuantity;
  if (measure.packCount && measure.packCount > 1 && measure.presentationUnit !== "pack") {
    qty *= measure.packCount;
  }
  if (!Number.isFinite(qty) || qty <= 0) return null;

  if (measure.presentationUnit === "kg") {
    return { baseUnit: "kg", pricePerBase: row.unitPrice / qty, unit: "kg", qty };
  }
  if (measure.presentationUnit === "g") {
    return { baseUnit: "kg", pricePerBase: row.unitPrice / (qty / 1000), unit: "g", qty };
  }
  if (measure.presentationUnit === "l") {
    return { baseUnit: "l", pricePerBase: row.unitPrice / qty, unit: "l", qty };
  }
  if (measure.presentationUnit === "ml") {
    return { baseUnit: "l", pricePerBase: row.unitPrice / (qty / 1000), unit: "ml", qty };
  }
  return null;
}

const FAMILY_STOPWORDS = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "con",
  "sin",
  "para",
  "por",
  "en",
  "tipo",
  "sabor",
  "clasico",
  "clasica",
  "pack",
  "bulto",
  "caja",
  "bolsa",
  "botella",
  "lata",
  "paquete",
  "paq",
  "combo",
  "oferta",
]);

const FAMILY_ALIASES: Readonly<Record<string, string>> = {
  choc: "chocolate",
  choco: "chocolate",
  chocolates: "chocolate",
  fid: "fideos",
  fideo: "fideos",
  arr: "arroz",
  jab: "jabon",
  gal: "galletitas",
  galle: "galletitas",
  galleta: "galletitas",
  galletas: "galletitas",
  deo: "desodorante",
  det: "detergente",
  acond: "acondicionador",
  shamp: "shampoo",
  limp: "limpiador",
  qso: "queso",
  dul: "dulce",
  har: "harina",
  ace: "aceite",
  lav: "lavandina",
  mant: "manteca",
  jug: "jugo",
  jugos: "jugo",
  alfaj: "alfajor",
  alfajores: "alfajor",
  caram: "caramelo",
  caramelos: "caramelo",
  yerbas: "yerba",
  vinagres: "vinagre",
  cremas: "crema",
  leches: "leche",
};

/**
 * Extrae una clave de familia/categoría dinámica desde categoría, tipo o sustantivo
 * principal del título para construir distribuciones relativas de `$/kg` y `$/l`.
 */
function extractProductFamilyKey(row: {
  readonly rawTitle: string;
  readonly category?: string | null;
  readonly productType?: string | null;
  readonly brand?: string | null;
}): string | null {
  if (row.productType && row.productType.trim().length > 0) {
    return `type:${stripAccentsLower(row.productType)}`;
  }
  if (row.category && row.category.trim().length > 0) {
    return `cat:${stripAccentsLower(row.category)}`;
  }

  const brandNorm = row.brand ? stripAccentsLower(row.brand) : "";
  const tokens = stripAccentsLower(row.rawTitle)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t));

  for (const tok of tokens) {
    if (FAMILY_STOPWORDS.has(tok)) continue;
    if (brandNorm && brandNorm.split(/\s+/).includes(tok)) continue;
    const canonical = FAMILY_ALIASES[tok] ?? tok;
    return `noun:${canonical}`;
  }

  return tokens[0] ? `noun:${FAMILY_ALIASES[tokens[0]] ?? tokens[0]}` : null;
}

/**
 * Señales explícitas de caja cerrada / exhibidor / multipack (distintas del sufijo
 * informativo de display entre paréntesis `(x24un)` que Nini usa en ventas por unidad).
 */
function hasExplicitBulkBoxSignal(rawTitle: string): boolean {
  const withoutUnitDisplayParen = rawTitle.replace(
    /\(\s*x\s*\d+\s*(?:unid(?:ades)?|un|u)\s*\)/gi,
    " "
  );
  return (
    /\b(?:caja|display|exhibidor|bulto|bolson|pallet|pack|agrup\w*)\b/i.test(
      withoutUnitDisplayParen
    ) ||
    /\b(?:x\s*\d{2,}\s*(?:u|un|unid)|(?:\d{2,})\s*(?:u|un|unid)\b)/i.test(
      withoutUnitDisplayParen
    )
  );
}

/**
 * 2. Outlier simétrico entre comercios para un mismo `product_id` (EAN-13).
 * - `>= 3` comercios: `< 0.4 * mediana` -> `outlier_relativo_bajo`, `> 2.5 * mediana` -> `outlier_relativo_alto`.
 * - `=== 2` comercios con ratio `> 2.5x`: desempata usando señal de caja/exhibidor o
 *   cercanía relativa del `$/kg` / `$/l` a la mediana de la familia/marca; si no hay desempate
 *   claro, marca ambos como `par_discrepante` para revisión.
 */
export function detectCrossMerchantPriceOutliers(
  rows: readonly OutlierCandidateRow[],
  options?: { readonly minRatio?: number; readonly maxRatio?: number }
): {
  readonly outliers: DetectedFlagEntry[];
  readonly discrepantPairs: DetectedFlagEntry[];
} {
  const minRatio = options?.minRatio ?? 0.4;
  const maxRatio = options?.maxRatio ?? 2.5;

  // Precomputar medianas de $/kg y $/l por familia y marca sobre todo el catálogo activo
  const peerUnitPricesByKey = new Map<string, number[]>();
  for (const row of rows) {
    if (
      row.qualityFlags.includes(DISCONTINUED_Z_FLAG) ||
      isStructuralPlaceholderPrice(row.unitPrice)
    ) {
      continue;
    }
    const rawComp = extractRawUnitPricePerBase(row);
    if (!rawComp) continue;
    const fam = extractProductFamilyKey(row);
    if (fam) {
      const k = `${rawComp.baseUnit}::${fam}`;
      const arr = peerUnitPricesByKey.get(k) ?? [];
      arr.push(rawComp.pricePerBase);
      peerUnitPricesByKey.set(k, arr);
    }
    if (row.brand && row.brand.trim().length > 0) {
      const bk = `${rawComp.baseUnit}::brand:${stripAccentsLower(row.brand)}`;
      const arr = peerUnitPricesByKey.get(bk) ?? [];
      arr.push(rawComp.pricePerBase);
      peerUnitPricesByKey.set(bk, arr);
    }
  }

  const getPeerMedian = (row: OutlierCandidateRow, baseUnit: "kg" | "l"): number | null => {
    const fam = extractProductFamilyKey(row);
    if (fam) {
      const vals = peerUnitPricesByKey.get(`${baseUnit}::${fam}`);
      if (vals && vals.length >= 4) return computeMedian(vals);
    }
    if (row.brand && row.brand.trim().length > 0) {
      const vals = peerUnitPricesByKey.get(
        `${baseUnit}::brand:${stripAccentsLower(row.brand)}`
      );
      if (vals && vals.length >= 4) return computeMedian(vals);
    }
    return null;
  };

  const byProduct = new Map<string, OutlierCandidateRow[]>();
  for (const row of rows) {
    if (!row.productId) continue;
    if (isStructuralPlaceholderPrice(row.unitPrice)) continue;
    if (row.qualityFlags.includes(DISCONTINUED_Z_FLAG)) continue;
    const list = byProduct.get(row.productId) ?? [];
    list.push(row);
    byProduct.set(row.productId, list);
  }

  const outliers: DetectedFlagEntry[] = [];
  const discrepantPairs: DetectedFlagEntry[] = [];

  for (const group of byProduct.values()) {
    const minRowByMerchant = new Map<string, OutlierCandidateRow>();
    for (const r of group) {
      const prev = minRowByMerchant.get(r.merchantId);
      if (!prev || r.unitPrice < prev.unitPrice) {
        minRowByMerchant.set(r.merchantId, r);
      }
    }

    const distinctCount = minRowByMerchant.size;
    if (distinctCount < 2) continue;

    if (distinctCount >= 3) {
      const allPrices = [...minRowByMerchant.values()].map((r) => r.unitPrice);
      const median = computeMedian(allPrices);
      if (median <= 0) continue;

      for (const row of group) {
        const ratio = row.unitPrice / median;
        if (ratio < minRatio) {
          outliers.push({
            listingId: row.id,
            flag: OUTLIER_LOW_FLAG,
            rawTitle: row.rawTitle,
            unitPrice: row.unitPrice,
            referenceValue: Math.round(median * 100) / 100,
            ratio: Math.round(ratio * 1000) / 1000,
            reason: `Precio ${ratio.toFixed(2)}× de la mediana entre ${distinctCount} comercios ($${median.toFixed(2)}).`,
          });
        } else if (ratio > maxRatio) {
          outliers.push({
            listingId: row.id,
            flag: OUTLIER_HIGH_FLAG,
            rawTitle: row.rawTitle,
            unitPrice: row.unitPrice,
            referenceValue: Math.round(median * 100) / 100,
            ratio: Math.round(ratio * 1000) / 1000,
            reason: `Precio ${ratio.toFixed(2)}× de la mediana entre ${distinctCount} comercios ($${median.toFixed(2)}).`,
          });
        }
      }
      continue;
    }

    // Exactamente 2 comercios: verificar si el par diverge > maxRatio (2.5x)
    const [mA, mB] = [...minRowByMerchant.values()].sort(
      (a, b) => a.unitPrice - b.unitPrice
    );
    const pairRatio = mB.unitPrice / mA.unitPrice;
    if (pairRatio <= maxRatio) continue;

    // Intento de desempate 1: señal explícita de caja/display/exhibidor solo en el más caro
    const lowHasBox = hasExplicitBulkBoxSignal(mA.rawTitle);
    const highHasBox = hasExplicitBulkBoxSignal(mB.rawTitle);

    if (highHasBox && !lowHasBox) {
      for (const row of group.filter((r) => r.merchantId === mB.merchantId)) {
        outliers.push({
          listingId: row.id,
          flag: OUTLIER_HIGH_FLAG,
          rawTitle: row.rawTitle,
          unitPrice: row.unitPrice,
          referenceValue: mA.unitPrice,
          ratio: Math.round((row.unitPrice / mA.unitPrice) * 1000) / 1000,
          reason: `Par de 2 comercios (${pairRatio.toFixed(2)}×): el más caro indica caja/display frente a unidad ($${mA.unitPrice.toFixed(2)}).`,
        });
      }
      continue;
    }

    // Intento de desempate 2: cercanía de $/kg o $/l a la mediana de la familia/marca
    const compLow = extractRawUnitPricePerBase(mA);
    const compHigh = extractRawUnitPricePerBase(mB);
    if (compLow && compHigh && compLow.baseUnit === compHigh.baseUnit) {
      const peerMedian =
        getPeerMedian(mA, compLow.baseUnit) ?? getPeerMedian(mB, compHigh.baseUnit);
      if (peerMedian && peerMedian > 0) {
        const ratioLowToPeer = compLow.pricePerBase / peerMedian;
        const ratioHighToPeer = compHigh.pricePerBase / peerMedian;
        const lowPlausible = ratioLowToPeer >= minRatio && ratioLowToPeer <= maxRatio;
        const highPlausible = ratioHighToPeer >= minRatio && ratioHighToPeer <= maxRatio;

        if (lowPlausible && !highPlausible) {
          for (const row of group.filter((r) => r.merchantId === mB.merchantId)) {
            outliers.push({
              listingId: row.id,
              flag: OUTLIER_HIGH_FLAG,
              rawTitle: row.rawTitle,
              unitPrice: row.unitPrice,
              referenceValue: mA.unitPrice,
              ratio: Math.round((row.unitPrice / mA.unitPrice) * 1000) / 1000,
              reason: `Par de 2 comercios (${pairRatio.toFixed(2)}×): el más caro excede la mediana de la familia (${ratioHighToPeer.toFixed(2)}×).`,
            });
          }
          continue;
        }
        if (highPlausible && !lowPlausible) {
          for (const row of group.filter((r) => r.merchantId === mA.merchantId)) {
            outliers.push({
              listingId: row.id,
              flag: OUTLIER_LOW_FLAG,
              rawTitle: row.rawTitle,
              unitPrice: row.unitPrice,
              referenceValue: mB.unitPrice,
              ratio: Math.round((row.unitPrice / mB.unitPrice) * 1000) / 1000,
              reason: `Par de 2 comercios (${pairRatio.toFixed(2)}×): el más barato cae por debajo de la mediana de la familia (${ratioLowToPeer.toFixed(2)}×).`,
            });
          }
          continue;
        }
      }
    }

    // Sin desempate concluyente: marcar el par para revisión (`par_discrepante`) sin asumir cuál está mal
    for (const row of group) {
      const otherPrice = row.merchantId === mA.merchantId ? mB.unitPrice : mA.unitPrice;
      discrepantPairs.push({
        listingId: row.id,
        flag: DISCREPANT_PAIR_FLAG,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        referenceValue: otherPrice,
        ratio: Math.round((row.unitPrice / otherPrice) * 1000) / 1000,
        reason: `Par de 2 comercios con brecha ${pairRatio.toFixed(2)}× sin señal concluyente de desempate.`,
      });
    }
  }

  return { outliers, discrepantPairs };
}

/**
 * 3. Salto histórico en `price_history`:
 * Si una publicación cae `< 0.3×` o salta `> 3×` respecto del último valor previo
 * registrado, marca `salto_historico` (`verificacion = 'no_verificado'`) sin borrar
 * ni alterar el historial.
 */
export function detectHistoricalPriceJumps(
  rows: readonly OutlierCandidateRow[],
  previousByListingId: ReadonlyMap<string, PreviousPricePoint>,
  options?: { readonly minRatio?: number; readonly maxRatio?: number }
): DetectedFlagEntry[] {
  const minRatio = options?.minRatio ?? 0.3;
  const maxRatio = options?.maxRatio ?? 3.0;

  const detected: DetectedFlagEntry[] = [];
  for (const row of rows) {
    if (isStructuralPlaceholderPrice(row.unitPrice)) continue;
    if (row.qualityFlags.includes(DISCONTINUED_Z_FLAG)) continue;

    const prev = previousByListingId.get(row.id);
    if (!prev || !Number.isFinite(prev.previousPrice) || prev.previousPrice <= 0) {
      continue;
    }

    const ratio = row.unitPrice / prev.previousPrice;
    if (ratio < minRatio || ratio > maxRatio) {
      detected.push({
        listingId: row.id,
        flag: HISTORICAL_JUMP_FLAG,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        referenceValue: prev.previousPrice,
        ratio: Math.round(ratio * 1000) / 1000,
        reason: `Salto brusco respecto del registro previo ($${prev.previousPrice.toFixed(2)} -> $${row.unitPrice.toFixed(2)}, ${ratio.toFixed(2)}×).`,
      });
    }
  }

  return detected;
}

/**
 * 4. Outlier estadístico por unidad comparable (`$/kg`, `$/l`) dentro de la distribución
 * actual para productos de un solo comercio (ZERO constantes fijas en ARS).
 * Usa escala logarítmica + percentiles/IQR dinámicos por familia (o distribución global
 * de la unidad base cuando la familia tiene `< 5` ítems) para atrapar tanto extremos
 * bajos (`Choc Nestle Crunch` `$900/kg`, `YERBA LIEBIG 500 kg` `$6,72/kg`) como
 * errores multiplicados/millonarios.
 */
export function detectSingleMerchantUnitPriceOutliers(
  rows: readonly OutlierCandidateRow[]
): {
  readonly unitOutliers: DetectedFlagEntry[];
  readonly atypicalOriginUnits: DetectedFlagEntry[];
} {
  const merchantCountByProduct = new Map<string, Set<string>>();
  for (const row of rows) {
    if (
      !row.productId ||
      row.qualityFlags.includes(DISCONTINUED_Z_FLAG) ||
      isStructuralPlaceholderPrice(row.unitPrice)
    ) {
      continue;
    }
    const set = merchantCountByProduct.get(row.productId) ?? new Set<string>();
    set.add(row.merchantId);
    merchantCountByProduct.set(row.productId, set);
  }

  // Construir distribuciones dinámicas en escala log10 sobre todo el catálogo activo
  const familyLogs = new Map<string, number[]>();
  const globalLogs: Record<"kg" | "l", number[]> = { kg: [], l: [] };

  const parsedEntries: Array<{
    readonly row: OutlierCandidateRow;
    readonly comp: NonNullable<ReturnType<typeof extractRawUnitPricePerBase>>;
    readonly familyKey: string | null;
  }> = [];

  for (const row of rows) {
    if (
      row.qualityFlags.includes(DISCONTINUED_Z_FLAG) ||
      isStructuralPlaceholderPrice(row.unitPrice)
    ) {
      continue;
    }
    const comp = extractRawUnitPricePerBase(row);
    if (!comp || comp.pricePerBase <= 0) continue;

    const logVal = Math.log10(comp.pricePerBase);
    globalLogs[comp.baseUnit].push(logVal);

    const familyKey = extractProductFamilyKey(row);
    if (familyKey) {
      const k = `${comp.baseUnit}::${familyKey}`;
      const arr = familyLogs.get(k) ?? [];
      arr.push(logVal);
      familyLogs.set(k, arr);
    }

    parsedEntries.push({ row, comp, familyKey });
  }

  const buildStats = (logs: readonly number[]) => {
    const sorted = [...logs].sort((a, b) => a - b);
    const q1 = computeQuantile(sorted, 0.25);
    const med = computeQuantile(sorted, 0.5);
    const q3 = computeQuantile(sorted, 0.75);
    const iqr = Math.max(q3 - q1, 0.15); // mínimo 0.15 en log10 (~1.4×) para evitar colapso si precios son idénticos
    return { count: sorted.length, q1, med, q3, iqr, medianPrice: 10 ** med };
  };

  const globalStats = {
    kg: globalLogs.kg.length >= 5 ? buildStats(globalLogs.kg) : null,
    l: globalLogs.l.length >= 5 ? buildStats(globalLogs.l) : null,
  };
  const familyStatsCache = new Map<string, ReturnType<typeof buildStats>>();

  const unitOutliers: DetectedFlagEntry[] = [];
  const atypicalOriginUnits: DetectedFlagEntry[] = [];

  for (const { row, comp, familyKey } of parsedEntries) {
    // Solo evaluar productos de un solo comercio (o sin product_id)
    if (
      row.productId &&
      (merchantCountByProduct.get(row.productId)?.size ?? 0) >= 2
    ) {
      continue;
    }

    let stats: ReturnType<typeof buildStats> | null = null;
    let scopeLabel = `global ${comp.baseUnit}`;

    if (familyKey) {
      const k = `${comp.baseUnit}::${familyKey}`;
      const rawLogs = familyLogs.get(k);
      if (rawLogs && rawLogs.length >= 5) {
        let cached = familyStatsCache.get(k);
        if (!cached) {
          cached = buildStats(rawLogs);
          familyStatsCache.set(k, cached);
        }
        stats = cached;
        scopeLabel = familyKey;
      }
    }

    if (!stats) {
      stats = globalStats[comp.baseUnit];
    }
    if (!stats) continue;

    const logVal = Math.log10(comp.pricePerBase);
    const ratio = comp.pricePerBase / stats.medianPrice;

    // En familia específica (>=5 ítems) aplicamos tukey fence log10 (2.5 IQR) + mínimo 15× bajo / 25× alto
    // (evita falsos positivos entre marcas económicas 1 L como Plusbelle/Suave y líneas premium 200 ml,
    //  atrapando igual extremos reales como Crunch $900/kg vs $25.000/kg o errores ×100).
    // En distribución global (más dispersa entre categorías) exigimos 3.0 IQR + extremo severo (<0.02× o >50×).
    const isFamilyScope = scopeLabel !== `global ${comp.baseUnit}`;
    const lowFence = isFamilyScope
      ? Math.min(stats.q1 - 2.5 * stats.iqr, stats.med - Math.log10(15))
      : Math.min(stats.q1 - 3.0 * stats.iqr, stats.med - Math.log10(50));
    const highFence = isFamilyScope
      ? Math.max(stats.q3 + 3.0 * stats.iqr, stats.med + Math.log10(25))
      : Math.max(stats.q3 + 3.0 * stats.iqr, stats.med + Math.log10(50));

    // Caso específico de error de unidad en origen (ej. "500 kg" por "500 g", "200 L" por "200 ml"):
    // si el título declara >= 50 kg o >= 50 l y cae < 0.02× de la mediana de referencia, marcar `unidad_atipica_origen`
    if (
      (comp.unit === "kg" || comp.unit === "l") &&
      comp.qty >= 50 &&
      ratio < 0.02
    ) {
      atypicalOriginUnits.push({
        listingId: row.id,
        flag: ATYPICAL_ORIGIN_UNIT_FLAG,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        referenceValue: Math.round(stats.medianPrice * 100) / 100,
        ratio: Math.round(ratio * 10000) / 10000,
        reason: `Unidad atípica en origen (${comp.qty} ${comp.unit} -> $${comp.pricePerBase.toFixed(2)}/${comp.baseUnit}, ${ratio.toFixed(4)}× de la mediana ${scopeLabel}).`,
      });
      continue;
    }

    if (logVal < lowFence) {
      unitOutliers.push({
        listingId: row.id,
        flag: OUTLIER_LOW_FLAG,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        referenceValue: Math.round(stats.medianPrice * 100) / 100,
        ratio: Math.round(ratio * 1000) / 1000,
        reason: `$/${comp.baseUnit} atípicamente bajo ($${comp.pricePerBase.toFixed(2)} vs mediana ${scopeLabel} $${stats.medianPrice.toFixed(2)}, ${ratio.toFixed(3)}×).`,
      });
    } else if (logVal > highFence) {
      unitOutliers.push({
        listingId: row.id,
        flag: OUTLIER_HIGH_FLAG,
        rawTitle: row.rawTitle,
        unitPrice: row.unitPrice,
        referenceValue: Math.round(stats.medianPrice * 100) / 100,
        ratio: Math.round(ratio * 1000) / 1000,
        reason: `$/${comp.baseUnit} atípicamente alto ($${comp.pricePerBase.toFixed(2)} vs mediana ${scopeLabel} $${stats.medianPrice.toFixed(2)}, ${ratio.toFixed(1)}×).`,
      });
    }
  }

  return { unitOutliers, atypicalOriginUnits };
}

async function applyQualityFlagToIds(
  executor: QualityDbExecutor,
  ids: readonly string[],
  flag: string
): Promise<number> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return 0;

  let updated = 0;
  const chunkSize = 150;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const rows = await executor
      .update(listings)
      .set({
        verificacion: "no_verificado",
        rawData: sql`jsonb_set(
          COALESCE(${listings.rawData}, '{}'::jsonb),
          '{qualityFlags}',
          (
            SELECT COALESCE(jsonb_agg(DISTINCT f), '[]'::jsonb)
            FROM (
              SELECT jsonb_array_elements_text(COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb)) AS f
              UNION
              SELECT ${flag}::text AS f
            ) sub
          ),
          true
        )`,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(listings.id, chunk),
          sql`(
            ${listings.verificacion} <> 'no_verificado'
            OR NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ? ${flag})
          )`
        )
      )
      .returning({ id: listings.id });
    updated += rows.length;
  }

  return updated;
}

/**
 * Audita y marca anomalías de calidad mediante detección relativa, simétrica y estructural
 * (sin umbrales fijos en ARS):
 * 1. Placeholders estructurales (`posible_placeholder`).
 * 2. Outliers simétricos entre comercios (`outlier_relativo_bajo`, `outlier_relativo_alto`, `par_discrepante`).
 * 3. Saltos bruscos respecto del historial propio (`salto_historico`).
 * 4. Outliers estadísticos de `$/kg` / `$/l` para 1 solo comercio (`outlier_relativo_bajo`, `outlier_relativo_alto`, `unidad_atipica_origen`).
 * Nunca altera ni elimina montos; soporta `dryRun: true`.
 */
export async function flagQualityOutliers(
  executor: QualityDbExecutor,
  options?: FlagQualityOutliersOptions
): Promise<FlagQualityOutliersResult> {
  const origen: DataOrigin = options?.origen ?? "real";
  const dryRun = Boolean(options?.dryRun);
  const sinceHours =
    typeof options?.sinceHours === "number" &&
    Number.isFinite(options.sinceHours) &&
    options.sinceHours > 0
      ? options.sinceHours
      : null;

  const baseWhere = [eq(listings.origen, origen), eq(listings.isActive, true)];
  if (options?.onlyAvailable) {
    baseWhere.push(eq(listings.availabilityStatus, "disponible"));
  }

  let dbRows: Array<{
    id: string;
    productId: string | null;
    merchantId: string;
    rawTitle: string;
    unitPrice: string;
    verificacion: string;
    observedAt: Date;
    rawData: Record<string, unknown>;
  }>;

  if (sinceHours !== null) {
    const cutoff = new Date(Date.now() - sinceHours * 3_600_000);
    const recentRows = await executor
      .select({
        id: listings.id,
        productId: listings.productId,
      })
      .from(listings)
      .where(and(...baseWhere, sql`${listings.updatedAt} >= ${cutoff}`));

    if (recentRows.length === 0) {
      return {
        dryRun,
        origen,
        placeholders: [],
        crossMerchantOutliers: [],
        discrepantPairs: [],
        historicalJumps: [],
        singleMerchantUnitOutliers: [],
        atypicalOriginUnits: [],
        updatedByFlag: {},
      };
    }

    const recentIds = recentRows.map((r) => r.id);
    const affectedProductIds = [
      ...new Set(
        recentRows
          .map((r) => r.productId)
          .filter((pid): pid is string => Boolean(pid))
      ),
    ];

    const scopeCond =
      affectedProductIds.length > 0
        ? sql`(${inArray(listings.id, recentIds)} OR ${inArray(listings.productId, affectedProductIds)})`
        : inArray(listings.id, recentIds);

    dbRows = await executor
      .select({
        id: listings.id,
        productId: listings.productId,
        merchantId: listings.merchantId,
        rawTitle: listings.rawTitle,
        unitPrice: listings.unitPrice,
        verificacion: listings.verificacion,
        observedAt: listings.observedAt,
        rawData: listings.rawData,
      })
      .from(listings)
      .where(and(...baseWhere, scopeCond));
  } else {
    dbRows = await executor
      .select({
        id: listings.id,
        productId: listings.productId,
        merchantId: listings.merchantId,
        rawTitle: listings.rawTitle,
        unitPrice: listings.unitPrice,
        verificacion: listings.verificacion,
        observedAt: listings.observedAt,
        rawData: listings.rawData,
      })
      .from(listings)
      .where(and(...baseWhere));
  }

  const candidates: OutlierCandidateRow[] = dbRows.map((r) => ({
    id: r.id,
    productId: r.productId,
    merchantId: r.merchantId,
    rawTitle: r.rawTitle,
    brand:
      typeof r.rawData?.brand === "string" && r.rawData.brand.trim().length > 0
        ? r.rawData.brand.trim()
        : null,
    unitPrice: Number(r.unitPrice),
    verificacion: r.verificacion,
    observedAt: r.observedAt,
    qualityFlags: Array.isArray(r.rawData?.qualityFlags)
      ? r.rawData.qualityFlags.filter((f): f is string => typeof f === "string")
      : [],
  }));

  // Cargar el último precio previo distinto/anterior en `price_history` por listing (acotado al lote evaluado)
  const previousByListingId = new Map<string, PreviousPricePoint>();
  if (candidates.length > 0) {
    const candidateIds = candidates.map((c) => c.id);
    const historyRows: Array<{
      listingId: string | null;
      price: string;
      verificacion: string;
      recordedAt: Date;
    }> = [];
    for (let i = 0; i < candidateIds.length; i += 1000) {
      const idChunk = candidateIds.slice(i, i + 1000);
      const chunkRows = await executor
        .select({
          listingId: priceHistory.listingId,
          price: priceHistory.price,
          verificacion: priceHistory.verificacion,
          recordedAt: priceHistory.recordedAt,
        })
        .from(priceHistory)
        .where(
          and(
            eq(priceHistory.origen, origen),
            inArray(priceHistory.listingId, idChunk)
          )
        );
      historyRows.push(...chunkRows);
    }

    // Agrupar por listing y buscar la observación previa más reciente antes de la actual
    const historyMap = new Map<string, Array<{ price: number; verificacion: string; recordedAt: Date }>>();
    for (const h of historyRows) {
      if (!h.listingId) continue;
      const arr = historyMap.get(h.listingId) ?? [];
      arr.push({
        price: Number(h.price),
        verificacion: h.verificacion,
        recordedAt: h.recordedAt,
      });
      historyMap.set(h.listingId, arr);
    }

    for (const cand of candidates) {
      const points = historyMap.get(cand.id);
      if (!points || points.length < 2) continue;
      points.sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
      // El punto [0] suele ser la observación actual; [1] es la observación previa más reciente
      const prev =
        points.find(
          (p, idx) =>
            idx > 0 &&
            (p.verificacion === "verificado" || idx === 1) &&
            Number.isFinite(p.price) &&
            p.price > 0
        ) ?? points[1];
      if (prev && Number.isFinite(prev.price) && prev.price > 0) {
        previousByListingId.set(cand.id, {
          listingId: cand.id,
          previousPrice: prev.price,
          previousVerificacion: prev.verificacion,
          recordedAt: prev.recordedAt,
        });
      }
    }
  }

  const placeholders = detectStructuralPlaceholders(candidates);
  const { outliers: crossMerchantOutliers, discrepantPairs } =
    detectCrossMerchantPriceOutliers(candidates, {
      minRatio: options?.minRatio,
      maxRatio: options?.maxRatio,
    });
  const historicalJumps = detectHistoricalPriceJumps(
    candidates,
    previousByListingId,
    {
      minRatio: options?.historicalMinRatio,
      maxRatio: options?.historicalMaxRatio,
    }
  );
  const { unitOutliers: singleMerchantUnitOutliers, atypicalOriginUnits } =
    detectSingleMerchantUnitPriceOutliers(candidates);

  const updatedByFlag: Record<string, number> = {};

  if (!dryRun) {
    const allFlagged = [
      ...placeholders,
      ...crossMerchantOutliers,
      ...discrepantPairs,
      ...historicalJumps,
      ...singleMerchantUnitOutliers,
      ...atypicalOriginUnits,
    ];
    const idsByFlag = new Map<string, string[]>();
    for (const entry of allFlagged) {
      const arr = idsByFlag.get(entry.flag) ?? [];
      arr.push(entry.listingId);
      idsByFlag.set(entry.flag, arr);
    }

    for (const [flag, ids] of idsByFlag.entries()) {
      updatedByFlag[flag] = await applyQualityFlagToIds(executor, ids, flag);
    }
  }

  return {
    dryRun,
    origen,
    placeholders,
    crossMerchantOutliers,
    discrepantPairs,
    historicalJumps,
    singleMerchantUnitOutliers,
    atypicalOriginUnits,
    updatedByFlag,
  };
}

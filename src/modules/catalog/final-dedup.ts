import {
  areGtin14AndEan13Compatible,
  hasPackUnitDivergence,
  isMultipackOrBulkTitle,
} from "@/modules/ingestion/vtex-expansion";

import { normalizeArgentineMeasure } from "./normalize";

export const WEIGHABLE_SECTORS = new Set<string>([
  "carniceria-y-polleria",
  "verduleria-y-fruteria",
  "quesos-y-fiambres",
  "panaderia-y-pasteleria",
]);

const CONTAINER_STOPWORDS = new Set<string>([
  "botella",
  "bot",
  "doypack",
  "doy",
  "tetra",
  "brik",
  "brick",
  "pet",
  "frasco",
  "envase",
  "pote",
  "bolsa",
  "paquete",
  "paq",
  "lata",
  "sachet",
  "estuche",
  "vidrio",
  "plastico",
  "descartable",
  "retornable",
  "no",
  "ret",
  "de",
  "la",
  "el",
  "los",
  "las",
  "del",
  "en",
  "por",
  "para",
  "al",
  "y",
  "e",
  "a",
  "x",
]);

const WEIGHABLE_STRIP_PHRASES: readonly RegExp[] = [
  /\bprecio\s+por\s+kg\b/g,
  /\bpor\s+kg\b/g,
  /\bx\s*kg\b/g,
  /\benvasado\s+al\s+vacio\b/g,
  /\bal\s+vacio\b/g,
  /\bfresco\b/g,
  /\bfresca\b/g,
  /\bespecial\b/g,
  /\bbandeja\b/g,
  /\bpieza\b/g,
  /\baprox\b/g,
];

const CRITICAL_MODIFIERS: ReadonlyArray<{ readonly key: string; readonly re: RegExp }> = [
  { key: "zero", re: /\b(?:zero|cero)\b/ },
  { key: "light", re: /\blight\b/ },
  { key: "diet", re: /\bdiet\b/ },
  { key: "sin_azucar", re: /\bsin\s+azucar(?:es)?\b/ },
  { key: "sin_sal", re: /\b(?:sin\s+sal|bajo\s+en\s+sodio|0%\s*sodio)\b/ },
  { key: "sin_tacc", re: /\b(?:sin\s+tacc|libre\s+de\s+gluten|sin\s+gluten)\b/ },
  { key: "integral", re: /\bintegral\b/ },
  { key: "descremada", re: /\b(?:descremad[ao]|desnatad[ao])\b/ },
  { key: "parcialmente_descremada", re: /\b(?:parcialmente\s+descremad[ao]|semi\s*descremad[ao])\b/ },
  { key: "entera", re: /\benter[ao]\b/ },
  { key: "deslactosada", re: /\b(?:deslactosad[ao]|sin\s+lactosa)\b/ },
  { key: "extra_virgen", re: /\bextra\s+virgen\b/ },
  { key: "con_gas", re: /\bcon\s+gas\b/ },
  { key: "sin_gas", re: /\bsin\s+gas\b/ },
  { key: "con_palo", re: /\bcon\s+palo\b/ },
  { key: "sin_palo", re: /\bsin\s+palo\b/ },
  { key: "con_hueso", re: /\bcon\s+hueso\b/ },
  { key: "sin_hueso", re: /\bsin\s+hueso\b/ },
  { key: "cachorro", re: /\b(?:cachorro|puppy|kitten|gatito)\b/ },
  { key: "adulto", re: /\b(?:adulto|adult)\b/ },
  { key: "senior", re: /\b(?:senior|maduro)\b/ },
  { key: "perro", re: /\b(?:perros?|canino)\b/ },
  { key: "gato", re: /\b(?:gatos?|felino)\b/ },
];

export interface DedupProductRow {
  readonly id: string;
  readonly name: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly gtin: string | null;
  readonly catalogStatus: string;
  readonly lockedByMaster: boolean;
  readonly storesCount: number;
  readonly medianPrice: number;
  readonly presentationUnit: string | null;
  readonly quantity: number | null;
}

export interface ConservativeSignature {
  readonly tokenBag: string;
  readonly tokenChars: number;
  readonly sizeSignature: string;
  readonly modifierSignature: string;
  readonly isMultipack: boolean;
  readonly fullKey: string;
}

export interface PlannedMerge {
  readonly sourceId: string;
  readonly targetId: string;
  readonly method: "gtin14_norm" | "token_bag_exact" | "weighable_2x_exact";
  readonly reason: string;
  readonly priceRatio: number;
}

export interface MergePlanSummary {
  readonly merges: readonly PlannedMerge[];
  readonly blockedCuratedConflicts: number;
  readonly blockedPriceRatio: number;
  readonly blockedPackDivergence: number;
}

function stripAccentsLower(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function canonicalizeMeasureSignature(title: string): {
  readonly sig: string;
  readonly canonicalUnit: "g" | "ml" | "u" | "pack" | null;
  readonly canonicalAmount: number | null;
} {
  const m = normalizeArgentineMeasure({ title });
  if (!m) return { sig: "none", canonicalUnit: null, canonicalAmount: null };

  let unit: "g" | "ml" | "u" | "pack" =
    m.presentationUnit === "kg"
      ? "g"
      : m.presentationUnit === "l"
        ? "ml"
        : m.presentationUnit;
  let amount = m.numericQuantity;
  if (m.presentationUnit === "kg") amount = Math.round(amount * 1000 * 100) / 100;
  if (m.presentationUnit === "l") amount = Math.round(amount * 1000 * 100) / 100;

  const packPart = m.packCount && m.packCount > 1 ? `x${m.packCount}` : "";
  return {
    sig: `${amount}${unit}${packPart}`,
    canonicalUnit: unit,
    canonicalAmount: amount,
  };
}

/**
 * Construye una firma conservadora de producto:
 * - Normaliza unidades a canónico (g/ml/u) y quita palabras vacías de envase.
 * - Preserva TODOS los números residuales y modificadores críticos (zero/light/sin sal/etc.).
 * - Diferencia multipacks de unidades sueltas.
 */
export function buildConservativeSignature(
  title: string,
  brand?: string | null
): ConservativeSignature {
  const lower = stripAccentsLower(title);
  const measure = canonicalizeMeasureSignature(title);
  const isMultipack = isMultipackOrBulkTitle(title);

  const modifiers: string[] = [];
  for (const mod of CRITICAL_MODIFIERS) {
    if (mod.re.test(lower)) modifiers.push(mod.key);
  }
  const modifierSignature = modifiers.sort().join("|");

  // Quitar la medida principal del texto para que "1,5 L" y "1500 ml" produzcan exactamente los mismos tokens
  const withoutMeasures = lower
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:kg|kgrs?|kilos?|kilogramos?|grs?|g|gramos?|lts?|l|litros?|ml|cc|cm3|mililitros?|unidades|unidad|unid|uni|uds|ud|un|u)\b/g,
      " "
    )
    .replace(/\b(?:1\s*\/\s*2|1\s*\/\s*4|3\s*\/\s*4)\s*(?:kg|l|lt|lts)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const rawTokens = withoutMeasures.split(/\s+/).filter(Boolean);
  const contentTokens: string[] = [];
  const residualNumbers: string[] = [];
  const SIZE_TOKENS = new Set(["s", "m", "l", "xs", "xl", "xxl", "xxxl"]);

  // Preservar calibre explícito (ej. "calibre 1", "calibre 2")
  const calibreMatch = lower.match(/\bcalibre\s*(\d+)\b/);
  if (calibreMatch) {
    residualNumbers.push(`cal:${calibreMatch[1]}`);
  }

  for (const tok of rawTokens) {
    if (/^\d+$/.test(tok)) {
      residualNumbers.push(tok);
      continue;
    }
    if (tok.length <= 1 && !SIZE_TOKENS.has(tok)) continue;
    if (CONTAINER_STOPWORDS.has(tok)) continue;
    contentTokens.push(tok);
  }

  // Si la marca no estaba en el título, sumarla para no colisionar dos marcas distintas con título genérico
  if (brand) {
    const brandTokens = stripAccentsLower(brand)
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 1 && !CONTAINER_STOPWORDS.has(t));
    for (const bt of brandTokens) {
      if (!contentTokens.includes(bt)) {
        contentTokens.push(bt);
      }
    }
  }

  const uniqueSortedTokens = [...new Set(contentTokens)].sort();
  const tokenBag = uniqueSortedTokens.join(" ");
  const tokenChars = uniqueSortedTokens.join("").length;
  const residualNumSig = [...new Set(residualNumbers)].sort().join(",");
  const sizeSignature = `${measure.sig}|n:${residualNumSig}|mp:${isMultipack ? 1 : 0}`;
  const fullKey = `${tokenBag}##${sizeSignature}##${modifierSignature}`;

  return {
    tokenBag,
    tokenChars,
    sizeSignature,
    modifierSignature,
    isMultipack,
    fullKey,
  };
}

/**
 * Firma conservadora para pesables (`2...` o unidad `kg`) en carnicería, verdulería,
 * quesos/fiambres y panadería.
 */
export function buildWeighableSignature(
  title: string,
  sectorSlug: string | null,
  gtin: string | null,
  presentationUnit: string | null
): string | null {
  if (!sectorSlug || !WEIGHABLE_SECTORS.has(sectorSlug)) return null;
  const lower = stripAccentsLower(title);
  const isWeighableGtin = Boolean(gtin && /^2\d{12}$/.test(gtin));
  const isKgUnit =
    presentationUnit === "kg" ||
    /\b(?:por\s+kg|x\s*kg|1\s*kg|kg)\b/.test(lower);
  if (!isWeighableGtin && !isKgUnit) return null;

  // No mezclar paquetes de gramos fijos (ej. 250g, 500g) ni pesos fijos distintos de 1 kg (ej. 2 kg, 2,5 kg, 3 kg, bandeja 2 kg)
  if (/\b\d+\s*(?:g|gr|grs|ml|cc)\b/.test(lower)) return null;
  for (const kgMatch of lower.matchAll(/\b(\d+(?:[.,]\d+)?)\s*kg\b/g)) {
    const val = Number(kgMatch[1].replace(",", "."));
    if (Number.isFinite(val) && Math.abs(val - 1) > 0.01) {
      return null;
    }
  }
  if (/\bcalibre\s*\d+\b/.test(lower)) return null;

  let cleaned = lower;
  for (const re of WEIGHABLE_STRIP_PHRASES) {
    cleaned = cleaned.replace(re, " ");
  }
  cleaned = cleaned
    .replace(/\b1?\s*kg\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const tokens = [
    ...new Set(
      cleaned
        .split(/\s+/)
        .filter((t) => t.length > 1 && !CONTAINER_STOPWORDS.has(t))
    ),
  ].sort();

  if (tokens.length === 0 || tokens.join("").length < 5) return null;

  const mods = CRITICAL_MODIFIERS.filter((m) => m.re.test(lower))
    .map((m) => m.key)
    .sort()
    .join("|");

  return `${sectorSlug}::kg::${tokens.join(" ")}::${mods}`;
}

function pickWinner(a: DedupProductRow, b: DedupProductRow): {
  readonly winner: DedupProductRow;
  readonly loser: DedupProductRow;
} {
  // 1) curado > no curado
  const aCur = a.catalogStatus === "curado" ? 1 : 0;
  const bCur = b.catalogStatus === "curado" ? 1 : 0;
  if (aCur !== bCur) {
    return aCur > bCur ? { winner: a, loser: b } : { winner: b, loser: a };
  }
  // 2) lockedByMaster > no locked
  const aLock = a.lockedByMaster ? 1 : 0;
  const bLock = b.lockedByMaster ? 1 : 0;
  if (aLock !== bLock) {
    return aLock > bLock ? { winner: a, loser: b } : { winner: b, loser: a };
  }
  // 3) mayor cantidad de comercios
  if (a.storesCount !== b.storesCount) {
    return a.storesCount > b.storesCount
      ? { winner: a, loser: b }
      : { winner: b, loser: a };
  }
  // 4) determinismo por ID
  return a.id.localeCompare(b.id) < 0
    ? { winner: a, loser: b }
    : { winner: b, loser: a };
}

function computePriceRatio(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(a, b) / Math.min(a, b);
}

/**
 * Planifica fusiones seguras (GTIN-14 → EAN-13, token-bag exacto, pesables `2...`)
 * garantizando:
 * - Nunca fusiona `ignorado` ni dos `curado` con datos distintos.
 * - Exige `ratio <= 2.0` y sin divergencia pack/unidad.
 * - Sin cadenas/ciclos: cada `sourceId` se fusiona una única vez hacia un `targetId` vivo.
 */
export function planConservativeMerges(
  rows: readonly DedupProductRow[]
): MergePlanSummary {
  const activeRows = rows.filter((r) => r.catalogStatus !== "ignorado");
  const mergedAway = new Set<string>();
  const merges: PlannedMerge[] = [];
  let blockedCuratedConflicts = 0;
  let blockedPriceRatio = 0;
  let blockedPackDivergence = 0;

  const tryMergePair = (
    a: DedupProductRow,
    b: DedupProductRow,
    method: PlannedMerge["method"],
    reason: string
  ): void => {
    if (a.id === b.id) return;
    if (mergedAway.has(a.id) || mergedAway.has(b.id)) return;

    if (a.catalogStatus === "curado" && b.catalogStatus === "curado") {
      blockedCuratedConflicts += 1;
      return;
    }
    if (hasPackUnitDivergence(a.name, b.name)) {
      blockedPackDivergence += 1;
      return;
    }
    const ratio = computePriceRatio(a.medianPrice, b.medianPrice);
    if (ratio > 2.0) {
      blockedPriceRatio += 1;
      return;
    }

    const { winner, loser } = pickWinner(a, b);
    mergedAway.add(loser.id);
    merges.push({
      sourceId: loser.id,
      targetId: winner.id,
      method,
      reason,
      priceRatio: Math.round(ratio * 100) / 100,
    });
  };

  // Paso 1: GTIN-14 -> EAN-13
  const ean13ByCore = new Map<string, DedupProductRow[]>();
  for (const r of activeRows) {
    if (r.gtin && /^\d{13}$/.test(r.gtin)) {
      const core = r.gtin.slice(0, 12);
      const list = ean13ByCore.get(core) ?? [];
      list.push(r);
      ean13ByCore.set(core, list);
    }
  }
  for (const r of activeRows) {
    if (!r.gtin || !/^\d{14}$/.test(r.gtin)) continue;
    const core = r.gtin.slice(1, 13);
    const matches = ean13ByCore.get(core);
    if (!matches || matches.length !== 1) continue;
    const target = matches[0];
    if (
      areGtin14AndEan13Compatible(
        r.gtin,
        target.gtin!,
        r.medianPrice,
        target.medianPrice,
        r.name,
        target.name
      )
    ) {
      tryMergePair(
        r,
        target,
        "gtin14_norm",
        `GTIN-14 ${r.gtin} compatible con EAN-13 ${target.gtin}`
      );
    }
  }

  // Paso 2: Duplicados de alta confianza con distinto EAN (título + tamaño/pack/modificadores idénticos)
  const byConservativeKey = new Map<string, { row: DedupProductRow; sig: ConservativeSignature }[]>();
  for (const r of activeRows) {
    if (mergedAway.has(r.id)) continue;
    const sig = buildConservativeSignature(r.name, r.brand);
    if (sig.tokenChars < 5 || sig.sizeSignature.startsWith("none|")) continue;
    const bucket = byConservativeKey.get(sig.fullKey) ?? [];
    bucket.push({ row: r, sig });
    byConservativeKey.set(sig.fullKey, bucket);
  }

  for (const bucket of byConservativeKey.values()) {
    if (bucket.length < 2) continue;
    // Ordenar para que el ganador quede primero
    const sorted = [...bucket].sort((x, y) => {
      const { winner } = pickWinner(x.row, y.row);
      return winner.id === x.row.id ? -1 : 1;
    });
    const anchor = sorted[0];
    for (let i = 1; i < sorted.length; i += 1) {
      const candidate = sorted[i];
      const sameSector =
        anchor.row.sectorSlug !== null &&
        anchor.row.sectorSlug === candidate.row.sectorSlug;
      if (!sameSector && anchor.sig.tokenChars < 8) continue;
      tryMergePair(
        anchor.row,
        candidate.row,
        "token_bag_exact",
        `Mismo token-bag y firma canónica (${anchor.sig.sizeSignature})`
      );
    }
  }

  // Paso 3: Pesables `2...` / kg en 4 sectores frescos
  const byWeighableKey = new Map<string, DedupProductRow[]>();
  for (const r of activeRows) {
    if (mergedAway.has(r.id)) continue;
    const wKey = buildWeighableSignature(
      r.name,
      r.sectorSlug,
      r.gtin,
      r.presentationUnit
    );
    if (!wKey) continue;
    const bucket = byWeighableKey.get(wKey) ?? [];
    bucket.push(r);
    byWeighableKey.set(wKey, bucket);
  }

  for (const [wKey, bucket] of byWeighableKey.entries()) {
    if (bucket.length < 2) continue;
    const sorted = [...bucket].sort((x, y) => {
      const { winner } = pickWinner(x, y);
      return winner.id === x.id ? -1 : 1;
    });
    const anchor = sorted[0];
    for (let i = 1; i < sorted.length; i += 1) {
      tryMergePair(
        anchor,
        sorted[i],
        "weighable_2x_exact",
        `Pesable idéntico por kg (${wKey})`
      );
    }
  }

  return {
    merges,
    blockedCuratedConflicts,
    blockedPriceRatio,
    blockedPackDivergence,
  };
}

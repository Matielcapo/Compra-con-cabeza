import { sql } from "drizzle-orm";

import { classifyProductSectorAndSubcategory } from "@/modules/catalog/sectors";
import {
  buildDedupComparisonTokens,
  computeFuzzyTokenSetSimilarity,
  extractExclusionModifiers,
  normalizeDedupTitle,
} from "@/modules/catalog/smart-dedup";
import { DEFAULT_EXCLUDED_ANOMALY_FLAGS } from "@/modules/pricing-history/quality-outliers";
import { computeComparableUnitPrice } from "@/modules/search-lists/unit-price";
import type { ComparableUnitPrice } from "@/modules/search-lists/types";

import type { NearbyAlternativeSuggestion } from "./types";

export const GROQ_EQUIVALENCE_MODEL = "llama-3.1-8b-instant";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 días
const MAX_RAM_CACHE_ENTRIES = 10_000;
const STAGE1_TOP_LIMIT = 10;
const DEFAULT_GROQ_TIMEOUT_MS = 8_000;
const CACHE_PROMPT_VERSION = "v3";

export interface NearbyCandidatePoolItem {
  readonly listingId: string;
  readonly merchantId: string;
  readonly productId: string | null;
  readonly rawTitle: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly subcategorySlug: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly unitPrice: string;
  readonly currency: string;
  readonly availabilityStatus: string;
  readonly productUrl: string | null;
  readonly cartAddUrl: string | null;
  readonly qualityFlags?: readonly string[];
}

export interface NearbyMissingTarget {
  readonly query: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly subcategorySlug: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly productId: string | null;
  /** Mediana de precio del producto original en el resto de comercios (para banda 0.4×–2.2×). */
  readonly referenceMedianPrice?: number | null;
}

export interface ParsedDimension {
  readonly dim: "mass" | "vol" | "cnt";
  readonly baseValue: number; // g, ml, u
  readonly display: string;
}

export interface Stage1ShortlistedCandidate {
  readonly candidate: NearbyCandidatePoolItem;
  readonly unitPriceNum: number;
  readonly targetDim: ParsedDimension | null;
  readonly candDim: ParsedDimension | null;
  readonly comparableUnitPrice: ComparableUnitPrice | null;
  readonly sameBrand: boolean;
  readonly sizeMatchExact: boolean;
  readonly kind: "equivalente" | "alternativa_tamano";
  readonly differenceLabel: string;
  readonly tokenScore: number;
}

export interface EquivalenceDbExecutor {
  readonly execute: (query: ReturnType<typeof sql>) => Promise<{
    readonly rows?: readonly Record<string, unknown>[];
  }>;
}

interface RamCacheEntry {
  readonly isEquivalent: boolean;
  readonly reason: string | null;
  readonly expiresAt: number;
}

const ramEquivalenceCache = new Map<string, RamCacheEntry>();

export function clearEquivalenceRamCache(): void {
  ramEquivalenceCache.clear();
}

function cachePairKey(aId: string, bId: string): string {
  return `${aId}::${bId}`;
}

function getRamCached(aId: string, bId: string): RamCacheEntry | null {
  const entry = ramEquivalenceCache.get(cachePairKey(aId, bId));
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ramEquivalenceCache.delete(cachePairKey(aId, bId));
    return null;
  }
  return entry;
}

function setRamCached(
  aId: string,
  bId: string,
  isEquivalent: boolean,
  reason: string | null
): void {
  if (ramEquivalenceCache.size >= MAX_RAM_CACHE_ENTRIES) {
    const firstKey = ramEquivalenceCache.keys().next().value;
    if (firstKey) ramEquivalenceCache.delete(firstKey);
  }
  ramEquivalenceCache.set(cachePairKey(aId, bId), {
    isEquivalent,
    reason,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

const BLOCKED_QUALITY_FLAGS = new Set<string>([
  ...DEFAULT_EXCLUDED_ANOMALY_FLAGS,
  "outlier_relativo_alto",
  "outlier_relativo_bajo",
  "posible_placeholder",
  "unidad_atipica_origen",
]);

const WEIGHABLE_SECTORS = new Set<string>([
  "carniceria-y-polleria",
  "verduleria-y-fruteria",
  "quesos-y-fiambres",
]);

const STRICT_SPECIES_STAGE_MODS = [
  "perro",
  "gato",
  "cachorro",
  "puppy",
  "kitten",
  "adulto",
  "adult",
] as const;

const STRICT_SYMMETRIC_DIETARY_MODS = [
  "sin sal",
  "bajo sodio",
  "sin tacc",
  "sin gluten",
  "zero",
  "light",
  "diet",
  "sin azucar",
  "sin lactosa",
  "descremada",
  "entera",
  "integral",
] as const;

const FLAVOR_TOKENS: readonly string[] = [
  "multifruta",
  "naranja",
  "manzana",
  "pomelo",
  "limon",
  "limonada",
  "frutilla",
  "durazno",
  "anana",
  "pera",
  "uva",
  "arandanos",
  "arandano",
  "cereza",
  "mango",
  "maracuya",
  "mandarina",
  "sandia",
  "melon",
  "kiwi",
  "vainilla",
  "chocolate",
  "dulce de leche",
  "caramelo",
  "coco",
  "banana",
  "menta",
  "frutos rojos",
  "frutos del bosque",
  "cola",
  "lima limon",
  "lima",
  "guarana",
  "tonica",
  "ahumado",
  "ahumada",
  "horneado",
  "horneada",
  "jamon",
  "queso",
  "cebolla",
  "oregano",
  "pimienta",
  "picante",
];

function normPlain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseDimensionFromText(
  text: string,
  unit?: string | null,
  qty?: string | null
): ParsedDimension | null {
  const tryConvert = (u: string, n: number): ParsedDimension | null => {
    if (!Number.isFinite(n) || n <= 0) return null;
    const ul = u.toLowerCase();
    if (ul === "kg") {
      const display = Number.isInteger(n) ? `${n} kg` : `${n.toString().replace(".", ",")} kg`;
      return { dim: "mass", baseValue: n * 1000, display };
    }
    if (ul === "g" || ul === "gr" || ul === "grs") {
      const display =
        n >= 1000
          ? `${Number((n / 1000).toFixed(2)).toString().replace(".", ",")} kg`
          : `${Math.round(n * 100) / 100} g`;
      return { dim: "mass", baseValue: n, display };
    }
    if (ul === "l" || ul === "lt" || ul === "lts") {
      const display = Number.isInteger(n) ? `${n} L` : `${n.toString().replace(".", ",")} L`;
      return { dim: "vol", baseValue: n * 1000, display };
    }
    if (ul === "ml" || ul === "cc" || ul === "cm3") {
      const display =
        n >= 1000
          ? `${Number((n / 1000).toFixed(2)).toString().replace(".", ",")} L`
          : `${Math.round(n * 100) / 100} ml`;
      return { dim: "vol", baseValue: n, display };
    }
    if (ul === "u" || ul === "un" || ul === "uni" || ul === "unid" || ul === "ud") {
      return { dim: "cnt", baseValue: n, display: `${Math.round(n)} u.` };
    }
    return null;
  };

  // Ignore "rinde 1 L" / "rinde 2 litros" so powder drinks keep their dry grams (15 g)
  const strippedRinde = text.replace(
    /\brinde\s+\d+(?:[.,]\d+)?\s*(?:l|lt|lts|litros?|ml|cc|porciones?)\b/gi,
    " "
  );
  const norm = normalizeDedupTitle(strippedRinde);
  const m = norm.match(/\b(\d+(?:\.\d+)?)\s*(kg|g|l|ml|u)\b/);
  if (m) {
    const parsed = tryConvert(m[2], Number(m[1]));
    if (parsed) return parsed;
  }
  if (unit && qty) {
    return tryConvert(unit, Number(qty));
  }
  return null;
}

function extractNormalizedMods(text: string): Set<string> {
  const norm = normalizeDedupTitle(text)
    .replace(/\bperros\b/g, "perro")
    .replace(/\bgatos\b/g, "gato")
    .replace(/\badultos\b/g, "adulto")
    .replace(/\bcachorros\b/g, "cachorro");
  return extractExclusionModifiers(norm);
}

function normalizeBrandSimple(brand: string | null | undefined): string {
  if (!brand) return "";
  return brand
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function extractDrinkFormat(text: string, dim: ParsedDimension | null): "powder" | "liquid" | null {
  const t = normPlain(text);
  if (/\b(?:en polvo|polvo para preparar|sobre|sobres|sachet polvo|instantaneo)\b/.test(t)) {
    return "powder";
  }
  if (/\b(?:botella|bot|liquido|liquida|brick|brik|tetra|lata|bidon|pet|exprimido|jugo listo|listo para tomar)\b/.test(t)) {
    return "liquid";
  }
  if (dim?.dim === "mass" && dim.baseValue <= 100) return "powder";
  if (dim?.dim === "vol") return "liquid";
  return null;
}

function extractDeliRole(text: string): string | null {
  const t = normPlain(text);
  if (/\b(?:queso|adler|finlandia|casancrem|mendicrim|muzzarella|mozzarella)\b/.test(t)) return "queso";
  if (/\b(?:pate|picadillo|pasta de)\b/.test(t)) return "pate";
  if (/\bjamon crudo\b/.test(t)) return "jamon_crudo";
  if (/\b(?:jamon cocido|jamon natural|jamon genuino|jamon feteado|jamon horneado)\b/.test(t)) {
    return "jamon_cocido";
  }
  if (/\b(?:paleta cocida|paleta)\b/.test(t)) return "paleta";
  if (/\bmortadela\b/.test(t)) return "mortadela";
  if (/\bsalame\b/.test(t)) return "salame";
  if (/\bbondiola\b/.test(t)) return "bondiola";
  if (/\bsalchichas?\b/.test(t)) return "salchicha";
  if (/\bpanceta\b/.test(t)) return "panceta";
  return null;
}

function extractCatFoodFormat(text: string, dim: ParsedDimension | null): "wet" | "dry" | null {
  const t = normPlain(text);
  if (/\b(?:humedo|humeda|pouch|sachet|sobre|sobres|lata|souffle|pate|salsa|trocitos en salsa)\b/.test(t)) {
    return "wet";
  }
  if (dim?.dim === "mass" && dim.baseValue <= 150) return "wet";
  if (dim?.dim === "mass" && dim.baseValue >= 400) return "dry";
  return null;
}

function isMarinePetFlavor(text: string): boolean {
  return /\b(?:salmon|atun|pescado|pescados|sardina|sardinas|merluza|marisco)\b/.test(normPlain(text));
}

function isLightDairyMod(text: string): boolean {
  const t = normPlain(text);
  return /\b(?:light|descremad[ao]|0%|bajo en grasas?|reducid[ao] en grasas?|bajas calorias)\b/.test(t);
}

function isSmokedVariant(text: string): boolean {
  return /\b(?:ahumad[ao])\b/.test(normPlain(text));
}

function extractDeliCutForm(text: string): "sliced" | "whole" | null {
  const t = normPlain(text);
  if (/\b(?:feteado|feteada|en fetas|fetas)\b/.test(t)) return "sliced";
  if (/\b(?:pieza|horma|entero|entera|trozo|fraccionado)\b/.test(t)) return "whole";
  return null;
}

function extractDessertType(text: string): string | null {
  const t = normPlain(text);
  if (/\bflan\b/.test(t)) return "flan";
  if (/\bgelatina\b/.test(t)) return "gelatina";
  if (/\bmousse\b/.test(t)) return "mousse";
  if (/\bbizcochuelo\b/.test(t)) return "bizcochuelo";
  if (/\bpostre\b/.test(t)) return "postre";
  return null;
}

function extractSaltGrain(text: string): string | null {
  const t = normPlain(text);
  if (/\b(?:sal\s+entrefina|entrefina|parrillera)\b/.test(t)) return "entrefina";
  if (/\b(?:sal\s+gruesa|gruesa)\b/.test(t)) return "gruesa";
  if (/\b(?:sal\s+fina|fina)\b/.test(t)) return "fina";
  return null;
}

function extractHairRole(text: string, subcat: string | null): string | null {
  const t = normPlain(text);
  if (/\b(?:shampoo|champu|shamp)\b/.test(t)) return "shampoo";
  if (/\b(?:acondicionador|acond|crema de enjuague)\b/.test(t)) return "acondicionador";
  if (/\b(?:mascara capilar|mascarilla capilar|bano de crema|tratamiento capilar)\b/.test(t)) return "mascara";
  if (/\bcrema (?:de|para) peinar\b/.test(t)) return "crema_peinar";
  if (subcat === "cabello") {
    if (/^\s*sh\b|\bsh\s+[a-z]{3,}/.test(t)) return "shampoo";
    if (/^\s*(?:aco|ac)\b|\b(?:aco|ac)\s+[a-z]{3,}/.test(t)) return "acondicionador";
  }
  return null;
}

export function extractFlavorSet(text: string): Set<string> {
  const t = normPlain(text);
  const found = new Set<string>();
  for (const fl of FLAVOR_TOKENS) {
    const escaped = fl.replace(/\s+/g, "\\s+");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(t)) {
      found.add(fl);
    }
  }
  // Normalize synonyms
  if (found.has("arandano")) {
    found.delete("arandano");
    found.add("arandanos");
  }
  if (found.has("ahumada")) {
    found.delete("ahumada");
    found.add("ahumado");
  }
  if (found.has("horneada")) {
    found.delete("horneada");
    found.add("horneado");
  }
  return found;
}

export function hasHardStage1Contradiction(params: {
  readonly targetTitle: string;
  readonly candTitle: string;
  readonly subcategorySlug: string | null;
  readonly targetDim: ParsedDimension | null;
  readonly candDim: ParsedDimension | null;
}): boolean {
  const { targetTitle, candTitle, subcategorySlug, targetDim, candDim } = params;

  // 1. Formato bebida polvo vs líquido
  if (subcategorySlug === "jugos-y-polvo" || subcategorySlug === "aguas-saborizadas") {
    const fA = extractDrinkFormat(targetTitle, targetDim);
    const fB = extractDrinkFormat(candTitle, candDim);
    if (fA && fB && fA !== fB) return true;
  }

  // 2. Fiambres: rol (paté vs jamón cocido vs crudo vs paleta) y forma (feteado vs pieza)
  if (subcategorySlug === "fiambres") {
    const rA = extractDeliRole(targetTitle);
    const rB = extractDeliRole(candTitle);
    if ((rA || rB) && rA !== rB) return true;
    const cA = extractDeliCutForm(targetTitle);
    const cB = extractDeliCutForm(candTitle);
    if (cA && cB && cA !== cB) return true;
  }

  // 3. Postres / repostería: flan vs postre vs gelatina vs mousse vs bizcochuelo
  if (
    subcategorySlug === "reposteria-y-coberturas" ||
    subcategorySlug === "postres-lacteos"
  ) {
    const dA = extractDessertType(targetTitle);
    const dB = extractDessertType(candTitle);
    if (dA && dB && dA !== dB) return true;
  }

  // 4. Sal: fina vs gruesa vs entrefina
  if (subcategorySlug === "especias-y-condimentos") {
    const sA = extractSaltGrain(targetTitle);
    const sB = extractSaltGrain(candTitle);
    if (sA && sB && sA !== sB) return true;
  }

  // 5. Cabello: shampoo vs acondicionador
  if (subcategorySlug === "cabello") {
    const hA = extractHairRole(targetTitle, subcategorySlug);
    const hB = extractHairRole(candTitle, subcategorySlug);
    if ((hA || hB) && hA !== hB) return true;
  }

  // 5b. Alimento gato/perro: seco vs húmedo/pouch (nunca mezclar bolsa seca con sobre húmedo)
  if (subcategorySlug === "alimento-gato" || subcategorySlug === "alimento-perro") {
    const fA = extractCatFoodFormat(targetTitle, targetDim);
    const fB = extractCatFoodFormat(candTitle, candDim);
    if (fA && fB && fA !== fB) return true;
  }

  // 6. Mascotas (perro vs gato, cachorro vs adulto)
  const tMods = extractNormalizedMods(targetTitle);
  const cMods = extractNormalizedMods(candTitle);
  for (const sMod of STRICT_SPECIES_STAGE_MODS) {
    const tHas = tMods.has(sMod);
    const cHas = cMods.has(sMod);
    if (tHas !== cHas) {
      const isStage =
        sMod === "adulto" ||
        sMod === "adult" ||
        sMod === "cachorro" ||
        sMod === "puppy" ||
        sMod === "kitten";
      if (!isStage) return true;
      const tBaby = tMods.has("cachorro") || tMods.has("puppy") || tMods.has("kitten");
      const cBaby = cMods.has("cachorro") || cMods.has("puppy") || cMods.has("kitten");
      const tAdult = tMods.has("adulto") || tMods.has("adult");
      const cAdult = cMods.has("adulto") || cMods.has("adult");
      if ((tBaby && !cBaby) || (cBaby && !tBaby) || (tAdult && cBaby) || (tBaby && cAdult)) {
        return true;
      }
    }
  }

  // 7. Modificadores dietarios simétricos (zero/light/sin azúcar vs regular, entera vs descremada, sin tacc, sin sal, etc.)
  // En quesos untables/blandos: agrupar light/descremado/bajo en grasas como una misma familia liviana
  if (subcategorySlug === "quesos-blandos-y-untables") {
    if (isLightDairyMod(targetTitle) !== isLightDairyMod(candTitle)) return true;
  } else {
    const isDiet = (m: Set<string>) =>
      m.has("zero") || m.has("light") || m.has("diet") || m.has("sin azucar");
    if (isDiet(tMods) !== isDiet(cMods)) return true;
  }

  for (const dMod of STRICT_SYMMETRIC_DIETARY_MODS) {
    if (dMod === "zero" || dMod === "light" || dMod === "diet" || dMod === "sin azucar") {
      continue;
    }
    if (subcategorySlug === "quesos-blandos-y-untables" && (dMod === "descremada" || dMod === "entera")) {
      continue;
    }
    if (tMods.has(dMod) !== cMods.has(dMod)) return true;
  }

  return false;
}

function buildHonestDifferenceLabel(params: {
  readonly sameBrand: boolean;
  readonly targetDim: ParsedDimension | null;
  readonly candDim: ParsedDimension | null;
  readonly sizeMatchExact: boolean;
}): { readonly kind: "equivalente" | "alternativa_tamano"; readonly label: string } {
  const { sameBrand, targetDim, candDim, sizeMatchExact } = params;
  const brandPrefix = sameBrand ? "Misma marca" : "Otra marca";

  if (targetDim && candDim && targetDim.dim === candDim.dim) {
    if (sizeMatchExact) {
      return {
        kind: "equivalente",
        label: `${brandPrefix} · Mismo tamaño (${candDim.display})`,
      };
    }
    return {
      kind: "alternativa_tamano",
      label: `${brandPrefix} · ${candDim.display} vs. ${targetDim.display}`,
    };
  }
  if (candDim) {
    return {
      kind: "equivalente",
      label: `${brandPrefix} · ${candDim.display}`,
    };
  }
  return {
    kind: "equivalente",
    label: brandPrefix,
  };
}

/**
 * ETAPA 1 — Prefiltrado determinístico estricto (embudo rápido previo a Groq).
 * Devuelve hasta `topLimit` (default 10) candidatos válidos o `[]` si ninguno pasa los guardias.
 */
export function prefilterNearbyAlternativesStage1(params: {
  readonly target: NearbyMissingTarget;
  readonly storeCandidates: readonly NearbyCandidatePoolItem[];
  readonly topLimit?: number;
}): Stage1ShortlistedCandidate[] {
  const topLimit = params.topLimit ?? STAGE1_TOP_LIMIT;
  const { target, storeCandidates } = params;

  const classifiedTarget =
    target.sectorSlug && target.subcategorySlug
      ? { sector: target.sectorSlug, subcategory: target.subcategorySlug }
      : classifyProductSectorAndSubcategory({
          title: target.query,
          brand: target.brand,
        });

  const targetSector = target.sectorSlug ?? classifiedTarget.sector;
  const targetSub = target.subcategorySlug ?? classifiedTarget.subcategory;
  if (!targetSector || !targetSub) return [];

  const targetDim = parseDimensionFromText(
    target.query,
    target.presentationUnit,
    target.quantity
  );
  const isWeighable = WEIGHABLE_SECTORS.has(targetSector);
  const targetTokens = buildDedupComparisonTokens(target.query);
  const targetBrand = normalizeBrandSimple(target.brand);
  const refMedian =
    typeof target.referenceMedianPrice === "number" &&
    Number.isFinite(target.referenceMedianPrice) &&
    target.referenceMedianPrice > 0
      ? target.referenceMedianPrice
      : null;

  const shortlisted: Stage1ShortlistedCandidate[] = [];
  const seenKeys = new Set<string>();

  for (const cand of storeCandidates) {
    if (cand.availabilityStatus !== "disponible") continue;
    if (target.productId && cand.productId === target.productId) continue;

    // Excluir outliers / placeholders
    if (cand.qualityFlags?.some((f) => BLOCKED_QUALITY_FLAGS.has(f))) continue;

    const unitPriceNum = Number(cand.unitPrice);
    if (!Number.isFinite(unitPriceNum) || unitPriceNum <= 0) continue;

    // 1. Misma taxonomía exacta: sector_slug AND subcategory_slug
    const candClassified =
      cand.sectorSlug && cand.subcategorySlug
        ? { sector: cand.sectorSlug, subcategory: cand.subcategorySlug }
        : classifyProductSectorAndSubcategory({
            title: cand.rawTitle,
            brand: cand.brand,
          });
    const candSector = cand.sectorSlug ?? candClassified.sector;
    const candSub = cand.subcategorySlug ?? candClassified.subcategory;
    if (candSector !== targetSector || candSub !== targetSub) continue;

    // 2. Misma familia de unidad y tamaño práctico dentro de 0,5× a 1,75×
    const candDim = parseDimensionFromText(
      cand.rawTitle,
      cand.presentationUnit,
      cand.quantity
    );
    let sizeMatchExact = false;

    if (targetDim && candDim) {
      // Prohibido cruzar familias (g vs ml vs u)
      if (targetDim.dim !== candDim.dim) continue;
      const sizeRatio = candDim.baseValue / Math.max(targetDim.baseValue, 1);
      if (sizeRatio < 0.5 || sizeRatio > 1.75) continue;
      const diffRatio = Math.abs(candDim.baseValue - targetDim.baseValue) / Math.max(targetDim.baseValue, 1);
      sizeMatchExact = diffRatio <= 0.02;
    } else if (!isWeighable) {
      // En productos no pesables, no aceptar candidatos si falta dimensión en alguno
      continue;
    } else {
      // Pesable fresco sin quantity: exigir coincidencia estricta del corte/variedad
      const candTok = buildDedupComparisonTokens(cand.rawTitle);
      const simCheck = computeFuzzyTokenSetSimilarity(targetTokens, candTok);
      if (simCheck.overlapRatio < 0.5) continue;
    }

    // 3. Banda de precio realista (0.4× a 2.2× de la mediana de referencia)
    if (refMedian !== null) {
      const ratio = unitPriceNum / refMedian;
      if (ratio < 0.4 || ratio > 2.2) continue;
    }

    // 4. Reglas duras de formato / tipo / dietética / especie
    if (
      hasHardStage1Contradiction({
        targetTitle: target.query,
        candTitle: cand.rawTitle,
        subcategorySlug: targetSub,
        targetDim,
        candDim,
      })
    ) {
      continue;
    }

    // 5. Coincidencia de tokens (prioridad para top 10 hacia Groq)
    const candTokens = buildDedupComparisonTokens(cand.rawTitle);
    const sim = computeFuzzyTokenSetSimilarity(targetTokens, candTokens);
    if (sim.matchedCount === 0) continue;

    const dedupeKey = cand.productId ?? cand.listingId;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const candBrand = normalizeBrandSimple(cand.brand);
    const sameBrand = Boolean(targetBrand && candBrand && targetBrand === candBrand);
    const { kind, label } = buildHonestDifferenceLabel({
      sameBrand,
      targetDim,
      candDim,
      sizeMatchExact,
    });

    const comparableUnitPrice = computeComparableUnitPrice({
      price: unitPriceNum,
      presentationUnit: cand.presentationUnit,
      quantity: cand.quantity,
      rawTitle: cand.rawTitle,
    });

    const marineBoost =
      (targetSub === "alimento-gato" || targetSub === "alimento-perro") &&
      isMarinePetFlavor(target.query) &&
      isMarinePetFlavor(cand.rawTitle)
        ? 1.5
        : 0;

    const tokenScore =
      sim.overlapRatio * 3.0 +
      Math.min(sim.matchedCount, 4) * 0.45 +
      (sizeMatchExact ? 0.6 : 0.2) +
      (!sameBrand ? 0.15 : 0) +
      marineBoost;

    shortlisted.push({
      candidate: cand,
      unitPriceNum,
      targetDim,
      candDim,
      comparableUnitPrice,
      sameBrand,
      sizeMatchExact,
      kind,
      differenceLabel: label,
      tokenScore,
    });
  }

  shortlisted.sort((a, b) => {
    if (Math.abs(b.tokenScore - a.tokenScore) > 0.05) {
      return b.tokenScore - a.tokenScore;
    }
    return a.unitPriceNum - b.unitPriceNum;
  });

  return shortlisted.slice(0, topLimit);
}

/**
 * Fallback determinístico de sabor/variante cuando Groq no está disponible,
 * vence el timeout o devuelve 429.
 */
export function filterStage1FallbackWithFlavor(
  targetTitle: string,
  shortlisted: readonly Stage1ShortlistedCandidate[]
): Stage1ShortlistedCandidate[] {
  // Alimento gato/perro marino: salmón / atún / pescado / sardina son familia compatible
  if (
    shortlisted.length > 0 &&
    (shortlisted[0].candidate.subcategorySlug === "alimento-gato" ||
      shortlisted[0].candidate.subcategorySlug === "alimento-perro") &&
    isMarinePetFlavor(targetTitle)
  ) {
    const marineMatches = shortlisted.filter((it) => isMarinePetFlavor(it.candidate.rawTitle));
    return marineMatches;
  }

  const targetFlavors = extractFlavorSet(targetTitle);
  // En jamón cocido, "jamon" es el producto mismo, no un sabor excluyente contra "ahumado"
  targetFlavors.delete("jamon");
  targetFlavors.delete("queso");
  if (targetFlavors.size === 0) return [...shortlisted];

  return shortlisted.filter((item) => {
    const candFlavors = extractFlavorSet(item.candidate.rawTitle);
    candFlavors.delete("jamon");
    candFlavors.delete("queso");
    if (candFlavors.size === 0) return false;
    for (const fl of targetFlavors) {
      if (!candFlavors.has(fl)) return false;
    }
    for (const fl of candFlavors) {
      if (!targetFlavors.has(fl)) return false;
    }
    return true;
  });
}

function toSuggestion(
  item: Stage1ShortlistedCandidate,
  overrideReason?: string | null
): NearbyAlternativeSuggestion {
  const label =
    overrideReason && overrideReason.trim().length > 0 && overrideReason.trim().length <= 60
      ? item.differenceLabel
      : item.differenceLabel;
  return {
    listingId: item.candidate.listingId,
    productId: item.candidate.productId,
    title: item.candidate.rawTitle,
    brand: item.candidate.brand,
    unitPrice: item.unitPriceNum,
    currency: item.candidate.currency,
    comparableUnitPrice: item.comparableUnitPrice,
    kind: item.kind,
    differenceLabel: label,
    productUrl: item.candidate.productUrl,
    cartAddUrl: item.candidate.cartAddUrl,
  };
}

function sortByLowestComparableUnitPrice(
  items: readonly Stage1ShortlistedCandidate[],
  targetTitle = ""
): Stage1ShortlistedCandidate[] {
  const targetWantsSmoked = isSmokedVariant(targetTitle);
  return [...items].sort((a, b) => {
    // Si el original NO es ahumado, ordenar primero opciones sin ahumar
    if (!targetWantsSmoked) {
      const aSmoked = isSmokedVariant(a.candidate.rawTitle) ? 1 : 0;
      const bSmoked = isSmokedVariant(b.candidate.rawTitle) ? 1 : 0;
      if (aSmoked !== bSmoked) return aSmoked - bSmoked;
    }
    const upA = a.comparableUnitPrice?.price ?? a.unitPriceNum;
    const upB = b.comparableUnitPrice?.price ?? b.unitPriceNum;
    if (Math.abs(upA - upB) > 0.01) return upA - upB;
    return a.unitPriceNum - b.unitPriceNum;
  });
}

/**
 * Deduplica la lista final ya ordenada por menor precio por
 * `(título normalizado, marca normalizada, dimensión normalizada)` conservando siempre la más barata.
 */
function deduplicateFinalShortlisted(
  sortedItems: readonly Stage1ShortlistedCandidate[]
): Stage1ShortlistedCandidate[] {
  const seen = new Set<string>();
  const out: Stage1ShortlistedCandidate[] = [];
  for (const item of sortedItems) {
    const titleKey = normalizeDedupTitle(item.candidate.rawTitle);
    const brandKey = normalizeBrandSimple(item.candidate.brand);
    const dimKey = item.candDim
      ? `${item.candDim.dim}:${Math.round(item.candDim.baseValue)}`
      : "";
    const dedupKey = `${titleKey}|${brandKey}|${dimKey}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(item);
  }
  return out;
}

/**
 * Helper síncrono (Etapa 1 + Fallback determinístico de sabor) para compatibilidad y tests directos.
 */
export function findNearbyAlternativesForMissingLine(params: {
  readonly target: NearbyMissingTarget;
  readonly storeCandidates: readonly NearbyCandidatePoolItem[];
  readonly maxResults?: number;
}): NearbyAlternativeSuggestion[] {
  const maxResults = params.maxResults ?? 3;
  const stage1 = prefilterNearbyAlternativesStage1({
    target: params.target,
    storeCandidates: params.storeCandidates,
    topLimit: STAGE1_TOP_LIMIT,
  });
  if (stage1.length === 0) return [];
  const filtered = filterStage1FallbackWithFlavor(params.target.query, stage1);
  return deduplicateFinalShortlisted(
    sortByLowestComparableUnitPrice(filtered, params.target.query)
  )
    .slice(0, maxResults)
    .map((s) => toSuggestion(s));
}

export interface HybridBatchLineInput {
  readonly lineId: string;
  readonly target: NearbyMissingTarget;
  readonly shortlisted: readonly Stage1ShortlistedCandidate[];
}

export interface HybridJudgeOptions {
  readonly dbExecutor?: EquivalenceDbExecutor;
  readonly apiKey?: string | null;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly maxResults?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface HybridJudgeResult {
  readonly suggestionsByLineId: ReadonlyMap<string, readonly NearbyAlternativeSuggestion[]>;
  readonly usedGroq: boolean;
  readonly groqFallbackReason: string | null;
  readonly cacheHits: number;
  readonly groqEvaluatedPairs: number;
}

interface GroqJudgeBatchResponse {
  readonly decisions?: ReadonlyArray<{
    readonly line_id?: unknown;
    readonly equivalent_ids?: unknown;
    readonly reasons?: unknown;
  }>;
}

const GROQ_SYSTEM_PROMPT = `Sos un experto en compras de supermercado argentino (CABA/AMBA).
Tu tarea es juzgar si los productos candidatos en góndola son SUSTITUTOS EQUIVALENTES FIELES de un producto faltante.

Reglas estrictas:
1. Cambiar de marca es POSITIVO y esperado (ej. Celusal <-> Dos Anclas, Tang <-> Arcor/Verao, Dia <-> Cagnoli/Paladini/Bocatti/Magret, Tonadita Cremette <-> Casancrem/Finlandia/Mendicrim/Tregar/La Paulina, Maintenance <-> Cat Chow/Whiskas/Sabrositos).
2. Exigí MISMO TIPO DE PRODUCTO:
   - "Jamón natural" en Argentina es jamón cocido: ACEPTÁ jamón cocido/genuino/premium/feteado de otra marca (ej. Cagnoli, Magret, Paladini, Bocatti, Campo Austral). RECHAZÁ paté, jamón crudo, paleta, pieza entera y queso sabor jamón.
   - Queso crema / queso untable light = queso crema / untable light o descremado de cualquier marca (NO queso duro ni queso crema entero clásico).
   - Alimento seco gato adulto salmón/atún: ACEPTÁ alimento seco gato adulto con pescado/salmón/atún/sardina (incluyendo "pescado y pollo" o bolsas de 0.5 kg a 1.5 kg). RECHAZÁ perro y alimento húmedo/pouch.
   - Flan en sobre = flan en sobre del mismo sabor (NO postre ni gelatina ni otro sabor); sal fina = sal fina (NO gruesa ni entrefina).
3. Exigí MISMO FORMATO / ESTADO (ej. jugo en polvo = jugo en polvo, NUNCA líquido/botella; feteado = feteado, NUNCA pieza entera).
4. Exigí MISMO SABOR en jugos y flanes (multifruta = multifruta, vainilla = vainilla; respetar sin tacc, zero/light, descremada, sin sal).
5. Preferí variantes sin ahumar sobre "ahumado" si el comercio ofrece ambas, y aceptá tamaños cercanos (0.5x–1.75x) priorizando menor precio por unidad ($/kg, $/L).
6. Si ningún candidato es un sustituto fiel de góndola, devolvé equivalent_ids: [].

Respondé ÚNICAMENTE JSON válido con este formato exacto:
{
  "decisions": [
    {
      "line_id": "id_linea",
      "equivalent_ids": ["cand_id_1", "cand_id_2"]
    }
  ]
}`;

async function readDbEquivalenceCache(
  executor: EquivalenceDbExecutor,
  pairs: ReadonlyArray<{ readonly aId: string; readonly bId: string }>,
  cacheModelTag: string
): Promise<Map<string, { readonly isEquivalent: boolean; readonly reason: string | null }>> {
  const out = new Map<string, { readonly isEquivalent: boolean; readonly reason: string | null }>();
  if (pairs.length === 0) return out;

  const aIds = [...new Set(pairs.map((p) => p.aId))];
  const bIds = [...new Set(pairs.map((p) => p.bId))];

  try {
    const res = await executor.execute(sql`
      SELECT product_a_id::text AS a_id, product_b_id::text AS b_id, is_equivalent, reason
      FROM product_equivalence_cache
      WHERE product_a_id = ANY(ARRAY[${sql.join(aIds.map((id) => sql`${id}::uuid`), sql`, `)}])
        AND product_b_id = ANY(ARRAY[${sql.join(bIds.map((id) => sql`${id}::uuid`), sql`, `)}])
        AND model = ${cacheModelTag}
        AND created_at >= NOW() - INTERVAL '14 days'
    `);
    for (const row of res.rows ?? []) {
      const aId = typeof row.a_id === "string" ? row.a_id : null;
      const bId = typeof row.b_id === "string" ? row.b_id : null;
      const isEq = typeof row.is_equivalent === "boolean" ? row.is_equivalent : null;
      const reason = typeof row.reason === "string" ? row.reason : null;
      if (aId && bId && isEq !== null) {
        out.set(cachePairKey(aId, bId), { isEquivalent: isEq, reason });
        setRamCached(aId, bId, isEq, reason);
      }
    }
  } catch {
    // Si la tabla todavía no existe o hay error transitorio, continuar sin romper
  }
  return out;
}

async function writeDbEquivalenceCache(
  executor: EquivalenceDbExecutor,
  entries: ReadonlyArray<{
    readonly aId: string;
    readonly bId: string;
    readonly isEquivalent: boolean;
    readonly reason: string | null;
    readonly model: string;
  }>
): Promise<void> {
  if (entries.length === 0) return;
  try {
    const valuesSql = entries.map(
      (e) =>
        sql`(${e.aId}::uuid, ${e.bId}::uuid, ${e.isEquivalent}, ${e.reason}, ${e.model}, NOW())`
    );
    await executor.execute(sql`
      INSERT INTO product_equivalence_cache (product_a_id, product_b_id, is_equivalent, reason, model, created_at)
      VALUES ${sql.join(valuesSql, sql`, `)}
      ON CONFLICT (product_a_id, product_b_id) DO UPDATE SET
        is_equivalent = EXCLUDED.is_equivalent,
        reason = EXCLUDED.reason,
        model = EXCLUDED.model,
        created_at = NOW()
    `);
  } catch {
    // Nunca fallar el request principal por un error de escritura de caché
  }
}

/**
 * ETAPA 2 — Juez semántico con Groq (`llama-3.1-8b-instant`) + Caché RAM/Neon.
 * Batchea en UNA sola llamada a Groq todos los ítems faltantes no cacheados de un comercio.
 * Si falta `GROQ_API_KEY`, vence el timeout o hay 429/error, hace fallback limpio a Etapa 1 + sabor.
 */
export async function resolveHybridNearbyAlternatives(
  lines: readonly HybridBatchLineInput[],
  options: HybridJudgeOptions = {}
): Promise<HybridJudgeResult> {
  const maxResults = options.maxResults ?? 3;
  const model =
    options.model ??
    process.env.GROQ_EQUIVALENCE_MODEL ??
    process.env.GROQ_MODEL ??
    GROQ_EQUIVALENCE_MODEL;
  const cacheModelTag = `${model}:${CACHE_PROMPT_VERSION}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS;
  const apiKey = options.apiKey !== undefined ? options.apiKey : process.env.GROQ_API_KEY ?? null;
  const fetchFn = options.fetchImpl ?? fetch;

  const suggestionsByLineId = new Map<string, readonly NearbyAlternativeSuggestion[]>();
  const nonEmptyLines = lines.filter((l) => l.shortlisted.length > 0);
  if (nonEmptyLines.length === 0) {
    return {
      suggestionsByLineId,
      usedGroq: false,
      groqFallbackReason: null,
      cacheHits: 0,
      groqEvaluatedPairs: 0,
    };
  }

  // 1. Consultar caché RAM y preparar pares pendientes para caché DB
  const resolvedVerdicts = new Map<string, { readonly isEquivalent: boolean; readonly reason: string | null }>();
  const dbLookupPairs: Array<{ readonly aId: string; readonly bId: string }> = [];
  let cacheHits = 0;

  for (const line of nonEmptyLines) {
    const aId = line.target.productId;
    if (!aId) continue;
    for (const item of line.shortlisted) {
      const bId = item.candidate.productId;
      if (!bId) continue;
      const ramHit = getRamCached(aId, bId);
      if (ramHit) {
        resolvedVerdicts.set(cachePairKey(aId, bId), {
          isEquivalent: ramHit.isEquivalent,
          reason: ramHit.reason,
        });
        cacheHits += 1;
      } else {
        dbLookupPairs.push({ aId, bId });
      }
    }
  }

  if (options.dbExecutor && dbLookupPairs.length > 0) {
    const dbHits = await readDbEquivalenceCache(options.dbExecutor, dbLookupPairs, cacheModelTag);
    for (const [k, v] of dbHits.entries()) {
      resolvedVerdicts.set(k, v);
      cacheHits += 1;
    }
  }

  // 2. Construir lote de candidatos sin veredicto en caché
  const uncachedBatch: Array<{
    readonly lineId: string;
    readonly target: NearbyMissingTarget;
    readonly uncachedItems: Stage1ShortlistedCandidate[];
  }> = [];
  let groqEvaluatedPairs = 0;

  for (const line of nonEmptyLines) {
    const aId = line.target.productId;
    const uncachedItems = line.shortlisted.filter((item) => {
      const bId = item.candidate.productId;
      if (!aId || !bId) return true;
      return !resolvedVerdicts.has(cachePairKey(aId, bId));
    });
    if (uncachedItems.length > 0) {
      uncachedBatch.push({
        lineId: line.lineId,
        target: line.target,
        uncachedItems,
      });
      groqEvaluatedPairs += uncachedItems.length;
    }
  }

  let usedGroq = false;
  let groqFallbackReason: string | null = null;
  const groqApprovedByLine = new Map<string, Set<string>>();
  const newCacheWrites: Array<{
    readonly aId: string;
    readonly bId: string;
    readonly isEquivalent: boolean;
    readonly reason: string | null;
    readonly model: string;
  }> = [];

  if (uncachedBatch.length > 0) {
    if (!apiKey || apiKey.trim().length === 0) {
      groqFallbackReason = "missing_groq_api_key";
    } else {
      const userPayload = uncachedBatch.map((b) => {
        const tDim = parseDimensionFromText(
          b.target.query,
          b.target.presentationUnit,
          b.target.quantity
        );
        return {
          line_id: b.lineId,
          missing_product: {
            name: b.target.query,
            brand: b.target.brand,
            size: tDim?.display ?? null,
            subcategory: b.target.subcategorySlug,
          },
          candidates: b.uncachedItems.map((it) => ({
            id: it.candidate.productId ?? it.candidate.listingId,
            name: it.candidate.rawTitle,
            brand: it.candidate.brand,
            size: it.candDim?.display ?? null,
            price_ars: it.unitPriceNum,
          })),
        };
      });

      const requestBody: Record<string, unknown> = {
        model,
        temperature: 0,
        max_completion_tokens: 1200,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: GROQ_SYSTEM_PROMPT },
          {
            role: "user",
            content: JSON.stringify({ items: userPayload }),
          },
        ],
      };
      if (model.includes("gpt-oss") || model.includes("qwen")) {
        requestBody.reasoning_effort = "low";
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchFn(GROQ_CHAT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey.trim()}`,
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });

        if (!response.ok) {
          groqFallbackReason = `groq_http_${response.status}`;
        } else {
          const json = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const content = json.choices?.[0]?.message?.content;
          if (!content) {
            groqFallbackReason = "groq_empty_content";
          } else {
            const parsed = JSON.parse(content) as GroqJudgeBatchResponse;
            if (!Array.isArray(parsed.decisions)) {
              groqFallbackReason = "groq_invalid_schema";
            } else {
              usedGroq = true;
              for (const dec of parsed.decisions) {
                if (typeof dec.line_id !== "string") continue;
                const eqSet = new Set<string>();
                if (Array.isArray(dec.equivalent_ids)) {
                  for (const id of dec.equivalent_ids) {
                    if (typeof id === "string") eqSet.add(id);
                  }
                }
                groqApprovedByLine.set(dec.line_id, eqSet);
              }

              // Persistir veredictos (positivos y negativos) en RAM y Neon
              for (const b of uncachedBatch) {
                const aId = b.target.productId;
                const approvedSet = groqApprovedByLine.get(b.lineId) ?? new Set<string>();
                for (const it of b.uncachedItems) {
                  const candKey = it.candidate.productId ?? it.candidate.listingId;
                  const isEq = approvedSet.has(candKey);
                  if (aId && it.candidate.productId) {
                    setRamCached(aId, it.candidate.productId, isEq, null);
                    resolvedVerdicts.set(cachePairKey(aId, it.candidate.productId), {
                      isEquivalent: isEq,
                      reason: null,
                    });
                    newCacheWrites.push({
                      aId,
                      bId: it.candidate.productId,
                      isEquivalent: isEq,
                      reason: null,
                      model: cacheModelTag,
                    });
                  }
                }
              }
            }
          }
        }
      } catch (err: unknown) {
        groqFallbackReason =
          err instanceof DOMException && err.name === "AbortError"
            ? "groq_timeout"
            : "groq_network_error";
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (options.dbExecutor && newCacheWrites.length > 0) {
    await writeDbEquivalenceCache(options.dbExecutor, newCacheWrites);
  }

  // 3. Ensamblar resultados finales por línea, ordenados por menor precio unitario comparable
  for (const line of nonEmptyLines) {
    const aId = line.target.productId;
    const approvedItems: Stage1ShortlistedCandidate[] = [];

    if (groqFallbackReason) {
      // Fallback limpio: usar caché existente para pares cacheados y filtro estricto de sabor para el resto
      const uncachedForFallback: Stage1ShortlistedCandidate[] = [];
      for (const it of line.shortlisted) {
        const bId = it.candidate.productId;
        const cached = aId && bId ? resolvedVerdicts.get(cachePairKey(aId, bId)) : undefined;
        if (cached) {
          if (cached.isEquivalent) approvedItems.push(it);
        } else {
          uncachedForFallback.push(it);
        }
      }
      approvedItems.push(
        ...filterStage1FallbackWithFlavor(line.target.query, uncachedForFallback)
      );
    } else {
      const groqSet = groqApprovedByLine.get(line.lineId);
      for (const it of line.shortlisted) {
        const bId = it.candidate.productId;
        const cached = aId && bId ? resolvedVerdicts.get(cachePairKey(aId, bId)) : undefined;
        if (cached) {
          if (cached.isEquivalent) approvedItems.push(it);
        } else if (groqSet) {
          const candKey = bId ?? it.candidate.listingId;
          if (groqSet.has(candKey)) approvedItems.push(it);
        }
      }
    }

    const sorted = deduplicateFinalShortlisted(
      sortByLowestComparableUnitPrice(approvedItems, line.target.query)
    )
      .slice(0, maxResults)
      .map((s) => toSuggestion(s));
    suggestionsByLineId.set(line.lineId, sorted);
  }

  return {
    suggestionsByLineId,
    usedGroq,
    groqFallbackReason,
    cacheHits,
    groqEvaluatedPairs,
  };
}

import { classifyProductSectorAndSubcategory } from "@/modules/catalog/sectors";
import {
  buildDedupComparisonTokens,
  computeFuzzyTokenSetSimilarity,
  extractExclusionModifiers,
  normalizeDedupTitle,
} from "@/modules/catalog/smart-dedup";
import { computeComparableUnitPrice } from "@/modules/search-lists/unit-price";
import type { NearbyAlternativeSuggestion } from "./types";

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
}

export interface NearbyMissingTarget {
  readonly query: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly subcategorySlug: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly productId: string | null;
}

interface ParsedDimension {
  readonly dim: "mass" | "vol" | "cnt";
  readonly baseValue: number; // g, ml, u
  readonly display: string;
}

const STRICT_SPECIES_STAGE_MODS = [
  "perro",
  "gato",
  "cachorro",
  "puppy",
  "kitten",
  "adulto",
  "adult",
] as const;

const STRICT_DIETARY_MODS = [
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
] as const;

function parseDimensionFromText(
  text: string,
  unit?: string | null,
  qty?: string | null
): ParsedDimension | null {
  const tryConvert = (u: string, n: number): ParsedDimension | null => {
    if (!Number.isFinite(n) || n <= 0) return null;
    const ul = u.toLowerCase();
    if (ul === "kg") {
      return { dim: "mass", baseValue: n * 1000, display: `${n} kg` };
    }
    if (ul === "g" || ul === "gr" || ul === "grs") {
      return {
        dim: "mass",
        baseValue: n,
        display: n >= 1000 ? `${Number((n / 1000).toFixed(2))} kg` : `${n} g`,
      };
    }
    if (ul === "l" || ul === "lt" || ul === "lts") {
      return { dim: "vol", baseValue: n * 1000, display: `${n} L` };
    }
    if (ul === "ml" || ul === "cc") {
      return {
        dim: "vol",
        baseValue: n,
        display: n >= 1000 ? `${Number((n / 1000).toFixed(2))} L` : `${n} ml`,
      };
    }
    if (ul === "u" || ul === "un" || ul === "ud") {
      return { dim: "cnt", baseValue: n, display: `${n} u.` };
    }
    return null;
  };

  const norm = normalizeDedupTitle(text);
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

/**
 * Busca hasta `maxResults` (default 3) alternativas cercanas en stock dentro de la MISMA tienda
 * para un ítem `No encontrado` en `POST /api/optimize`.
 * - Nunca altera el total principal ni la cobertura.
 * - Respeta estrictamente especie (`perro`/`gato`), etapa (`cachorro`/`adulto`) y modificadores dietarios pedidos.
 * - Clasifica `±20%` de tamaño como `equivalente` y fuera de `±20%` como `alternativa_tamano`.
 */
export function findNearbyAlternativesForMissingLine(params: {
  readonly target: NearbyMissingTarget;
  readonly storeCandidates: readonly NearbyCandidatePoolItem[];
  readonly maxResults?: number;
}): NearbyAlternativeSuggestion[] {
  const maxResults = params.maxResults ?? 3;
  const { target, storeCandidates } = params;

  // Resolver sector/subcategoría del ítem pedido
  const classifiedTarget =
    target.sectorSlug && target.subcategorySlug
      ? { sector: target.sectorSlug, subcategory: target.subcategorySlug }
      : classifyProductSectorAndSubcategory({
          title: target.query,
          brand: target.brand,
        });

  const targetSector = target.sectorSlug ?? classifiedTarget.sector;
  const targetSub = target.subcategorySlug ?? classifiedTarget.subcategory;
  if (!targetSector) return [];

  const targetMods = extractNormalizedMods(target.query);
  const targetTokens = buildDedupComparisonTokens(target.query);
  const targetDim = parseDimensionFromText(
    target.query,
    target.presentationUnit,
    target.quantity
  );
  const targetBrand = normalizeBrandSimple(target.brand);

  const scored: Array<{
    readonly score: number;
    readonly item: NearbyAlternativeSuggestion;
  }> = [];
  const seenKeys = new Set<string>();

  for (const cand of storeCandidates) {
    if (cand.availabilityStatus !== "disponible") continue;
    if (target.productId && cand.productId === target.productId) continue;

    // 1. Misma subcategoría (o mismo sector si el original no tiene subcategoría)
    const candClassified =
      cand.sectorSlug && cand.subcategorySlug
        ? { sector: cand.sectorSlug, subcategory: cand.subcategorySlug }
        : classifyProductSectorAndSubcategory({
            title: cand.rawTitle,
            brand: cand.brand,
          });
    const candSector = cand.sectorSlug ?? candClassified.sector;
    const candSub = cand.subcategorySlug ?? candClassified.subcategory;

    if (targetSub) {
      if (candSub !== targetSub) continue;
    } else if (candSector !== targetSector) {
      continue;
    }

    // 2. Respeto estricto de especie (perro/gato) y etapa (cachorro/adulto)
    const candMods = extractNormalizedMods(cand.rawTitle);
    let incompatible = false;
    for (const sMod of STRICT_SPECIES_STAGE_MODS) {
      const tHas = targetMods.has(sMod);
      const cHas = candMods.has(sMod);
      // Si el original pide explícitamente perro/gato/cachorro/adulto, el candidato no puede cruzar al opuesto
      if (tHas !== cHas) {
        // Excepción menor: si el original dice "adulto" y el candidato no menciona etapa ni "cachorro"/"puppy"/"kitten", tolerar solo si es misma especie
        const isStage =
          sMod === "adulto" || sMod === "adult" || sMod === "cachorro" || sMod === "puppy" || sMod === "kitten";
        if (!isStage) {
          incompatible = true;
          break;
        }
        const tIsBaby = targetMods.has("cachorro") || targetMods.has("puppy") || targetMods.has("kitten");
        const cIsBaby = candMods.has("cachorro") || candMods.has("puppy") || candMods.has("kitten");
        const tIsAdult = targetMods.has("adulto") || targetMods.has("adult");
        const cIsAdult = candMods.has("adulto") || candMods.has("adult");
        if ((tIsBaby && !cIsBaby) || (cIsBaby && !tIsBaby) || (tIsAdult && cIsBaby) || (tIsBaby && cIsAdult)) {
          incompatible = true;
          break;
        }
      }
    }
    if (incompatible) continue;

    // 3. Respeto estricto de modificadores dietarios pedidos por el ítem original
    for (const dMod of STRICT_DIETARY_MODS) {
      if (targetMods.has(dMod) && !candMods.has(dMod)) {
        incompatible = true;
        break;
      }
    }
    if (incompatible) continue;

    // 4. Coincidencia de tokens + cercanía de tamaño
    const candTokens = buildDedupComparisonTokens(cand.rawTitle);
    const sim = computeFuzzyTokenSetSimilarity(targetTokens, candTokens);
    if (sim.matchedCount === 0) continue;

    const candDim = parseDimensionFromText(
      cand.rawTitle,
      cand.presentationUnit,
      cand.quantity
    );
    const candBrand = normalizeBrandSimple(cand.brand);
    const sameBrand = Boolean(targetBrand && candBrand && targetBrand === candBrand);

    let kind: "equivalente" | "alternativa_tamano" = "equivalente";
    let sizeScore = 0.25;
    let differenceLabel = sameBrand
      ? "Otro sabor/modelo"
      : "Otra marca · mismo tamaño";

    if (targetDim && candDim && targetDim.dim === candDim.dim) {
      const diffRatio =
        Math.abs(candDim.baseValue - targetDim.baseValue) /
        Math.max(targetDim.baseValue, 1);
      if (diffRatio <= 0.2) {
        kind = "equivalente";
        sizeScore = 1 - diffRatio;
        differenceLabel = sameBrand
          ? "Otro sabor/modelo"
          : "Otra marca · mismo tamaño";
      } else {
        kind = "alternativa_tamano";
        sizeScore = Math.max(0.1, 0.6 - Math.min(diffRatio, 3) * 0.15);
        differenceLabel = `Otro tamaño (${candDim.display} vs. ${targetDim.display})`;
      }
    } else if (targetDim && !candDim) {
      differenceLabel = sameBrand ? "Otro sabor/modelo" : "Otra marca";
    }

    const dedupeKey = cand.productId ?? cand.listingId;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const unitPriceNum = Number(cand.unitPrice);
    if (!Number.isFinite(unitPriceNum) || unitPriceNum <= 0) continue;

    const comparableUnitPrice = computeComparableUnitPrice({
      price: unitPriceNum,
      presentationUnit: cand.presentationUnit,
      quantity: cand.quantity,
      rawTitle: cand.rawTitle,
    });

    const totalScore =
      sim.overlapRatio * 3.0 +
      Math.min(sim.matchedCount, 4) * 0.4 +
      sizeScore * 1.5 +
      (sameBrand ? 0.35 : 0);

    scored.push({
      score: totalScore,
      item: {
        listingId: cand.listingId,
        productId: cand.productId,
        title: cand.rawTitle,
        brand: cand.brand,
        unitPrice: unitPriceNum,
        currency: cand.currency,
        comparableUnitPrice,
        kind,
        differenceLabel,
        productUrl: cand.productUrl,
        cartAddUrl: cand.cartAddUrl,
      },
    });
  }

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 0.05) return b.score - a.score;
    return a.item.unitPrice - b.item.unitPrice;
  });

  return scored.slice(0, maxResults).map((s) => s.item);
}

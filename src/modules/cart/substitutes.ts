import { isMultipackOrBulkTitle } from "@/modules/ingestion/vtex-expansion";
import { DEFAULT_EXCLUDED_ANOMALY_FLAGS } from "@/modules/pricing-history/quality-outliers";

export interface SubstituteProductInfo {
  readonly productId: string;
  readonly name: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly subcategorySlug: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: number | null;
}

export interface SubstituteMerchantCandidate extends SubstituteProductInfo {
  readonly merchantId: string;
  readonly price: number;
  readonly sourceUrl: string | null;
  readonly qualityFlags?: readonly string[];
}

export interface SubstituteCandidate {
  readonly productId: string;
  readonly name: string;
  readonly brand: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: number | null;
  readonly price: number;
  readonly unitPrice: number | null;
  readonly referenceMedianPrice: number;
  readonly priceDelta: number;
  readonly priceDeltaPct: number;
  readonly sizeMatch: "exact" | "similar";
  readonly sourceUrl: string | null;
  readonly reason: string;
}

const WEIGHABLE_SECTORS = new Set<string>([
  "verduleria-y-fruteria",
  "carniceria-y-polleria",
  "quesos-y-fiambres",
]);

const GENERIC_BRANDS = new Set<string>([
  "generico",
  "sin marca",
  "verduleria propia",
  "pescaderia propia",
]);

const BLOCKED_FLAGS_SET = new Set<string>([
  ...DEFAULT_EXCLUDED_ANOMALY_FLAGS,
  "outlier_relativo_alto",
  "outlier_relativo_bajo",
  "posible_placeholder",
  "unidad_atipica_origen",
]);

const STOPWORDS = new Set<string>([
  "de",
  "del",
  "la",
  "el",
  "los",
  "las",
  "en",
  "con",
  "para",
  "por",
  "al",
  "y",
  "e",
  "a",
  "x",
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
  "caja",
  "vidrio",
  "plastico",
  "retornable",
  "descartable",
  "clasico",
  "clasica",
  "tradicional",
  "original",
  "especial",
  "fresco",
  "fresca",
  "envasado",
  "vacio",
  "bandeja",
  "pieza",
  "familiar",
]);

function norm(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isGenericBrand(brand: string | null | undefined): boolean {
  if (!brand) return true;
  const cleaned = norm(brand)
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length === 0 || GENERIC_BRANDS.has(cleaned);
}

export function areSameRealBrand(
  brandA: string | null | undefined,
  brandB: string | null | undefined
): boolean {
  if (isGenericBrand(brandA) || isGenericBrand(brandB)) return false;
  const a = norm(brandA!).replace(/[^a-z0-9]+/g, "");
  const b = norm(brandB!).replace(/[^a-z0-9]+/g, "");
  return a.length > 0 && a === b;
}

interface CanonicalMeasure {
  readonly family: "mass" | "volume" | "unit" | "pack";
  readonly baseAmount: number; // g, ml, u, pack
  readonly display: string;
}

function toCanonicalMeasure(
  unit: string | null | undefined,
  quantity: number | null | undefined
): CanonicalMeasure | null {
  if (!unit || quantity == null || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  const u = unit.trim().toLowerCase();
  if (u === "kg") {
    return { family: "mass", baseAmount: quantity * 1000, display: `${quantity} kg` };
  }
  if (u === "g" || u === "gr" || u === "grs") {
    return { family: "mass", baseAmount: quantity, display: `${quantity} g` };
  }
  if (u === "l" || u === "lt" || u === "lts") {
    return { family: "volume", baseAmount: quantity * 1000, display: `${quantity} l` };
  }
  if (u === "ml" || u === "cc" || u === "cm3") {
    return { family: "volume", baseAmount: quantity, display: `${quantity} ml` };
  }
  if (u === "u" || u === "un" || u === "unid") {
    return { family: "unit", baseAmount: quantity, display: `${quantity} u` };
  }
  if (u === "pack") {
    return { family: "pack", baseAmount: quantity, display: `${quantity} pack` };
  }
  return null;
}

function computeComparableUnitPrice(
  price: number,
  measure: CanonicalMeasure | null
): number | null {
  if (!measure || measure.baseAmount <= 0) return null;
  if (measure.family === "mass" || measure.family === "volume") {
    // $/kg o $/L
    return round2((price / measure.baseAmount) * 1000);
  }
  return round2(price / measure.baseAmount);
}

function extractHairRole(text: string, subcategorySlug: string | null): string | null {
  if (/\b(?:shampoo|champu|shamp)\b/.test(text)) return "shampoo";
  if (/\b(?:acondicionador|acond|crema\s+de\s+enjuague)\b/.test(text)) return "acondicionador";
  if (/\b(?:mascara\s+capilar|mascarilla\s+capilar|bano\s+de\s+crema|tratamiento\s+capilar)\b/.test(text)) return "mascara";
  if (/\bcrema\s+(?:de|para)\s+peinar\b/.test(text)) return "crema_peinar";
  if (subcategorySlug === "cabello") {
    if (/^\s*sh\b|\bsh\s+[a-z]{3,}/.test(text)) return "shampoo";
    if (/^\s*(?:aco|ac)\b|\b(?:aco|ac)\s+[a-z]{3,}/.test(text)) return "acondicionador";
  }
  return null;
}

function extractMilkFat(text: string): string | null {
  if (/\b(?:parcialmente\s+descremad[ao]|semi\s*descremad[ao])\b/.test(text)) return "parcialmente_descremada";
  if (/\b(?:descremad[ao]|desnatad[ao])\b/.test(text)) return "descremada";
  if (/\benter[ao]\b/.test(text)) return "entera";
  return null;
}

function extractBeerStyle(text: string): string | null {
  if (/\b(?:0\.0|0,0|sin\s+alcohol)\b/.test(text)) return "sin_alcohol";
  if (/\bipa\b/.test(text)) return "ipa";
  if (/\b(?:negra|stout|porter)\b/.test(text)) return "negra";
  if (/\b(?:roja|red|amber)\b/.test(text)) return "roja";
  if (/\b(?:rubia|lager|golden|pilsen)\b/.test(text)) return "rubia";
  return null;
}

function extractPetSpecies(text: string): string | null {
  const hasDog = /\b(?:perros?|canino|cachorros?|dog)\b/.test(text);
  const hasCat = /\b(?:gatos?|felino|gatitos?|kitten|cat)\b/.test(text);
  if (hasDog && !hasCat) return "perro";
  if (hasCat && !hasDog) return "gato";
  return null;
}

function extractPetStage(text: string): string | null {
  if (/\b(?:cachorros?|puppy|kitten|gatitos?)\b/.test(text)) return "cachorro";
  if (/\b(?:senior|maduro|edad\s+avanzada)\b/.test(text)) return "senior";
  if (/\b(?:adultos?|adult)\b/.test(text)) return "adulto";
  return null;
}

function extractSizeGrade(text: string): string | null {
  // Strip numeric measures like "1 l", "500 ml", "2 m" before checking clothing/diaper/pet size grades
  const withoutMeasures = text.replace(
    /\b\d+(?:[.,]\d+)?\s*(?:l|lt|lts|ml|cc|m|mt|mts|cm|mm|g|gr|grs|kg)\b/gi,
    " "
  );
  const explicit = withoutMeasures.match(
    /\b(?:talle|tamano|size)\s*(xxxl|xxl|xl|xs|[sml])\b/i
  );
  if (explicit) return explicit[1].toLowerCase();
  const wide = withoutMeasures.match(/\b(xxxl|xxl|xl|xs)\b/i);
  if (wide) return wide[1].toLowerCase();
  const contextual =
    /\b(?:panal(?:es)?|guante|hueso|collar|pretal|correa|ropa|remera|bolsa|toalla|protector|almohada|cama)\b/i.test(
      withoutMeasures
    )
      ? withoutMeasures.match(/\b([sml])\b/i)
      : null;
  return contextual ? contextual[1].toLowerCase() : null;
}

function extractFps(text: string): string | null {
  const m = text.match(/\b(?:fps|spf)\s*(\d{1,3})\b/i);
  return m ? m[1] : null;
}

function extractCalibre(text: string): string | null {
  const m = text.match(/\bcalibre\s*(\d+)\b/i);
  return m ? m[1] : null;
}

function extractEtapa(text: string): string | null {
  const m = text.match(/\betapa\s*([1-4])\b/i);
  return m ? m[1] : null;
}

function extractExplicitPackCount(text: string): number | null {
  const m = text.match(
    /\b(?:pack\s*x?\s*(\d+)|(?:x\s*)?(\d+)\s*(?:u|un|uni|unid(?:ades)?|latas?|bot(?:ellas?)?|bricks?|rollos?)|x\s*(\d+)\b)/i
  );
  if (!m) return null;
  const val = Number.parseInt(m[1] ?? m[2] ?? m[3] ?? "", 10);
  return Number.isFinite(val) && val > 1 ? val : null;
}

/**
 * Verifica contradicciones semánticas o estructurales entre original y candidato.
 * Devuelve `true` si son incompatibles (se debe bloquear el sustituto).
 */
export function hasSubstituteContradiction(
  orig: SubstituteProductInfo,
  cand: SubstituteProductInfo
): boolean {
  const a = norm(orig.name);
  const b = norm(cand.name);

  // 1. Capilar: shampoo vs acondicionador vs máscara vs crema de peinar
  const hairA = extractHairRole(a, orig.subcategorySlug);
  const hairB = extractHairRole(b, cand.subcategorySlug);
  if ((hairA || hairB) && hairA !== hairB) return true;

  // 2. Zero / Light / Diet / Sin azúcar vs regular
  const dietRe = /\b(?:zero|cero|light|diet|sin\s+azucar(?:es)?|0%\s*azucar)\b/;
  if (dietRe.test(a) !== dietRe.test(b)) return true;

  // 3. Leche: entera vs descremada vs parcialmente descremada
  const fatA = extractMilkFat(a);
  const fatB = extractMilkFat(b);
  if ((fatA || fatB) && fatA !== fatB) return true;

  // 4. Modificadores dietarios estrictos
  const strictFlags: readonly RegExp[] = [
    /\b(?:sin\s+lactosa|deslactosad[ao])\b/,
    /\b(?:sin\s+tacc|sin\s+gluten|libre\s+de\s+gluten)\b/,
    /\b(?:sin\s+sal|bajo\s+en\s+sodio|0%\s*sodio)\b/,
    /\bintegral\b/,
    /\bdescafeinad[ao]\b/,
  ];
  for (const re of strictFlags) {
    if (re.test(a) !== re.test(b)) return true;
  }

  // 5. Estilos de cerveza
  if (orig.subcategorySlug === "cervezas") {
    const beerA = extractBeerStyle(a);
    const beerB = extractBeerStyle(b);
    if ((beerA || beerB) && beerA !== beerB) return true;
  }

  // 6. Aceites: no cruzar girasol con oliva o maíz
  if (orig.subcategorySlug === "aceites") {
    const oilType = (t: string) =>
      /\boliva\b/.test(t)
        ? "oliva"
        : /\bgirasol\b/.test(t)
          ? "girasol"
          : /\bmaiz\b/.test(t)
            ? "maiz"
            : /\bsoja\b/.test(t)
              ? "soja"
              : /\bmezcla\b/.test(t)
                ? "mezcla"
                : null;
    const oA = oilType(a);
    const oB = oilType(b);
    if (oA && oB && oA !== oB) return true;
  }

  // 7. Mascotas: perro vs gato y etapa
  const spA = extractPetSpecies(a);
  const spB = extractPetSpecies(b);
  if ((spA || spB) && spA !== spB) return true;
  const stA = extractPetStage(a);
  const stB = extractPetStage(b);
  if ((stA || stB) && stA !== stB) return true;

  // 8. Talle, FPS, calibre, etapa infantil
  const szA = extractSizeGrade(a);
  const szB = extractSizeGrade(b);
  if ((szA || szB) && szA !== szB) return true;

  const fpsA = extractFps(a);
  const fpsB = extractFps(b);
  if ((fpsA || fpsB) && fpsA !== fpsB) return true;

  const calA = extractCalibre(a);
  const calB = extractCalibre(b);
  if ((calA || calB) && calA !== calB) return true;

  const etA = extractEtapa(a);
  const etB = extractEtapa(b);
  if ((etA || etB) && etA !== etB) return true;

  // 9. Pack vs unidad suelta (y conteos de pack distintos)
  const mpA = isMultipackOrBulkTitle(orig.name);
  const mpB = isMultipackOrBulkTitle(cand.name);
  if (mpA !== mpB) return true;
  if (mpA && mpB) {
    const pcA = extractExplicitPackCount(a);
    const pcB = extractExplicitPackCount(b);
    if (pcA && pcB && pcA !== pcB) return true;
  }

  return false;
}

function extractCoreTokens(name: string, brand: string | null): Set<string> {
  const brandSet = new Set(
    isGenericBrand(brand)
      ? []
      : norm(brand!)
          .replace(/[^a-z0-9]+/g, " ")
          .trim()
          .split(/\s+/)
          .filter((t) => t.length > 1)
  );

  const cleaned = norm(name)
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:kg|kgrs?|kilos?|grs?|g|lts?|l|litros?|ml|cc|cm3|unidades|unidad|unid|uni|un|u)\b/g,
      " "
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const out = new Set<string>();
  for (let tok of cleaned.split(/\s+/)) {
    if (tok.length <= 1) continue;
    if (/^\d+$/.test(tok)) continue;
    if (STOPWORDS.has(tok) || brandSet.has(tok)) continue;
    if (tok.length > 4 && tok.endsWith("es")) tok = tok.slice(0, -2);
    else if (tok.length > 3 && tok.endsWith("s")) tok = tok.slice(0, -1);
    out.add(tok);
  }
  return out;
}

function isWeighableProduct(p: SubstituteProductInfo): boolean {
  if (!p.sectorSlug || !WEIGHABLE_SECTORS.has(p.sectorSlug)) return false;
  return (
    p.presentationUnit === "kg" ||
    /\b(?:por\s+kg|x\s*kg)\b/i.test(norm(p.name))
  );
}

/**
 * Busca de 1 a 3 sustitutos equivalentes disponibles en el mismo comercio
 * para un producto faltante, siguiendo estrictamente las reglas de taxonomía,
 * contradicciones, tamaño (±20%), marca, banda de precio (0.5×–1.8×) y calidad.
 */
export function findEquivalentSubstitutes(
  original: SubstituteProductInfo,
  referenceMedianPrice: number,
  merchantPool: readonly SubstituteMerchantCandidate[],
  maxResults = 3
): SubstituteCandidate[] {
  if (
    !original.sectorSlug ||
    !original.subcategorySlug ||
    !Number.isFinite(referenceMedianPrice) ||
    referenceMedianPrice <= 0
  ) {
    return [];
  }

  const origWeighable = isWeighableProduct(original);
  const origMeasure = toCanonicalMeasure(original.presentationUnit, original.quantity);
  if (!origWeighable && !origMeasure) {
    // No proponer sustitutos si falta tamaño en productos no pesables
    return [];
  }

  const origTokens = extractCoreTokens(original.name, original.brand);
  if (origTokens.size === 0) return [];
  const origUnitPrice = computeComparableUnitPrice(referenceMedianPrice, origMeasure);

  const minAllowedPrice = referenceMedianPrice * 0.5;
  const maxAllowedPrice = referenceMedianPrice * 1.8;

  const scored: Array<{ readonly candidate: SubstituteCandidate; readonly score: number }> = [];

  for (const cand of merchantPool) {
    if (cand.productId === original.productId) continue;
    if (
      cand.sectorSlug !== original.sectorSlug ||
      cand.subcategorySlug !== original.subcategorySlug
    ) {
      continue;
    }
    if (!Number.isFinite(cand.price) || cand.price <= 0) continue;
    if (cand.price < minAllowedPrice || cand.price > maxAllowedPrice) continue;
    if (cand.qualityFlags?.some((f) => BLOCKED_FLAGS_SET.has(f))) continue;

    if (hasSubstituteContradiction(original, cand)) continue;

    // Compatibilidad de tamaño/unidad
    const candWeighable = isWeighableProduct(cand);
    const candMeasure = toCanonicalMeasure(cand.presentationUnit, cand.quantity);
    let sizeMatch: "exact" | "similar" = "exact";

    if (origWeighable) {
      if (!candWeighable) continue;
      sizeMatch = "exact";
    } else {
      if (!candMeasure || !origMeasure) continue;
      if (candMeasure.family !== origMeasure.family) continue;
      const relSizeDiff =
        Math.abs(candMeasure.baseAmount - origMeasure.baseAmount) /
        origMeasure.baseAmount;
      if (relSizeDiff > 0.2) continue;
      sizeMatch = relSizeDiff <= 0.01 ? "exact" : "similar";
    }

    // Coincidencia de sustantivo/tipo principal
    const candTokens = extractCoreTokens(cand.name, cand.brand);
    if (candTokens.size === 0) continue;
    let inter = 0;
    for (const t of origTokens) if (candTokens.has(t)) inter += 1;
    if (inter === 0) continue;

    const minTok = Math.min(origTokens.size, candTokens.size);
    const unionTok = origTokens.size + candTokens.size - inter;
    const overlapRatio = inter / minTok;
    const jaccard = inter / unionTok;

    if (origWeighable) {
      // En pesables frescos exigir coincidencia estricta del corte/variedad
      if (jaccard < 0.6) continue;
    } else {
      const minRequired = origTokens.size <= 2 ? 0.5 : 0.35;
      if (overlapRatio < minRequired) continue;
    }

    const sameBrand = areSameRealBrand(original.brand, cand.brand);
    const candUnitPrice = computeComparableUnitPrice(cand.price, candMeasure);
    let unitPriceCloseness = 0.5;
    if (origUnitPrice && candUnitPrice && origUnitPrice > 0) {
      const relUnitDiff = Math.abs(candUnitPrice - origUnitPrice) / origUnitPrice;
      unitPriceCloseness = Math.max(0, 1 - Math.min(1, relUnitDiff));
    }

    const score =
      (sizeMatch === "exact" ? 100 : 60) +
      (!sameBrand ? 25 : 0) +
      jaccard * 60 +
      overlapRatio * 20 +
      unitPriceCloseness * 20 -
      (cand.price / referenceMedianPrice) * 5;

    const priceDelta = round2(cand.price - referenceMedianPrice);
    const priceDeltaPct = round2((priceDelta / referenceMedianPrice) * 100);

    const brandLabel = !sameBrand ? "Otra marca" : "Misma marca";
    let reason: string;
    if (origWeighable) {
      reason = `${brandLabel} · por kg`;
    } else if (sizeMatch === "exact") {
      reason = `${brandLabel} · mismo tamaño`;
    } else {
      reason = `${brandLabel} · ${candMeasure?.display ?? ""} vs ${origMeasure?.display ?? ""}`;
    }

    scored.push({
      score,
      candidate: {
        productId: cand.productId,
        name: cand.name,
        brand: cand.brand,
        presentationUnit: cand.presentationUnit,
        quantity: cand.quantity,
        price: round2(cand.price),
        unitPrice: candUnitPrice,
        referenceMedianPrice: round2(referenceMedianPrice),
        priceDelta,
        priceDeltaPct,
        sizeMatch,
        sourceUrl: cand.sourceUrl,
        reason,
      },
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.candidate.price - b.candidate.price ||
      a.candidate.name.localeCompare(b.candidate.name, "es-AR")
  );

  return scored.slice(0, maxResults).map((s) => s.candidate);
}

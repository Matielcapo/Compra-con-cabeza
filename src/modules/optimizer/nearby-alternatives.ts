import { and, eq, inArray, ne, sql, type SQL } from "drizzle-orm";

import {
  extractCondimentOrFlavorTokens,
  normalizeBrandAlias,
} from "@/modules/catalog/canonical-key";
import { classifyProductSectorAndSubcategory } from "@/modules/catalog/sectors";
import {
  buildDedupComparisonTokens,
  computeFuzzyTokenSetSimilarity,
  extractExclusionModifiers,
  normalizeDedupTitle,
} from "@/modules/catalog/smart-dedup";
import type { Database } from "@/modules/db";
import {
  listings,
  merchants,
  productMergeLog,
  products,
  type DataOrigin,
} from "@/modules/db";
import { DEFAULT_EXCLUDED_ANOMALY_FLAGS } from "@/modules/pricing-history/quality-outliers";
import {
  buildVerifiedCartAddUrl,
  extractProductUrl,
  extractStoreOriginUrl,
  resolveVtexCartItemParams,
} from "@/modules/search-lists/external-links";
import { DEFAULT_EXCLUDED_QUALITY_FLAGS } from "@/modules/search-lists/group-products";
import { computeComparableUnitPrice } from "@/modules/search-lists/unit-price";
import type { ComparableUnitPrice } from "@/modules/search-lists/types";

import type {
  MissingLineAlternativesResponse,
  NearbyAlternativeSuggestion,
  OtherMerchantAvailability,
} from "./types";

const STAGE1_TOP_LIMIT = 15;

export interface NearbyCandidatePoolItem {
  readonly listingId: string;
  readonly merchantId: string;
  readonly productId: string | null;
  readonly rawTitle: string;
  readonly brand: string | null;
  readonly imageUrl?: string | null;
  readonly sectorSlug: string | null;
  readonly subcategorySlug: string | null;
  readonly groupKey?: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly unitPrice: string;
  readonly currency: string;
  readonly availabilityStatus: string;
  readonly productUrl: string | null;
  readonly cartAddUrl: string | null;
  readonly vtexCartItem?: {
    readonly sku: string;
    readonly seller: string;
    readonly sc: string;
  } | null;
  readonly qualityFlags?: readonly string[];
}

export interface NearbyMissingTarget {
  readonly query: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly subcategorySlug: string | null;
  readonly groupKey?: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly productId: string | null;
  /** Mediana de precio del producto original en el resto de comercios (para banda 0.4×–2.2×). */
  readonly referenceMedianPrice?: number | null;
}

export interface GroupKeyInput {
  readonly title: string;
  readonly brand?: string | null;
  readonly sectorSlug?: string | null;
  readonly subcategorySlug?: string | null;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | null;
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
  readonly groupKeyMatch: boolean;
}

export type DbAlternativesExecutor = Pick<Database, "select"> &
  Partial<Pick<Database, "execute">>;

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
  "ciboulette",
  "salame",
  "cheddar",
  "roquefort",
  "gruyere",
  "fontina",
];

const GENERIC_GROUP_STOPWORDS = new Set<string>([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "en",
  "con",
  "para",
  "por",
  "sin",
  "al",
  "y",
  "a",
  "x",
  "u",
  "un",
  "una",
  "unid",
  "unidad",
  "unidades",
  "paquete",
  "pack",
  "bolsa",
  "caja",
  "botella",
  "lata",
  "frasco",
  "pote",
  "sobre",
  "sachet",
  "doypack",
  "bandeja",
  "estuche",
  "blister",
  "display",
  "tetra",
  "brik",
  "brick",
  "pet",
  "vidrio",
  "clasico",
  "clasica",
  "original",
  "tradicional",
  "premium",
  "especial",
  "seleccion",
  "extra",
  "super",
  "rinde",
  "dos",
  "fetas",
  "finas",
]);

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
      const display = Number.isInteger(n)
        ? `${n} kg`
        : `${n.toString().replace(".", ",")} kg`;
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
      const display = Number.isInteger(n)
        ? `${n} L`
        : `${n.toString().replace(".", ",")} L`;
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

  // Ignorar "rinde 1 L" / "rinde 2 litros" / "rinde dos" para que jugos en polvo conserven sus gramos secos (12 g / 15 g)
  const strippedRinde = text.replace(
    /\brinde\s+(?:\d+(?:[.,]\d+)?\s*(?:l|lt|lts|litros?|ml|cc|porciones?)|dos|tres|cuatro)\b/gi,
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

function extractDrinkFormat(
  text: string,
  dim: ParsedDimension | null
): "powder" | "liquid" | null {
  const t = normPlain(text);
  if (/\b(?:en polvo|polvo para preparar|sobre|sobres|sachet polvo|instantaneo)\b/.test(t)) {
    return "powder";
  }
  if (
    /\b(?:botella|bot|liquido|liquida|brick|brik|tetra|lata|bidon|pet|exprimido|jugo listo|listo para tomar)\b/.test(
      t
    )
  ) {
    return "liquid";
  }
  if (dim?.dim === "mass" && dim.baseValue <= 100) return "powder";
  if (dim?.dim === "vol") return "liquid";
  return null;
}

function extractDeliRole(text: string): string | null {
  const t = normPlain(text);
  if (/\b(?:queso|adler|finlandia|casancrem|mendicrim|muzzarella|mozzarella)\b/.test(t)) {
    return "queso";
  }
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

function extractCatFoodFormat(
  text: string,
  dim: ParsedDimension | null
): "wet" | "dry" | null {
  const t = normPlain(text);
  if (
    /\b(?:humedo|humeda|pouch|sachet|sobre|sobres|lata|souffle|pate|salsa|trocitos en salsa)\b/.test(
      t
    )
  ) {
    return "wet";
  }
  if (dim?.dim === "mass" && dim.baseValue <= 150) return "wet";
  if (dim?.dim === "mass" && dim.baseValue >= 400) return "dry";
  return null;
}

function isMarinePetFlavor(text: string): boolean {
  return /\b(?:salmon|atun|pescado|pescados|sardina|sardinas|merluza|marisco)\b/.test(
    normPlain(text)
  );
}

function isLightDairyMod(text: string): boolean {
  const t = normPlain(text);
  return /\b(?:light|descremad[ao]|0%|bajo en grasas?|reducid[ao] en grasas?|bajas calorias)\b/.test(
    t
  );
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
  if (/\b(?:molde|moldes)\b/.test(t)) return null;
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
  if (/\b(?:mascara capilar|mascarilla capilar|bano de crema|tratamiento capilar)\b/.test(t)) {
    return "mascara";
  }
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

/**
 * Calcula una clave determinística (`group_key`) para agrupar productos funcionalmente
 * equivalentes en góndola (mismo tipo + formato + variante clave, independiente de la marca).
 *
 * Ejemplos:
 * - "Jamón Natural Fetas Finas Dia 120 Gr." -> "jamon-cocido|feteado"
 * - "Queso Crema Cremette Light Tonadita 290 Gr" -> "queso-crema|light"
 * - "Jugo En Polvo Tang Multifruta 15 Gr." -> "jugo-polvo|multifruta"
 * - "Alimento Gato Maintenance Adulto Salmón Y Atún 1kg" -> "gato-seco|adulto|pescado"
 * - "Flan en Sobre Exquisita Vainilla 40 Gr." -> "flan-polvo|vainilla"
 * - "Sal Fina Celusal 500 Gr" -> "sal-fina"
 */
export function computeProductEquivalenceGroupKey(input: GroupKeyInput): string | null {
  const title = input.title.trim();
  if (!title) return null;

  const classified =
    input.sectorSlug && input.subcategorySlug
      ? { sector: input.sectorSlug, subcategory: input.subcategorySlug }
      : classifyProductSectorAndSubcategory({
          title,
          brand: input.brand ?? null,
        });

  const subcat = input.subcategorySlug ?? classified.subcategory ?? null;
  const dim = parseDimensionFromText(title, input.presentationUnit, input.quantity);
  const t = normPlain(title);
  const mods = extractNormalizedMods(title);

  const dietSuffixParts: string[] = [];
  if (mods.has("sin tacc") || mods.has("sin gluten")) dietSuffixParts.push("sin-tacc");
  if (mods.has("sin sal") || mods.has("bajo sodio")) dietSuffixParts.push("sin-sal");
  if (mods.has("sin lactosa")) dietSuffixParts.push("sin-lactosa");
  const isDiet =
    mods.has("zero") || mods.has("light") || mods.has("diet") || mods.has("sin azucar");

  // 1. Fiambres
  if (subcat === "fiambres") {
    const role = extractDeliRole(title);
    if (role) {
      const roleSlug = role.replace(/_/g, "-");
      const cut = extractDeliCutForm(title);
      if (role === "jamon_cocido" || role === "jamon_crudo" || role === "paleta") {
        const cutSlug =
          cut === "whole"
            ? "pieza"
            : cut === "sliced" || (dim?.dim === "mass" && dim.baseValue <= 300)
              ? "feteado"
              : "general";
        return `${roleSlug}|${cutSlug}`;
      }
      return cut === "sliced"
        ? `${roleSlug}|feteado`
        : cut === "whole"
          ? `${roleSlug}|pieza`
          : roleSlug;
    }
  }

  // 2. Quesos blandos y untables
  if (subcat === "quesos-blandos-y-untables") {
    const isCream =
      /\b(?:queso crema|queso untable|untable|cremette|casancrem|finlandia|mendicrim|philadelphia|la paulina|tregar|tonadita)\b/.test(
        t
      );
    const lightTag = isLightDairyMod(title) ? "light" : "clasico";
    if (isCream) {
      const extraFlavors = [...extractFlavorSet(title)].filter(
        (fl) => fl !== "queso" && fl !== "ahumado" && fl !== "horneado"
      );
      const flPart = extraFlavors.length > 0 ? `|${extraFlavors.sort().join("+")}` : "";
      const sinLact = mods.has("sin lactosa") ? "|sin-lactosa" : "";
      return `queso-crema|${lightTag}${flPart}${sinLact}`;
    }
    if (/\b(?:ricota|ricotta)\b/.test(t)) return `ricota|${lightTag}`;
    if (/\b(?:muzzarella|mozzarella)\b/.test(t)) return `muzzarella|${lightTag}`;
    if (/\b(?:port salut|por salut)\b/.test(t)) return `port-salut|${lightTag}`;
    if (/\bcremoso\b/.test(t)) return `queso-cremoso|${lightTag}`;
  }

  // 3. Jugos en polvo / líquidos / aguas saborizadas
  if (subcat === "jugos-y-polvo" || subcat === "aguas-saborizadas") {
    const fmt = extractDrinkFormat(title, dim);
    const flavors = [...extractFlavorSet(title)].filter(
      (fl) => fl !== "ahumado" && fl !== "horneado"
    );
    const flKey = flavors.length > 0 ? flavors.sort().join("+") : "general";
    const base =
      fmt === "powder"
        ? "jugo-polvo"
        : subcat === "aguas-saborizadas"
          ? "agua-saborizada"
          : "jugo-liquido";
    const dietTag = isDiet ? "|zero" : "";
    return `${base}|${flKey}${dietTag}`;
  }

  // 4. Mascotas (gato / perro) — excluir accesorios no comestibles (puertas, corralitos, camas, correas, etc.)
  if (subcat === "alimento-gato" || subcat === "alimento-perro") {
    const isNonEdiblePetAccessory =
      /\b(?:puerta|vaiven|corralito|jaula|transportadora|cucha|colchoneta|cama|rascador|correa|collar|pretal|arnes|bebedero|comedero|plato|juguete|pelota|cepillo|peine|bandeja sanitaria|piedras sanitarias|bolsas? sanitarias?|panal(?:es)? para perros?)\b/.test(
        t
      );
    if (!isNonEdiblePetAccessory) {
      const species = subcat === "alimento-gato" ? "gato" : "perro";
      const fmt = extractCatFoodFormat(title, dim) === "wet" ? "humedo" : "seco";
      const isBaby = mods.has("cachorro") || mods.has("puppy") || mods.has("kitten");
      const stage = isBaby ? "cachorro" : "adulto";
      let flavorGroup = "mix";
      if (isMarinePetFlavor(title)) {
        flavorGroup = "pescado";
      } else if (/\b(?:pollo|ave|aves|pavo)\b/.test(t)) {
        flavorGroup = "pollo";
      } else if (/\b(?:carne|res|vacuno|cordero)\b/.test(t)) {
        flavorGroup = "carne";
      }
      return `${species}-${fmt}|${stage}|${flavorGroup}`;
    }
  }

  // 5. Repostería / Postres
  if (subcat === "reposteria-y-coberturas" || subcat === "postres-lacteos") {
    const dtype = extractDessertType(title);
    if (dtype) {
      const flavors = [...extractFlavorSet(title)].filter(
        (fl) => fl !== "ahumado" && fl !== "horneado"
      );
      const flKey = flavors.length > 0 ? flavors.sort().join("+") : "general";
      const formTag = subcat === "reposteria-y-coberturas" ? "polvo" : "lacteo";
      const dietTag = isDiet ? "|light" : "";
      return `${dtype}-${formTag}|${flKey}${dietTag}`;
    }
  }

  // 6. Especias y condimentos (sal fina / gruesa / entrefina, caldos, etc.)
  if (subcat === "especias-y-condimentos") {
    if (/\bsal\b/.test(t) && !/\bsalsa\b/.test(t)) {
      const grain = extractSaltGrain(title) ?? "fina";
      const lowMod = mods.has("sin sal") || mods.has("bajo sodio") ? "|bajo-sodio" : "";
      return `sal-${grain}${lowMod}`;
    }
    if (/\bcaldo\b/.test(t)) {
      const kind = /\bgallina|pollo\b/.test(t)
        ? "gallina"
        : /\bcarne\b/.test(t)
          ? "carne"
          : /\bverdura\b/.test(t)
            ? "verdura"
            : "general";
      return `caldo|${kind}`;
    }
  }

  // 7. Cabello
  if (subcat === "cabello") {
    const role = extractHairRole(title, "cabello");
    if (role) return `cabello|${role.replace(/_/g, "-")}`;
  }

  // 8. Genérico determinístico para el resto de subcategorías
  const brandTokens = new Set(
    normPlain(input.brand ?? "")
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );
  const rawTokens = normalizeDedupTitle(title)
    .split(/\s+/)
    .filter(
      (tok) =>
        tok.length >= 3 &&
        !/^\d/.test(tok) &&
        !GENERIC_GROUP_STOPWORDS.has(tok) &&
        !brandTokens.has(tok)
    );

  if (rawTokens.length === 0) return null;
  const headTokens = rawTokens.slice(0, 2).join("-");
  const extraParts = [...dietSuffixParts];
  if (isDiet) extraParts.push("light");
  if (mods.has("descremada")) extraParts.push("descremada");
  if (mods.has("entera")) extraParts.push("entera");
  if (mods.has("integral")) extraParts.push("integral");

  return extraParts.length > 0 ? `${headTokens}|${extraParts.join("|")}` : headTokens;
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

  // 4. Sal: fina vs gruesa vs entrefina + excluir sales saborizadas/condimentadas (con pimienta, limón, ajo, hierbas, etc.)
  if (subcategorySlug === "especias-y-condimentos") {
    const sA = extractSaltGrain(targetTitle);
    const sB = extractSaltGrain(candTitle);
    if (sA && sB && sA !== sB) return true;
    const isPlainSaltTarget = /\bsal\b/i.test(normPlain(targetTitle)) && !/\bsalsa\b/i.test(normPlain(targetTitle));
    if (isPlainSaltTarget) {
      const targetConds = extractCondimentOrFlavorTokens(targetTitle);
      const candConds = extractCondimentOrFlavorTokens(candTitle);
      if (targetConds.size === 0 && candConds.size > 0) return true;
      if (targetConds.size > 0) {
        for (const c of targetConds) {
          if (!candConds.has(c)) return true;
        }
      }
    }
  }

  // 5. Cabello: shampoo vs acondicionador
  if (subcategorySlug === "cabello") {
    const hA = extractHairRole(targetTitle, subcategorySlug);
    const hB = extractHairRole(candTitle, subcategorySlug);
    if ((hA || hB) && hA !== hB) return true;
  }

  // 5b. Alimento gato/perro: seco vs húmedo/pouch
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

  // 7. Modificadores dietarios simétricos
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
    if (
      subcategorySlug === "quesos-blandos-y-untables" &&
      (dMod === "descremada" || dMod === "entera")
    ) {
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
 * Prefiltrado determinístico estricto (100% sin LLM).
 * Filtra por taxonomía exacta, familia de unidad, rango 0,5×–1,75×, banda de precio 0,4×–2,2×,
 * reglas duras de formato/especie/dieta y prioridad de `group_key`.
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

  const targetGroupKey =
    target.groupKey ??
    computeProductEquivalenceGroupKey({
      title: target.query,
      brand: target.brand,
      sectorSlug: targetSector,
      subcategorySlug: targetSub,
      presentationUnit: target.presentationUnit,
      quantity: target.quantity,
    });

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

    if (cand.qualityFlags?.some((f) => BLOCKED_QUALITY_FLAGS.has(f))) continue;

    const unitPriceNum = Number(cand.unitPrice);
    if (!Number.isFinite(unitPriceNum) || unitPriceNum <= 0) continue;

    // 1. Misma taxonomía exacta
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

    // 2. Misma familia de unidad y tamaño práctico 0,5×–1,75×
    const candDim = parseDimensionFromText(
      cand.rawTitle,
      cand.presentationUnit,
      cand.quantity
    );
    let sizeMatchExact = false;

    if (targetDim && candDim) {
      if (targetDim.dim !== candDim.dim) continue;
      const sizeRatio = candDim.baseValue / Math.max(targetDim.baseValue, 1);
      if (sizeRatio < 0.5 || sizeRatio > 1.75) continue;
      const diffRatio =
        Math.abs(candDim.baseValue - targetDim.baseValue) /
        Math.max(targetDim.baseValue, 1);
      sizeMatchExact = diffRatio <= 0.02;
    } else if (!isWeighable) {
      continue;
    } else {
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

    const candGroupKey =
      cand.groupKey ??
      computeProductEquivalenceGroupKey({
        title: cand.rawTitle,
        brand: cand.brand,
        sectorSlug: candSector,
        subcategorySlug: candSub,
        presentationUnit: cand.presentationUnit,
        quantity: cand.quantity,
      });
    const groupKeyMatch = Boolean(
      targetGroupKey && candGroupKey && targetGroupKey === candGroupKey
    );

    // 5. Coincidencia de tokens o match exacto de group_key
    const candTokens = buildDedupComparisonTokens(cand.rawTitle);
    const sim = computeFuzzyTokenSetSimilarity(targetTokens, candTokens);
    if (!groupKeyMatch && sim.matchedCount === 0) continue;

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
      (groupKeyMatch ? 2.5 : 0) +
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
      groupKeyMatch,
    });
  }

  shortlisted.sort((a, b) => {
    if (a.groupKeyMatch !== b.groupKeyMatch) return a.groupKeyMatch ? -1 : 1;
    if (Math.abs(b.tokenScore - a.tokenScore) > 0.05) {
      return b.tokenScore - a.tokenScore;
    }
    return a.unitPriceNum - b.unitPriceNum;
  });

  return shortlisted.slice(0, topLimit);
}

/**
 * Filtro determinístico de sabor/variante (100% local, sin LLM).
 */
export function filterStage1FallbackWithFlavor(
  targetTitle: string,
  shortlisted: readonly Stage1ShortlistedCandidate[]
): Stage1ShortlistedCandidate[] {
  if (
    shortlisted.length > 0 &&
    (shortlisted[0].candidate.subcategorySlug === "alimento-gato" ||
      shortlisted[0].candidate.subcategorySlug === "alimento-perro") &&
    isMarinePetFlavor(targetTitle)
  ) {
    return shortlisted.filter((it) => isMarinePetFlavor(it.candidate.rawTitle));
  }

  const targetFlavors = extractFlavorSet(targetTitle);
  // "jamon" y "queso" son el producto base en fiambres/quesos; "ahumado"/"horneado" son variantes secundarias ordenadas después
  targetFlavors.delete("jamon");
  targetFlavors.delete("queso");
  targetFlavors.delete("ahumado");
  targetFlavors.delete("horneado");

  if (targetFlavors.size === 0) return [...shortlisted];

  return shortlisted.filter((item) => {
    const candFlavors = extractFlavorSet(item.candidate.rawTitle);
    candFlavors.delete("jamon");
    candFlavors.delete("queso");
    candFlavors.delete("ahumado");
    candFlavors.delete("horneado");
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

function toSuggestion(item: Stage1ShortlistedCandidate): NearbyAlternativeSuggestion {
  return {
    listingId: item.candidate.listingId,
    productId: item.candidate.productId,
    title: item.candidate.rawTitle,
    brand: normalizeBrandAlias(item.candidate.brand) ?? item.candidate.brand,
    imageUrl: item.candidate.imageUrl ?? null,
    unitPrice: item.unitPriceNum,
    currency: item.candidate.currency,
    comparableUnitPrice: item.comparableUnitPrice,
    kind: item.kind,
    differenceLabel: item.differenceLabel,
    productUrl: item.candidate.productUrl,
    cartAddUrl: item.candidate.cartAddUrl,
    vtexCartItem: item.candidate.vtexCartItem ?? null,
  };
}

function sortByRelevanceAndUnitPrice(
  items: readonly Stage1ShortlistedCandidate[],
  targetTitle = ""
): Stage1ShortlistedCandidate[] {
  const targetWantsSmoked = isSmokedVariant(targetTitle);
  return [...items].sort((a, b) => {
    // 1. Priorizar match exacto de group_key
    if (a.groupKeyMatch !== b.groupKeyMatch) return a.groupKeyMatch ? -1 : 1;
    // 2. Si el original NO es ahumado, ordenar primero opciones sin ahumar
    if (!targetWantsSmoked) {
      const aSmoked = isSmokedVariant(a.candidate.rawTitle) ? 1 : 0;
      const bSmoked = isSmokedVariant(b.candidate.rawTitle) ? 1 : 0;
      if (aSmoked !== bSmoked) return aSmoked - bSmoked;
    }
    // 3. Menor precio comparable ($/kg, $/L, $/u)
    const upA = a.comparableUnitPrice?.price ?? a.unitPriceNum;
    const upB = b.comparableUnitPrice?.price ?? b.unitPriceNum;
    if (Math.abs(upA - upB) > 0.01) return upA - upB;
    return a.unitPriceNum - b.unitPriceNum;
  });
}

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
 * Motor determinístico puro (100% sin LLM):
 * Aplica prefiltrado estricto + `group_key` + filtro de sabor + ordenamiento (sin ahumar primero, menor $/kg o $/L) + dedup final.
 */
export function findNearbyAlternativesForMissingLine(params: {
  readonly target: NearbyMissingTarget;
  readonly storeCandidates: readonly NearbyCandidatePoolItem[];
  readonly maxResults?: number;
}): NearbyAlternativeSuggestion[] {
  const maxResults = params.maxResults ?? 5;
  const stage1 = prefilterNearbyAlternativesStage1({
    target: params.target,
    storeCandidates: params.storeCandidates,
    topLimit: STAGE1_TOP_LIMIT,
  });
  if (stage1.length === 0) return [];
  const filtered = filterStage1FallbackWithFlavor(params.target.query, stage1);
  return deduplicateFinalShortlisted(
    sortByRelevanceAndUnitPrice(filtered, params.target.query)
  )
    .slice(0, maxResults)
    .map((s) => toSuggestion(s));
}

export interface DbAlternativesLineRequest {
  readonly lineId: string;
  readonly productId?: string | null;
  readonly query: string;
  readonly brand?: string | null;
  readonly quantity?: number;
}

export interface FindDbAlternativesParams {
  readonly merchantId: string;
  readonly items: readonly DbAlternativesLineRequest[];
  readonly origen?: DataOrigin;
  readonly maxResults?: number;
}

/**
 * Consulta 100% desde base de datos (SIN Groq ni LLM en vivo) para un único comercio:
 * 1. Busca por `(merchant_id, subcategory_slug, group_key)` (indexado).
 * 2. Si faltan coincidencias (o `group_key` aún no está poblado), cae a `pg_trgm` (`similarity()` en misma subcategoría, `LIMIT 15`).
 * 3. Devuelve además `otherMerchants`: otros comercios activos que sí tienen el `product_id` exacto en stock con su precio.
 */
export async function findDbAlternativesForMerchant(
  executor: DbAlternativesExecutor,
  params: FindDbAlternativesParams
): Promise<MissingLineAlternativesResponse> {
  const appliedOrigin: DataOrigin = params.origen === "prueba" ? "prueba" : "real";
  const maxResults = params.maxResults ?? 5;

  const byLineId: Record<
    string,
    {
      readonly alternatives: readonly NearbyAlternativeSuggestion[];
      readonly otherMerchants: readonly OtherMerchantAvailability[];
    }
  > = {};

  if (params.items.length === 0) {
    return { merchantId: params.merchantId, byLineId };
  }

  const rawRequestedProductIds = [
    ...new Set(
      params.items
        .map((it) => it.productId ?? null)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  // Resolver IDs fusionados vía `product_merge_log` para no dejar huérfanos los ítems en localStorage
  const resolvedProductIdMap = new Map<string, string>();
  if (rawRequestedProductIds.length > 0) {
    let frontier = [...rawRequestedProductIds];
    for (let hop = 0; hop < 3 && frontier.length > 0; hop += 1) {
      const merges = await executor
        .select({
          mergedProductId: productMergeLog.mergedProductId,
          canonicalProductId: productMergeLog.canonicalProductId,
        })
        .from(productMergeLog)
        .where(inArray(productMergeLog.mergedProductId, frontier));
      const nextFrontier: string[] = [];
      for (const m of merges) {
        resolvedProductIdMap.set(m.mergedProductId, m.canonicalProductId);
        if (!resolvedProductIdMap.has(m.canonicalProductId)) {
          nextFrontier.push(m.canonicalProductId);
        }
      }
      frontier = nextFrontier;
    }
  }
  const resolvePid = (pid: string | null | undefined): string | null => {
    if (!pid) return null;
    let cur = pid;
    for (let hop = 0; hop < 4; hop += 1) {
      const next = resolvedProductIdMap.get(cur);
      if (!next || next === cur) break;
      cur = next;
    }
    return cur;
  };

  const resolvedItems = params.items.map((it) => ({
    ...it,
    productId: resolvePid(it.productId),
  }));

  const requestedProductIds = [
    ...new Set(
      resolvedItems
        .map((it) => it.productId ?? null)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  // 1. Metadata de los productos faltantes + mediana de precio entre comercios activos
  const prodMetaById = new Map<
    string,
    {
      readonly name: string;
      readonly brand: string | null;
      readonly sectorSlug: string | null;
      readonly subcategorySlug: string | null;
      readonly groupKey: string | null;
      readonly presentationUnit: string | null;
      readonly quantity: string | null;
    }
  >();
  const medianPriceByProductId = new Map<string, number>();
  const otherMerchantsByProductId = new Map<string, OtherMerchantAvailability[]>();

  if (requestedProductIds.length > 0) {
    const pRows = await executor
      .select({
        id: products.id,
        name: products.name,
        brand: products.brand,
        sectorSlug: products.sectorSlug,
        subcategorySlug: products.subcategorySlug,
        groupKey: products.groupKey,
        presentationUnit: products.presentationUnit,
        quantity: products.quantity,
      })
      .from(products)
      .where(inArray(products.id, requestedProductIds));

    for (const p of pRows) {
      prodMetaById.set(p.id, {
        name: p.name,
        brand: p.brand,
        sectorSlug: p.sectorSlug,
        subcategorySlug: p.subcategorySlug,
        groupKey: p.groupKey,
        presentationUnit: p.presentationUnit,
        quantity: p.quantity,
      });
    }

    // Otros comercios que sí tienen el producto exacto disponible + cálculo de mediana en memoria
    const exactRows = await executor
      .select({
        listingId: listings.id,
        productId: listings.productId,
        merchantId: merchants.id,
        merchantName: merchants.name,
        merchantWebsiteUrl: merchants.websiteUrl,
        unitPrice: listings.unitPrice,
        currency: listings.currency,
        sourceUrl: listings.sourceUrl,
        externalId: listings.externalId,
        rawData: listings.rawData,
      })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .where(
        and(
          inArray(listings.productId, requestedProductIds),
          eq(listings.origen, appliedOrigin),
          eq(listings.isActive, true),
          eq(merchants.isActive, true),
          eq(listings.availabilityStatus, "disponible"),
          sql`${listings.mappingStatus} <> 'ignorado'`,
          sql`${listings.unitPrice} > 0`,
          sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`,
          sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
            DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
            sql`, `
          )}]::text[])`
        )
      );

    const pricesByPid = new Map<string, number[]>();
    const bestListingPerPidMerchant = new Map<string, OtherMerchantAvailability>();

    for (const r of exactRows) {
      if (!r.productId) continue;
      const priceNum = Number(r.unitPrice);
      if (!Number.isFinite(priceNum) || priceNum <= 0) continue;

      const arr = pricesByPid.get(r.productId) ?? [];
      arr.push(priceNum);
      pricesByPid.set(r.productId, arr);

      if (r.merchantId === params.merchantId) continue;

      const pmKey = `${r.productId}::${r.merchantId}`;
      const existing = bestListingPerPidMerchant.get(pmKey);
      if (!existing || priceNum < existing.unitPrice) {
        const mUrl = extractStoreOriginUrl(r.merchantWebsiteUrl);
        bestListingPerPidMerchant.set(pmKey, {
          merchantId: r.merchantId,
          merchantName: r.merchantName,
          listingId: r.listingId,
          unitPrice: priceNum,
          currency: r.currency,
          productUrl: extractProductUrl(r.sourceUrl),
          cartAddUrl: buildVerifiedCartAddUrl({
            merchantUrl: mUrl,
            sourceUrl: r.sourceUrl,
            externalId: r.externalId,
            rawData: r.rawData,
            wcId:
              typeof r.rawData?.wcId === "string" || typeof r.rawData?.wcId === "number"
                ? r.rawData.wcId
                : null,
            quantity: 1,
          }),
        });
      }
    }

    for (const [pid, prices] of pricesByPid.entries()) {
      prices.sort((a, b) => a - b);
      const mid = Math.floor(prices.length / 2);
      const median =
        prices.length % 2 === 1 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
      medianPriceByProductId.set(pid, median);
    }

    for (const [pmKey, info] of bestListingPerPidMerchant.entries()) {
      const pid = pmKey.split("::")[0];
      const list = otherMerchantsByProductId.get(pid) ?? [];
      list.push(info);
      otherMerchantsByProductId.set(pid, list);
    }
    for (const list of otherMerchantsByProductId.values()) {
      list.sort((a, b) => a.unitPrice - b.unitPrice);
    }
  }

  // 2. Construir targets y reunir subcategorías + group_keys necesarios para el comercio
  const targetsByLineId = new Map<string, NearbyMissingTarget>();
  const neededSubcategories = new Set<string>();
  const neededGroupKeys = new Set<string>();

  for (const item of resolvedItems) {
    const meta = item.productId ? prodMetaById.get(item.productId) : undefined;
    const title = meta?.name ?? item.query;
    const brand = meta?.brand ?? item.brand ?? null;
    const classified =
      meta?.sectorSlug && meta?.subcategorySlug
        ? { sector: meta.sectorSlug, subcategory: meta.subcategorySlug }
        : classifyProductSectorAndSubcategory({ title, brand });

    const sectorSlug = meta?.sectorSlug ?? classified.sector ?? null;
    const subcategorySlug = meta?.subcategorySlug ?? classified.subcategory ?? null;
    const groupKey =
      meta?.groupKey ??
      computeProductEquivalenceGroupKey({
        title,
        brand,
        sectorSlug,
        subcategorySlug,
        presentationUnit: meta?.presentationUnit ?? null,
        quantity: meta?.quantity ?? null,
      });

    targetsByLineId.set(item.lineId, {
      query: title,
      brand,
      sectorSlug,
      subcategorySlug,
      groupKey,
      presentationUnit: meta?.presentationUnit ?? null,
      quantity: meta?.quantity ?? null,
      productId: item.productId ?? null,
      referenceMedianPrice: item.productId
        ? (medianPriceByProductId.get(item.productId) ?? null)
        : null,
    });

    if (subcategorySlug) neededSubcategories.add(subcategorySlug);
    if (groupKey) neededGroupKeys.add(groupKey);
  }

  // 3. Pass 1: consulta indexada por `(merchant_id, subcategory_slug, group_key)` (o toda la subcategoría si aún no está backfilleado)
  const poolItems: NearbyCandidatePoolItem[] = [];
  const seenListingIds = new Set<string>();

  const mapRawRowToPoolItem = (r: {
    listingId: string;
    merchantId: string;
    merchantWebsiteUrl: string | null;
    productId: string | null;
    rawTitle: string;
    brand: string | null;
    imageUrl: string | null;
    sectorSlug: string | null;
    subcategorySlug: string | null;
    groupKey: string | null;
    presentationUnit: string | null;
    quantity: string | null;
    unitPrice: string;
    currency: string;
    availabilityStatus: string;
    sourceUrl: string | null;
    externalId: string | null;
    rawData: Record<string, unknown> | null;
  }): NearbyCandidatePoolItem => {
    const mUrl = extractStoreOriginUrl(r.merchantWebsiteUrl);
    const rawFlags = Array.isArray(r.rawData?.qualityFlags)
      ? (r.rawData!.qualityFlags as unknown[]).filter(
          (f): f is string => typeof f === "string"
        )
      : [];
    return {
      listingId: r.listingId,
      merchantId: r.merchantId,
      productId: r.productId,
      rawTitle: r.rawTitle,
      brand: r.brand,
      imageUrl: r.imageUrl,
      sectorSlug: r.sectorSlug,
      subcategorySlug: r.subcategorySlug,
      groupKey: r.groupKey,
      presentationUnit: r.presentationUnit,
      quantity: r.quantity,
      unitPrice: r.unitPrice,
      currency: r.currency,
      availabilityStatus: r.availabilityStatus,
      productUrl: extractProductUrl(r.sourceUrl),
      cartAddUrl: buildVerifiedCartAddUrl({
        merchantUrl: mUrl,
        sourceUrl: r.sourceUrl,
        externalId: r.externalId,
        rawData: r.rawData,
        wcId:
          typeof r.rawData?.wcId === "string" || typeof r.rawData?.wcId === "number"
            ? r.rawData.wcId
            : null,
        quantity: 1,
      }),
      vtexCartItem: (() => {
        const resolved = resolveVtexCartItemParams({
          externalId: r.externalId,
          rawData: r.rawData,
          quantity: 1,
        });
        return resolved
          ? { sku: resolved.sku, seller: resolved.seller, sc: resolved.sc }
          : null;
      })(),
      qualityFlags: rawFlags,
    };
  };

  if (neededSubcategories.size > 0) {
    const baseConds: SQL[] = [
      eq(listings.merchantId, params.merchantId),
      eq(listings.origen, appliedOrigin),
      eq(listings.isActive, true),
      eq(listings.availabilityStatus, "disponible"),
      sql`${listings.mappingStatus} <> 'ignorado'`,
      sql`${products.id} IS NOT NULL`,
      ne(products.catalogStatus, "ignorado"),
      inArray(products.subcategorySlug, [...neededSubcategories]),
      sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`,
      sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
        DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
        sql`, `
      )}]::text[])`,
    ];

    // Intentar primero por group_key indexado si hay claves
    if (neededGroupKeys.size > 0) {
      const gkRows = await executor
        .select({
          listingId: listings.id,
          merchantId: listings.merchantId,
          merchantWebsiteUrl: merchants.websiteUrl,
          productId: listings.productId,
          rawTitle: listings.rawTitle,
          brand: sql<string | null>`COALESCE(${products.brand}, ${listings.rawData}->>'brand')`,
          imageUrl: sql<string | null>`COALESCE(${products.imageUrl}, ${listings.rawData}->>'imageUrl')`,
          sectorSlug: products.sectorSlug,
          subcategorySlug: products.subcategorySlug,
          groupKey: products.groupKey,
          presentationUnit: products.presentationUnit,
          quantity: products.quantity,
          unitPrice: listings.unitPrice,
          currency: listings.currency,
          availabilityStatus: listings.availabilityStatus,
          sourceUrl: listings.sourceUrl,
          externalId: listings.externalId,
          rawData: listings.rawData,
        })
        .from(listings)
        .innerJoin(merchants, eq(listings.merchantId, merchants.id))
        .innerJoin(products, eq(listings.productId, products.id))
        .where(and(...baseConds, inArray(products.groupKey, [...neededGroupKeys])))
        .limit(400);

      for (const r of gkRows) {
        if (seenListingIds.has(r.listingId)) continue;
        seenListingIds.add(r.listingId);
        poolItems.push(mapRawRowToPoolItem(r));
      }
    }

    // 4. Evaluar cada línea; si alguna quedó con < 3 matches, hacer fallback SQL por pg_trgm (LIMIT 15) dentro de la misma subcategoría
    for (const item of resolvedItems) {
      const target = targetsByLineId.get(item.lineId)!;
      let alts = findNearbyAlternativesForMissingLine({
        target,
        storeCandidates: poolItems,
        maxResults,
      });

      if (alts.length < 3 && target.subcategorySlug) {
        try {
          const trgmRows = await executor
            .select({
              listingId: listings.id,
              merchantId: listings.merchantId,
              merchantWebsiteUrl: merchants.websiteUrl,
              productId: listings.productId,
              rawTitle: listings.rawTitle,
              brand: sql<string | null>`COALESCE(${products.brand}, ${listings.rawData}->>'brand')`,
              imageUrl: sql<string | null>`COALESCE(${products.imageUrl}, ${listings.rawData}->>'imageUrl')`,
              sectorSlug: products.sectorSlug,
              subcategorySlug: products.subcategorySlug,
              groupKey: products.groupKey,
              presentationUnit: products.presentationUnit,
              quantity: products.quantity,
              unitPrice: listings.unitPrice,
              currency: listings.currency,
              availabilityStatus: listings.availabilityStatus,
              sourceUrl: listings.sourceUrl,
              externalId: listings.externalId,
              rawData: listings.rawData,
            })
            .from(listings)
            .innerJoin(merchants, eq(listings.merchantId, merchants.id))
            .innerJoin(products, eq(listings.productId, products.id))
            .where(
              and(
                eq(listings.merchantId, params.merchantId),
                eq(listings.origen, appliedOrigin),
                eq(listings.isActive, true),
                eq(listings.availabilityStatus, "disponible"),
                sql`${listings.mappingStatus} <> 'ignorado'`,
                ne(products.catalogStatus, "ignorado"),
                eq(products.subcategorySlug, target.subcategorySlug),
                sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`,
                sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
                  DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
                  sql`, `
                )}]::text[])`
              )
            )
            .orderBy(sql`similarity(lower(${products.name}), lower(${target.query})) DESC`)
            .limit(15);

          for (const r of trgmRows) {
            if (seenListingIds.has(r.listingId)) continue;
            seenListingIds.add(r.listingId);
            poolItems.push(mapRawRowToPoolItem(r));
          }

          alts = findNearbyAlternativesForMissingLine({
            target,
            storeCandidates: poolItems,
            maxResults,
          });
        } catch {
          // Si pg_trgm no estuviera habilitado en un entorno puntual, continuar con lo encontrado
        }
      }

      byLineId[item.lineId] = {
        alternatives: alts,
        otherMerchants: item.productId
          ? (otherMerchantsByProductId.get(item.productId) ?? [])
          : [],
      };
    }
  } else {
    for (const item of resolvedItems) {
      byLineId[item.lineId] = {
        alternatives: [],
        otherMerchants: item.productId
          ? (otherMerchantsByProductId.get(item.productId) ?? [])
          : [],
      };
    }
  }

  return { merchantId: params.merchantId, byLineId };
}

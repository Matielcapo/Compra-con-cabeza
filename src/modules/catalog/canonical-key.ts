import {
  extractExclusionModifiers,
  normalizeDedupTitle,
} from "./smart-dedup";

/**
 * Alias inequívocos de marcas abreviadas o truncadas en cadenas argentinas (VTEX/Jumbo/Disco/Vea/Carrefour).
 * La clave está en minúsculas sin tildes ni espacios redundantes.
 */
const BRAND_ALIAS_MAP: Readonly<Record<string, string>> = {
  "d.anclas": "Dos Anclas",
  "d. anclas": "Dos Anclas",
  "dos anclas": "Dos Anclas",
  "l.paulina": "La Paulina",
  "l. paulina": "La Paulina",
  "la paulina": "La Paulina",
  "l.serenis.": "La Serenísima",
  "l.serenis": "La Serenísima",
  "l.serenisima": "La Serenísima",
  "l. serenisima": "La Serenísima",
  "la ser.": "La Serenísima",
  "la seren.": "La Serenísima",
  "la serenisima": "La Serenísima",
  "l.campagnola": "La Campagnola",
  "l. campagnola": "La Campagnola",
  "campagn.": "La Campagnola",
  "la campagnola": "La Campagnola",
  "l.virginia": "La Virginia",
  "l. virginia": "La Virginia",
  "la virginia": "La Virginia",
  "l.saltena": "La Salteña",
  "l. saltena": "La Salteña",
  "la saltena": "La Salteña",
  "l.gauchita": "La Gauchita",
  "l.tranque": "La Tranquera",
  "l.morenita": "La Morenita",
  "l.cumbrec": "La Cumbrecita",
  "sta.julia": "Santa Julia",
  "c.austral": "Campo Austral",
  "c. austral": "Campo Austral",
  "campo austral": "Campo Austral",
  "m.cocina": "Mamá Cocina",
  "m. cocina": "Mamá Cocina",
  "mam.cocina": "Mamá Cocina",
  "mama cocina": "Mamá Cocina",
  "m.musculo": "Mr. Músculo",
  "mr.musculo": "Mr. Músculo",
  "mr musculo": "Mr. Músculo",
  "s.cor": "SanCor",
  "sancor": "SanCor",
  "h.y s": "Head & Shoulders",
  "j.y j.": "Johnson & Johnson",
  "dr.lemon": "Dr. Lemon",
  "wassingt.": "Wassington",
  "g.compra": "Gran Compra",
  "q.soft": "Q-Soft",
  "seven.up": "7Up",
  "seven up": "7Up",
  "paso.toros": "Paso de los Toros",
  "p.paso": "Paso de los Toros",
  "gja.sol": "Granja del Sol",
  "mr.pops": "Mr. Pops",
  "d.vicente": "Don Vicente",
  "f.alvear": "Federico de Alvear",
  "latit.33": "Latitud 33",
  "d.vecchia": "Dona Vecchia",
  "b.vista": "Buena Vista",
  "s.juan": "San Juan",
  "n.orleans": "New Orleans",
  "t.flores": "Tres Flores",
  "c.blanca": "Casablanca",
  "g.valle": "Gran Valle",
  "j.valdez": "Juan Valdez",
  "st.dalfour": "St. Dalfour",
  "las 3ninas": "Las Tres Niñas",
  "las 3 ninas": "Las Tres Niñas",
  "las tres ninas": "Las Tres Niñas",
  "hershey": "Hershey's",
  "hersheys": "Hershey's",
  "hershey's": "Hershey's",
  "escorihuela gascon": "Familia Gascón",
  "familia gascon": "Familia Gascón",
  "ilko desing": "Ilko Design",
  "ilko design": "Ilko Design",
};

const GENERIC_BRAND_REGEX =
  /^(?:sin\s+marca\.?|s\/m\.?|generi(?:co|ca)\.?|n\/a|otros?|sin\s+datos?|no\s+especificada?|marca\s+propia|-+)$/i;

function stripAccentsLower(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function isGenericBrand(brand: string | null | undefined): boolean {
  if (!brand) return true;
  const t = stripAccentsLower(brand);
  return t.length === 0 || GENERIC_BRAND_REGEX.test(t);
}

/**
 * Unifica alias inequívocos de marca (`D.anclas` -> `Dos Anclas`, `L.SERENIS.` -> `La Serenísima`)
 * y devuelve `null` para marcas vacías o genéricas (`SIN MARCA`, `S/M`, `Generica`).
 */
export function normalizeBrandAlias(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const trimmed = brand.trim().replace(/\s+/g, " ");
  if (!trimmed || isGenericBrand(trimmed)) return null;
  const key = stripAccentsLower(trimmed);
  if (BRAND_ALIAS_MAP[key]) return BRAND_ALIAS_MAP[key];
  const compactKey = key.replace(/\.\s+/g, ".");
  if (BRAND_ALIAS_MAP[compactKey]) return BRAND_ALIAS_MAP[compactKey];
  return trimmed;
}

export function normalizeBrandKey(brand: string | null | undefined): string {
  const canonical = normalizeBrandAlias(brand);
  if (!canonical) return "";
  return stripAccentsLower(canonical).replace(/[^a-z0-9]/g, "");
}

/**
 * Si una ficha no tiene marca (o tiene `Sin Marca`/`Generica`), intenta resolverla
 * de forma conservadora contra un conjunto de marcas conocidas del catálogo presentes en el título.
 */
export function resolveBrandFromTitleIfMissing(
  brand: string | null | undefined,
  title: string,
  knownBrandMap?: ReadonlyMap<string, string>
): string | null {
  const direct = normalizeBrandAlias(brand);
  if (direct) return direct;
  if (!knownBrandMap || knownBrandMap.size === 0) return null;

  const plainTitle = ` ${stripAccentsLower(title).replace(/[^a-z0-9]+/g, " ")} `;
  // Buscar coincidencia más larga primero para evitar subcadenas ambiguas
  let bestMatch: { normLen: number; display: string } | null = null;
  for (const [normKey, display] of knownBrandMap.entries()) {
    if (normKey.length < 4) continue;
    if (plainTitle.includes(` ${normKey} `)) {
      if (!bestMatch || normKey.length > bestMatch.normLen) {
        bestMatch = { normLen: normKey.length, display };
      }
    }
  }
  return bestMatch?.display ?? null;
}

const CANONICAL_FILLER_TOKENS = new Set<string>([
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
  "uds",
  "cu",
  "pu",
  "cont",
  "contenido",
  "peso",
  "neto",
  "paquete",
  "paq",
  "estuche",
  "caja",
  "bolsa",
  "bza",
  "flow",
  "flowpack",
  "pet",
  "bot",
  "botella",
  "brick",
  "brik",
  "tetra",
  "tetrabrik",
  "envase",
  "blister",
  "bandeja",
  "pote",
  "sobre",
  "fl",
  "gr",
  "grs",
  "g",
  "kg",
  "kgs",
  "ml",
  "cc",
  "lt",
  "lts",
  "l",
]);

/**
 * Clases de envase opuestas que NO deben fusionarse entre sí:
 * - `refill`: recarga, repuesto, doypack, sachet (envase económico)
 * - `rigid`: frasco, salero, molinillo, dispenser, atomizador, vidrio, aerosol, lata, bidón
 */
const REFILL_CONTAINER_REGEX = /\b(?:recarga|repuesto|doypack|doy\s+pack|sachet)\b/i;
const RIGID_CONTAINER_REGEX =
  /\b(?:frasco|salero|molinillo|dispenser|dispensador|atomizador|vidrio|aerosol|lata|bidon|sifon)\b/i;

export function extractContainerClass(text: string): "refill" | "rigid" | "generic" {
  const plain = stripAccentsLower(text).replace(/[^a-z0-9]+/g, " ");
  if (REFILL_CONTAINER_REGEX.test(plain)) return "refill";
  if (RIGID_CONTAINER_REGEX.test(plain)) return "rigid";
  return "generic";
}

const EXTRA_VARIANT_MODS: readonly string[] = [
  "extra virgen",
  "organico",
  "organica",
  "reducido",
  "reducida",
  "deslactosada",
  "deslactosado",
  "sin sodio",
  "gluten free",
  "clasico",
  "clasica",
  "plus",
];

const CONDIMENT_OR_FLAVOR_TOKENS = [
  "pimienta",
  "limon",
  "ajo",
  "cebolla",
  "oregano",
  "albahaca",
  "romero",
  "tomillo",
  "hierbas",
  "especias",
  "ahumada",
  "ahumado",
  "trufa",
  "parrillera",
  "saborizada",
  "saborizado",
  "picante",
  "curry",
  "merken",
  "chimichurri",
  "provenzal",
  "naranja",
  "manzana",
  "pomelo",
  "multifruta",
  "frutilla",
  "vainilla",
  "chocolate",
  "dulce de leche",
  "caramelo",
  "coco",
  "banana",
  "durazno",
  "anana",
  "pera",
  "uva",
  "arandano",
  "arandanos",
  "cereza",
  "mango",
  "maracuya",
  "mandarina",
  "sandia",
  "melon",
  "kiwi",
  "menta",
  "ciboulette",
  "cheddar",
  "roquefort",
  "jamon",
  "salame",
] as const;

export function extractCondimentOrFlavorTokens(text: string): Set<string> {
  const norm = stripAccentsLower(text).replace(/[^a-z0-9]+/g, " ");
  const found = new Set<string>();
  for (const tok of CONDIMENT_OR_FLAVOR_TOKENS) {
    const escaped = tok.replace(/\s+/g, "\\s+");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(norm)) {
      found.add(tok);
    }
  }
  return found;
}

export interface CanonicalSizeResult {
  readonly baseUnit: "g" | "ml" | "u";
  readonly baseValue: number; // entero redondeado: gramos, ml o unidades
  readonly signature: string; // ej. "500g", "1500ml", "3u"
  readonly packCount: number; // 1 si no es multipack
}

/**
 * Extrae el tamaño normalizado a base común (`g`, `ml`, `u`) y el multiplicador de pack (`x2`, `bipack`, `tripack`).
 * - `0,5 kg` = `500 g` -> `500g`
 * - `1,5 l` = `1.5 lt` = `1500 ml` = `1500 cc` -> `1500ml`
 * - `x 500 gr` -> `packCount = 1, 500g` (NO confunde `x 500 gr` con pack de 500 unidades)
 * - `x2`, `pack x 6`, `bipack`, `tripack` -> `packCount = 2 / 6 / 2 / 3`
 */
export function extractCanonicalSizeBase(
  title: string,
  presentationUnit?: string | null,
  quantity?: string | null
): CanonicalSizeResult | null {
  const strippedRinde = title
    .replace(
      /\brinde\s+(?:\d+(?:[.,]\d+)?\s*(?:l|lt|lts|litros?|ml|cc|porciones?)|dos|tres|cuatro)\b/gi,
      " "
    )
    .replace(/\b(?:c\/u|p\/u)\b/gi, " ");

  const norm = normalizeDedupTitle(strippedRinde);

  // Detectar multiplicador de pack sin confundir con "x 500 g" o "x 1.5 l"
  let packCount = 1;
  if (/\bbipack\b/i.test(norm)) {
    packCount = 2;
  } else if (/\btripack\b/i.test(norm)) {
    packCount = 3;
  } else {
    const packExplicit = norm.match(
      /\b(?:pack\s*(?:x\s*)?|x\s*)(\d+)\b\s*(?:u\b|un\b|unid\b|uds\b)?(?!\s*(?:kg|g|l|ml|cm|mm|m)\b)/
    );
    if (packExplicit) {
      const n = Number(packExplicit[1]);
      if (Number.isInteger(n) && n >= 2 && n <= 200) {
        packCount = n;
      }
    }
  }

  // Extraer todas las medidas (priorizando masa/volumen sobre conteo de unidades)
  const measures = [
    ...norm.matchAll(/\b(\d+(?:\.\d+)?)\s*(kg|g|l|ml|u)\b/g),
  ];

  const convert = (val: number, unit: string): { baseUnit: "g" | "ml" | "u"; baseValue: number } | null => {
    if (!Number.isFinite(val) || val <= 0) return null;
    const u = unit.toLowerCase();
    if (u === "kg") return { baseUnit: "g", baseValue: Math.round(val * 1000) };
    if (u === "g" || u === "gr" || u === "grs") return { baseUnit: "g", baseValue: Math.round(val) };
    if (u === "l" || u === "lt" || u === "lts") return { baseUnit: "ml", baseValue: Math.round(val * 1000) };
    if (u === "ml" || u === "cc" || u === "cm3") return { baseUnit: "ml", baseValue: Math.round(val) };
    if (u === "u" || u === "un" || u === "unid" || u === "uds") {
      return { baseUnit: "u", baseValue: Math.round(val) };
    }
    return null;
  };

  let chosen: { baseUnit: "g" | "ml" | "u"; baseValue: number } | null = null;
  const allSigs: string[] = [];
  let unitCountInTitle: number | null = null;

  for (const m of measures) {
    const conv = convert(Number(m[1]), m[2]);
    if (!conv) continue;
    allSigs.push(`${conv.baseValue}${conv.baseUnit}`);
    if (conv.baseUnit === "u" && conv.baseValue >= 2 && conv.baseValue <= 200) {
      unitCountInTitle = conv.baseValue;
    }
    if (!chosen || (chosen.baseUnit === "u" && conv.baseUnit !== "u")) {
      chosen = conv;
    }
  }

  // Si el título trae masa/volumen Y además cantidad de unidades (ej. "Postre 2u 95g" vs "4u 95g"), usarlo como packCount
  if (chosen && chosen.baseUnit !== "u" && unitCountInTitle && packCount === 1) {
    packCount = unitCountInTitle;
  }

  if (!chosen && presentationUnit && quantity) {
    chosen = convert(Number(String(quantity).replace(",", ".")), presentationUnit);
    if (chosen) allSigs.push(`${chosen.baseValue}${chosen.baseUnit}`);
  }

  if (!chosen) return null;

  // Preservar medidas múltiples reales (ej. "Lavandina 25g 4lt" o "Sieger 3 kg 7,5 kg")
  const nonUnitSigs = [...new Set(allSigs.filter((s) => !s.endsWith("u")))].sort();
  const sig =
    nonUnitSigs.length > 1
      ? nonUnitSigs.join("+")
      : `${chosen.baseValue}${chosen.baseUnit}`;

  return {
    baseUnit: chosen.baseUnit,
    baseValue: chosen.baseValue,
    signature: sig,
    packCount,
  };
}

export interface StrictCanonicalKeyInput {
  readonly title: string;
  readonly brand?: string | null;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | null;
  readonly knownBrandMap?: ReadonlyMap<string, string>;
}

export interface CanonicalKeyParts {
  readonly key: string;
  readonly doubtfulKey: string;
  readonly brandKey: string;
  readonly brandDisplay: string | null;
  readonly sizeSignature: string;
  readonly packCount: number;
  readonly containerClass: "refill" | "rigid" | "generic";
  readonly baseTokens: readonly string[];
  readonly modifiers: readonly string[];
}

export function extractCanonicalKeyParts(
  input: StrictCanonicalKeyInput
): CanonicalKeyParts | null {
  const rawTitle = input.title.trim();
  if (!rawTitle) return null;

  const sizeInfo = extractCanonicalSizeBase(
    rawTitle,
    input.presentationUnit,
    input.quantity
  );
  if (!sizeInfo) return null;

  const strippedRinde = rawTitle
    .replace(
      /\brinde\s+(?:\d+(?:[.,]\d+)?\s*(?:l|lt|lts|litros?|ml|cc|porciones?)|dos|tres|cuatro)\b/gi,
      " "
    )
    .replace(/\b(?:c\/u|p\/u|contenido\s+neto|peso\s+neto|flow\s+pack)\b/gi, " ");
  const normTitle = normalizeDedupTitle(strippedRinde);

  const brandDisplay = resolveBrandFromTitleIfMissing(
    input.brand,
    rawTitle,
    input.knownBrandMap
  );
  const brandKey = normalizeBrandKey(brandDisplay);
  const brandWords = stripAccentsLower(brandDisplay ?? "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const brandWordSet = new Set(brandWords);

  // Quitar medidas y multiplicadores de pack para quedarnos con los tokens limpios del producto
  const titleWithoutMeasures = normTitle
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|l|ml|u)\b/g, " ")
    .replace(/\b(?:pack\s*(?:x\s*)?|x\s*)\d+\b/g, " ")
    .replace(/\b(?:bipack|tripack)\b/g, " ");

  const rawTokens = titleWithoutMeasures
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(
      (tok) =>
        (tok.length >= 2 || /^[0-9smlpg]$/.test(tok)) &&
        !CANONICAL_FILLER_TOKENS.has(tok) &&
        !brandWordSet.has(tok)
    );

  const baseTokens = [...new Set(rawTokens)].sort();
  if (baseTokens.length === 0) return null;

  // Modificadores nutricionales/técnicos/dietarios
  const modSet = extractExclusionModifiers(normTitle);
  const plain = stripAccentsLower(rawTitle).replace(/[^a-z0-9]+/g, " ");
  for (const extra of EXTRA_VARIANT_MODS) {
    const escaped = extra.replace(/\s+/g, "\\s+");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(plain)) {
      modSet.add(extra);
    }
  }
  const modifiers = [...modSet].sort();

  const containerClass = extractContainerClass(rawTitle);
  const weightRangeSign = /\+\s*\d+\s*kg/i.test(rawTitle)
    ? ":gt_kg"
    : /(?:^|\s)-\s*\d+\s*kg/i.test(rawTitle)
      ? ":lt_kg"
      : "";

  const sizeWithPack = `${sizeInfo.signature}:p${sizeInfo.packCount}${weightRangeSign}`;
  const modPart = modifiers.join(",") || "_";

  // Si falta la marca, incluirla como "_" solo cuando el título tiene >= 2 tokens base claros
  const effectiveBrand = brandKey || "_";
  const key = [
    effectiveBrand,
    baseTokens.join("-"),
    sizeWithPack,
    modPart,
    containerClass,
  ].join("|");

  // Clave más relajada para detectar pares dudosos (mismo nombre limpio + mismo tamaño, pero marca/envase distintos)
  const doubtfulKey = [baseTokens.join("-"), sizeWithPack, modPart].join("|");

  return {
    key,
    doubtfulKey,
    brandKey: effectiveBrand,
    brandDisplay,
    sizeSignature: sizeWithPack,
    packCount: sizeInfo.packCount,
    containerClass,
    baseTokens,
    modifiers,
  };
}

/**
 * Clave normalizada de identidad de producto (Paso 2):
 * `marca_normalizada | tokens_base_ordenados | tamaño_base_común:pack | modificadores | clase_envase`
 */
export function computeStrictCanonicalProductKey(
  input: StrictCanonicalKeyInput
): string | null {
  const parts = extractCanonicalKeyParts(input);
  if (!parts) return null;
  if (parts.brandKey === "_" && parts.baseTokens.length < 2) return null;
  return parts.key;
}

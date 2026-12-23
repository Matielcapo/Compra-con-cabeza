import {
  extractExclusionModifiers,
  extractSizeSignature,
  normalizeDedupTitle,
} from "./smart-dedup";

/**
 * Alias evidentes de marcas abreviadas en cadenas argentinas (Jumbo/Disco/Vea/Carrefour/VTEX).
 * La clave está en minúsculas sin tildes ni espacios redundantes.
 */
const BRAND_ALIAS_MAP: Readonly<Record<string, string>> = {
  "d.anclas": "Dos Anclas",
  "d. anclas": "Dos Anclas",
  "dos anclas": "Dos Anclas",
  "l.paulina": "La Paulina",
  "l. paulina": "La Paulina",
  "la paulina": "La Paulina",
  "l.serenisima": "La Serenísima",
  "l. serenisima": "La Serenísima",
  "la seren.": "La Serenísima",
  "la serenisima": "La Serenísima",
  "l.campagnola": "La Campagnola",
  "l. campagnola": "La Campagnola",
  "la campagnola": "La Campagnola",
  "l.virginia": "La Virginia",
  "l. virginia": "La Virginia",
  "la virginia": "La Virginia",
  "l.saltena": "La Salteña",
  "l. saltena": "La Salteña",
  "la saltena": "La Salteña",
  "c.austral": "Campo Austral",
  "c. austral": "Campo Austral",
  "campo austral": "Campo Austral",
  "m.cocina": "Mamá Cocina",
  "m. cocina": "Mamá Cocina",
  "mama cocina": "Mamá Cocina",
  "s.cor": "SanCor",
  "sancor": "SanCor",
  "d.vecchia": "Dona Vecchia",
  "b.vista": "Buena Vista",
  "p.paso": "Paso de los Toros",
  "s.juan": "San Juan",
  "n.orleans": "New Orleans",
  "t.flores": "Tres Flores",
  "c.blanca": "Casablanca",
  "g.valle": "Gran Valle",
  "j.valdez": "Juan Valdez",
  "st.dalfour": "St. Dalfour",
};

function stripAccentsLower(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Unifica alias evidentes de marca (ej. `D.anclas` -> `Dos Anclas`, `L.PAULINA` -> `La Paulina`).
 * Si no coincide con un alias conocido, devuelve la marca recortada sin inventar cambios.
 */
export function normalizeBrandAlias(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const trimmed = brand.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const key = stripAccentsLower(trimmed);
  const direct = BRAND_ALIAS_MAP[key];
  if (direct) return direct;
  const compactKey = key.replace(/\.\s+/g, ".");
  if (BRAND_ALIAS_MAP[compactKey]) return BRAND_ALIAS_MAP[compactKey];
  return trimmed;
}

export function normalizeBrandKey(brand: string | null | undefined): string {
  const canonical = normalizeBrandAlias(brand);
  if (!canonical) return "";
  return stripAccentsLower(canonical).replace(/[^a-z0-9]/g, "");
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
  "paquete",
  "paq",
  "bolsa",
  "sobre",
  "sachet",
  "doypack",
  "envase",
  "estuche",
  "caja",
  "botella",
  "bot",
  "lata",
  "frasco",
  "pote",
  "bandeja",
  "blister",
  "tetra",
  "brik",
  "brick",
  "pet",
  "vidrio",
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
 * Tokens de envase/variante que SÍ cambian el producto o su precio real y NO deben fusionarse
 * (ej. Salero $4.390 vs Paquete $1.700, Repuesto vs Botella, Recarga, Molinillo, Bidón, Pack).
 */
const DISTINCT_FORMAT_TOKENS = [
  "salero",
  "molinillo",
  "repuesto",
  "recarga",
  "bidon",
  "dispensador",
  "dispenser",
  "spray",
  "aerosol",
  "sifon",
  "plus",
  "corrediza",
] as const;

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
  "merk",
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

export interface StrictCanonicalKeyInput {
  readonly title: string;
  readonly brand?: string | null;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | null;
}

/**
 * Clave normalizada agresiva de identidad de producto:
 * `marca_normalizada | tokens_base_ordenados | tamaño_canónico | pack | modificadores | formatos_distintivos`
 *
 * Ejemplos que producen la MISMA clave:
 * - "Sal Fina Celusal 500 Gr" (Celusal) == "Sal Fina en Paquete Celusal 500 Gr" (Celusal) == "Sal fina Celusal caja 500 g" (Celusal)
 * - "Sal Fina Dos Anclas 500 Gr" (D.anclas) == "Sal Fina Dos Anclas Paquete 500 g" (Dos Anclas)
 *
 * Ejemplos que producen CLAVES DISTINTAS:
 * - "Sal Celusal Fina Salero 500 gr" (incluye `salero`)
 * - "Sal Fina Celusal 500 Gr x2" (incluye `pack:2`)
 * - "Sal Fina Celusal Bajo Sodio 500 Gr" (incluye `bajo sodio`)
 * - "Sal Con Pimienta Limon X 330 Gr Gavar" (marca/tamaño/sabores distintos)
 */
export function computeStrictCanonicalProductKey(
  input: StrictCanonicalKeyInput
): string | null {
  const rawTitle = input.title.trim();
  if (!rawTitle) return null;

  // Ignorar "rinde X L" / "rinde dos" al extraer tamaño
  const strippedRinde = rawTitle.replace(
    /\brinde\s+(?:\d+(?:[.,]\d+)?\s*(?:l|lt|lts|litros?|ml|cc|porciones?)|dos|tres|cuatro)\b/gi,
    " "
  );
  const normTitle = normalizeDedupTitle(strippedRinde);
  let sizeSig = extractSizeSignature(normTitle);
  if (!sizeSig && input.presentationUnit && input.quantity) {
    sizeSig = extractSizeSignature(`${input.quantity} ${input.presentationUnit}`);
  }

  // Exigir tamaño canónico para evitar fusionar productos sin peso/volumen conocido
  if (!sizeSig) return null;

  // Preservar medidas secundarias (ej. Lavandina 25g 4lt vs 25g 2lt) y rangos de peso (+ 8Kg vs - 8Kg)
  const extraMeasures = [...normTitle.matchAll(/\b(\d+(?:\.\d+)?)\s*(kg|g|l|ml)\b/g)]
    .map((m) => `${m[1]}${m[2]}`)
    .sort();
  const fullSizeSig = extraMeasures.length > 1 ? `${sizeSig}+${extraMeasures.join("+")}` : sizeSig;
  const weightRangeSign = /\+\s*\d+\s*kg/i.test(rawTitle)
    ? "gt_kg"
    : /(?:^|\s)-\s*\d+\s*kg/i.test(rawTitle)
      ? "lt_kg"
      : "";

  const brandCanonical = normalizeBrandAlias(input.brand);
  const brandWords = stripAccentsLower(brandCanonical ?? "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  // Extraer tokens base (sin números de medida ni fillers de envase genérico),
  // incorporando la marca normalizada para que una ficha con `brand = null`
  // coincida con otra que sí tiene `brand` poblado.
  const titleWithoutMeasures = normTitle
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|l|ml|u)\b/g, " ")
    .replace(/\bx\s*\d+\b/g, " ")
    .replace(/\bpack\s*\d+\b/g, " ");

  const rawTokens = titleWithoutMeasures
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(
      (tok) =>
        (tok.length >= 2 || /^[0-9smlpg]$/.test(tok)) &&
        !CANONICAL_FILLER_TOKENS.has(tok)
    );

  // Deduplicar y ordenar tokens base + marca normalizada
  const baseTokens = [...new Set([...rawTokens, ...brandWords])].sort();
  if (baseTokens.length < 2) return null;

  // Modificadores dietarios/especie/etapa
  const mods = [...extractExclusionModifiers(normTitle)].sort().join(",");

  // Formatos distintivos que alteran sustancialmente el producto/precio
  const plain = stripAccentsLower(rawTitle).replace(/[^a-z0-9]+/g, " ");
  const distinctFormats = DISTINCT_FORMAT_TOKENS.filter((ft) =>
    new RegExp(`\\b${ft}\\b`, "i").test(plain)
  )
    .sort()
    .join(",");

  return [
    baseTokens.join("-"),
    weightRangeSign ? `${fullSizeSig}:${weightRangeSign}` : fullSizeSig,
    mods || "_",
    distinctFormats || "_",
  ].join("|");
}

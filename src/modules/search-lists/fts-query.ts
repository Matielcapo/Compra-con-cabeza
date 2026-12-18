/**
 * Expansión liviana y bidireccional de abreviaturas frecuentes en catálogos mayoristas argentinos
 * (especialmente SEPA) para PostgreSQL Full Text Search en español (`spanish`).
 */

const ABBREVIATION_GROUPS: readonly (readonly string[])[] = [
  ["fideo", "fideos", "fid"],
  ["arroz", "arr"],
  ["jabon", "jabones", "jab"],
  ["galletita", "galletitas", "galleta", "galletas", "gal", "galle"],
  ["desodorante", "desodorantes", "deo"],
  ["detergente", "detergentes", "det"],
  ["acondicionador", "acondicionadores", "acond"],
  ["shampoo", "champu", "shamp"],
  ["limpiador", "limpiadores", "limp"],
  ["queso", "quesos", "qso"],
  ["dulce", "dulces", "dul"],
  ["harina", "harinas", "har"],
  ["aceite", "aceites", "ace"],
  ["lavandina", "lavandinas", "lav"],
  ["manteca", "mantecas", "mant"],
  ["papel", "papeles", "pap"],
  ["higienico", "higienicos", "hig"],
  ["atun"],
];

const EXPANSION_MAP: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, readonly string[]>();
  for (const group of ABBREVIATION_GROUPS) {
    if (group.length < 2) continue;
    for (const term of group) {
      // Para abreviaturas cortas devolvemos el término completo canónico + la abreviatura;
      // para términos cotidianos devolvemos la forma original + las abreviaturas cortas.
      const canonicalFull = group[0];
      const shortForms = group.filter((t) => t.length <= 5 && t !== canonicalFull);
      const variants = new Set<string>([term, canonicalFull, ...shortForms]);
      map.set(term, [...variants]);
    }
  }
  return map;
})();

const ACCESSORY_START_WORDS = [
  "filtro",
  "filtros",
  "taza",
  "tazas",
  "jarro",
  "jarros",
  "cafetera",
  "cafeteras",
  "portafiltro",
  "molinillo",
  "tapa",
  "tapas",
  "repuesto",
  "repuestos",
] as const;

function stripDiacriticsLower(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Si la consulta del usuario contiene algún término con abreviatura mayorista conocida
 * (y no usa sintaxis avanzada con comillas o negación `-`), devuelve una expresión segura
 * lista para `to_tsquery('spanish', ...)`, ej.:
 * - `"fideos"` -> `"(fideos | fideo | fid)"`
 * - `"fideos matarazzo"` -> `"(fideos | fideo | fid) & matarazzo"`
 * - `"fid dedalito"` -> `"(fid | fideo) & dedalito"`
 *
 * Si ningún término tiene expansión o el usuario escribió comillas/operadores avanzados,
 * devuelve `null` para delegar a `websearch_to_tsquery` / `plainto_tsquery`.
 */
export function buildExpandedSpanishTsQuery(rawQuery: string): string | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // Respetar sintaxis websearch explícita (comillas o exclusiones "-termino")
  if (/"|\s-\w|^-\w|\bor\b/i.test(trimmed)) {
    return null;
  }

  const rawTokens = trimmed
    .split(/[^0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (rawTokens.length === 0) return null;

  let anyExpanded = false;
  const parts: string[] = [];

  for (const token of rawTokens) {
    const normalized = stripDiacriticsLower(token);
    const expanded = EXPANSION_MAP.get(normalized);
    if (expanded && expanded.length > 1) {
      anyExpanded = true;
      const unique = [...new Set([normalized, ...expanded])];
      parts.push(`(${unique.join(" | ")})`);
    } else if (/^[a-z0-9]+$/.test(normalized)) {
      parts.push(normalized);
    }
  }

  if (!anyExpanded || parts.length === 0) {
    return null;
  }

  return parts.join(" & ");
}

/**
 * Extrae el primer token limpio de la consulta para mejorar el ranking de relevancia
 * (priorizar títulos que comienzan con el producto buscado sobre accesorios como "Filtro Cafe").
 */
export function extractPrimaryRankingTerm(rawQuery: string): {
  readonly primaryTerm: string | null;
  readonly penalizeAccessories: boolean;
} {
  const tokens = stripDiacriticsLower(rawQuery)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return { primaryTerm: null, penalizeAccessories: false };
  }

  const primaryTerm = tokens[0];
  const mentionsAccessory = tokens.some((t) =>
    (ACCESSORY_START_WORDS as readonly string[]).includes(t)
  );

  return {
    primaryTerm,
    penalizeAccessories: !mentionsAccessory,
  };
}

export const ACCESSORY_TITLE_PREFIX_REGEX =
  "^(filtro|filtros|taza|tazas|jarro|jarros|cafetera|cafeteras|portafiltro|molinillo|tapa|tapas|repuesto|repuestos)\\y";

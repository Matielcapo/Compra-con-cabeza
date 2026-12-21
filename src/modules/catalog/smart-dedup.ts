export interface DedupProductNode {
  readonly id: string;
  readonly name: string;
  readonly brand: string | null;
  readonly sectorSlug: string | null;
  readonly gtin: string | null;
  readonly merchantCount: number;
}

export interface DedupCandidatePair {
  readonly pairId: string;
  readonly canonical: DedupProductNode;
  readonly duplicate: DedupProductNode;
  readonly editDistance: number;
  readonly tokenSimilarity: number;
}

export interface DedupJudgeDecision {
  readonly pairId: string;
  readonly sameProduct: boolean;
  readonly reason: string;
}

const EXCLUSIVE_MODIFIERS = [
  "con gas",
  "sin gas",
  "sin azucar",
  "con azucar",
  "sin tacc",
  "sin gluten",
  "sin lactosa",
  "sin sal",
  "con sal",
  "shampoo",
  "acondicionador",
  "extra virgen",
  "parcialmente descremada",
  "semi descremada",
  "bajo sodio",
  "doble hoja",
  "zero",
  "light",
  "diet",
  "integral",
  "integrales",
  "entera",
  "entero",
  "descremada",
  "descremado",
  "picante",
  "suave",
  "intenso",
  "fuerte",
  "bebe",
  "junior",
  "kids",
  "adulto",
  "adult",
  "cachorro",
  "puppy",
  "kitten",
  "etapa 1",
  "etapa 2",
  "etapa 3",
  "gato",
  "perro",
  "lisa",
  "cuidadosa",
  "poderosa",
  "cuadriculada",
  "doble cara",
  "acero inoxidable",
  "leudante",
  "000",
  "0000",
  // Sabores / fragancias excluyentes
  "frutilla",
  "vainilla",
  "chocolate",
  "dulce de leche",
  "naranja",
  "limon",
  "pomelo",
  "manzana",
  "durazno",
  "anana",
  "pera",
  "uva",
  "banana",
  "coco",
  "menta",
  "lavanda",
  "citrica",
  "citrico",
  "queso",
  "jamon",
  "cebolla",
  "oregano",
  "salame",
  "pollo",
  "carne",
  "pescado",
  "sardina",
  "atun",
  "malbec",
  "cabernet",
  "chardonnay",
  "torrontes",
  "syrah",
  "merlot",
  "rose",
  "blanco",
  "tinto",
  "rubia",
  "negra",
  "roja",
  "ipa",
  "gruesa",
  "fina",
  "marina",
  "rosada",
] as const;

export function normalizeDedupTitle(raw: string): string {
  let s = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1.$2")
    // Abreviaturas compuestas argentinas con punto, barra o espacio antes de limpiar puntuación
    .replace(/\bs[./\s]+sal\b/g, " sin sal ")
    .replace(/\bc[./\s]+sal\b/g, " con sal ")
    .replace(/\bs[./\s]+az(?:uc(?:ar)?)?\b/g, " sin azucar ")
    .replace(/\bc[./\s]+az(?:uc(?:ar)?)?\b/g, " con azucar ")
    .replace(/\bs[./\s]+tacc\b/g, " sin tacc ")
    .replace(/\bs[./\s]+lact(?:osa)?\b/g, " sin lactosa ")
    .replace(/\bc[./\s]+g(?:as)?\b/g, " con gas ")
    .replace(/\bs[./\s]+g(?:as)?\b/g, " sin gas ")
    .replace(/\bp(?:arc)?[./\s]+desc(?:rem(?:ada)?)?\.?\b/g, " parcialmente descremada ")
    .replace(/\bdescrem\.?\b/g, " descremada ")
    .replace(/\bent\.(?=\s|$)/g, " entera ")
    .replace(/\bc\//g, " con ")
    .replace(/\bs\//g, " sin ")
    .replace(/[^a-z0-9.]+/g, " ")
    .replace(/(^|\D)\.+|\.+(\D|$)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();

  // Normalizar abreviaturas argentinas frecuentes
  s = s
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:grs?|gramos?)\b/g, "$1 g")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:kgs?|kilos?)\b/g, "$1 kg")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:lts?|litros?)\b/g, "$1 l")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:cc|mls?)\b/g, "$1 ml")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:unids?|unds?|un|u)\b/g, "$1 u")
    .replace(/\bshamp\b/g, "shampoo")
    .replace(/\bfideos\b/g, "fideo")
    .replace(/\bgalletitas\b/g, "galletita")
    .replace(/\b(?:paq|paquete|bot|botella|env|envase|x\s*1\s*u?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Equivalencias exactas de unidad (1000 ml -> 1 l, 1000 g -> 1 kg, 500 g -> 0.5 kg)
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*ml\b/g, (_m, n: string) => {
    const num = Number(n);
    return Number.isFinite(num) && num >= 1000 ? `${Number((num / 1000).toFixed(3))} l` : `${num} ml`;
  });
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*g\b/g, (_m, n: string) => {
    const num = Number(n);
    return Number.isFinite(num) && num >= 1000 ? `${Number((num / 1000).toFixed(3))} kg` : `${num} g`;
  });

  return s.replace(/\s+/g, " ").trim();
}

export function extractSizeSignature(raw: string): string | null {
  const n = normalizeDedupTitle(raw);
  const parts: string[] = [];

  const packMatch = n.match(/\b(?:x|pack)\s*(\d+)\s*(?:u\b)?/);
  if (packMatch && Number(packMatch[1]) > 1) {
    parts.push(`pack:${packMatch[1]}`);
  }

  const measureMatch = n.match(/\b(\d+(?:\.\d+)?)\s*(kg|g|l|ml|u)\b/);
  if (measureMatch) {
    const num = Number(measureMatch[1]);
    const unit = measureMatch[2];
    if (unit === "g") {
      parts.push(`mass:${Number((num / 1000).toFixed(4))}kg`);
    } else if (unit === "kg") {
      parts.push(`mass:${Number(num.toFixed(4))}kg`);
    } else if (unit === "ml") {
      parts.push(`vol:${Number((num / 1000).toFixed(4))}l`);
    } else if (unit === "l") {
      parts.push(`vol:${Number(num.toFixed(4))}l`);
    } else {
      parts.push(`cnt:${num}u`);
    }
  }

  return parts.length > 0 ? parts.sort().join("|") : null;
}

export function extractExclusionModifiers(raw: string): Set<string> {
  const n = normalizeDedupTitle(raw);
  const found = new Set<string>();
  for (const mod of EXCLUSIVE_MODIFIERS) {
    const re = new RegExp(`\\b${mod.replace(/\s+/g, "\\s+")}\\b`);
    if (re.test(n)) {
      found.add(mod);
    }
  }
  return found;
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

const DEDUP_FILLER_WORDS = new Set([
  "en",
  "de",
  "del",
  "para",
  "con",
  "por",
  "al",
  "el",
  "la",
  "los",
  "las",
  "sabor",
  "corte",
  "tipo",
  "estilo",
  "sobre",
  "un",
  "u",
  "ud",
  "uds",
  "unidad",
  "unidades",
]);

function collapseCompoundBrands(text: string): string {
  return text
    .replace(/\bmc\s+cain\b/g, "mccain")
    .replace(/\bla\s+serenisima\b/g, "laserenisima")
    .replace(/\bcoca\s+cola\b/g, "cocacola")
    .replace(/\bdon\s+satur\b/g, "donsatur")
    .replace(/\bla\s+virginia\b/g, "lavirginia")
    .replace(/\bsan\s+ignacio\b/g, "sanignacio");
}

/**
 * Construye el conjunto de tokens comparables (sin conectores/relleno, marcas compuestas colapsadas
 * y singularización básica) para detectar reordenamientos y typos leves por token.
 */
export function buildDedupComparisonTokens(raw: string): string[] {
  let s = collapseCompoundBrands(normalizeDedupTitle(raw));
  s = s
    .replace(/\bperros\b/g, "perro")
    .replace(/\bgatos\b/g, "gato")
    .replace(/\bpapas\b/g, "papa")
    .replace(/\badultos\b/g, "adulto")
    .replace(/\bcachorros\b/g, "cachorro")
    .replace(/\besponjas\b/g, "esponja")
    .replace(/\bjugos\b/g, "jugo");

  const rawTokens = s.split(" ").filter((t) => t.length >= 2);
  const hasPapa = rawTokens.includes("papa");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tok of rawTokens) {
    if (DEDUP_FILLER_WORDS.has(tok)) continue;
    // "fritas" suele ser relleno cuando acompaña "papa" + otro descriptor (ej. "Papas Fritas McCain Gourmet Crinkle" vs "Papas Gourmet McCain Corte Crinkle")
    if (tok === "fritas" && hasPapa && rawTokens.length >= 4) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out.sort();
}

/**
 * Calcula similitud de conjuntos de tokens tolerando typos leves (`levenshtein <= 2`)
 * en palabras de `>= 6` letras (ej. `crinkle` <-> `crinckle`, `mortimer` <-> `moritmer`).
 */
export function computeFuzzyTokenSetSimilarity(
  tokensA: readonly string[],
  tokensB: readonly string[]
): { readonly overlapRatio: number; readonly extraTokensCount: number; readonly matchedCount: number } {
  if (tokensA.length === 0 || tokensB.length === 0) {
    return { overlapRatio: 0, extraTokensCount: Math.max(tokensA.length, tokensB.length), matchedCount: 0 };
  }
  const usedB = new Set<number>();
  let matched = 0;

  for (const tA of tokensA) {
    let bestIdx = -1;
    for (let j = 0; j < tokensB.length; j += 1) {
      if (usedB.has(j)) continue;
      const tB = tokensB[j];
      if (tA === tB) {
        bestIdx = j;
        break;
      }
      if (tA.length >= 6 && tB.length >= 6 && levenshteinDistance(tA, tB) <= 2) {
        bestIdx = j;
      }
    }
    if (bestIdx >= 0) {
      usedB.add(bestIdx);
      matched += 1;
    }
  }

  const union = tokensA.length + tokensB.length - matched;
  const overlapRatio = union > 0 ? matched / union : 0;
  const extraTokensCount = Math.max(tokensA.length - matched, tokensB.length - matched);
  return { overlapRatio, extraTokensCount, matchedCount: matched };
}

function normBrand(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const b = collapseCompoundBrands(
    brand
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
  ).replace(/\s+/g, "");
  if (!b || b === "sinmarca" || b === "generico") return null;
  return b;
}

/**
 * Pre-filtro duro determinista antes del juez IA:
 * Rechaza inmediatamente diferencias de tamaño/pack, marca incompatible o modificadores/sabores excluyentes.
 */
export function areProductsHardCompatible(
  a: DedupProductNode,
  b: DedupProductNode
): { compatible: boolean; reason?: string } {
  if (a.id === b.id) return { compatible: false, reason: "same_id" };
  if (a.sectorSlug && b.sectorSlug && a.sectorSlug !== b.sectorSlug) {
    return { compatible: false, reason: "different_sector" };
  }

  const brandA = normBrand(a.brand);
  const brandB = normBrand(b.brand);
  if (brandA && brandB && brandA !== brandB && levenshteinDistance(brandA, brandB) > 2) {
    return { compatible: false, reason: "different_brand" };
  }

  const sizeA = extractSizeSignature(a.name);
  const sizeB = extractSizeSignature(b.name);
  if (sizeA && sizeB && sizeA !== sizeB) {
    return { compatible: false, reason: `different_size:${sizeA}!=${sizeB}` };
  }
  if ((sizeA && !sizeB) || (!sizeA && sizeB)) {
    return { compatible: false, reason: "missing_size_on_one_side" };
  }

  // Bloquear variantes numeradas distintas (ej. 1% vs 2%, Etapa 1 vs Etapa 2, Nutrilon 1 vs 2)
  const numsA = (normalizeDedupTitle(a.name).match(/\b\d+(?:\.\d+)?\b/g) ?? []).sort().join(",");
  const numsB = (normalizeDedupTitle(b.name).match(/\b\d+(?:\.\d+)?\b/g) ?? []).sort().join(",");
  if (numsA !== numsB) {
    return { compatible: false, reason: `different_numbers:${numsA}!=${numsB}` };
  }

  // Normalización singular básica antes de extraer modificadores (adultos -> adulto, cachorros -> cachorro, perros -> perro, gatos -> gato)
  const modBase = (text: string) =>
    normalizeDedupTitle(text)
      .replace(/\bperros\b/g, "perro")
      .replace(/\bgatos\b/g, "gato")
      .replace(/\badultos\b/g, "adulto")
      .replace(/\bcachorros\b/g, "cachorro");

  const modA = extractExclusionModifiers(modBase(a.name));
  const modB = extractExclusionModifiers(modBase(b.name));
  for (const m of modA) {
    if (!modB.has(m)) {
      return { compatible: false, reason: `modifier_mismatch:${m}` };
    }
  }
  for (const m of modB) {
    if (!modA.has(m)) {
      return { compatible: false, reason: `modifier_mismatch:${m}` };
    }
  }

  return { compatible: true };
}

/**
 * Genera pares candidatos por bloqueo `(sectorSlug, sizeSignature)` evitando O(n²) global.
 * Captura diferencias de 1–6 letras o abreviaturas/orden de palabras.
 */
export function findDedupCandidatePairs(
  nodes: readonly DedupProductNode[],
  options?: { readonly maxPairs?: number }
): DedupCandidatePair[] {
  const maxPairs = options?.maxPairs ?? 120;
  const blocks = new Map<string, DedupProductNode[]>();

  for (const node of nodes) {
    if (!node.sectorSlug) continue;
    const sizeSig = extractSizeSignature(node.name);
    if (!sizeSig) continue;
    const key = `${node.sectorSlug}::${sizeSig}`;
    const list = blocks.get(key) ?? [];
    list.push(node);
    blocks.set(key, list);
  }

  const candidates: DedupCandidatePair[] = [];
  const seenPairs = new Set<string>();

  for (const list of blocks.values()) {
    if (list.length < 2) continue;
    // Decorar cada nodo con título normalizado, tokens ordenados (`tokenKey`) y tokens comparables
    const decorated = list.map((node) => {
      const normTitle = normalizeDedupTitle(node.name);
      const compTokens = buildDedupComparisonTokens(node.name);
      const tokenKey = compTokens.join(" ");
      return { node, normTitle, compTokens, tokenKey };
    });

    const addCandidateIfMatch = (
      a: (typeof decorated)[number],
      b: (typeof decorated)[number]
    ) => {
      const check = areProductsHardCompatible(a.node, b.node);
      if (!check.compatible) return;

      const dist = levenshteinDistance(a.normTitle, b.normTitle);
      const fuzzy = computeFuzzyTokenSetSimilarity(a.compTokens, b.compTokens);
      const isTokenSetMatch =
        fuzzy.matchedCount >= 3 &&
        (fuzzy.overlapRatio >= 0.75 || fuzzy.extraTokensCount <= 1);

      if (dist <= 6 || isTokenSetMatch) {
        const [canonical, duplicate] =
          a.node.merchantCount >= b.node.merchantCount
            ? [a.node, b.node]
            : [b.node, a.node];
        const pairKey =
          canonical.id < duplicate.id
            ? `${canonical.id}::${duplicate.id}`
            : `${duplicate.id}::${canonical.id}`;
        if (seenPairs.has(pairKey)) return;
        seenPairs.add(pairKey);

        candidates.push({
          pairId: `p${candidates.length + 1}`,
          canonical,
          duplicate,
          editDistance: dist,
          tokenSimilarity: Number(fuzzy.overlapRatio.toFixed(3)),
        });
      }
    };

    // Generador 1: ventana por título normalizado (levenshtein <= 6)
    const byTitle = [...decorated].sort((x, y) => x.normTitle.localeCompare(y.normTitle));
    for (let i = 0; i < byTitle.length; i += 1) {
      const windowEnd = Math.min(byTitle.length, i + 25);
      for (let j = i + 1; j < windowEnd; j += 1) {
        addCandidateIfMatch(byTitle[i], byTitle[j]);
      }
    }

    // Generador 2: ventana por tokenKey ordenado + índice por primer/último token (captura reordenamientos y typos leves)
    const byTokenKey = [...decorated].sort((x, y) => x.tokenKey.localeCompare(y.tokenKey));
    for (let i = 0; i < byTokenKey.length; i += 1) {
      const windowEnd = Math.min(byTokenKey.length, i + 25);
      for (let j = i + 1; j < windowEnd; j += 1) {
        addCandidateIfMatch(byTokenKey[i], byTokenKey[j]);
      }
    }

    // Índice invertido por token significativo (>= 4 chars) dentro del mismo bloque (sector, size)
    const inverted = new Map<string, number[]>();
    for (let idx = 0; idx < decorated.length; idx += 1) {
      for (const tok of decorated[idx].compTokens) {
        if (tok.length < 4 || /^\d/.test(tok)) continue;
        const arr = inverted.get(tok) ?? [];
        if (arr.length < 40) {
          arr.push(idx);
          inverted.set(tok, arr);
        }
      }
    }
    for (const idxs of inverted.values()) {
      if (idxs.length < 2) continue;
      for (let aIdx = 0; aIdx < idxs.length; aIdx += 1) {
        for (let bIdx = aIdx + 1; bIdx < idxs.length; bIdx += 1) {
          addCandidateIfMatch(decorated[idxs[aIdx]], decorated[idxs[bIdx]]);
        }
      }
    }
  }

  // Priorizar mayor similitud de tokens y menor distancia de edición
  candidates.sort((x, y) => {
    if (y.tokenSimilarity !== x.tokenSimilarity) {
      return y.tokenSimilarity - x.tokenSimilarity;
    }
    return x.editDistance - y.editDistance;
  });

  return candidates.slice(0, maxPairs).map((c, idx) => ({
    ...c,
    pairId: `p${idx + 1}`,
  }));
}

export function parseDedupJudgePayload(
  rawText: string,
  expectedPairIds: readonly string[]
): DedupJudgeDecision[] {
  const expected = new Set(expectedPairIds);
  const out: DedupJudgeDecision[] = [];
  const seen = new Set<string>();

  let parsed: unknown;
  try {
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }

  const list =
    parsed &&
    typeof parsed === "object" &&
    "decisions" in parsed &&
    Array.isArray((parsed as { decisions: unknown }).decisions)
      ? (parsed as { decisions: unknown[] }).decisions
      : null;

  if (!list) return [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const pairId = typeof obj.pairId === "string" ? obj.pairId.trim() : "";
    if (!pairId || !expected.has(pairId) || seen.has(pairId)) continue;
    seen.add(pairId);

    const sameProduct = obj.sameProduct === true;
    const reason =
      typeof obj.reason === "string" && obj.reason.trim().length > 0
        ? obj.reason.trim().slice(0, 140)
        : sameProduct
          ? "Mismo producto"
          : "Distinto producto";
    out.push({ pairId, sameProduct, reason });
  }

  return out;
}

export async function judgeDedupPairsWithAi(
  pairs: readonly DedupCandidatePair[],
  options: {
    readonly apiKey: string;
    readonly model?: string;
    readonly fetchFn?: typeof fetch;
  }
): Promise<{
  readonly decisions: DedupJudgeDecision[];
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly quotaExhausted?: boolean;
  readonly rawError?: string;
}> {
  const fetchFn = options.fetchFn ?? fetch;
  const model = options.model || "openai/gpt-oss-20b";
  const isReasoning = /^openai\/gpt-oss|^qwen\/qwen3/i.test(model);

  const systemPrompt = [
    "Sos un juez ultra-conservador de deduplicación de productos de supermercado en Argentina.",
    "Recibirás pares `{ pairId, a: { title, brand }, b: { title, brand } }`.",
    'Devolvé ÚNICAMENTE JSON válido: `{ "decisions": [{ "pairId": "...", "sameProduct": true|false, "reason": "breve" }] }`.',
    "Regla estricta: devolvé `sameProduct: true` SOLO si estás 100% seguro de que ambos son EXACTAMENTE el mismo SKU físico (misma marca, mismo producto, mismo sabor/variante, mismo peso/volumen y misma cantidad). Ante la MENOR duda, devolvé `false`.",
  ].join("\n");

  const payload = {
    pairs: pairs.map((p) => ({
      pairId: p.pairId,
      a: { title: p.canonical.name, brand: p.canonical.brand },
      b: { title: p.duplicate.name, brand: p.duplicate.brand },
    })),
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetchFn("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_completion_tokens: 4096,
        ...(isReasoning ? { reasoning_effort: "low" } : {}),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(payload) },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (res.status === 429 || res.status >= 500) {
      const retryAfterRaw = res.headers.get("retry-after");
      const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : Number.NaN;
      let bodySnippet = "";
      if (res.status === 429) {
        try {
          bodySnippet = (await res.text()).slice(0, 400);
        } catch {
          bodySnippet = "";
        }
      }
      const isDailyQuota =
        res.status === 429 &&
        ((Number.isFinite(retryAfterSec) && retryAfterSec > 60) ||
          /tokens per day|requests per day|\bTPD\b|\bRPD\b|daily.*limit|limit.*per day/i.test(
            bodySnippet
          ));
      if (isDailyQuota) {
        return {
          decisions: [],
          promptTokens: 0,
          completionTokens: 0,
          quotaExhausted: true,
          rawError: `HTTP 429 daily_quota_exhausted${Number.isFinite(retryAfterSec) ? ` (retry-after=${retryAfterSec}s)` : ""}`,
        };
      }
      const waitMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 30_000)
          : 1500 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    if (!res.ok) {
      return { decisions: [], promptTokens: 0, completionTokens: 0 };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = json.choices?.[0]?.message?.content ?? "";
    return {
      decisions: parseDedupJudgePayload(
        content,
        pairs.map((p) => p.pairId)
      ),
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
    };
  }

  return { decisions: [], promptTokens: 0, completionTokens: 0 };
}

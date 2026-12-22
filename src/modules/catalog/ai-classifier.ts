import {
  CATALOG_SECTORS,
  isValidSectorSlug,
  isValidSubcategoryForSector,
  type CatalogSectorSlug,
  type ClassificationSource,
} from "./sectors";

export type AiClassifyProvider = "groq" | "ollama";

export interface AiClassifyProductInput {
  readonly id: string;
  readonly title: string;
  readonly brand: string | null;
  readonly rawCategory: string | null;
}

export interface AiClassifiedItem {
  readonly id: string;
  readonly sector: CatalogSectorSlug | null;
  readonly subcategory: string | null;
}

export interface AiBatchValidationResult {
  readonly valid: readonly AiClassifiedItem[];
  readonly invalidIds: readonly string[];
  readonly missingIds: readonly string[];
}

export interface AiClassifyBatchOptions {
  readonly provider: AiClassifyProvider;
  readonly apiKey?: string;
  readonly model?: string;
  readonly ollamaBaseUrl?: string;
  readonly maxRetries?: number;
  readonly baseBackoffMs?: number;
  readonly timeoutMs?: number;
  readonly fetchFn?: typeof fetch;
}

export interface AiClassifyBatchResponse {
  readonly validation: AiBatchValidationResult;
  readonly attempts: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly rawError?: string;
  /** True si el proveedor devolvió límite diario (TPD/RPD) o Retry-After > 60s para abortar la corrida sin colgarse. */
  readonly quotaExhausted?: boolean;
}

export function buildTaxonomyPromptSummary(): string {
  return CATALOG_SECTORS.map(
    (s) =>
      `- ${s.slug}: ${s.subcategories.map((sub) => sub.slug).join(", ")}`
  ).join("\n");
}

export function buildClassifierSystemPrompt(): string {
  return [
    "Sos un clasificador estricto de productos de supermercado y consumo masivo en Argentina (CABA/AMBA).",
    "Recibirás un JSON con un array `items` de productos `{ id, title, brand, rawCategory }`.",
    "Devolvé ÚNICAMENTE un objeto JSON válido con la forma `{ \"items\": [{ \"id\": \"...\", \"sector\": \"...\" | null, \"subcategory\": \"...\" | null }] }`.",
    "Reglas obligatorias:",
    "1. Usá EXCLUSIVAMENTE los pares `sector` y `subcategory` listados abajo. Si el producto no pertenece a ninguno (ej. tabaco, papelillos, encendedores, electrodomésticos grandes, aceite de motor, fertilizante), devolvé `sector: null, subcategory: null`.",
    "2. Si `sector` no es null, `subcategory` debe ser obligatoriamente una subcategoría válida de ESE mismo sector.",
    "3. Desambiguaciones obligatorias:",
    "   - copa menstrual -> salud-e-higiene / higiene-intima",
    "   - harina de trigo, integral, almendras, arroz, avena -> harinas-y-reposteria / harinas-y-premezclas",
    "   - pasta dental / crema dental -> salud-e-higiene / cuidado-bucal",
    "   - crema de enjuague -> salud-e-higiene / cabello",
    "   - alcohol en gel / etílico medicinal -> salud-e-higiene / higiene-corporal-y-jabones",
    "   - aceite bronceador / corporal -> salud-e-higiene / cuidado-facial-y-solar",
    "   - proteínas whey, suplementos dietarios, tinturas madre, barras proteicas -> salud-e-higiene / suplementos-y-fitness",
    "   - galletitas/snacks para perro -> mascotas / snacks-y-premios",
    "   - sal fina / gruesa -> aceites-y-condimentos / especias-y-condimentos",
    "   - papel higiénico -> descartables-y-embalaje / papel-higienico",
    "   - rollo de cocina / servilletas -> descartables-y-embalaje / rollos-de-cocina-y-servilletas",
    "",
    "Taxonomía cerrada (sector: subcategorías válidas):",
    buildTaxonomyPromptSummary(),
  ].join("\n");
}

/**
 * Valida estrictamente la respuesta JSON de la IA contra la taxonomía cerrada de `sectors.ts`.
 * Rechaza sectores inexistentes, subcategorías cruzadas de otro sector o IDs desconocidos.
 */
export function validateAiClassificationPayload(
  rawText: string,
  expectedIds: readonly string[]
): AiBatchValidationResult {
  const expectedSet = new Set(expectedIds);
  const valid: AiClassifiedItem[] = [];
  const invalidIds = new Set<string>();
  const seenIds = new Set<string>();

  let parsed: unknown;
  try {
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      valid: [],
      invalidIds: [...expectedIds],
      missingIds: [],
    };
  }

  const itemsRaw =
    parsed &&
    typeof parsed === "object" &&
    "items" in parsed &&
    Array.isArray((parsed as { items: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : Array.isArray(parsed)
        ? parsed
        : null;

  if (!itemsRaw) {
    return {
      valid: [],
      invalidIds: [...expectedIds],
      missingIds: [],
    };
  }

  for (const entry of itemsRaw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id || !expectedSet.has(id) || seenIds.has(id)) continue;
    seenIds.add(id);

    const rawSector = obj.sector;
    const rawSub = obj.subcategory;

    if (rawSector === null && (rawSub === null || rawSub === undefined)) {
      valid.push({ id, sector: null, subcategory: null });
      continue;
    }

    if (
      typeof rawSector === "string" &&
      typeof rawSub === "string" &&
      isValidSectorSlug(rawSector) &&
      isValidSubcategoryForSector(rawSector, rawSub)
    ) {
      valid.push({
        id,
        sector: rawSector.trim().toLowerCase() as CatalogSectorSlug,
        subcategory: rawSub.trim().toLowerCase(),
      });
    } else {
      invalidIds.add(id);
    }
  }

  const missingIds = expectedIds.filter((id) => !seenIds.has(id));
  return {
    valid,
    invalidIds: [...invalidIds],
    missingIds,
  };
}

/**
 * Regla de precedencia estricta: `manual > ai > rule`.
 * Nunca permite sobrescribir una clasificación manual.
 */
export function canOverwriteClassification(
  currentSource: string | null | undefined,
  nextSource: ClassificationSource
): boolean {
  if (currentSource === "manual" && nextSource !== "manual") {
    return false;
  }
  if (currentSource === "ai" && nextSource === "rule") {
    return false;
  }
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function classifyBatchWithAi(
  batch: readonly AiClassifyProductInput[],
  options: AiClassifyBatchOptions
): Promise<AiClassifyBatchResponse> {
  const fetchFn = options.fetchFn ?? fetch;
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseBackoffMs = Math.max(10, options.baseBackoffMs ?? 1000);
  const timeoutMs = options.timeoutMs ?? 45_000;
  const systemPrompt = buildClassifierSystemPrompt();

  // Mapear UUIDs largos a índices cortos ("0", "1", ...) para reducir ~35-40% de tokens por lote
  const shortToRealId = new Map<string, string>();
  const compactItems = batch.map((b, idx) => {
    const shortId = String(idx);
    shortToRealId.set(shortId, b.id);
    return {
      id: shortId,
      title: b.title,
      ...(b.brand ? { brand: b.brand } : {}),
      ...(b.rawCategory ? { rawCategory: b.rawCategory } : {}),
    };
  });
  const userContent = JSON.stringify({ items: compactItems });
  const expectedIds = batch.map((b) => b.id);
  const expectedShortIds = compactItems.map((b) => b.id);

  let attempts = 0;
  let lastError = "";

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    attempts = attempt + 1;

    try {
      let response: Response;
      if (options.provider === "groq") {
        if (!options.apiKey) {
          throw new Error("GROQ_API_KEY no configurada.");
        }
        const model = options.model || "openai/gpt-oss-20b";
        const isReasoningModel = /^openai\/gpt-oss|^qwen\/qwen3/i.test(model);
        response = await fetchFn(
          "https://api.groq.com/openai/v1/chat/completions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${options.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model,
              temperature: 0,
              max_completion_tokens: 4096,
              ...(isReasoningModel ? { reasoning_effort: "low" } : {}),
              response_format: { type: "json_object" },
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userContent },
              ],
            }),
            signal: AbortSignal.timeout(timeoutMs),
          }
        );
      } else {
        const base = (options.ollamaBaseUrl || "http://127.0.0.1:11434").replace(
          /\/+$/,
          ""
        );
        const model = options.model || "llama3.1:8b";
        response = await fetchFn(`${base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            stream: false,
            format: "json",
            options: { temperature: 0 },
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userContent },
            ],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      }

      if (response.status === 429 || response.status >= 500) {
        const retryAfterRaw = response.headers.get("retry-after");
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : Number.NaN;
        let bodySnippet = "";
        if (response.status === 429) {
          try {
            bodySnippet = (await response.text()).slice(0, 400);
          } catch {
            bodySnippet = "";
          }
        }
        const isDailyQuota =
          response.status === 429 &&
          ((Number.isFinite(retryAfterSec) && retryAfterSec > 60) ||
            /tokens per day|requests per day|\bTPD\b|\bRPD\b|daily.*limit|limit.*per day/i.test(
              bodySnippet
            ));

        if (isDailyQuota) {
          lastError = `HTTP 429 daily_quota_exhausted${Number.isFinite(retryAfterSec) ? ` (retry-after=${retryAfterSec}s)` : ""}`;
          return {
            validation: { valid: [], invalidIds: expectedIds, missingIds: [] },
            attempts,
            promptTokens: 0,
            completionTokens: 0,
            rawError: lastError,
            quotaExhausted: true,
          };
        }

        lastError = `HTTP ${response.status}`;
        if (attempt < maxRetries) {
          const waitMs =
            Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(retryAfterSec * 1000, 30_000)
              : baseBackoffMs * Math.pow(2, attempt);
          await sleep(waitMs);
          continue;
        }
        return {
          validation: { valid: [], invalidIds: expectedIds, missingIds: [] },
          attempts,
          promptTokens: 0,
          completionTokens: 0,
          rawError: lastError,
        };
      }

      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        return {
          validation: { valid: [], invalidIds: expectedIds, missingIds: [] },
          attempts,
          promptTokens: 0,
          completionTokens: 0,
          rawError: lastError,
        };
      }

      const json = (await response.json()) as Record<string, unknown>;
      let content = "";
      let promptTokens = 0;
      let completionTokens = 0;

      if (options.provider === "groq") {
        const choices = Array.isArray(json.choices) ? json.choices : [];
        const first = choices[0] as { message?: { content?: string } } | undefined;
        content = first?.message?.content ?? "";
        const usage = json.usage as
          | { prompt_tokens?: number; completion_tokens?: number }
          | undefined;
        promptTokens = usage?.prompt_tokens ?? 0;
        completionTokens = usage?.completion_tokens ?? 0;
      } else {
        const message = json.message as { content?: string } | undefined;
        content = message?.content ?? "";
        promptTokens =
          typeof json.prompt_eval_count === "number" ? json.prompt_eval_count : 0;
        completionTokens =
          typeof json.eval_count === "number" ? json.eval_count : 0;
      }

      const shortValidation = validateAiClassificationPayload(
        content,
        expectedShortIds
      );
      const validation: AiBatchValidationResult =
        shortValidation.valid.length > 0
          ? {
              valid: shortValidation.valid.map((item) => ({
                ...item,
                id: shortToRealId.get(item.id) ?? item.id,
              })),
              invalidIds: shortValidation.invalidIds.map(
                (id) => shortToRealId.get(id) ?? id
              ),
              missingIds: shortValidation.missingIds.map(
                (id) => shortToRealId.get(id) ?? id
              ),
            }
          : validateAiClassificationPayload(content, expectedIds);
      return {
        validation,
        attempts,
        promptTokens,
        completionTokens,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxRetries) {
        await sleep(baseBackoffMs * Math.pow(2, attempt));
        continue;
      }
    }
  }

  return {
    validation: { valid: [], invalidIds: expectedIds, missingIds: [] },
    attempts,
    promptTokens: 0,
    completionTokens: 0,
    rawError: lastError || "unknown_error",
  };
}

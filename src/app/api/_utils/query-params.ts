import type { DataOrigin } from "@/modules/db";

export const MAX_QUERY_LENGTH = 200;
export const MAX_FILTER_ARRAY_LENGTH = 50;
export const MAX_OPTIMIZE_ITEMS = 150;
export const MAX_LINE_QUANTITY = 10_000;
export const MAX_APPROVED_SUBSTITUTIONS = 150;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Resuelve el origen solicitado en querystring.
 * Regla estricta: SIEMPRE `'real'` por defecto.
 * Solo habilita `'prueba'` si se pasan explícitamente `origen=prueba` y `demo=true` (o `includeTestData=true`).
 */
export function resolveRequestedOrigin(searchParams: URLSearchParams): DataOrigin {
  const origenParam = searchParams.get("origen");
  const devFlag =
    searchParams.get("demo") === "true" ||
    searchParams.get("includeTestData") === "true";

  if (origenParam === "prueba" && devFlag) {
    return "prueba";
  }
  return "real";
}

export function parseCsvListParam(
  searchParams: URLSearchParams,
  key: string
): string[] {
  const allValues = searchParams.getAll(key);
  const result: string[] = [];
  for (const raw of allValues) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) result.push(trimmed);
    }
  }
  return result;
}

export function parseOptionalNumberParam(
  searchParams: URLSearchParams,
  key: string
): number | null {
  const raw = searchParams.get(key);
  if (raw === null || raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseBooleanParam(
  searchParams: URLSearchParams,
  key: string,
  defaultValue: boolean
): boolean {
  const raw = searchParams.get(key);
  if (raw === null) return defaultValue;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return defaultValue;
}

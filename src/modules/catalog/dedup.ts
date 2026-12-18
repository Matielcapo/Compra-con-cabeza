import { sql } from "drizzle-orm";

import type { Database } from "@/modules/db";
import { products } from "@/modules/db/schema";

import {
  normalizeUnitToken,
  toComparableKey,
  type NormalizedProductCandidate,
} from "./normalize";

export interface ProductMatchResult {
  readonly productId: string;
  readonly reason: string;
}

function quantitiesEquivalent(
  qtyA: string | null,
  unitA: string | null,
  qtyB: string | null,
  unitB: string | null
): boolean {
  if (!qtyA || !unitA || !qtyB || !unitB) return false;
  const numA = Number(qtyA);
  const numB = Number(qtyB);
  const normUnitA = normalizeUnitToken(unitA);
  const normUnitB = normalizeUnitToken(unitB);
  if (!Number.isFinite(numA) || !Number.isFinite(numB) || !normUnitA || !normUnitB) {
    return false;
  }

  // Conversión directa entre unidades equivalentes del mismo sistema (g<->kg, ml<->l)
  const toBase = (qty: number, unit: string): { dim: string; val: number } => {
    if (unit === "kg") return { dim: "mass", val: qty * 1000 };
    if (unit === "g") return { dim: "mass", val: qty };
    if (unit === "l") return { dim: "volume", val: qty * 1000 };
    if (unit === "ml") return { dim: "volume", val: qty };
    return { dim: unit, val: qty };
  };

  const baseA = toBase(numA, normUnitA);
  const baseB = toBase(numB, normUnitB);
  if (baseA.dim !== baseB.dim) return false;

  return Math.abs(baseA.val - baseB.val) <= 0.01;
}

function extractCoreTokens(text: string): Set<string> {
  const stopWords = new Set([
    "de",
    "del",
    "la",
    "las",
    "el",
    "los",
    "con",
    "sin",
    "para",
    "por",
    "en",
    "y",
    "a",
    "x",
    "kg",
    "g",
    "gr",
    "grs",
    "l",
    "lt",
    "lts",
    "ml",
    "cc",
    "u",
    "un",
    "unid",
    "pack",
  ]);
  const tokens = toComparableKey(text)
    .split(" ")
    .filter((tok) => tok.length >= 2 && !/^\d+$/.test(tok) && !stopWords.has(tok));
  return new Set(tokens);
}

function tokenOverlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared += 1;
  }
  return shared / Math.max(a.size, b.size);
}

/**
 * Busca una coincidencia confiable en `products` para vincular una publicación.
 * Política conservadora de Fase 2:
 * - Solo vincula cuando existe 1 único producto candidato inequívoco (nombre/tokens + unidad/cantidad
 *   equivalentes y marca compatible si está presente).
 * - Si no hay certeza o hay ambigüedad, devuelve `null` (la publicación se persiste igual con `product_id = null`).
 */
export async function findConfidentProductMatch(
  executor: Pick<Database, "select">,
  candidate: NormalizedProductCandidate
): Promise<ProductMatchResult | null> {
  const candidateTokens = extractCoreTokens(candidate.cleanedTitle);
  if (candidateTokens.size === 0) return null;

  // Acotar candidatos usando PostgreSQL FTS en español sobre `products.search_vector`
  const queryText = [...candidateTokens].slice(0, 6).join(" ");
  const rows = await executor
    .select({
      id: products.id,
      name: products.name,
      brand: products.brand,
      presentationUnit: products.presentationUnit,
      quantity: products.quantity,
    })
    .from(products)
    .where(
      sql`${products.searchVector} @@ plainto_tsquery('spanish', ${queryText})`
    )
    .limit(10);

  if (rows.length === 0) return null;

  const candidateBrandKey = candidate.brand ? toComparableKey(candidate.brand) : null;
  const matches: ProductMatchResult[] = [];

  for (const row of rows) {
    const rowBrandKey = row.brand ? toComparableKey(row.brand) : null;

    // Si ambos informan marca y difieren, descartar
    if (candidateBrandKey && rowBrandKey && candidateBrandKey !== rowBrandKey) {
      continue;
    }

    // Verificar compatibilidad de unidad y cantidad cuando están disponibles
    const hasCandidateMeasure = Boolean(candidate.quantity && candidate.presentationUnit);
    const hasRowMeasure = Boolean(row.quantity && row.presentationUnit);
    if (hasCandidateMeasure && hasRowMeasure) {
      if (
        !quantitiesEquivalent(
          candidate.quantity,
          candidate.presentationUnit,
          row.quantity,
          row.presentationUnit
        )
      ) {
        continue;
      }
    } else if (hasCandidateMeasure !== hasRowMeasure) {
      // Sin medida comparable de ambos lados no hay certeza suficiente
      continue;
    }

    const rowTokens = extractCoreTokens(row.name);
    const overlap = tokenOverlapRatio(candidateTokens, rowTokens);
    const brandContainedInTitle =
      rowBrandKey !== null &&
      toComparableKey(candidate.cleanedTitle).includes(rowBrandKey);

    if (overlap >= 0.8 || (overlap >= 0.65 && (candidateBrandKey === rowBrandKey || brandContainedInTitle))) {
      matches.push({
        productId: row.id,
        reason: `coincidencia confiable (tokens=${overlap.toFixed(2)}, medida equivalente)`,
      });
    }
  }

  // Solo devolver si hay exactamente 1 candidato inequívoco
  return matches.length === 1 ? matches[0] : null;
}

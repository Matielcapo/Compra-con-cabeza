import { eq } from "drizzle-orm";

import type { Database } from "@/modules/db";
import { merchants, type ClassificationStatus } from "@/modules/db/schema";

/**
 * Umbral mínimo de confianza requerido para marcar un comercio como `clasificado`.
 * Si la confianza no alcanza este umbral o existen señales contradictorias,
 * se asigna obligatoriamente `pendiente_clasificacion` con `establishmentType = null`.
 */
export const CLASSIFICATION_CONFIDENCE_THRESHOLD = 0.7;

export interface MerchantClassificationInput {
  readonly name: string;
  readonly legalName?: string | null;
  readonly description?: string | null;
  readonly websiteUrl?: string | null;
  readonly establishmentTypeHint?: string | null;
  readonly schemaOrgTypes?: readonly string[];
  readonly hasVolumePriceTiers?: boolean;
  readonly volumeTierListingsCount?: number;
  readonly totalListingsCount?: number;
  readonly rawData?: Record<string, unknown>;
}

export interface ClassificationSignal {
  readonly category: string;
  readonly weight: number;
  readonly reason: string;
}

export interface MerchantClassificationResult {
  readonly establishmentType: string | null;
  readonly classificationStatus: ClassificationStatus;
  /** Representación decimal compatible con `numeric(5, 4)` (ej. "0.8500") o `null` sin señales. */
  readonly classificationConfidence: string | null;
  readonly signals: readonly ClassificationSignal[];
}

export interface ManualClassificationOverrideInput {
  readonly merchantId: string;
  readonly manualEstablishmentType: string;
  readonly notes?: string | null;
  readonly overrideAt?: Date;
}

export interface MerchantEffectiveTypeInput {
  readonly establishmentType: string | null;
  readonly manualEstablishmentType: string | null;
}

/**
 * Tipos de establecimiento habituales en Argentina (vocabulario abierto, NO lista de comercios).
 * Nunca se usan nombres propios ni listas cerradas de cadenas comerciales.
 */
const DECLARED_TYPE_SYNONYMS: Readonly<Record<string, { category: string; weight: number }>> = {
  // Esquemas Schema.org y tipos declarados en feeds
  supermarket: { category: "supermercado", weight: 0.85 },
  grocerystore: { category: "supermercado", weight: 0.75 },
  conveniencestore: { category: "minimercado", weight: 0.8 },
  wholesalestore: { category: "mayorista", weight: 0.88 },
  bakery: { category: "panaderia", weight: 0.85 },
  pharmacy: { category: "farmacia", weight: 0.88 },
  liquorstore: { category: "vinoteca", weight: 0.82 },
  hardwarestore: { category: "ferreteria", weight: 0.85 },
  petstore: { category: "especializado_mascotas", weight: 0.85 },
  // Términos en español (Argentina)
  supermercado: { category: "supermercado", weight: 0.85 },
  hipermercado: { category: "supermercado", weight: 0.85 },
  mayorista: { category: "mayorista", weight: 0.88 },
  distribuidora: { category: "distribuidora", weight: 0.85 },
  almacen: { category: "almacen", weight: 0.82 },
  kiosco: { category: "kiosco", weight: 0.85 },
  maxikiosco: { category: "kiosco", weight: 0.85 },
  minimercado: { category: "minimercado", weight: 0.82 },
  autoservicio: { category: "autoservicio", weight: 0.8 },
  dietetica: { category: "especializado_dietetica", weight: 0.82 },
  verduleria: { category: "especializado_verduleria", weight: 0.85 },
  carniceria: { category: "especializado_carniceria", weight: 0.85 },
  fiambreria: { category: "especializado_fiambreria", weight: 0.82 },
  panaderia: { category: "panaderia", weight: 0.85 },
  farmacia: { category: "farmacia", weight: 0.88 },
  perfumeria: { category: "perfumeria", weight: 0.82 },
  ferreteria: { category: "ferreteria", weight: 0.85 },
  libreria: { category: "libreria", weight: 0.82 },
  vinoteca: { category: "vinoteca", weight: 0.82 },
  minorista: { category: "minorista", weight: 0.72 },
  especializado: { category: "especializado", weight: 0.72 },
};

/**
 * Reglas léxicas determinísticas sobre señales genéricas en texto
 * (solo tipo de actividad/rubro, nunca marcas ni nombres propios de comercios).
 */
const TEXT_SIGNAL_RULES: ReadonlyArray<{
  readonly category: string;
  readonly pattern: RegExp;
  readonly weight: number;
  readonly label: string;
}> = [
  {
    category: "mayorista",
    pattern: /\b(mayorista|venta\s+por\s+mayor|al\s+por\s+mayor|bulto\s+cerrado|pack\s+mayorista)\b/i,
    weight: 0.78,
    label: "señal léxica mayorista",
  },
  {
    category: "distribuidora",
    pattern: /\b(distribuidora|distribucion\s+mayorista|distribuidor\s+de\s+alimentos|distribuidor\s+de\s+bebidas)\b/i,
    weight: 0.78,
    label: "señal léxica distribuidora",
  },
  {
    category: "supermercado",
    pattern: /\b(supermercado|hipermercado|supermercados)\b/i,
    weight: 0.8,
    label: "señal léxica supermercado",
  },
  {
    category: "autoservicio",
    pattern: /\b(autoservicio)\b/i,
    weight: 0.75,
    label: "señal léxica autoservicio",
  },
  {
    category: "minimercado",
    pattern: /\b(minimercado|mini\s+mercado|market\s+express|express\s+market)\b/i,
    weight: 0.75,
    label: "señal léxica minimercado",
  },
  {
    category: "almacen",
    pattern: /\b(almacen|almac[eé]n\s+de\s+barrio|despensa)\b/i,
    weight: 0.74,
    label: "señal léxica almacén/despensa",
  },
  {
    category: "kiosco",
    pattern: /\b(maxikiosco|maxi\s+kiosco|kiosco|quiosco)\b/i,
    weight: 0.8,
    label: "señal léxica kiosco",
  },
  {
    category: "especializado_dietetica",
    pattern: /\b(dietetica|diet[eé]tica|almac[eé]n\s+natural|tienda\s+natural)\b/i,
    weight: 0.76,
    label: "señal léxica dietética",
  },
  {
    category: "especializado_verduleria",
    pattern: /\b(verduleria|verduler[ií]a|fruteria|fruter[ií]a)\b/i,
    weight: 0.78,
    label: "señal léxica verdulería/frutería",
  },
  {
    category: "especializado_carniceria",
    pattern: /\b(carniceria|carnicer[ií]a|frigorifico|frigor[ií]fico)\b/i,
    weight: 0.78,
    label: "señal léxica carnicería",
  },
  {
    category: "farmacia",
    pattern: /\b(farmacia|farmacias)\b/i,
    weight: 0.82,
    label: "señal léxica farmacia",
  },
  {
    category: "vinoteca",
    pattern: /\b(vinoteca|bebidas\s+y\s+vinos)\b/i,
    weight: 0.78,
    label: "señal léxica vinoteca",
  },
  {
    category: "especializado_limpieza",
    pattern: /\b(art[ií]culos\s+de\s+limpieza|quimica\s+limpieza|todo\s+limpieza)\b/i,
    weight: 0.74,
    label: "señal léxica artículos de limpieza",
  },
];

function stripDiacritics(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function normalizeTypeToken(raw: string): string {
  return stripDiacritics(raw).replace(/[^a-z0-9]/g, "");
}

function formatConfidence(score: number): string {
  const clamped = Math.max(0, Math.min(0.9999, score));
  return clamped.toFixed(4);
}

/**
 * Clasificador determinístico inicial basado exclusivamente en señales observables.
 * - Si hay evidencia clara >= umbral (0.70): `clasificado` + `establishmentType`.
 * - Si no hay señales suficientes o hay conflicto ambiguo: `pendiente_clasificacion` + `establishmentType = null`.
 * - Nunca inventa una categoría ni pisa `raw_data`.
 */
export function classifyMerchant(
  input: MerchantClassificationInput
): MerchantClassificationResult {
  const signals: ClassificationSignal[] = [];

  // 1. Tipo explícitamente declarado por la fuente (hint)
  if (input.establishmentTypeHint && input.establishmentTypeHint.trim().length > 0) {
    const token = normalizeTypeToken(input.establishmentTypeHint);
    const match = DECLARED_TYPE_SYNONYMS[token];
    if (match) {
      signals.push({
        category: match.category,
        weight: match.weight,
        reason: `tipo declarado en fuente (${input.establishmentTypeHint.trim()})`,
      });
    }
  }

  // 2. Tipos Schema.org específicos (se ignoran tipos demasiado genéricos como Organization / Store / LocalBusiness)
  if (input.schemaOrgTypes && input.schemaOrgTypes.length > 0) {
    for (const rawType of input.schemaOrgTypes) {
      const token = normalizeTypeToken(rawType);
      if (token === "organization" || token === "localbusiness" || token === "store") {
        continue;
      }
      const match = DECLARED_TYPE_SYNONYMS[token];
      if (match) {
        signals.push({
          category: match.category,
          weight: match.weight,
          reason: `tipo Schema.org (${rawType})`,
        });
      }
    }
  }

  // 3. Señales léxicas sobre nombre, razón social y descripción (sin nombres propios hardcodeados)
  const searchableText = [
    input.name,
    input.legalName ?? "",
    input.description ?? "",
  ]
    .join(" ")
    .trim();

  if (searchableText.length > 0) {
    const normalizedText = stripDiacritics(searchableText);
    for (const rule of TEXT_SIGNAL_RULES) {
      if (rule.pattern.test(normalizedText)) {
        signals.push({
          category: rule.category,
          weight: rule.weight,
          reason: rule.label,
        });
      }
    }
  }

  // 4. Señal de escalas mayoristas por volumen (refuerza mayorista, por sí sola no basta si es aislada)
  const hasVolumeTiers =
    Boolean(input.hasVolumePriceTiers) ||
    (typeof input.volumeTierListingsCount === "number" &&
      input.volumeTierListingsCount > 0);
  if (hasVolumeTiers) {
    const ratio =
      input.totalListingsCount && input.totalListingsCount > 0 && input.volumeTierListingsCount
        ? input.volumeTierListingsCount / input.totalListingsCount
        : 0;
    const weight = ratio >= 0.5 && (input.volumeTierListingsCount ?? 0) >= 2 ? 0.65 : 0.45;
    signals.push({
      category: "mayorista",
      weight,
      reason: "presencia de escalas de precio por volumen",
    });
  }

  if (signals.length === 0) {
    return {
      establishmentType: null,
      classificationStatus: "pendiente_clasificacion",
      classificationConfidence: null,
      signals: [],
    };
  }

  // Acumulación de evidencia por categoría (combinación independiente: 1 - Π(1 - w_i))
  const scoresByCategory = new Map<string, number>();
  for (const signal of signals) {
    const current = scoresByCategory.get(signal.category) ?? 0;
    const combined = 1 - (1 - current) * (1 - signal.weight);
    scoresByCategory.set(signal.category, combined);
  }

  const ranked = [...scoresByCategory.entries()].sort((a, b) => b[1] - a[1]);
  const [bestCategory, bestScore] = ranked[0];
  const secondCategory = ranked[1]?.[0] ?? null;
  const secondScore = ranked[1]?.[1] ?? 0;

  // `mayorista` y `distribuidora` son señales complementarias del canal mayorista, no contradictorias
  const isComplementaryWholesalePair =
    (bestCategory === "mayorista" && secondCategory === "distribuidora") ||
    (bestCategory === "distribuidora" && secondCategory === "mayorista");

  // Si hay conflicto fuerte entre dos categorías realmente incompatibles, penalizar y derivar a pendiente_clasificacion
  const margin = bestScore - secondScore;
  const effectiveScore =
    !isComplementaryWholesalePair && secondScore >= 0.6 && margin < 0.15
      ? bestScore * 0.6
      : bestScore;

  if (effectiveScore >= CLASSIFICATION_CONFIDENCE_THRESHOLD) {
    return {
      establishmentType: bestCategory,
      classificationStatus: "clasificado",
      classificationConfidence: formatConfidence(effectiveScore),
      signals,
    };
  }

  return {
    establishmentType: null,
    classificationStatus: "pendiente_clasificacion",
    classificationConfidence: formatConfidence(effectiveScore),
    signals,
  };
}

/**
 * Resuelve el tipo de establecimiento efectivo priorizando la corrección manual
 * sin perder el valor inferido ni `raw_data`.
 */
export function resolveEffectiveEstablishmentType(
  merchant: MerchantEffectiveTypeInput
): string | null {
  return merchant.manualEstablishmentType ?? merchant.establishmentType ?? null;
}

/**
 * Aplica una corrección manual de clasificación sobre un comercio existente.
 * Preserva intactos `raw_data`, `establishment_type`, `classification_status`
 * y `classification_confidence`.
 */
export async function applyManualMerchantClassification(
  executor: Pick<Database, "update">,
  input: ManualClassificationOverrideInput
): Promise<{
  id: string;
  establishmentType: string | null;
  classificationStatus: ClassificationStatus;
  manualEstablishmentType: string | null;
  manualOverrideAt: Date | null;
  manualOverrideNotes: string | null;
}> {
  const cleanedType = input.manualEstablishmentType.trim();
  if (cleanedType.length === 0) {
    throw new Error(
      "manualEstablishmentType no puede estar vacío al aplicar una corrección manual."
    );
  }

  const overrideAt = input.overrideAt ?? new Date();
  const [updated] = await executor
    .update(merchants)
    .set({
      manualEstablishmentType: cleanedType,
      manualOverrideAt: overrideAt,
      manualOverrideNotes: input.notes?.trim() || null,
      updatedAt: new Date(),
    })
    .where(eq(merchants.id, input.merchantId))
    .returning({
      id: merchants.id,
      establishmentType: merchants.establishmentType,
      classificationStatus: merchants.classificationStatus,
      manualEstablishmentType: merchants.manualEstablishmentType,
      manualOverrideAt: merchants.manualOverrideAt,
      manualOverrideNotes: merchants.manualOverrideNotes,
    });

  if (!updated) {
    throw new Error(`No se encontró el comercio con id ${input.merchantId}.`);
  }

  return updated;
}

import {
  DELIVERY_MODALITY_VALUES,
  SHIPPING_COST_TYPE_VALUES,
  type DeliveryModality,
  type ShippingCostType,
} from "@/modules/db/schema/enums";
import type { RawShippingOptionRecord } from "@/modules/ingestion/contracts";

export interface ValidatedShippingOption {
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  readonly cost: string | null;
  readonly currency: string;
  readonly estimationMethod: string | null;
  readonly minOrderAmount: string | null;
  readonly notes: string | null;
  readonly rawData: Record<string, unknown>;
}

export type ShippingNormalizationResult =
  | { readonly valid: true; readonly option: ValidatedShippingOption }
  | { readonly valid: false; readonly reason: string };

const VALID_MODALITIES = new Set<string>(DELIVERY_MODALITY_VALUES);
const VALID_COST_TYPES = new Set<string>(SHIPPING_COST_TYPE_VALUES);

function parseNonNegativeMoney(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned =
    typeof value === "number"
      ? value
      : Number(String(value).replace(/\$/g, "").replace(",", ".").trim());
  if (!Number.isFinite(cleaned) || cleaned < 0) return null;
  return cleaned.toFixed(2);
}

/**
 * Mapeo y validación estricta de `shipping_options`.
 * Reglas obligatorias:
 * - Diferencia explícitamente `'envio'` vs `'retiro_en_local'`.
 * - `'tarifa_publicada'`: requiere `cost` numérico explícito >= 0.
 * - `'envio_gratis_confirmado'`: solo con `cost` nulo o 0.
 * - `'no_informado'`: exige `cost = null` (nunca inventa tarifa).
 * - `'estimacion_fundamentada'`: exige `estimation_method` explícito no vacío (nunca inventa tarifa por distancia).
 */
export function normalizeShippingOption(
  raw: RawShippingOptionRecord
): ShippingNormalizationResult {
  if (!VALID_MODALITIES.has(raw.modality)) {
    return {
      valid: false,
      reason: `Modalidad de entrega inválida: ${String(raw.modality)}. Valores permitidos: envio, retiro_en_local.`,
    };
  }

  if (!VALID_COST_TYPES.has(raw.costType)) {
    return {
      valid: false,
      reason: `Tipo de costo de envío inválido: ${String(raw.costType)}.`,
    };
  }

  const currency = (raw.currency ?? "ARS").trim().toUpperCase() || "ARS";
  const estimationMethod = raw.estimationMethod?.trim() || null;
  const notes = raw.notes?.trim() || null;
  const rawData = raw.rawData ?? {};

  let minOrderAmount: string | null = null;
  if (raw.minOrderAmount !== undefined && raw.minOrderAmount !== null && String(raw.minOrderAmount).trim() !== "") {
    const parsedMin = parseNonNegativeMoney(raw.minOrderAmount);
    if (parsedMin === null) {
      return {
        valid: false,
        reason: `minOrderAmount inválido: ${String(raw.minOrderAmount)}.`,
      };
    }
    minOrderAmount = parsedMin;
  }

  const hasRawCost =
    raw.cost !== undefined && raw.cost !== null && String(raw.cost).trim() !== "";
  const parsedCost = hasRawCost ? parseNonNegativeMoney(raw.cost) : null;

  if (hasRawCost && parsedCost === null) {
    return {
      valid: false,
      reason: `Costo de envío inválido o negativo: ${String(raw.cost)}.`,
    };
  }

  switch (raw.costType) {
    case "tarifa_publicada": {
      if (parsedCost === null) {
        return {
          valid: false,
          reason:
            "tarifa_publicada requiere un costo numérico explícito >= 0 (no se inventan tarifas).",
        };
      }
      return {
        valid: true,
        option: {
          modality: raw.modality,
          costType: "tarifa_publicada",
          cost: parsedCost,
          currency,
          estimationMethod: null,
          minOrderAmount,
          notes,
          rawData,
        },
      };
    }

    case "envio_gratis_confirmado": {
      if (parsedCost !== null && Number(parsedCost) !== 0) {
        return {
          valid: false,
          reason: `envio_gratis_confirmado no admite costo positivo (${parsedCost}).`,
        };
      }
      return {
        valid: true,
        option: {
          modality: raw.modality,
          costType: "envio_gratis_confirmado",
          cost: parsedCost === null ? "0.00" : parsedCost,
          currency,
          estimationMethod: null,
          minOrderAmount,
          notes,
          rawData,
        },
      };
    }

    case "no_informado": {
      if (hasRawCost) {
        return {
          valid: false,
          reason:
            "no_informado exige cost = null (no puede incluir un monto).",
        };
      }
      return {
        valid: true,
        option: {
          modality: raw.modality,
          costType: "no_informado",
          cost: null,
          currency,
          estimationMethod: null,
          minOrderAmount,
          notes,
          rawData,
        },
      };
    }

    case "estimacion_fundamentada": {
      if (!estimationMethod) {
        return {
          valid: false,
          reason:
            "estimacion_fundamentada exige estimation_method explícito y no vacío.",
        };
      }
      return {
        valid: true,
        option: {
          modality: raw.modality,
          costType: "estimacion_fundamentada",
          cost: parsedCost,
          currency,
          estimationMethod,
          minOrderAmount,
          notes,
          rawData,
        },
      };
    }
  }
}

/**
 * Helper seguro para declarar envío sin tarifa informada cuando una fuente
 * no provee costo explícito (evita inventar valores).
 */
export function buildUninformedShippingOption(
  modality: DeliveryModality = "envio",
  rawData: Record<string, unknown> = {},
  notes?: string
): ValidatedShippingOption {
  return {
    modality,
    costType: "no_informado",
    cost: null,
    currency: "ARS",
    estimationMethod: null,
    minOrderAmount: null,
    notes: notes ?? null,
    rawData,
  };
}

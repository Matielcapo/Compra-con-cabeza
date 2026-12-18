/**
 * Módulo de clasificación inicial de comercios (Fase 2).
 * Basado en reglas/señales determinísticas, sin listas cerradas de comercios,
 * preservando siempre `raw_data` y soportando correcciones manuales posteriores.
 */

import type { ClassificationStatus } from "@/modules/db/schema/enums";

export interface MerchantClassificationSnapshot {
  readonly merchantId: string;
  readonly establishmentType: string | null;
  readonly classificationStatus: ClassificationStatus;
  readonly classificationConfidence: string | null;
  readonly manualEstablishmentType: string | null;
}

export {
  applyManualMerchantClassification,
  CLASSIFICATION_CONFIDENCE_THRESHOLD,
  classifyMerchant,
  resolveEffectiveEstablishmentType,
  type ClassificationSignal,
  type ManualClassificationOverrideInput,
  type MerchantClassificationInput,
  type MerchantClassificationResult,
  type MerchantEffectiveTypeInput,
} from "./classifier";

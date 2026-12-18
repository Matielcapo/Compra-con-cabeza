/**
 * Módulo de historial de precios propio (Fase 2).
 * Registra y consulta observaciones de precios manteniendo trazabilidad de
 * `source_id`, `origen` (`real` | `prueba`) y `verificacion` por separado.
 */

export {
  getPriceHistoryByListing,
  getPriceHistoryByProduct,
  recordPriceHistoryEntry,
  type PriceHistoryQueryOptions,
  type PriceObservationPoint,
  type RecordPriceHistoryInput,
} from "./repository";

export {
  DEFAULT_STALE_THRESHOLD_HOURS,
  markStaleListings,
  type MarkStaleListingsOptions,
  type MarkStaleListingsResult,
  type StalenessDbExecutor,
} from "./staleness";

export {
  ATYPICAL_ORIGIN_UNIT_FLAG,
  CROSS_MERCHANT_OUTLIER_FLAG,
  detectAtypicalOriginUnits,
  detectCrossMerchantPriceOutliers,
  detectSingleMerchantExtremeLowPrices,
  flagQualityOutliers,
  SINGLE_MERCHANT_LOW_PRICE_FLAG,
  type DetectedAtypicalOriginUnit,
  type DetectedCrossMerchantOutlier,
  type DetectedSingleMerchantLowPrice,
  type FlagQualityOutliersOptions,
  type FlagQualityOutliersResult,
  type OutlierCandidateRow,
  type QualityDbExecutor,
} from "./quality-outliers";

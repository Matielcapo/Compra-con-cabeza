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
  DEFAULT_EXCLUDED_ANOMALY_FLAGS,
  DISCONTINUED_Z_FLAG,
  DISCREPANT_PAIR_FLAG,
  detectCrossMerchantPriceOutliers,
  detectHistoricalPriceJumps,
  detectSingleMerchantUnitPriceOutliers,
  detectStructuralPlaceholders,
  flagQualityOutliers,
  HISTORICAL_JUMP_FLAG,
  isStructuralPlaceholderPrice,
  LEGACY_LOW_PRICE_FLAG,
  OUTLIER_HIGH_FLAG,
  OUTLIER_LOW_FLAG,
  PLACEHOLDER_PRICE_FLAG,
  type DetectedFlagEntry,
  type FlagQualityOutliersOptions,
  type FlagQualityOutliersResult,
  type OutlierCandidateRow,
  type PreviousPricePoint,
  type QualityDbExecutor,
} from "./quality-outliers";

export {
  computeInflation30dSnapshot,
  DEFAULT_METHODOLOGY_NOTE,
  normalizePriceForComparison,
  resolveBaselinePrice,
  type ComputeInflation30dInput,
  type Inflation30dSnapshot,
  type InflationListingInput,
  type InflationMerchantBreakdown,
  type InflationMerchantMeta,
  type InflationSectorBreakdown,
  type InflationSnapshotStatus,
  type PriceObservation,
  type ResolvedBaselinePrice,
} from "./inflation-30d";

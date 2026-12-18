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

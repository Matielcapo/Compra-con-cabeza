/**
 * Módulo optimizador de compras y sustituciones inteligentes (Fase 4).
 *
 * Configuración inicial congelada:
 * - Cobertura principal medida por líneas de productos solicitados (≥ 90% por defecto).
 * - Máximo 1 establecimiento (`maxStores = 1`).
 * - Faltantes permitidos con diagnóstico explícito.
 * - Objetivo principal: minimizar costo total conocido + devolver alternativa de mayor cobertura.
 * - Sustituciones estrictamente separadas (`equivalentes` vs `alternativas`) con autorización obligatoria.
 */

export * from "./types";
export {
  calculateLineCoveragePct,
  evaluateBudgetForStore,
  evaluateStoreShipping,
  selectOptimizationWinners,
  selectVolumeTierForQuantity,
  type RawShippingOptionForPricing,
  type RawTierForPricing,
} from "./pricing";
export {
  areEssentialAttributesCompatible,
  buildSubstitutionCandidates,
  type ProductRelationEdge,
  type ProductSnapshotForSubstitution,
  type StoreListingForSubstitution,
} from "./substitutions";
export { optimizeShoppingList, type OptimizerDbExecutor } from "./service";

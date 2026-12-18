/**
 * Módulo de búsqueda abierta, filtros acumulativos, listas en IndexedDB y presupuesto (Fase 3).
 */

export interface RequestedListLine {
  readonly lineId: string;
  readonly query: string;
  readonly productId?: string | null;
  readonly quantity: number;
}

export * from "./types";
export { computeComparableUnitPrice } from "./unit-price";
export {
  getSearchFacets,
  getSearchSuggestions,
  searchListings,
  type SearchDbExecutor,
} from "./search-query";

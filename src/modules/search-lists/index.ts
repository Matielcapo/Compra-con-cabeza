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
export {
  buildCopyShoppingListText,
  buildGoogleMapsBranchUrl,
  buildVerifiedCartAddUrl,
  extractProductUrl,
  extractStoreOriginUrl,
  sanitizeExternalUrl,
  type BranchMapQueryInput,
  type CopyShoppingListInput,
  type CopyableListLine,
  type VerifiedCartAddInput,
} from "./external-links";
export {
  ACCESSORY_TITLE_PREFIX_REGEX,
  buildExpandedSpanishTsQuery,
  extractPrimaryRankingTerm,
} from "./fts-query";
export {
  ATYPICAL_ORIGIN_UNIT_FLAG,
  computeComparableUnitPrice,
  extractWholesalePackInfo,
  isNonConsumableContainerTitle,
  isNonIndividualUnitCountTitle,
  type WholesalePackInfo,
} from "./unit-price";
export {
  DEFAULT_EXCLUDED_QUALITY_FLAGS,
  DISCONTINUED_ERP_Z_FLAG,
  groupSearchItemsByProduct,
  hasExcludedQualityFlag,
} from "./group-products";
export {
  getCatalogSectors,
  getSearchFacets,
  getSearchSuggestions,
  searchListings,
  type SearchDbExecutor,
} from "./search-query";

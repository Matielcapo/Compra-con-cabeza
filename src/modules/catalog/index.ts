/**
 * Módulo de catálogo, normalización básica de unidades argentinas,
 * deduplicación conservadora y mapeo estricto de `shipping_options` (Fase 2).
 */

import type { ProductRelationType } from "@/modules/db/schema/enums";

export interface BaseProductIdentity {
  readonly id: string;
  readonly name: string;
  readonly brand: string | null;
  readonly category: string | null;
  readonly productType: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
}

export interface ProductRelationRef {
  readonly productId: string;
  readonly relatedProductId: string;
  readonly relationType: ProductRelationType;
}

export {
  buildNormalizedProductCandidate,
  cleanBrandName,
  cleanProductTitle,
  normalizeArgentineMeasure,
  normalizeUnitToken,
  toComparableKey,
  type NormalizedMeasure,
  type NormalizedProductCandidate,
  type NormalizedUnit,
} from "./normalize";

export {
  buildUninformedShippingOption,
  normalizeShippingOption,
  type ShippingNormalizationResult,
  type ValidatedShippingOption,
} from "./shipping";

export {
  CATALOG_SECTORS,
  classifyProductSector,
  classifyProductSectorAndSubcategory,
  getSectorBySlug,
  getSubcategoryBySlug,
  isValidSectorSlug,
  isValidSubcategoryForSector,
  resolveSectorSlugAlias,
  SECTOR_SLUG_ALIASES,
  type CatalogSectorDefinition,
  type CatalogSectorSlug,
  type CatalogSubcategoryDefinition,
  type ClassificationSource,
  type SectorClassificationInput,
  type SectorClassificationResult,
} from "./sectors";

export {
  findConfidentProductMatch,
  type ProductMatchResult,
} from "./dedup";

export {
  computeStrictCanonicalProductKey,
  extractCanonicalKeyParts,
  extractCanonicalSizeBase,
  extractCondimentOrFlavorTokens,
  extractContainerClass,
  isGenericBrand,
  normalizeBrandAlias,
  normalizeBrandKey,
  resolveBrandFromTitleIfMissing,
  type CanonicalKeyParts,
  type CanonicalSizeResult,
  type StrictCanonicalKeyInput,
} from "./canonical-key";

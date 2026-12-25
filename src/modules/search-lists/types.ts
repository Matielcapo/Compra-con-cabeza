import type { CatalogSectorSlug } from "@/modules/catalog/sectors";
import type {
  AvailabilityStatus,
  ClassificationStatus,
  DataOrigin,
  DeliveryModality,
  ShippingCostType,
  VerificationStatus,
} from "@/modules/db/schema/enums";

export const SEARCH_SORT_OPTIONS = [
  "relevancia",
  "precio_asc",
  "precio_unitario_asc",
  "mayor_descuento",
  "mas_tiendas",
  "reciente",
] as const;
export type SearchSortOption = (typeof SEARCH_SORT_OPTIONS)[number];

export type SearchGroupByOption = "offer" | "product";

export const BUDGET_MODES = [
  "minimizar_gasto",
  "presupuesto_maximo",
  "presupuesto_objetivo",
] as const;
export type BudgetMode = (typeof BUDGET_MODES)[number];

export const PENDING_CLASSIFICATION_FILTER_VALUE = "pendiente_clasificacion" as const;

export interface BudgetConfig {
  readonly mode: BudgetMode;
  /** Monto en ARS (null en `minimizar_gasto`; requerido > 0 en máximo/objetivo). */
  readonly amountArs: number | null;
  readonly updatedAt: string;
}

export interface LocationFilter {
  readonly lat: number;
  readonly lng: number;
  readonly radiusKm: number;
  readonly label?: string;
}

export interface SearchQueryInput {
  readonly q?: string;
  readonly merchantIds?: readonly string[];
  readonly excludeMerchantIds?: readonly string[];
  readonly establishmentTypes?: readonly string[];
  readonly brands?: readonly string[];
  readonly excludeBrands?: readonly string[];
  /** Solo productos con baja real de precio registrada en los últimos 30 días. */
  readonly onlyOnSale?: boolean;
  /** Solo productos con ofertas activas en 2 o más comercios distintos. */
  readonly onlyComparable?: boolean;
  readonly maxPrice?: number | null;
  readonly location?: LocationFilter | null;
  readonly sort?: SearchSortOption;
  readonly groupBy?: SearchGroupByOption;
  readonly includeDiscontinued?: boolean;
  /** Default `false`. Si es `true`, incluye publicaciones con `availability_status = 'no_disponible'`. */
  readonly includeOutOfStock?: boolean;
  /** Default `false`. Si es `true`, incluye solo publicaciones con stock confirmado (`disponible`) y URL real de producto. */
  readonly onlyOnlineInStock?: boolean;
  /** Default `false`. Si es `true`, incluye solo cadenas mayoristas / venta por bulto. */
  readonly onlyWholesaleBulk?: boolean;
  /** Sector canónico opcional (uno de los 20 slugs de `CATALOG_SECTORS`). */
  readonly sector?: CatalogSectorSlug | null;
  /** Subcategoría canónica opcional dentro del sector indicado. */
  readonly sub?: string | null;
  /** Por defecto siempre `'real'`. Nunca mezcla `'prueba'` con `'real'`. */
  readonly origen?: DataOrigin;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ComparableUnitPrice {
  readonly price: number;
  readonly baseUnit: "kg" | "l" | "u";
  readonly formatted: string;
}

export interface SearchResultVolumeTier {
  readonly id: string;
  readonly minQuantity: number;
  readonly maxQuantity: number | null;
  readonly unitPrice: string;
  readonly comparableUnitPrice: ComparableUnitPrice | null;
}

export interface SearchResultShippingOption {
  readonly id: string;
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  readonly cost: string | null;
  readonly currency: string;
  readonly estimationMethod: string | null;
  readonly minOrderAmount: string | null;
  readonly notes: string | null;
}

export interface SearchResultItem {
  readonly id: string;
  readonly rawTitle: string;
  readonly rawDescription: string | null;
  readonly sourceUrl: string | null;
  readonly productUrl?: string | null;
  readonly merchantUrl?: string | null;
  readonly cartAddUrl?: string | null;
  readonly imageUrl?: string | null;
  readonly unitPrice: string;
  readonly previousPrice?: string | null;
  readonly discountPct?: number | null;
  readonly packQuantity?: number | null;
  readonly packTotalPrice?: number | null;
  readonly currency: string;
  readonly comparableUnitPrice: ComparableUnitPrice | null;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly availabilityStatus: AvailabilityStatus;
  readonly observedAt: string;
  readonly fetchedAt: string;
  readonly source: {
    readonly id: string;
    readonly name: string;
    readonly sourceType: string;
  };
  readonly merchant: {
    readonly id: string;
    readonly name: string;
    readonly effectiveEstablishmentType: string | null;
    readonly establishmentType: string | null;
    readonly manualEstablishmentType: string | null;
    readonly classificationStatus: ClassificationStatus;
  };
  readonly branch: {
    readonly id: string;
    readonly name: string | null;
    readonly addressLine: string | null;
    readonly locality: string | null;
    readonly province: string | null;
    readonly distanceMeters: number | null;
  } | null;
  readonly product: {
    readonly id: string;
    readonly name: string;
    readonly brand: string | null;
    readonly category: string | null;
    readonly presentationUnit: string | null;
    readonly quantity: string | null;
    readonly imageUrl?: string | null;
  } | null;
  readonly brand: string | null;
  readonly qualityFlags?: readonly string[];
  readonly volumeTiers: readonly SearchResultVolumeTier[];
  readonly shippingOptions: readonly SearchResultShippingOption[];
}

export interface SearchProductGroup {
  readonly groupId: string;
  readonly productId: string | null;
  readonly title: string;
  readonly brand: string | null;
  readonly imageUrl?: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly merchantCount: number;
  readonly minPrice: string;
  readonly maxPrice: string;
  readonly previousPrice?: string | null;
  readonly maxDiscountPct?: number | null;
  readonly currency: string;
  readonly minUnitPrice: ComparableUnitPrice | null;
  readonly offers: readonly SearchResultItem[];
}

export interface EmptySearchDiagnostic {
  readonly filterKey:
    | "q"
    | "merchantIds"
    | "excludeMerchantIds"
    | "establishmentTypes"
    | "brands"
    | "excludeBrands"
    | "onlyOnSale"
    | "onlyComparable"
    | "maxPrice"
    | "location";
  readonly label: string;
  readonly matchingWithoutThisFilter: number;
  readonly reason: string;
}

export interface CatalogSubcategorySummary {
  readonly slug: string;
  readonly label: string;
  readonly productCount: number;
}

export interface CatalogSectorSummary {
  readonly number: string;
  readonly slug: CatalogSectorSlug;
  readonly label: string;
  readonly iconPath: string;
  readonly productCount: number;
  readonly enabled: boolean;
  readonly subcategories: readonly CatalogSubcategorySummary[];
}

export interface SectorsResponse {
  readonly sectors: readonly CatalogSectorSummary[];
  readonly totalOnlineProducts: number;
  readonly activeSectorsCount: number;
  readonly appliedOrigin: DataOrigin;
}

export interface SearchResponse {
  readonly groupBy?: SearchGroupByOption;
  readonly items: readonly SearchResultItem[];
  readonly groups?: readonly SearchProductGroup[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly appliedOrigin: DataOrigin;
  readonly sort: SearchSortOption;
  readonly emptyDiagnostics: readonly EmptySearchDiagnostic[];
}

export interface SuggestionItem {
  readonly type: "producto" | "publicacion" | "marca" | "categoria";
  readonly text: string;
  readonly subtitle?: string | null;
}

export interface SuggestionsResponse {
  readonly query: string;
  readonly items: readonly SuggestionItem[];
  readonly appliedOrigin: DataOrigin;
}

export interface FacetMerchantOption {
  readonly id: string;
  readonly name: string;
  readonly effectiveEstablishmentType: string | null;
  readonly classificationStatus: ClassificationStatus;
  readonly listingCount: number;
}

export interface FacetValueOption {
  readonly value: string;
  readonly label: string;
  readonly count: number;
}

export interface FacetsResponse {
  readonly merchants: readonly FacetMerchantOption[];
  readonly establishmentTypes: readonly FacetValueOption[];
  readonly brands: readonly FacetValueOption[];
  readonly hasPendingClassificationMerchants: boolean;
  readonly appliedOrigin: DataOrigin;
}

/**
 * Línea de producto solicitada dentro de una lista de compras local (IndexedDB).
 */
export interface ShoppingListItem {
  readonly id: string;
  readonly query: string;
  readonly quantity: number;
  readonly listingId?: string | null;
  readonly productId?: string | null;
  readonly preferredBrand?: string | null;
  readonly unitHint?: string | null;
  readonly notes?: string | null;
  readonly addedAt: string;
}

/**
 * Lista de compras guardada localmente en IndexedDB con ID estable y `updatedAt`
 * para futura sincronización opcional (sin login en Fase 3).
 */
export interface ShoppingList {
  readonly id: string;
  readonly name: string;
  readonly items: readonly ShoppingListItem[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export const SHOPPING_LISTS_EXPORT_SCHEMA_VERSION = 1 as const;

export interface ShoppingListsExportPayload {
  readonly schemaVersion: typeof SHOPPING_LISTS_EXPORT_SCHEMA_VERSION;
  readonly exportedAt: string;
  readonly app: "comparador-precios-ar";
  readonly lists: readonly ShoppingList[];
}

import type {
  AvailabilityStatus,
  ClassificationStatus,
  DataOrigin,
  DeliveryModality,
  ShippingCostType,
  VerificationStatus,
} from "@/modules/db/schema/enums";
import type { VtexCartMode } from "@/modules/search-lists/external-links";
import type {
  BudgetConfig,
  ComparableUnitPrice,
  LocationFilter,
} from "@/modules/search-lists/types";

/**
 * Configuración inicial congelada del motor de optimización.
 * NO modificar los valores por defecto congelados en Fase 4.
 */
export const OPTIMIZER_PRIMARY_COVERAGE_RULE = {
  /** Unidad de cobertura: porcentaje de líneas de productos solicitados cubiertas. */
  metric: "requested_product_lines",
  /** Umbral mínimo de cobertura principal (80%). */
  minLineCoverageRatio: 0.8,
  /** Porcentaje por defecto (80%). */
  defaultMinCoveragePct: 80,
  /** Máximo de establecimientos permitidos para el resultado principal. */
  maxEstablishments: 1,
  /** Se permiten productos faltantes explícitamente informados. */
  allowMissingItems: true,
} as const;

export type LineMatchKind = "exacto" | "equivalente" | "alternativa";

export type MissingLineReason =
  | "sin_publicacion"
  | "no_disponible"
  | "fuera_de_filtro";

export interface OptimizerRequestedLine {
  readonly lineId: string;
  readonly query: string;
  readonly quantity: number;
  readonly listingId?: string | null;
  readonly productId?: string | null;
  readonly preferredBrand?: string | null;
}

/**
 * Autorización explícita del usuario para aplicar una sustitución sobre una línea.
 * Sin esta entrada explícita, ninguna sugerencia altera cobertura ni costo total.
 */
export interface ApprovedSubstitution {
  readonly lineId: string;
  readonly listingId: string;
  readonly productId?: string | null;
  readonly matchKind: "equivalente" | "alternativa";
}

export interface OptimizerFiltersInput {
  readonly merchantIds?: readonly string[];
  readonly excludeMerchantIds?: readonly string[];
  readonly establishmentTypes?: readonly string[];
  readonly brands?: readonly string[];
  readonly excludeBrands?: readonly string[];
  readonly soloEnvioGratisConfirmado?: boolean;
  readonly incluirEnvioPago?: boolean;
  readonly soloRetiroEnLocal?: boolean;
  readonly onlyOnlineInStock?: boolean;
  readonly onlyWholesaleBulk?: boolean;
  readonly location?: LocationFilter | null;
}

export interface OptimizeRequestInput {
  readonly items: readonly OptimizerRequestedLine[];
  readonly deliveryMode?: DeliveryModality;
  readonly filters?: OptimizerFiltersInput;
  readonly budget?: Pick<BudgetConfig, "mode" | "amountArs">;
  /** Cobertura mínima por líneas (0..100). Default congelado: 90. */
  readonly minCoveragePct?: number;
  /** Fijo en 1 en esta fase; valores != 1 deben rechazarse con HTTP 400. */
  readonly maxStores?: number;
  /** Mapa o lista de sustituciones explícitamente autorizadas por el usuario. */
  readonly approvedSubstitutions?: readonly ApprovedSubstitution[];
  /** Líneas adicionales para las cuales el usuario solicita revisar sugerencias aunque estén cubiertas. */
  readonly inspectSubstitutionsForLineIds?: readonly string[];
  /** Por defecto siempre `'real'`. */
  readonly origen?: DataOrigin;
}

export interface AppliedVolumeTierInfo {
  readonly tierId: string;
  readonly minQuantity: number;
  readonly maxQuantity: number | null;
  readonly tierUnitPrice: number;
  readonly regularUnitPrice: number;
  readonly savingsTotalArs: number;
}

export interface CoveredLineEvaluation {
  readonly lineId: string;
  readonly requestedQuery: string;
  readonly quantity: number;
  readonly matchKind: LineMatchKind;
  readonly listingId: string;
  readonly productId: string | null;
  readonly matchedTitle: string;
  readonly brand: string | null;
  readonly regularUnitPrice: number;
  readonly appliedUnitPrice: number;
  readonly lineSubtotal: number;
  readonly packQuantity?: number | null;
  readonly packTotalPrice?: number | null;
  readonly currency: string;
  readonly comparableUnitPrice: ComparableUnitPrice | null;
  readonly appliedVolumeTier: AppliedVolumeTierInfo | null;
  readonly availabilityStatus: AvailabilityStatus;
  readonly sourceName: string;
  readonly imageUrl?: string | null;
  readonly productUrl?: string | null;
  readonly cartAddUrl?: string | null;
  readonly vtexCartItem?: {
    readonly sku: string;
    readonly seller: string;
    readonly sc: string;
  } | null;
  readonly observedAt: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
}

export interface NearbyAlternativeSuggestion {
  readonly listingId: string;
  readonly productId: string | null;
  readonly title: string;
  readonly brand: string | null;
  readonly imageUrl?: string | null;
  readonly unitPrice: number;
  readonly currency: string;
  readonly comparableUnitPrice: ComparableUnitPrice | null;
  readonly kind: "equivalente" | "alternativa_tamano";
  readonly differenceLabel: string;
  readonly productUrl: string | null;
  readonly cartAddUrl: string | null;
  readonly vtexCartItem?: {
    readonly sku: string;
    readonly seller: string;
    readonly sc: string;
  } | null;
}

export interface OtherMerchantAvailability {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly listingId: string;
  readonly unitPrice: number;
  readonly currency: string;
  readonly productUrl: string | null;
  readonly cartAddUrl: string | null;
  readonly vtexCartItem?: {
    readonly sku: string;
    readonly seller: string;
    readonly sc: string;
  } | null;
}

export interface MissingLineAlternativesResponse {
  readonly merchantId: string;
  readonly byLineId: Readonly<
    Record<
      string,
      {
        readonly alternatives: readonly NearbyAlternativeSuggestion[];
        readonly otherMerchants: readonly OtherMerchantAvailability[];
      }
    >
  >;
}

export interface MissingLineEvaluation {
  readonly lineId: string;
  readonly productId?: string | null;
  readonly requestedQuery: string;
  readonly preferredBrand?: string | null;
  readonly imageUrl?: string | null;
  readonly quantity: number;
  readonly reason: MissingLineReason;
  readonly detail: string;
  readonly nearbyAlternatives?: readonly NearbyAlternativeSuggestion[];
}

export interface StoreShippingEvaluation {
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  /** `null` cuando `costType === 'no_informado'` (NUNCA 0). */
  readonly shippingCostKnown: number | null;
  readonly hasUnknownShippingCost: boolean;
  readonly isEstimated: boolean;
  readonly estimationMethod: string | null;
  readonly minOrderAmount: number | null;
  readonly notes: string | null;
  readonly label: string;
}

export interface EvaluatedStoreOption {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly merchantUrl?: string | null;
  readonly cartUrl?: string | null;
  readonly cartUrls?: readonly string[];
  readonly cartMode?: VtexCartMode | null;
  readonly requiresLogin?: boolean;
  readonly cartIncludedCount?: number;
  readonly missingCartItems?: number;
  readonly hasOnlineCatalog?: boolean;
  readonly effectiveEstablishmentType: string | null;
  readonly classificationStatus: ClassificationStatus;
  readonly branch: {
    readonly id: string;
    readonly name: string | null;
    readonly addressLine?: string | null;
    readonly locality: string | null;
    readonly province: string | null;
    readonly distanceMeters: number | null;
  } | null;
  readonly coveredLinesCount: number;
  readonly totalLinesCount: number;
  /** Métrica principal congelada: porcentaje de líneas cubiertas (0..100). */
  readonly lineCoveragePct: number;
  /** Métrica complementaria opcional por valor económico referencial (nunca reemplaza lineCoveragePct). */
  readonly economicCoveragePct: number | null;
  readonly meetsMinCoverage: boolean;
  readonly productsSubtotal: number;
  readonly knownExtraFees: number;
  readonly shipping: StoreShippingEvaluation;
  /** `null` cuando el envío es `'no_informado'`; monto confirmado cuando el envío está informado o estimado explícitamente. */
  readonly confirmedTotalCost: number | null;
  /** Costo conocido comparable (`productsSubtotal + (shippingCostKnown ?? 0) + knownExtraFees`). */
  readonly knownTotalCost: number;
  /** Total real a pagar en este comercio por sus ítems disponibles. */
  readonly totalArs?: number;
  /** Suma estimada (mediana de mercado) de los faltantes que sí tienen stock en otros comercios. */
  readonly missingReferenceEstimateArs?: number;
  /** Cantidad de faltantes con precio de referencia de mercado. */
  readonly missingReferenceCount?: number;
  /** Total comparable a lista completa (`totalArs + missingReferenceEstimateArs`). */
  readonly comparableFullListTotalArs?: number;
  readonly hasUnknownShippingCost: boolean;
  readonly hasUnknownAvailability: boolean;
  readonly comparisonWarning: string | null;
  readonly budgetCompliant: boolean;
  readonly budgetDifferenceArs: number | null;
  readonly coveredLines: readonly CoveredLineEvaluation[];
  readonly missingLines: readonly MissingLineEvaluation[];
}

export interface SubstitutionCandidate {
  readonly lineId: string;
  readonly merchantId: string;
  readonly merchantName: string;
  readonly candidateListingId: string;
  readonly candidateProductId: string | null;
  readonly matchKind: "equivalente" | "alternativa";
  readonly relationSource: "product_relations" | "atributos_normalizados";
  readonly reason: string;
  readonly original: {
    readonly query: string;
    readonly quantity: number;
    readonly brand: string | null;
    readonly presentationUnit: string | null;
    readonly unitQuantity: string | null;
    readonly referenceUnitPrice: number | null;
    readonly referenceLineTotal: number | null;
    readonly referenceComparableUnitPrice: ComparableUnitPrice | null;
  };
  readonly proposed: {
    readonly title: string;
    readonly brand: string | null;
    readonly presentationUnit: string | null;
    readonly unitQuantity: string | null;
    readonly appliedUnitPrice: number;
    readonly lineTotal: number;
    readonly comparableUnitPrice: ComparableUnitPrice | null;
    readonly availabilityStatus: AvailabilityStatus;
    readonly sourceName: string;
    readonly observedAt: string;
    readonly origen: DataOrigin;
    readonly verificacion: VerificationStatus;
  };
  readonly priceDelta: {
    readonly lineTotalDiffArs: number | null;
    readonly comparableUnitDiffArs: number | null;
    readonly comparableBaseUnit: "kg" | "l" | "u" | null;
  };
}

export interface SubstitutionGroups {
  readonly equivalentes: readonly SubstitutionCandidate[];
  readonly alternativas: readonly SubstitutionCandidate[];
}

export interface BlockingDiagnostic {
  readonly code:
    | "no_matching_stores"
    | "min_coverage_not_met"
    | "budget_exceeded"
    | "filters_too_restrictive"
    | "no_available_stock";
  readonly label: string;
  readonly detail: string;
}

export interface OptimizeResponse {
  readonly appliedOrigin: DataOrigin;
  readonly config: {
    readonly minCoveragePct: number;
    readonly maxStores: 1;
    readonly coverageMetric: "requested_product_lines";
    readonly deliveryMode: DeliveryModality;
    readonly budgetMode: BudgetConfig["mode"];
    readonly budgetAmountArs: number | null;
  };
  readonly bestCostOption: EvaluatedStoreOption | null;
  readonly highestCoverageOption: EvaluatedStoreOption | null;
  readonly evaluatedStores: readonly EvaluatedStoreOption[];
  readonly substitutionCandidates: SubstitutionGroups;
  readonly appliedSubstitutionsCount: number;
  readonly comparisonWarning: string | null;
  readonly blockingDiagnostics: readonly BlockingDiagnostic[];
}

import { and, asc, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";

import { toComparableKey } from "@/modules/catalog";
import { classifyProductSectorAndSubcategory } from "@/modules/catalog/sectors";
import type { Database } from "@/modules/db";
import {
  FTS_SPANISH_CONFIG,
  listings,
  merchantBranches,
  merchants,
  POSTGIS_SRID_WGS84,
  productRelations,
  products,
  shippingOptions,
  sources,
  volumePriceTiers,
  type AvailabilityStatus,
  type ClassificationStatus,
  type DataOrigin,
  type DeliveryModality,
  type VerificationStatus,
} from "@/modules/db";
import { validateGeoRadius } from "@/modules/geo-shipping";
import { PENDING_CLASSIFICATION_FILTER_VALUE } from "@/modules/search-lists/types";
import {
  buildVerifiedCartAddUrl,
  extractProductUrl,
  extractStoreOriginUrl,
} from "@/modules/search-lists/external-links";
import { buildExpandedSpanishTsQuery } from "@/modules/search-lists/fts-query";
import { DEFAULT_EXCLUDED_QUALITY_FLAGS } from "@/modules/search-lists/group-products";
import {
  computeComparableUnitPrice,
  extractWholesalePackInfo,
} from "@/modules/search-lists/unit-price";

import {
  calculateLineCoveragePct,
  evaluateBudgetForStore,
  evaluateStoreShipping,
  selectOptimizationWinners,
  selectVolumeTierForQuantity,
  type RawShippingOptionForPricing,
  type RawTierForPricing,
} from "./pricing";
import {
  buildSubstitutionCandidates,
  type ProductRelationEdge,
  type ProductSnapshotForSubstitution,
  type StoreListingForSubstitution,
} from "./substitutions";
import {
  prefilterNearbyAlternativesStage1,
  resolveHybridNearbyAlternatives,
  type HybridBatchLineInput,
  type NearbyCandidatePoolItem,
} from "./nearby-alternatives";
import {
  OPTIMIZER_PRIMARY_COVERAGE_RULE,
  type ApprovedSubstitution,
  type CoveredLineEvaluation,
  type EvaluatedStoreOption,
  type LineMatchKind,
  type MissingLineEvaluation,
  type OptimizeRequestInput,
  type OptimizeResponse,
  type OptimizerRequestedLine,
} from "./types";

export type OptimizerDbExecutor = Pick<Database, "select"> &
  Partial<Pick<Database, "execute">>;

interface LoadedListingRow {
  readonly listingId: string;
  readonly merchantId: string;
  readonly merchantName: string;
  readonly merchantWebsiteUrl: string | null;
  readonly establishmentType: string | null;
  readonly manualEstablishmentType: string | null;
  readonly classificationStatus: ClassificationStatus;
  readonly branchId: string | null;
  readonly branchName: string | null;
  readonly branchAddressLine: string | null;
  readonly branchLocality: string | null;
  readonly branchProvince: string | null;
  readonly distanceMeters: number | null;
  readonly sourceName: string;
  readonly sourceUrl: string | null;
  readonly externalId: string | null;
  readonly wcId: string | number | null;
  readonly rawData: Record<string, unknown> | null;
  readonly productId: string | null;
  readonly rawTitle: string;
  readonly brand: string | null;
  readonly unitPrice: string;
  readonly currency: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly availabilityStatus: AvailabilityStatus;
  readonly hasPossibleDiscontinuedFlag: boolean;
  readonly hasPriceAnomalyFlag: boolean;
  readonly qualityFlags: readonly string[];
  readonly observedAt: string;
  readonly product: ProductSnapshotForSubstitution | null;
  readonly volumeTiers: readonly RawTierForPricing[];
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function dedupeStrings(values?: readonly string[]): string[] {
  if (!values || values.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const trimmed = v.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function buildFilterWhereClauses(
  input: OptimizeRequestInput,
  appliedOrigin: DataOrigin
): {
  readonly whereClause: SQL | undefined;
  readonly hasActiveFilters: boolean;
  readonly geo: ReturnType<typeof validateGeoRadius>;
} {
  const f = input.filters ?? {};
  const merchantIds = dedupeStrings(f.merchantIds);
  const excludeMerchantIds = dedupeStrings(f.excludeMerchantIds);
  const establishmentTypes = dedupeStrings(f.establishmentTypes);
  const brands = dedupeStrings(f.brands);
  const excludeBrands = dedupeStrings(f.excludeBrands);
  const soloEnvioGratisConfirmado = Boolean(f.soloEnvioGratisConfirmado);
  const incluirEnvioPago = f.incluirEnvioPago !== false;
  const soloRetiroEnLocal = Boolean(f.soloRetiroEnLocal);
  const onlyOnlineInStock = Boolean(f.onlyOnlineInStock);
  const onlyWholesaleBulk = !onlyOnlineInStock && Boolean(f.onlyWholesaleBulk);
  const geo = f.location
    ? validateGeoRadius({
        lat: f.location.lat,
        lng: f.location.lng,
        radiusKm: f.location.radiusKm,
      })
    : null;

  const hasActiveFilters =
    merchantIds.length > 0 ||
    excludeMerchantIds.length > 0 ||
    establishmentTypes.length > 0 ||
    brands.length > 0 ||
    excludeBrands.length > 0 ||
    soloEnvioGratisConfirmado ||
    !incluirEnvioPago ||
    soloRetiroEnLocal ||
    onlyOnlineInStock ||
    onlyWholesaleBulk ||
    geo !== null;

  const conditions: SQL[] = [
    eq(listings.origen, appliedOrigin),
    eq(listings.isActive, true),
    eq(merchants.isActive, true),
    sql`${listings.mappingStatus} <> 'ignorado'`,
    sql`(${products.id} IS NULL OR ${products.catalogStatus} <> 'ignorado')`,
    // Excluir por defecto publicaciones con anomalías confirmadas (sin borrar ni alterar montos en DB)
    sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
      DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
      sql`, `
    )}]::text[])`,
  ];

  if (onlyOnlineInStock) {
    conditions.push(eq(listings.availabilityStatus, "disponible"));
    conditions.push(sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`);
  } else if (onlyWholesaleBulk) {
    conditions.push(
      sql`(
        LOWER(COALESCE(${merchants.manualEstablishmentType}, ${merchants.establishmentType}, '')) = 'mayorista'
        OR EXISTS (
          SELECT 1 FROM ${volumePriceTiers} vpt WHERE vpt.listing_id = ${listings.id} AND vpt.min_quantity > 1
        )
      )`
    );
  }

  if (merchantIds.length > 0) {
    conditions.push(inArray(listings.merchantId, merchantIds));
  }
  if (excludeMerchantIds.length > 0) {
    conditions.push(notInArray(listings.merchantId, excludeMerchantIds));
  }

  if (establishmentTypes.length > 0) {
    const includePending = establishmentTypes.includes(
      PENDING_CLASSIFICATION_FILTER_VALUE
    );
    const concrete = establishmentTypes
      .filter((t) => t !== PENDING_CLASSIFICATION_FILTER_VALUE)
      .map((t) => t.toLowerCase());

    const branches: SQL[] = [];
    if (includePending) {
      branches.push(
        sql`(${merchants.classificationStatus} = 'pendiente_clasificacion' AND ${merchants.manualEstablishmentType} IS NULL)`
      );
    }
    if (concrete.length > 0) {
      branches.push(
        sql`LOWER(COALESCE(${merchants.manualEstablishmentType}, ${merchants.establishmentType}, '')) IN (${sql.join(
          concrete.map((v) => sql`${v}`),
          sql`, `
        )})`
      );
    }
    if (branches.length === 1) conditions.push(branches[0]);
    else if (branches.length > 1) conditions.push(or(...branches)!);
  }

  if (brands.length > 0) {
    const lowered = brands.map((b) => b.toLowerCase());
    conditions.push(
      sql`LOWER(COALESCE(${products.brand}, ${listings.rawData}->>'brand', '')) IN (${sql.join(
        lowered.map((v) => sql`${v}`),
        sql`, `
      )})`
    );
  }

  if (excludeBrands.length > 0) {
    const lowered = excludeBrands.map((b) => b.toLowerCase());
    conditions.push(
      sql`LOWER(COALESCE(${products.brand}, ${listings.rawData}->>'brand', '')) NOT IN (${sql.join(
        lowered.map((v) => sql`${v}`),
        sql`, `
      )})`
    );
  }

  if (soloEnvioGratisConfirmado) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${shippingOptions} so
        WHERE (so.listing_id = ${listings.id} OR (so.listing_id IS NULL AND so.merchant_id = ${listings.merchantId}))
          AND so.modality = 'envio'
          AND so.cost_type = 'envio_gratis_confirmado'
      )`
    );
  }

  if (!incluirEnvioPago) {
    conditions.push(
      sql`NOT EXISTS (
        SELECT 1 FROM ${shippingOptions} so
        WHERE (so.listing_id = ${listings.id} OR (so.listing_id IS NULL AND so.merchant_id = ${listings.merchantId}))
          AND so.modality = 'envio'
          AND so.cost_type = 'tarifa_publicada'
          AND so.cost > 0
      )`
    );
  }

  if (soloRetiroEnLocal) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${shippingOptions} so
        WHERE (so.listing_id = ${listings.id} OR (so.listing_id IS NULL AND so.merchant_id = ${listings.merchantId}))
          AND so.modality = 'retiro_en_local'
      )`
    );
  }

  // Radio PostGIS 5–50 km estrictamente sobre sucursales físicas presenciales (nunca infiere envío)
  if (geo !== null) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${merchantBranches} mb
        WHERE mb.is_active = true
          AND (
            (${listings.merchantBranchId} IS NOT NULL AND mb.id = ${listings.merchantBranchId})
            OR (${listings.merchantBranchId} IS NULL AND mb.merchant_id = ${listings.merchantId})
          )
          AND mb.location IS NOT NULL
          AND ST_DWithin(
            mb.location::geography,
            ST_SetSRID(ST_MakePoint(${geo.lng}, ${geo.lat}), ${POSTGIS_SRID_WGS84})::geography,
            ${geo.radiusMeters}
          )
      )`
    );
  }

  return {
    whereClause: and(...conditions),
    hasActiveFilters,
    geo,
  };
}

/**
 * Motor determinístico de optimización de compras (Fase 4).
 * - Cobertura principal por líneas solicitadas (default 90%), máx. 1 establecimiento.
 * - Aplica escalas mayoristas `volume_price_tiers` y estados de disponibilidad (`disponible` | `no_disponible` | `desconocido`).
 * - Evalúa envíos estrictamente sin inventar tarifas ni sumar `'no_informado'` como `$0`.
 * - Aplica sustituciones ÚNICAMENTE cuando figuran en `approvedSubstitutions`.
 */
export async function optimizeShoppingList(
  executor: OptimizerDbExecutor,
  input: OptimizeRequestInput
): Promise<OptimizeResponse> {
  if (!input.items || input.items.length === 0) {
    throw new Error("La lista debe incluir al menos 1 línea de producto para optimizar.");
  }

  const maxStores =
    input.maxStores ?? OPTIMIZER_PRIMARY_COVERAGE_RULE.maxEstablishments;
  if (maxStores !== 1) {
    throw new Error(
      "En esta fase `maxStores` está congelado en 1 establecimiento."
    );
  }

  const minCoveragePct =
    typeof input.minCoveragePct === "number" &&
    Number.isFinite(input.minCoveragePct)
      ? Math.max(0, Math.min(100, input.minCoveragePct))
      : OPTIMIZER_PRIMARY_COVERAGE_RULE.defaultMinCoveragePct;

  const appliedOrigin: DataOrigin =
    input.origen === "prueba" ? "prueba" : "real";

  const deliveryMode: DeliveryModality =
    input.deliveryMode ??
    (input.filters?.soloRetiroEnLocal ? "retiro_en_local" : "envio");

  const budget = {
    mode: input.budget?.mode ?? ("minimizar_gasto" as const),
    amountArs:
      input.budget?.mode && input.budget.mode !== "minimizar_gasto"
        ? (input.budget.amountArs ?? null)
        : null,
  };

  const approvedByLineId = new Map<string, ApprovedSubstitution>();
  for (const sub of input.approvedSubstitutions ?? []) {
    approvedByLineId.set(sub.lineId, sub);
  }

  const { whereClause, hasActiveFilters, geo } = buildFilterWhereClauses(
    input,
    appliedOrigin
  );

  const distanceExpr = geo
    ? sql<number | null>`(
        SELECT MIN(
          ST_Distance(
            mb.location::geography,
            ST_SetSRID(ST_MakePoint(${geo.lng}, ${geo.lat}), ${POSTGIS_SRID_WGS84})::geography
          )
        )
        FROM ${merchantBranches} mb
        WHERE mb.is_active = true
          AND mb.location IS NOT NULL
          AND (
            (${listings.merchantBranchId} IS NOT NULL AND mb.id = ${listings.merchantBranchId})
            OR (${listings.merchantBranchId} IS NULL AND mb.merchant_id = ${listings.merchantId})
          )
      )`
    : sql<number | null>`NULL`;

  // 1. Resolver coincidencias exactas por PostgreSQL FTS en español para cada línea de consulta
  const ftsMatchedListingIdsByLineId = new Map<string, Set<string>>();
  const candidateListingIds = new Set<string>();

  for (const line of input.items) {
    const queryText = line.query.trim();
    if (queryText.length === 0) {
      ftsMatchedListingIdsByLineId.set(line.lineId, new Set());
      continue;
    }

    const expandedTsQuery = buildExpandedSpanishTsQuery(queryText);
    const tsQuerySql = expandedTsQuery
      ? sql`to_tsquery(${FTS_SPANISH_CONFIG}, ${expandedTsQuery})`
      : sql`plainto_tsquery(${FTS_SPANISH_CONFIG}, ${queryText})`;

    const matchedRows = await executor
      .select({ id: listings.id })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(
        and(
          whereClause,
          sql`(
            ${listings.searchVector} @@ ${tsQuerySql}
            OR (${products.id} IS NOT NULL AND ${products.searchVector} @@ ${tsQuerySql})
          )`
        )
      )
      .limit(200);

    const ids = new Set<string>();
    for (const r of matchedRows) {
      ids.add(r.id);
      candidateListingIds.add(r.id);
    }
    ftsMatchedListingIdsByLineId.set(line.lineId, ids);
  }

  // 2. Incorporar publicaciones por productId/listingId explícitos, sustituciones aprobadas y productos relacionados
  const explicitListingIds = dedupeStrings([
    ...input.items.map((l) => l.listingId ?? ""),
    ...(input.approvedSubstitutions ?? []).map((s) => s.listingId),
  ]);
  const explicitRequestedProductIds = dedupeStrings(
    input.items.map((l) => l.productId ?? "")
  );

  // Resolver también productos relacionados (`product_relations`) y categorías para sustituciones
  const candidateProductIds = new Set<string>(explicitRequestedProductIds);
  const substitutionCategories = new Set<string>();
  const substitutionProductTypes = new Set<string>();

  if (explicitRequestedProductIds.length > 0) {
    const rels = await executor
      .select({
        productId: productRelations.productId,
        relatedProductId: productRelations.relatedProductId,
      })
      .from(productRelations)
      .where(
        or(
          inArray(productRelations.productId, explicitRequestedProductIds),
          inArray(productRelations.relatedProductId, explicitRequestedProductIds)
        )
      );
    for (const rel of rels) {
      candidateProductIds.add(rel.productId);
      candidateProductIds.add(rel.relatedProductId);
    }

    const reqProdMeta = await executor
      .select({
        category: products.category,
        productType: products.productType,
      })
      .from(products)
      .where(inArray(products.id, explicitRequestedProductIds));
    for (const p of reqProdMeta) {
      if (p.category) substitutionCategories.add(p.category);
      if (p.productType) substitutionProductTypes.add(p.productType);
    }
  }

  const directMatchConditions: SQL[] = [];
  if (explicitListingIds.length > 0) {
    directMatchConditions.push(inArray(listings.id, explicitListingIds));
  }
  if (candidateProductIds.size > 0) {
    directMatchConditions.push(
      inArray(listings.productId, [...candidateProductIds])
    );
  }

  if (directMatchConditions.length > 0) {
    const directRows = await executor
      .select({ id: listings.id })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(
        and(
          whereClause,
          directMatchConditions.length === 1
            ? directMatchConditions[0]
            : or(...directMatchConditions)!
        )
      )
      .limit(1500);
    for (const r of directRows) {
      candidateListingIds.add(r.id);
    }
  }

  // Candidatos adicionales acotados por categoría/tipo de producto para sugerir sustituciones conservadoras
  if (substitutionCategories.size > 0 || substitutionProductTypes.size > 0) {
    const attrConds: SQL[] = [];
    if (substitutionCategories.size > 0) {
      attrConds.push(inArray(products.category, [...substitutionCategories]));
    }
    if (substitutionProductTypes.size > 0) {
      attrConds.push(
        inArray(products.productType, [...substitutionProductTypes])
      );
    }
    const attrRows = await executor
      .select({ id: listings.id })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .innerJoin(products, eq(listings.productId, products.id))
      .where(
        and(
          whereClause,
          attrConds.length === 1 ? attrConds[0] : or(...attrConds)!
        )
      )
      .limit(400);
    for (const r of attrRows) {
      candidateListingIds.add(r.id);
    }
  }

  // 3. Cargar publicaciones elegibles focalizadas (sin truncar catálogos reales de 10k+ filas)
  const rawRows =
    candidateListingIds.size > 0
      ? await executor
          .select({
            listingId: listings.id,
            merchantId: merchants.id,
            merchantName: merchants.name,
            merchantWebsiteUrl: merchants.websiteUrl,
            establishmentType: merchants.establishmentType,
            manualEstablishmentType: merchants.manualEstablishmentType,
            classificationStatus: merchants.classificationStatus,
            branchId: merchantBranches.id,
            branchName: merchantBranches.name,
            branchAddressLine: merchantBranches.addressLine,
            branchLocality: merchantBranches.locality,
            branchProvince: merchantBranches.province,
            distanceMeters: distanceExpr,
            sourceName: sources.name,
            sourceUrl: listings.sourceUrl,
            externalId: listings.externalId,
            productId: listings.productId,
            rawTitle: listings.rawTitle,
            rawData: listings.rawData,
            unitPrice: listings.unitPrice,
            currency: listings.currency,
            origen: listings.origen,
            verificacion: listings.verificacion,
            availabilityStatus: listings.availabilityStatus,
            observedAt: listings.observedAt,
            pId: products.id,
            pName: products.name,
            pCategory: products.category,
            pProductType: products.productType,
            pBrand: products.brand,
            pUnit: products.presentationUnit,
            pQty: products.quantity,
            pAttrs: products.attributes,
          })
          .from(listings)
          .innerJoin(merchants, eq(listings.merchantId, merchants.id))
          .innerJoin(sources, eq(listings.sourceId, sources.id))
          .leftJoin(products, eq(listings.productId, products.id))
          .leftJoin(
            merchantBranches,
            eq(listings.merchantBranchId, merchantBranches.id)
          )
          .where(and(whereClause, inArray(listings.id, [...candidateListingIds])))
          .orderBy(asc(listings.unitPrice))
      : [];

  if (rawRows.length === 0) {
    const emptySelection = selectOptimizationWinners({
      evaluatedStores: [],
      minCoveragePct,
      budget,
      hasActiveFilters,
    });
    return {
      appliedOrigin,
      config: {
        minCoveragePct,
        maxStores: 1,
        coverageMetric: "requested_product_lines",
        deliveryMode,
        budgetMode: budget.mode,
        budgetAmountArs: budget.amountArs,
      },
      bestCostOption: null,
      highestCoverageOption: null,
      evaluatedStores: [],
      substitutionCandidates: { equivalentes: [], alternativas: [] },
      appliedSubstitutionsCount: 0,
      comparisonWarning: null,
      blockingDiagnostics: emptySelection.blockingDiagnostics,
    };
  }

  // 3. Cargar volume_price_tiers y shipping_options en batch
  const allListingIds = rawRows.map((r) => r.listingId);
  const allMerchantIds = [...new Set(rawRows.map((r) => r.merchantId))];

  const tierRows = await executor
    .select()
    .from(volumePriceTiers)
    .where(inArray(volumePriceTiers.listingId, allListingIds))
    .orderBy(asc(volumePriceTiers.minQuantity));

  const tiersByListingId = new Map<string, RawTierForPricing[]>();
  for (const t of tierRows) {
    const arr = tiersByListingId.get(t.listingId) ?? [];
    arr.push({
      id: t.id,
      minQuantity: t.minQuantity,
      maxQuantity: t.maxQuantity,
      unitPrice: t.unitPrice,
    });
    tiersByListingId.set(t.listingId, arr);
  }

  const shippingRows = await executor
    .select()
    .from(shippingOptions)
    .where(
      or(
        inArray(shippingOptions.listingId, allListingIds),
        and(
          sql`${shippingOptions.listingId} IS NULL`,
          inArray(shippingOptions.merchantId, allMerchantIds)
        )
      )
    );

  const shippingByListingId = new Map<string, RawShippingOptionForPricing[]>();
  const shippingByMerchantWide = new Map<string, RawShippingOptionForPricing[]>();
  for (const s of shippingRows) {
    const mapped: RawShippingOptionForPricing = {
      modality: s.modality,
      costType: s.costType,
      cost: s.cost,
      estimationMethod: s.estimationMethod,
      minOrderAmount: s.minOrderAmount,
      notes: s.notes,
    };
    if (s.listingId) {
      const arr = shippingByListingId.get(s.listingId) ?? [];
      arr.push(mapped);
      shippingByListingId.set(s.listingId, arr);
    } else {
      const arr = shippingByMerchantWide.get(s.merchantId) ?? [];
      arr.push(mapped);
      shippingByMerchantWide.set(s.merchantId, arr);
    }
  }

  // Estructurar listings por comercio
  const loadedListings: LoadedListingRow[] = rawRows.map((r) => {
    const rawBrand =
      typeof r.rawData?.brand === "string" && r.rawData.brand.trim().length > 0
        ? r.rawData.brand.trim()
        : null;
    const dist =
      r.distanceMeters !== null && r.distanceMeters !== undefined
        ? Number(r.distanceMeters)
        : null;

    const qualityFlags = Array.isArray(r.rawData?.qualityFlags)
      ? r.rawData.qualityFlags.filter((f): f is string => typeof f === "string")
      : [];
    const hasPossibleDiscontinuedFlag =
      qualityFlags.includes("possible_discontinued_erp_suffix_z") ||
      /\(z\)\s*$/i.test(r.rawTitle.trim());
    const hasPriceAnomalyFlag =
      qualityFlags.includes("precio_atipico_bajo") ||
      qualityFlags.includes("single_merchant_extreme_low_price") ||
      qualityFlags.includes("cross_merchant_price_outlier") ||
      qualityFlags.includes("outlier_relativo_bajo") ||
      qualityFlags.includes("outlier_relativo_alto") ||
      qualityFlags.includes("par_discrepante") ||
      qualityFlags.includes("salto_historico") ||
      qualityFlags.includes("posible_placeholder");

    return {
      listingId: r.listingId,
      merchantId: r.merchantId,
      merchantName: r.merchantName,
      merchantWebsiteUrl: r.merchantWebsiteUrl,
      establishmentType: r.establishmentType,
      manualEstablishmentType: r.manualEstablishmentType,
      classificationStatus: r.classificationStatus,
      branchId: r.branchId,
      branchName: r.branchName,
      branchAddressLine: r.branchAddressLine,
      branchLocality: r.branchLocality,
      branchProvince: r.branchProvince,
      distanceMeters: dist !== null && Number.isFinite(dist) ? Math.round(dist) : null,
      sourceName: r.sourceName,
      sourceUrl: r.sourceUrl,
      externalId: r.externalId,
      wcId:
        typeof r.rawData?.wcId === "number" ||
        typeof r.rawData?.wcId === "string"
          ? r.rawData.wcId
          : null,
      rawData: r.rawData ?? null,
      productId: r.productId,
      rawTitle: r.rawTitle,
      brand: r.pBrand ?? rawBrand,
      unitPrice: r.unitPrice,
      currency: r.currency,
      origen: r.origen,
      verificacion: r.verificacion,
      availabilityStatus: r.availabilityStatus,
      hasPossibleDiscontinuedFlag,
      hasPriceAnomalyFlag,
      qualityFlags,
      observedAt: r.observedAt.toISOString(),
      product: r.pId
        ? {
            id: r.pId,
            name: r.pName ?? "",
            category: r.pCategory,
            productType: r.pProductType,
            brand: r.pBrand,
            presentationUnit: r.pUnit,
            quantity: r.pQty,
            attributes: r.pAttrs ?? {},
          }
        : null,
      volumeTiers: tiersByListingId.get(r.listingId) ?? [],
    };
  });

  const listingsByMerchant = new Map<string, LoadedListingRow[]>();
  for (const row of loadedListings) {
    const arr = listingsByMerchant.get(row.merchantId) ?? [];
    arr.push(row);
    listingsByMerchant.set(row.merchantId, arr);
  }

  // Helper de coincidencia exacta para una línea dentro de un comercio
  const isExactListingMatchForLine = (
    line: OptimizerRequestedLine,
    row: LoadedListingRow
  ): boolean => {
    if (line.listingId && row.listingId === line.listingId) return true;
    if (line.productId) {
      if (row.productId === line.productId) return true;
      // Si la línea pide un producto normalizado específico y la publicación pertenece
      // a OTRO producto normalizado distinto, NUNCA es coincidencia exacta (solo puede
      // proponerse como sustitución equivalente/alternativa y requiere autorización explícita).
      if (row.productId && row.productId !== line.productId) return false;
    }

    const ftsIds = ftsMatchedListingIdsByLineId.get(line.lineId);
    if (!ftsIds || !ftsIds.has(row.listingId)) return false;

    if (line.preferredBrand && line.preferredBrand.trim().length > 0) {
      if (!row.brand) return false;
      if (toComparableKey(row.brand) !== toComparableKey(line.preferredBrand)) {
        return false;
      }
    }
    return true;
  };

  // Referencia económica estimada por línea (para métrica complementaria `economicCoveragePct` y deltas de sustitución)
  const referenceUnitPriceByLineId = new Map<string, number>();
  const referenceProductByLineId = new Map<string, ProductSnapshotForSubstitution>();

  const explicitProductIds = dedupeStrings(
    input.items.map((l) => l.productId ?? "")
  );
  if (explicitProductIds.length > 0) {
    const prodRows = await executor
      .select()
      .from(products)
      .where(inArray(products.id, explicitProductIds));
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    for (const line of input.items) {
      if (line.productId && prodMap.has(line.productId)) {
        const p = prodMap.get(line.productId)!;
        referenceProductByLineId.set(line.lineId, {
          id: p.id,
          name: p.name,
          category: p.category,
          productType: p.productType,
          brand: p.brand,
          presentationUnit: p.presentationUnit,
          quantity: p.quantity,
          attributes: p.attributes ?? {},
        });
      }
    }
  }

  for (const line of input.items) {
    let minUnitPrice: number | null = null;
    for (const row of loadedListings) {
      if (!isExactListingMatchForLine(line, row)) continue;
      if (!referenceProductByLineId.has(line.lineId) && row.product) {
        referenceProductByLineId.set(line.lineId, row.product);
      }
      if (row.availabilityStatus === "no_disponible") continue;
      const priced = selectVolumeTierForQuantity(
        row.unitPrice,
        line.quantity,
        row.volumeTiers
      );
      if (minUnitPrice === null || priced.appliedUnitPrice < minUnitPrice) {
        minUnitPrice = priced.appliedUnitPrice;
      }
    }
    if (minUnitPrice !== null) {
      referenceUnitPriceByLineId.set(line.lineId, minUnitPrice);
    }
  }

  // 4. Evaluar determinísticamente cada establecimiento individual (maxStores = 1)
  const evaluatedStores: EvaluatedStoreOption[] = [];
  let maxAppliedSubstitutions = 0;

  for (const [merchantId, storeListings] of listingsByMerchant.entries()) {
    const sample = storeListings[0];
    const coveredLines: CoveredLineEvaluation[] = [];
    const missingLines: MissingLineEvaluation[] = [];
    const coveredListingIds: string[] = [];
    let appliedSubsInStore = 0;
    let hasPriceAnomalyLine = false;

    for (const line of input.items) {
      const safeQty = Math.max(1, Math.round(line.quantity));

      // A. Verificar si el usuario autorizó explícitamente una sustitución aplicable en este comercio
      const approved = approvedByLineId.get(line.lineId);
      let chosen: {
        readonly row: LoadedListingRow;
        readonly matchKind: LineMatchKind;
      } | null = null;

      if (approved) {
        const approvedRow = storeListings.find(
          (r) =>
            r.listingId === approved.listingId &&
            r.availabilityStatus !== "no_disponible"
        );
        if (approvedRow) {
          chosen = { row: approvedRow, matchKind: approved.matchKind };
          appliedSubsInStore += 1;
        }
      }

      // B. Si no se aplicó sustitución autorizada, buscar coincidencia exacta en este comercio
      if (!chosen) {
        const exactMatches = storeListings.filter((r) =>
          isExactListingMatchForLine(line, r)
        );
        const eligibleExact = exactMatches.filter(
          (r) => r.availabilityStatus !== "no_disponible"
        );

        if (eligibleExact.length > 0) {
          eligibleExact.sort((a, b) => {
            // Priorizar publicaciones activas normales por encima de posibles discontinuados `(z)`
            // y publicaciones con banderas de precio atípico (`cross_merchant_price_outlier` / `precio_atipico_bajo`).
            if (a.hasPossibleDiscontinuedFlag !== b.hasPossibleDiscontinuedFlag) {
              return a.hasPossibleDiscontinuedFlag ? 1 : -1;
            }
            if (a.hasPriceAnomalyFlag !== b.hasPriceAnomalyFlag) {
              return a.hasPriceAnomalyFlag ? 1 : -1;
            }
            const pA = selectVolumeTierForQuantity(
              a.unitPrice,
              safeQty,
              a.volumeTiers
            ).lineSubtotal;
            const pB = selectVolumeTierForQuantity(
              b.unitPrice,
              safeQty,
              b.volumeTiers
            ).lineSubtotal;
            if (pA !== pB) return pA - pB;
            // En empate de precio, preferir `'disponible'` explícito sobre `'desconocido'`
            if (a.availabilityStatus !== b.availabilityStatus) {
              return a.availabilityStatus === "disponible" ? -1 : 1;
            }
            return a.listingId.localeCompare(b.listingId);
          });
          chosen = { row: eligibleExact[0], matchKind: "exacto" };
        } else if (exactMatches.length > 0) {
          missingLines.push({
            lineId: line.lineId,
            requestedQuery: line.query,
            quantity: safeQty,
            reason: "no_disponible",
            detail: `Publicación encontrada en ${sample.merchantName} marcada como 'no_disponible'.`,
          });
          continue;
        } else {
          missingLines.push({
            lineId: line.lineId,
            requestedQuery: line.query,
            quantity: safeQty,
            reason: "sin_publicacion",
            detail: `Sin publicación coincidente en ${sample.merchantName} bajo los filtros activos.`,
          });
          continue;
        }
      }

      const { row, matchKind } = chosen;
      const priced = selectVolumeTierForQuantity(
        row.unitPrice,
        safeQty,
        row.volumeTiers
      );
      const comparableUnitPrice = computeComparableUnitPrice({
        price: priced.appliedUnitPrice,
        presentationUnit: row.product?.presentationUnit,
        quantity: row.product?.quantity,
        rawTitle: row.rawTitle,
        qualityFlags: row.qualityFlags,
      });

      if (row.hasPriceAnomalyFlag) {
        hasPriceAnomalyLine = true;
      }
      coveredListingIds.push(row.listingId);
      const packInfo = extractWholesalePackInfo({
        rawData: row.rawData,
        unitPrice: row.unitPrice,
        volumeTiers: row.volumeTiers.map((t) => ({
          minQuantity: t.minQuantity,
          unitPrice: t.unitPrice,
        })),
      });

      coveredLines.push({
        lineId: line.lineId,
        requestedQuery: line.query,
        quantity: safeQty,
        matchKind,
        listingId: row.listingId,
        productId: row.productId,
        matchedTitle: row.rawTitle,
        brand: row.brand,
        regularUnitPrice: priced.regularUnitPrice,
        appliedUnitPrice: priced.appliedUnitPrice,
        lineSubtotal: priced.lineSubtotal,
        packQuantity: packInfo?.packQuantity ?? null,
        packTotalPrice: packInfo?.packTotalPrice ?? null,
        currency: row.currency,
        comparableUnitPrice,
        appliedVolumeTier: priced.appliedVolumeTier,
        availabilityStatus: row.availabilityStatus,
        sourceName: row.sourceName,
        productUrl: extractProductUrl(row.sourceUrl),
        cartAddUrl:
          row.availabilityStatus === "disponible"
            ? buildVerifiedCartAddUrl({
                merchantUrl: extractStoreOriginUrl(row.merchantWebsiteUrl),
                sourceUrl: row.sourceUrl,
                externalId: row.externalId,
                wcId: row.wcId,
                quantity: safeQty,
              })
            : null,
        observedAt: row.observedAt,
        origen: row.origen,
        verificacion: row.verificacion,
      });
    }

    if (appliedSubsInStore > maxAppliedSubstitutions) {
      maxAppliedSubstitutions = appliedSubsInStore;
    }

    const totalLinesCount = input.items.length;
    const coveredLinesCount = coveredLines.length;
    const lineCoveragePct = calculateLineCoveragePct(
      coveredLinesCount,
      totalLinesCount
    );

    // Métrica complementaria opcional por valor económico referencial
    let totalRefEconomic = 0;
    let coveredRefEconomic = 0;
    const coveredLineIdSet = new Set(coveredLines.map((c) => c.lineId));
    for (const line of input.items) {
      const refUnit = referenceUnitPriceByLineId.get(line.lineId);
      if (refUnit !== undefined) {
        const refVal = refUnit * Math.max(1, line.quantity);
        totalRefEconomic += refVal;
        if (coveredLineIdSet.has(line.lineId)) {
          coveredRefEconomic += refVal;
        }
      }
    }
    const economicCoveragePct =
      totalRefEconomic > 0
        ? roundMoney((coveredRefEconomic / totalRefEconomic) * 100)
        : null;

    const productsSubtotal = roundMoney(
      coveredLines.reduce((sum, l) => sum + l.lineSubtotal, 0)
    );
    const knownExtraFees = 0;

    // Reunir opciones de envío/retiro del comercio y de sus publicaciones cubiertas
    const storeShippingPool: RawShippingOptionForPricing[] = [
      ...(shippingByMerchantWide.get(merchantId) ?? []),
      ...coveredListingIds.flatMap((id) => shippingByListingId.get(id) ?? []),
    ];
    const shipping = evaluateStoreShipping(
      deliveryMode,
      productsSubtotal,
      storeShippingPool
    );

    const knownTotalCost = roundMoney(
      productsSubtotal + (shipping.shippingCostKnown ?? 0) + knownExtraFees
    );
    const confirmedTotalCost = shipping.hasUnknownShippingCost
      ? null
      : knownTotalCost;

    const hasUnknownAvailability = coveredLines.some(
      (l) => l.availabilityStatus === "desconocido"
    );

    const budgetEval = evaluateBudgetForStore(
      budget,
      knownTotalCost,
      productsSubtotal
    );

    const hasPossibleDiscontinuedLine = coveredLines.some((l) =>
      /\(z\)\s*$/i.test(l.matchedTitle.trim())
    );

    const warningParts: string[] = [];
    if (shipping.hasUnknownShippingCost) {
      warningParts.push(
        "Subtotal sin envío confirmado ('No informado'): no se suma como $0 y el costo final puede ser mayor."
      );
    } else if (shipping.isEstimated) {
      warningParts.push(
        `Incluye costo de envío estimado (método: ${shipping.estimationMethod}).`
      );
    }
    if (hasPossibleDiscontinuedLine) {
      warningParts.push(
        "Incluye artículos con sufijo (z) que podrían estar discontinuados; confirmá disponibilidad y precio vigente en el comercio."
      );
    }
    if (hasPriceAnomalyLine) {
      warningParts.push(
        "Incluye algún precio atípico marcado para confirmar en el comercio antes de comprar."
      );
    }
    const storeComparisonWarning =
      warningParts.length > 0 ? warningParts.join(" ") : null;

    const merchantUrl =
      extractStoreOriginUrl(sample.merchantWebsiteUrl) ??
      storeListings
        .map((sl) => extractStoreOriginUrl(sl.sourceUrl))
        .find((u): u is string => u !== null) ??
      null;
    const hasOnlineCatalog = storeListings.some(
      (sl) => extractProductUrl(sl.sourceUrl) !== null
    );

    evaluatedStores.push({
      merchantId,
      merchantName: sample.merchantName,
      merchantUrl,
      hasOnlineCatalog,
      effectiveEstablishmentType:
        sample.manualEstablishmentType ?? sample.establishmentType ?? null,
      classificationStatus: sample.classificationStatus,
      branch:
        sample.branchId || sample.distanceMeters !== null
          ? {
              id: sample.branchId ?? "",
              name: sample.branchName,
              addressLine: sample.branchAddressLine,
              locality: sample.branchLocality,
              province: sample.branchProvince,
              distanceMeters: sample.distanceMeters,
            }
          : null,
      coveredLinesCount,
      totalLinesCount,
      lineCoveragePct,
      economicCoveragePct,
      meetsMinCoverage: lineCoveragePct >= minCoveragePct,
      productsSubtotal,
      knownExtraFees,
      shipping,
      confirmedTotalCost,
      knownTotalCost,
      hasUnknownShippingCost: shipping.hasUnknownShippingCost,
      hasUnknownAvailability,
      comparisonWarning: storeComparisonWarning,
      budgetCompliant: budgetEval.budgetCompliant,
      budgetDifferenceArs: budgetEval.budgetDifferenceArs,
      coveredLines,
      missingLines,
    });
  }

  // 5. Seleccionar ganadores (`bestCostOption` y `highestCoverageOption`) y diagnósticos bloqueantes
  const selection = selectOptimizationWinners({
    evaluatedStores,
    minCoveragePct,
    budget,
    hasActiveFilters,
  });

  // Ordenar lista completa de comercios evaluados para presentación clara
  const sortedStores = [...evaluatedStores].sort((a, b) => {
    if (b.lineCoveragePct !== a.lineCoveragePct) {
      return b.lineCoveragePct - a.lineCoveragePct;
    }
    if (a.hasUnknownShippingCost !== b.hasUnknownShippingCost) {
      return a.hasUnknownShippingCost ? 1 : -1;
    }
    return a.knownTotalCost - b.knownTotalCost;
  });

  // 6. Generar candidatos de sustitución (SOLO para líneas faltantes o solicitadas, sin aplicarlos)
  const lineIdsNeedingSubstitutions = new Set<string>(
    input.inspectSubstitutionsForLineIds ?? []
  );
  for (const store of sortedStores.slice(0, 5)) {
    for (const missing of store.missingLines) {
      lineIdsNeedingSubstitutions.add(missing.lineId);
    }
  }

  let substitutionCandidates: OptimizeResponse["substitutionCandidates"] = {
    equivalentes: [],
    alternativas: [],
  };

  if (lineIdsNeedingSubstitutions.size > 0) {
    const productIdsForRelations = [
      ...new Set(
        [...referenceProductByLineId.values()].map((p) => p.id)
      ),
    ];

    const relationRows: ProductRelationEdge[] =
      productIdsForRelations.length > 0
        ? (
            await executor
              .select()
              .from(productRelations)
              .where(
                or(
                  inArray(productRelations.productId, productIdsForRelations),
                  inArray(
                    productRelations.relatedProductId,
                    productIdsForRelations
                  )
                )
              )
          ).map((r) => ({
            productId: r.productId,
            relatedProductId: r.relatedProductId,
            relationType: r.relationType,
            notes: r.notes,
          }))
        : [];

    const storeListingsForSub: StoreListingForSubstitution[] =
      loadedListings.map((r) => ({
        listingId: r.listingId,
        merchantId: r.merchantId,
        merchantName: r.merchantName,
        productId: r.productId,
        rawTitle: r.rawTitle,
        brand: r.brand,
        unitPrice: r.unitPrice,
        currency: r.currency,
        availabilityStatus: r.availabilityStatus,
        sourceName: r.sourceName,
        observedAt: r.observedAt,
        origen: r.origen,
        verificacion: r.verificacion,
        product: r.product,
        volumeTiers: r.volumeTiers,
      }));

    const targetLines = input.items
      .filter((line) => lineIdsNeedingSubstitutions.has(line.lineId))
      .map((line) => {
        const origProd = referenceProductByLineId.get(line.lineId) ?? null;
        const refUnit = referenceUnitPriceByLineId.get(line.lineId) ?? null;
        const refComp =
          refUnit !== null
            ? computeComparableUnitPrice({
                price: refUnit,
                presentationUnit: origProd?.presentationUnit,
                quantity: origProd?.quantity,
                rawTitle: line.query,
              })
            : null;
        const excludedIds = new Set<string>();
        if (line.listingId) excludedIds.add(line.listingId);
        return {
          line,
          originalProduct: origProd,
          referenceUnitPrice: refUnit,
          referenceComparableUnitPrice: refComp,
          excludedListingIds: excludedIds,
        };
      });

    substitutionCandidates = buildSubstitutionCandidates({
      targetLines,
      storeListings: storeListingsForSub,
      productRelations: relationRows,
    });
  }

  // 6b. Enriquecer líneas `No encontrado` de los comercios destacados con hasta 3 alternativas cercanas EN STOCK
  // en esa misma tienda (nunca altera totales, cobertura ni ranking principal).
  const storesToEnrich = new Set<string>();
  if (selection.bestCostOption) storesToEnrich.add(selection.bestCostOption.merchantId);
  if (selection.highestCoverageOption) {
    storesToEnrich.add(selection.highestCoverageOption.merchantId);
  }
  for (const st of sortedStores.slice(0, 12)) {
    if (st.missingLines.length > 0) storesToEnrich.add(st.merchantId);
  }

  let finalBest = selection.bestCostOption;
  let finalHighest = selection.highestCoverageOption;

  if (storesToEnrich.size > 0) {
    const missingProductIds = [
      ...new Set(
        input.items
          .map((l) => l.productId ?? referenceProductByLineId.get(l.lineId)?.id ?? null)
          .filter((id): id is string => Boolean(id))
      ),
    ];

    const prodSectorById = new Map<
      string,
      {
        readonly sectorSlug: string | null;
        readonly subcategorySlug: string | null;
        readonly brand: string | null;
        readonly presentationUnit: string | null;
        readonly quantity: string | null;
      }
    >();

    const medianPriceByProductId = new Map<string, number>();
    if (missingProductIds.length > 0) {
      const pRows = await executor
        .select({
          id: products.id,
          sectorSlug: products.sectorSlug,
          subcategorySlug: products.subcategorySlug,
          brand: products.brand,
          presentationUnit: products.presentationUnit,
          quantity: products.quantity,
        })
        .from(products)
        .where(inArray(products.id, missingProductIds));
      for (const p of pRows) {
        prodSectorById.set(p.id, {
          sectorSlug: p.sectorSlug,
          subcategorySlug: p.subcategorySlug,
          brand: p.brand,
          presentationUnit: p.presentationUnit,
          quantity: p.quantity,
        });
      }

      if (executor.execute) {
        const medRes = await executor.execute(sql`
          SELECT
            l.product_id::text AS pid,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY l.unit_price::numeric)::double precision AS med_price
          FROM listings l
          INNER JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
          WHERE l.product_id = ANY(ARRAY[${sql.join(missingProductIds.map((id) => sql`${id}::uuid`), sql`, `)}])
            AND l.origen = ${appliedOrigin}
            AND l.is_active = true
            AND l.availability_status = 'disponible'
            AND l.mapping_status <> 'ignorado'
            AND l.unit_price > 0
          GROUP BY l.product_id
        `);
        for (const row of (medRes.rows ?? []) as Array<{ pid?: unknown; med_price?: unknown }>) {
          if (typeof row.pid === "string" && typeof row.med_price === "number" && row.med_price > 0) {
            medianPriceByProductId.set(row.pid, row.med_price);
          }
        }
      }
    }

    const missingLineRefProducts = new Map<
      string,
      {
        readonly sectorSlug: string | null;
        readonly subcategorySlug: string | null;
        readonly brand: string | null;
        readonly presentationUnit: string | null;
        readonly quantity: string | null;
        readonly productId: string | null;
        readonly referenceMedianPrice: number | null;
      }
    >();
    const neededSectors = new Set<string>();
    const neededSubcategories = new Set<string>();
    for (const line of input.items) {
      const pid = line.productId ?? referenceProductByLineId.get(line.lineId)?.id ?? null;
      const meta = pid ? prodSectorById.get(pid) : undefined;
      const fallbackClassified =
        meta?.sectorSlug && meta?.subcategorySlug
          ? { sector: meta.sectorSlug, subcategory: meta.subcategorySlug }
          : classifyProductSectorAndSubcategory({
              title: line.query,
              brand: meta?.brand ?? line.preferredBrand ?? null,
            });
      const resolvedSector = meta?.sectorSlug ?? fallbackClassified.sector ?? null;
      const resolvedSub = meta?.subcategorySlug ?? fallbackClassified.subcategory ?? null;
      missingLineRefProducts.set(line.lineId, {
        sectorSlug: resolvedSector,
        subcategorySlug: resolvedSub,
        brand: meta?.brand ?? line.preferredBrand ?? null,
        presentationUnit: meta?.presentationUnit ?? null,
        quantity: meta?.quantity ?? null,
        productId: pid,
        referenceMedianPrice: pid ? (medianPriceByProductId.get(pid) ?? null) : null,
      });
      if (resolvedSector) neededSectors.add(resolvedSector);
      if (resolvedSub) neededSubcategories.add(resolvedSub);
    }

    const enrichMerchantIds = [...storesToEnrich];
    const nearbyConds: SQL[] = [
      eq(listings.origen, appliedOrigin),
      eq(listings.isActive, true),
      eq(listings.availabilityStatus, "disponible"),
      sql`${listings.mappingStatus} <> 'ignorado'`,
      sql`${products.id} IS NOT NULL`,
      sql`${products.catalogStatus} <> 'ignorado'`,
      inArray(listings.merchantId, enrichMerchantIds),
      sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`,
      sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
        DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
        sql`, `
      )}]::text[])`,
    ];
    if (neededSubcategories.size > 0) {
      nearbyConds.push(inArray(products.subcategorySlug, [...neededSubcategories]));
    } else if (neededSectors.size > 0) {
      nearbyConds.push(inArray(products.sectorSlug, [...neededSectors]));
    }

    const rawNearbyRows = await executor
      .select({
        listingId: listings.id,
        merchantId: listings.merchantId,
        merchantWebsiteUrl: merchants.websiteUrl,
        productId: listings.productId,
        rawTitle: listings.rawTitle,
        brand: sql<string | null>`COALESCE(${products.brand}, ${listings.rawData}->>'brand')`,
        sectorSlug: products.sectorSlug,
        subcategorySlug: products.subcategorySlug,
        presentationUnit: products.presentationUnit,
        quantity: products.quantity,
        unitPrice: listings.unitPrice,
        currency: listings.currency,
        availabilityStatus: listings.availabilityStatus,
        sourceUrl: listings.sourceUrl,
        externalId: listings.externalId,
        rawData: listings.rawData,
      })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(and(...nearbyConds))
      .limit(5000);

    const poolByMerchant = new Map<string, NearbyCandidatePoolItem[]>();
    for (const r of rawNearbyRows) {
      const mUrl = extractStoreOriginUrl(r.merchantWebsiteUrl);
      const rawFlags = Array.isArray(r.rawData?.qualityFlags)
        ? (r.rawData!.qualityFlags as unknown[]).filter((f): f is string => typeof f === "string")
        : [];
      const item: NearbyCandidatePoolItem = {
        listingId: r.listingId,
        merchantId: r.merchantId,
        productId: r.productId,
        rawTitle: r.rawTitle,
        brand: r.brand,
        sectorSlug: r.sectorSlug,
        subcategorySlug: r.subcategorySlug,
        presentationUnit: r.presentationUnit,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        currency: r.currency,
        availabilityStatus: r.availabilityStatus,
        productUrl: extractProductUrl(r.sourceUrl),
        cartAddUrl: buildVerifiedCartAddUrl({
          merchantUrl: mUrl,
          sourceUrl: r.sourceUrl,
          externalId: r.externalId,
          wcId:
            typeof r.rawData?.wcId === "string" || typeof r.rawData?.wcId === "number"
              ? r.rawData.wcId
              : null,
          quantity: 1,
        }),
        qualityFlags: rawFlags,
      };
      const arr = poolByMerchant.get(r.merchantId) ?? [];
      arr.push(item);
      poolByMerchant.set(r.merchantId, arr);
    }

    const enrichStoreOption = async (
      opt: EvaluatedStoreOption
    ): Promise<EvaluatedStoreOption> => {
      if (!storesToEnrich.has(opt.merchantId) || opt.missingLines.length === 0) {
        return opt;
      }
      const pool = poolByMerchant.get(opt.merchantId) ?? [];
      const batchInputs: HybridBatchLineInput[] = opt.missingLines.map((m) => {
        const ref = missingLineRefProducts.get(m.lineId);
        const target = {
          query: m.requestedQuery,
          brand: ref?.brand ?? null,
          sectorSlug: ref?.sectorSlug ?? null,
          subcategorySlug: ref?.subcategorySlug ?? null,
          presentationUnit: ref?.presentationUnit ?? null,
          quantity: ref?.quantity ?? null,
          productId: ref?.productId ?? null,
          referenceMedianPrice: ref?.referenceMedianPrice ?? null,
        };
        const shortlisted = prefilterNearbyAlternativesStage1({
          target,
          storeCandidates: pool,
          topLimit: 10,
        });
        return { lineId: m.lineId, target, shortlisted };
      });

      const judged = await resolveHybridNearbyAlternatives(batchInputs, {
        dbExecutor: executor.execute
          ? { execute: executor.execute.bind(executor) }
          : undefined,
        maxResults: 3,
      });

      const enrichedMissing = opt.missingLines.map((m) => ({
        ...m,
        nearbyAlternatives: judged.suggestionsByLineId.get(m.lineId) ?? [],
      }));
      return { ...opt, missingLines: enrichedMissing };
    };

    const enrichedById = new Map<string, EvaluatedStoreOption>();
    const enrichedStores = await Promise.all(
      sortedStores.map((st) => enrichStoreOption(st))
    );
    for (let idx = 0; idx < enrichedStores.length; idx += 1) {
      const updated = enrichedStores[idx];
      sortedStores[idx] = updated;
      enrichedById.set(updated.merchantId, updated);
    }

    if (finalBest) {
      finalBest = enrichedById.get(finalBest.merchantId) ?? finalBest;
    }
    if (finalHighest) {
      finalHighest = enrichedById.get(finalHighest.merchantId) ?? finalHighest;
    }
  }

  return {
    appliedOrigin,
    config: {
      minCoveragePct,
      maxStores: 1,
      coverageMetric: "requested_product_lines",
      deliveryMode,
      budgetMode: budget.mode,
      budgetAmountArs: budget.amountArs,
    },
    bestCostOption: finalBest,
    highestCoverageOption: finalHighest,
    evaluatedStores: sortedStores,
    substitutionCandidates,
    appliedSubstitutionsCount: maxAppliedSubstitutions,
    comparisonWarning: selection.comparisonWarning,
    blockingDiagnostics: selection.blockingDiagnostics,
  };
}

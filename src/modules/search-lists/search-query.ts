import { and, asc, desc, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";

import {
  CATALOG_SECTORS,
  classifyProductSectorAndSubcategory,
  isValidSubcategoryForSector,
  resolveSectorSlugAlias,
  type CatalogSectorSlug,
} from "@/modules/catalog/sectors";
import type { Database } from "@/modules/db";
import {
  FTS_SPANISH_CONFIG,
  listings,
  merchantBranches,
  merchants,
  POSTGIS_SRID_WGS84,
  priceHistory,
  products,
  shippingOptions,
  sources,
  volumePriceTiers,
  type DataOrigin,
} from "@/modules/db";
import {
  validateGeoRadius,
  type ValidatedGeoRadius,
} from "@/modules/geo-shipping";

import {
  buildVerifiedCartAddUrl,
  extractProductUrl,
  extractStoreOriginUrl,
} from "./external-links";
import {
  ACCESSORY_TITLE_PREFIX_REGEX,
  buildExpandedSpanishTsQuery,
  extractPrimaryRankingTerm,
} from "./fts-query";
import {
  DEFAULT_EXCLUDED_QUALITY_FLAGS,
  groupSearchItemsByProduct,
} from "./group-products";
import {
  PENDING_CLASSIFICATION_FILTER_VALUE,
  SEARCH_SORT_OPTIONS,
  type CatalogSectorSummary,
  type CatalogSubcategorySummary,
  type EmptySearchDiagnostic,
  type FacetMerchantOption,
  type FacetsResponse,
  type FacetValueOption,
  type SearchGroupByOption,
  type SearchQueryInput,
  type SearchResponse,
  type SearchResultItem,
  type SearchResultShippingOption,
  type SearchResultVolumeTier,
  type SearchSortOption,
  type SectorsResponse,
  type SuggestionItem,
  type SuggestionsResponse,
} from "./types";
import {
  computeComparableUnitPrice,
  extractWholesalePackInfo,
} from "./unit-price";

export type SearchDbExecutor = Pick<Database, "select" | "selectDistinct">;

interface NormalizedSearchFilters {
  readonly q: string;
  readonly merchantIds: readonly string[];
  readonly excludeMerchantIds: readonly string[];
  readonly establishmentTypes: readonly string[];
  readonly brands: readonly string[];
  readonly excludeBrands: readonly string[];
  readonly onlyOnSale: boolean;
  readonly onlyComparable: boolean;
  readonly maxPrice: number | null;
  readonly geo: ValidatedGeoRadius | null;
  readonly sort: SearchSortOption;
  readonly groupBy: SearchGroupByOption;
  readonly includeDiscontinued: boolean;
  readonly includeOutOfStock: boolean;
  readonly onlyOnlineInStock: boolean;
  readonly onlyWholesaleBulk: boolean;
  readonly sector: CatalogSectorSlug | null;
  readonly sub: string | null;
  readonly sectorGroupKeys?: readonly string[] | null;
  readonly appliedOrigin: DataOrigin;
  readonly limit: number;
  readonly offset: number;
}

const VALID_SORT_SET = new Set<string>(SEARCH_SORT_OPTIONS);

function dedupeStrings(values?: readonly string[]): string[] {
  if (!values || values.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function normalizeSearchInput(input: SearchQueryInput): NormalizedSearchFilters {
  const q = (input.q ?? "").trim();
  const appliedOrigin: DataOrigin = input.origen === "prueba" ? "prueba" : "real";
  const sort: SearchSortOption =
    input.sort && VALID_SORT_SET.has(input.sort)
      ? input.sort
      : q.length > 0
        ? "relevancia"
        : "precio_asc";

  const geo = input.location
    ? validateGeoRadius({
        lat: input.location.lat,
        lng: input.location.lng,
        radiusKm: input.location.radiusKm,
      })
    : null;

  const maxPrice =
    typeof input.maxPrice === "number" &&
    Number.isFinite(input.maxPrice) &&
    input.maxPrice >= 0
      ? input.maxPrice
      : null;

  const limit = Math.max(1, Math.min(input.limit ?? 30, 100));
  const offset = Math.max(0, input.offset ?? 0);

  const groupBy: SearchGroupByOption =
    input.groupBy === "product" ? "product" : "offer";
  const includeDiscontinued = Boolean(input.includeDiscontinued);
  const includeOutOfStock = Boolean(input.includeOutOfStock);
  const onlyOnlineInStock = Boolean(input.onlyOnlineInStock);
  const onlyWholesaleBulk = !onlyOnlineInStock && Boolean(input.onlyWholesaleBulk);
  const sector: CatalogSectorSlug | null = resolveSectorSlugAlias(input.sector);
  const sub: string | null =
    sector && isValidSubcategoryForSector(sector, input.sub)
      ? input.sub!.trim().toLowerCase()
      : null;

  return {
    q,
    merchantIds: dedupeStrings(input.merchantIds),
    excludeMerchantIds: dedupeStrings(input.excludeMerchantIds),
    establishmentTypes: dedupeStrings(input.establishmentTypes),
    brands: dedupeStrings(input.brands),
    excludeBrands: dedupeStrings(input.excludeBrands),
    onlyOnSale: Boolean(input.onlyOnSale),
    onlyComparable: Boolean(input.onlyComparable),
    maxPrice,
    geo,
    sort,
    groupBy,
    includeDiscontinued,
    includeOutOfStock,
    onlyOnlineInStock,
    onlyWholesaleBulk,
    sector,
    sub,
    appliedOrigin,
    limit,
    offset,
  };
}

function buildWhereClause(
  filters: NormalizedSearchFilters,
  omitFilter?: EmptySearchDiagnostic["filterKey"]
): SQL | undefined {
  const conditions: SQL[] = [
    eq(listings.origen, filters.appliedOrigin),
    eq(listings.isActive, true),
    eq(merchants.isActive, true),
    sql`${listings.mappingStatus} <> 'ignorado'`,
    sql`(${products.id} IS NULL OR ${products.catalogStatus} <> 'ignorado')`,
  ];

  // Solo compra online con stock confirmado y URL real de producto (no portada raíz ni null)
  if (filters.onlyOnlineInStock) {
    conditions.push(eq(listings.availabilityStatus, "disponible"));
    conditions.push(sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`);
  } else {
    if (!filters.includeOutOfStock) {
      // Excluir publicaciones agotadas (`no_disponible`) por defecto, conservando `disponible` y `desconocido` (SEPA).
      conditions.push(sql`${listings.availabilityStatus} <> 'no_disponible'`);
    }
    if (filters.onlyWholesaleBulk) {
      conditions.push(
        sql`(
          LOWER(COALESCE(${merchants.manualEstablishmentType}, ${merchants.establishmentType}, '')) = 'mayorista'
          OR EXISTS (
            SELECT 1 FROM ${volumePriceTiers} vpt WHERE vpt.listing_id = ${listings.id} AND vpt.min_quantity > 1
          )
        )`
      );
    }
  }

  // En vista agrupada por producto o modo 100% online, excluir por defecto publicaciones con
  // anomalías confirmadas (sin alterar ni borrar filas en DB).
  if ((filters.groupBy === "product" || filters.onlyOnlineInStock) && !filters.includeDiscontinued) {
    conditions.push(
      sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
        DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
        sql`, `
      )}]::text[])`
    );
  }

  // Filtro directo en SQL por sector/subcategoría canónica (evita full-scan de 88k filas e IN gigantes)
  if (filters.sector) {
    const matchingSectorSlugs =
      filters.sector === "salud-e-higiene"
        ? ["salud-e-higiene", "perfumeria-y-aseo", "bebes-y-panales"]
        : [filters.sector];
    conditions.push(inArray(products.sectorSlug, matchingSectorSlugs));
    if (filters.sub) {
      conditions.push(eq(products.subcategorySlug, filters.sub));
    }
  }

  // Búsqueda abierta con PostgreSQL Full Text Search en español (listings + products)
  // con expansión segura de abreviaturas frecuentes de catálogos mayoristas (ej. fideos <-> fid).
  if (omitFilter !== "q" && filters.q.length > 0) {
    const expandedTsQuery = buildExpandedSpanishTsQuery(filters.q);
    const tsQuerySql = expandedTsQuery
      ? sql`to_tsquery(${FTS_SPANISH_CONFIG}, ${expandedTsQuery})`
      : sql`websearch_to_tsquery(${FTS_SPANISH_CONFIG}, ${filters.q})`;
    conditions.push(
      sql`(
        ${listings.searchVector} @@ ${tsQuerySql}
        OR (${products.id} IS NOT NULL AND ${products.searchVector} @@ ${tsQuerySql})
      )`
    );
  }

  // Comercios incluidos
  if (omitFilter !== "merchantIds" && filters.merchantIds.length > 0) {
    conditions.push(inArray(listings.merchantId, [...filters.merchantIds]));
  }

  // Comercios excluidos
  if (omitFilter !== "excludeMerchantIds" && filters.excludeMerchantIds.length > 0) {
    conditions.push(notInArray(listings.merchantId, [...filters.excludeMerchantIds]));
  }

  // Tipo de establecimiento (incluye soporte explícito para `pendiente_clasificacion`)
  if (omitFilter !== "establishmentTypes" && filters.establishmentTypes.length > 0) {
    const includePending = filters.establishmentTypes.includes(
      PENDING_CLASSIFICATION_FILTER_VALUE
    );
    const concreteTypes = filters.establishmentTypes.filter(
      (t) => t !== PENDING_CLASSIFICATION_FILTER_VALUE
    );

    const typeBranches: SQL[] = [];
    if (includePending) {
      typeBranches.push(
        sql`(${merchants.classificationStatus} = 'pendiente_clasificacion' AND ${merchants.manualEstablishmentType} IS NULL)`
      );
    }
    if (concreteTypes.length > 0) {
      const normalizedConcrete = concreteTypes.map((t) => t.toLowerCase());
      typeBranches.push(
        sql`LOWER(COALESCE(${merchants.manualEstablishmentType}, ${merchants.establishmentType}, '')) IN (${sql.join(
          normalizedConcrete.map((val) => sql`${val}`),
          sql`, `
        )})`
      );
    }
    if (typeBranches.length === 1) {
      conditions.push(typeBranches[0]);
    } else if (typeBranches.length > 1) {
      conditions.push(or(...typeBranches)!);
    }
  }

  // Marcas preferidas / incluidas
  if (omitFilter !== "brands" && filters.brands.length > 0) {
    const lowered = filters.brands.map((b) => b.toLowerCase());
    conditions.push(
      sql`LOWER(COALESCE(${products.brand}, ${listings.rawData}->>'brand', '')) IN (${sql.join(
        lowered.map((val) => sql`${val}`),
        sql`, `
      )})`
    );
  }

  // Marcas excluidas
  if (omitFilter !== "excludeBrands" && filters.excludeBrands.length > 0) {
    const lowered = filters.excludeBrands.map((b) => b.toLowerCase());
    conditions.push(
      sql`LOWER(COALESCE(${products.brand}, ${listings.rawData}->>'brand', '')) NOT IN (${sql.join(
        lowered.map((val) => sql`${val}`),
        sql`, `
      )})`
    );
  }

  // En oferta: baja real de precio registrada en los últimos 30 días
  if (omitFilter !== "onlyOnSale" && filters.onlyOnSale) {
    conditions.push(
      sql`${listings.id} IN (
        SELECT DISTINCT ph.listing_id
        FROM ${priceHistory} ph
        INNER JOIN ${listings} lx ON lx.id = ph.listing_id
        WHERE ph.price > lx.unit_price
          AND ph.recorded_at >= NOW() - INTERVAL '30 days'
      )`
    );
  }

  // Comparables (2+ tiendas) en modo oferta individual (en modo producto se aplica vía HAVING)
  if (
    omitFilter !== "onlyComparable" &&
    filters.onlyComparable &&
    filters.groupBy === "offer"
  ) {
    conditions.push(sql`${listings.productId} IS NOT NULL`);
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${listings} l2
        INNER JOIN ${merchants} m2 ON m2.id = l2.merchant_id
        WHERE l2.product_id = ${listings.productId}
          AND l2.merchant_id <> ${listings.merchantId}
          AND l2.origen = ${filters.appliedOrigin}
          AND l2.is_active = true
          AND m2.is_active = true
          AND l2.mapping_status <> 'ignorado'
          ${
            filters.onlyOnlineInStock
              ? sql`AND l2.availability_status = 'disponible' AND l2.source_url ~ '^https?://[^/]+/.+'`
              : filters.includeOutOfStock
                ? sql``
                : sql`AND l2.availability_status <> 'no_disponible'`
          }
      )`
    );
  }

  // Presupuesto máximo por publicación (opcional)
  if (omitFilter !== "maxPrice" && filters.maxPrice !== null) {
    conditions.push(sql`${listings.unitPrice} <= ${filters.maxPrice.toFixed(2)}`);
  }

  // Radio PostGIS 5-50 km SOLO sobre sucursales presenciales (nunca infiere envío)
  if (omitFilter !== "location" && filters.geo !== null) {
    const { lng, lat, radiusMeters } = filters.geo;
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
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), ${POSTGIS_SRID_WGS84})::geography,
            ${radiusMeters}
          )
      )`
    );
  }

  return and(...conditions);
}

async function countMatching(
  executor: SearchDbExecutor,
  filters: NormalizedSearchFilters,
  omitFilter?: EmptySearchDiagnostic["filterKey"]
): Promise<number> {
  if (
    filters.groupBy === "product" &&
    filters.onlyComparable &&
    omitFilter !== "onlyComparable"
  ) {
    const groupKeyExpr = sql<string>`COALESCE(${listings.productId}::text, ${listings.id}::text)`;
    const groupedSubquery = executor
      .select({ groupKey: groupKeyExpr })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(buildWhereClause(filters, omitFilter))
      .groupBy(groupKeyExpr)
      .having(sql`COUNT(DISTINCT ${listings.merchantId}) >= 2`)
      .as("comparable_groups");

    const [row] = await executor
      .select({ count: sql<string>`COUNT(*)::text` })
      .from(groupedSubquery);

    return Number.parseInt(row?.count ?? "0", 10);
  }

  const countExpr =
    filters.groupBy === "product"
      ? sql<string>`COUNT(DISTINCT COALESCE(${listings.productId}::text, ${listings.id}::text))::text`
      : sql<string>`COUNT(*)::text`;

  const [row] = await executor
    .select({ count: countExpr })
    .from(listings)
    .innerJoin(merchants, eq(listings.merchantId, merchants.id))
    .leftJoin(products, eq(listings.productId, products.id))
    .where(buildWhereClause(filters, omitFilter));

  return Number.parseInt(row?.count ?? "0", 10);
}

async function diagnoseEmptyResults(
  executor: SearchDbExecutor,
  filters: NormalizedSearchFilters
): Promise<EmptySearchDiagnostic[]> {
  const activeChecks: Array<{
    readonly filterKey: EmptySearchDiagnostic["filterKey"];
    readonly label: string;
    readonly reason: string;
  }> = [];

  if (filters.merchantIds.length > 0) {
    activeChecks.push({
      filterKey: "merchantIds",
      label: "Comercios incluidos",
      reason: "La selección de comercios incluidos restringe los resultados.",
    });
  }
  if (filters.excludeMerchantIds.length > 0) {
    activeChecks.push({
      filterKey: "excludeMerchantIds",
      label: "Comercios excluidos",
      reason: "Al menos un comercio con ofertas fue excluido manualmente.",
    });
  }
  if (filters.establishmentTypes.length > 0) {
    activeChecks.push({
      filterKey: "establishmentTypes",
      label: "Tipo de establecimiento",
      reason: "El filtro de tipo de establecimiento excluyó las publicaciones coincidentes.",
    });
  }
  if (filters.brands.length > 0) {
    activeChecks.push({
      filterKey: "brands",
      label: "Marcas preferidas",
      reason: "No hay publicaciones con las marcas seleccionadas bajo los demás filtros.",
    });
  }
  if (filters.excludeBrands.length > 0) {
    activeChecks.push({
      filterKey: "excludeBrands",
      label: "Marcas excluidas",
      reason: "Las marcas excluidas dejaron sin ofertas el resultado.",
    });
  }
  if (filters.onlyOnSale) {
    activeChecks.push({
      filterKey: "onlyOnSale",
      label: "Bajaron de precio",
      reason: "Ninguna publicación coincidente registró baja de precio en los últimos 30 días.",
    });
  }
  if (filters.onlyComparable) {
    activeChecks.push({
      filterKey: "onlyComparable",
      label: "Comparables (2+ tiendas)",
      reason: "Ningún producto coincidente está disponible en 2 o más comercios a la vez.",
    });
  }
  if (filters.maxPrice !== null) {
    activeChecks.push({
      filterKey: "maxPrice",
      label: `Presupuesto máximo ($ ${filters.maxPrice.toLocaleString("es-AR")})`,
      reason: "El tope de precio configurado es menor que el precio de las ofertas coincidentes.",
    });
  }
  if (filters.geo !== null) {
    activeChecks.push({
      filterKey: "location",
      label: `Radio presencial (${filters.geo.radiusKm} km)`,
      reason: `No hay sucursales físicas con ofertas coincidentes dentro de ${filters.geo.radiusKm} km.`,
    });
  }

  const diagnostics: EmptySearchDiagnostic[] = [];

  for (const check of activeChecks) {
    const countWithout = await countMatching(executor, filters, check.filterKey);
    if (countWithout > 0) {
      diagnostics.push({
        filterKey: check.filterKey,
        label: check.label,
        matchingWithoutThisFilter: countWithout,
        reason: check.reason,
      });
    }
  }

  // Si hay texto de búsqueda y quitar cada filtro por separado igual da 0, verificar texto vs combinación de filtros
  if (diagnostics.length === 0) {
    if (filters.q.length > 0) {
      const onlyTextFilters: NormalizedSearchFilters = {
        ...filters,
        merchantIds: [],
        excludeMerchantIds: [],
        establishmentTypes: [],
        brands: [],
        excludeBrands: [],
        onlyOnSale: false,
        onlyComparable: false,
        maxPrice: null,
        geo: null,
      };
      const textOnlyCount = await countMatching(executor, onlyTextFilters);
      if (textOnlyCount === 0) {
        diagnostics.push({
          filterKey: "q",
          label: `Búsqueda "${filters.q}"`,
          matchingWithoutThisFilter: await countMatching(executor, filters, "q"),
          reason: `No se encontraron publicaciones activas (origen='${filters.appliedOrigin}') que coincidan con "${filters.q}".`,
        });
      } else {
        // Más de un filtro activo en simultáneo bloqueó el resultado: listarlos todos
        for (const check of activeChecks) {
          diagnostics.push({
            filterKey: check.filterKey,
            label: check.label,
            matchingWithoutThisFilter: 0,
            reason: `Combinación acumulativa de filtros activos (${check.label}).`,
          });
        }
      }
    } else if (activeChecks.length > 0) {
      for (const check of activeChecks) {
        diagnostics.push({
          filterKey: check.filterKey,
          label: check.label,
          matchingWithoutThisFilter: 0,
          reason: `Combinación acumulativa de filtros activos (${check.label}).`,
        });
      }
    }
  }

  return diagnostics;
}

/**
 * Búsqueda abierta principal (`GET /api/search`).
 * - Usa PostgreSQL Full Text Search en español (`search_vector` + índice `GIN`).
 * - Filtra `origen = 'real'` por defecto.
 * - Incluye comercios `clasificado` y `pendiente_clasificacion`.
 * - Aplica filtros acumulativos AND sin relajarlos nunca en silencio.
 */
export async function searchListings(
  executor: SearchDbExecutor,
  input: SearchQueryInput
): Promise<SearchResponse> {
  const filters = normalizeSearchInput(input);
  const whereClause = buildWhereClause(filters);

  const expandedForRank =
    filters.q.length > 0 ? buildExpandedSpanishTsQuery(filters.q) : null;
  const rankTsQuerySql = expandedForRank
    ? sql`to_tsquery(${FTS_SPANISH_CONFIG}, ${expandedForRank})`
    : sql`websearch_to_tsquery(${FTS_SPANISH_CONFIG}, ${filters.q})`;
  const rankingTerm =
    filters.q.length > 0
      ? extractPrimaryRankingTerm(filters.q)
      : { primaryTerm: null, penalizeAccessories: false };

  const rankExpr =
    filters.q.length > 0
      ? sql<number>`(
          GREATEST(
            ts_rank_cd(${listings.searchVector}, ${rankTsQuerySql}),
            COALESCE(ts_rank_cd(${products.searchVector}, ${rankTsQuerySql}), 0)
          )
          + CASE
              WHEN ${rankingTerm.primaryTerm !== null}
                AND translate(lower(btrim(${listings.rawTitle})), 'áéíóúüñ', 'aeiouun') LIKE ${(rankingTerm.primaryTerm ?? "") + "%"}
              THEN 0.5
              ELSE 0
            END
          - CASE
              WHEN ${rankingTerm.penalizeAccessories}
                AND translate(lower(btrim(${listings.rawTitle})), 'áéíóúüñ', 'aeiouun') ~ ${ACCESSORY_TITLE_PREFIX_REGEX}
              THEN 0.35
              ELSE 0
            END
        )`
      : sql<number>`0`;

  const distanceExpr = filters.geo
    ? sql<number | null>`(
        SELECT MIN(
          ST_Distance(
            mb.location::geography,
            ST_SetSRID(ST_MakePoint(${filters.geo.lng}, ${filters.geo.lat}), ${POSTGIS_SRID_WGS84})::geography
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

  const discountPctExpr =
    filters.sort === "mayor_descuento"
      ? sql<number | null>`(
          SELECT CASE
            WHEN MAX(ph.price) > ${listings.unitPrice} AND MAX(ph.price) > 0
            THEN ((MAX(ph.price) - ${listings.unitPrice}) / MAX(ph.price))
            ELSE NULL
          END
          FROM ${priceHistory} ph
          WHERE ph.listing_id = ${listings.id}
            AND ph.recorded_at >= NOW() - INTERVAL '30 days'
        )`
      : sql<number | null>`NULL`;

  const offerMerchantCountExpr =
    filters.sort === "mas_tiendas" && filters.groupBy === "offer"
      ? sql<number>`CASE
          WHEN ${listings.productId} IS NULL THEN 1
          ELSE (
            SELECT COUNT(DISTINCT l2.merchant_id)
            FROM ${listings} l2
            WHERE l2.product_id = ${listings.productId}
              AND l2.origen = ${filters.appliedOrigin}
              AND l2.is_active = true
              AND l2.availability_status = 'disponible'
              AND l2.mapping_status <> 'ignorado'
          )
        END`
      : sql<number>`1`;

  const orderByClauses =
    filters.sort === "precio_asc"
      ? [asc(listings.unitPrice), desc(listings.observedAt)]
      : filters.sort === "reciente"
        ? [desc(listings.observedAt), asc(listings.unitPrice)]
        : filters.sort === "mayor_descuento"
          ? [sql`${discountPctExpr} DESC NULLS LAST`, asc(listings.unitPrice)]
          : filters.sort === "mas_tiendas"
            ? [sql`${offerMerchantCountExpr} DESC`, asc(listings.unitPrice)]
            : filters.sort === "relevancia" && filters.q.length > 0
              ? [desc(rankExpr), asc(listings.unitPrice)]
              : [asc(listings.unitPrice), desc(listings.observedAt)];

  // Para ordenamiento por precio unitario comparable traemos el conjunto acotado y ordenamos exactamente
  const fetchLimit =
    filters.sort === "precio_unitario_asc"
      ? Math.min(Math.max(filters.offset + filters.limit, 100), 300)
      : filters.limit;
  const fetchOffset = filters.sort === "precio_unitario_asc" ? 0 : filters.offset;

  let pagedGroupKeys: string[] | null = null;
  let rowsWhereClause = whereClause;
  let total: number;

  if (filters.groupBy === "product") {
    const groupKeyExpr = sql<string>`COALESCE(${listings.productId}::text, ${listings.id}::text)`;
    const groupOrderBy =
      filters.sort === "precio_asc"
        ? [sql`MIN(${listings.unitPrice}) ASC`, sql`MAX(${listings.observedAt}) DESC`]
        : filters.sort === "reciente"
          ? [sql`MAX(${listings.observedAt}) DESC`, sql`MIN(${listings.unitPrice}) ASC`]
          : filters.sort === "mayor_descuento"
            ? [sql`MAX(${discountPctExpr}) DESC NULLS LAST`, sql`MIN(${listings.unitPrice}) ASC`]
            : filters.sort === "mas_tiendas"
              ? [sql`COUNT(DISTINCT ${listings.merchantId}) DESC`, sql`MIN(${listings.unitPrice}) ASC`]
              : filters.sort === "relevancia" && filters.q.length > 0
                ? [sql`MAX(${rankExpr}) DESC`, sql`MIN(${listings.unitPrice}) ASC`]
                : // Portada sin búsqueda (`q` vacío, orden Relevancia): priorizar productos
                  // presentes en >= 2 comercios para mostrar comparativas útiles arriba.
                  [
                    sql`CASE WHEN COUNT(DISTINCT ${listings.merchantId}) >= 2 THEN 0 ELSE 1 END ASC`,
                    sql`COUNT(DISTINCT ${listings.merchantId}) DESC`,
                    sql`MAX(${listings.observedAt}) DESC`,
                    sql`MIN(${listings.unitPrice}) ASC`,
                  ];

    const groupedBaseQuery = executor
      .select({
        groupKey: groupKeyExpr,
        totalCount: sql<string>`COUNT(*) OVER()::text`,
      })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(whereClause)
      .groupBy(groupKeyExpr);

    const groupedQueryWithHaving = filters.onlyComparable
      ? groupedBaseQuery.having(sql`COUNT(DISTINCT ${listings.merchantId}) >= 2`)
      : groupedBaseQuery;

    const groupedRows = await groupedQueryWithHaving
      .orderBy(...groupOrderBy)
      .limit(fetchLimit)
      .offset(fetchOffset);

    total =
      groupedRows.length > 0
        ? Number.parseInt(groupedRows[0].totalCount ?? "0", 10)
        : fetchOffset === 0
          ? 0
          : await countMatching(executor, filters);

    if (total === 0) {
      const emptyDiagnostics = await diagnoseEmptyResults(executor, filters);
      return {
        groupBy: filters.groupBy,
        items: [],
        groups: [],
        total: 0,
        limit: filters.limit,
        offset: filters.offset,
        appliedOrigin: filters.appliedOrigin,
        sort: filters.sort,
        emptyDiagnostics,
      };
    }

    pagedGroupKeys = groupedRows.map((g) => g.groupKey);
    if (pagedGroupKeys.length === 0) {
      return {
        groupBy: "product",
        items: [],
        groups: [],
        total,
        limit: filters.limit,
        offset: filters.offset,
        appliedOrigin: filters.appliedOrigin,
        sort: filters.sort,
        emptyDiagnostics: [],
      };
    }

    // Usar columnas UUID indexadas directamente (evita seq-scan por COALESCE(...::text))
    rowsWhereClause = and(
      whereClause,
      or(
        inArray(listings.productId, pagedGroupKeys),
        inArray(listings.id, pagedGroupKeys)
      )
    );
  } else {
    total = await countMatching(executor, filters);
    if (total === 0) {
      const emptyDiagnostics = await diagnoseEmptyResults(executor, filters);
      return {
        groupBy: filters.groupBy,
        items: [],
        total: 0,
        limit: filters.limit,
        offset: filters.offset,
        appliedOrigin: filters.appliedOrigin,
        sort: filters.sort,
        emptyDiagnostics,
      };
    }
  }

  // Proyección mínima de `raw_data`: evita transferir JSONB completo manteniendo campos de carrito VTEX y UI
  const slimRawDataExpr = sql<Record<string, unknown>>`jsonb_build_object(
    'brand', ${listings.rawData}->'brand',
    'qualityFlags', ${listings.rawData}->'qualityFlags',
    'wcId', ${listings.rawData}->'wcId',
    'imageUrl', ${listings.rawData}->'imageUrl',
    'itemId', ${listings.rawData}->'itemId',
    'skuId', ${listings.rawData}->'skuId',
    'seller', ${listings.rawData}->'seller',
    'sellerId', ${listings.rawData}->'sellerId',
    'sc', ${listings.rawData}->'sc',
    'unidadVenta', ${listings.rawData}->'unidadVenta',
    'precioBultoConIva', ${listings.rawData}->'precioBultoConIva'
  )`;

  const baseSelectQuery = executor
    .select({
      listingId: listings.id,
      externalId: listings.externalId,
      rawTitle: listings.rawTitle,
      rawDescription: listings.rawDescription,
      rawData: slimRawDataExpr,
      sourceUrl: listings.sourceUrl,
      unitPrice: listings.unitPrice,
      currency: listings.currency,
      origen: listings.origen,
      verificacion: listings.verificacion,
      availabilityStatus: listings.availabilityStatus,
      observedAt: listings.observedAt,
      fetchedAt: listings.fetchedAt,
      sourceId: sources.id,
      sourceName: sources.name,
      sourceType: sources.sourceType,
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
      productId: products.id,
      productName: products.name,
      productBrand: products.brand,
      productCategory: products.category,
      productPresentationUnit: products.presentationUnit,
      productQuantity: products.quantity,
      productImageUrl: products.imageUrl,
      distanceMeters: distanceExpr,
    })
    .from(listings)
    .innerJoin(merchants, eq(listings.merchantId, merchants.id))
    .innerJoin(sources, eq(listings.sourceId, sources.id))
    .leftJoin(products, eq(listings.productId, products.id))
    .leftJoin(merchantBranches, eq(listings.merchantBranchId, merchantBranches.id))
    .where(rowsWhereClause);

  const rows =
    filters.groupBy === "product"
      ? await baseSelectQuery.orderBy(asc(listings.unitPrice), desc(listings.observedAt))
      : await baseSelectQuery
          .orderBy(...orderByClauses)
          .limit(fetchLimit)
          .offset(fetchOffset);

  const listingIds = rows.map((r) => r.listingId);
  const merchantIdsInPage = [...new Set(rows.map((r) => r.merchantId))];

  // Cargar volume_price_tiers, shipping_options reales y máximo precio previo 30d en paralelo
  // con fallback gracioso en price_history para nunca tumbar /api/search con 500
  const [tierRows, shippingRows, prevPriceRows] = await Promise.all([
    listingIds.length > 0
      ? executor
          .select()
          .from(volumePriceTiers)
          .where(inArray(volumePriceTiers.listingId, listingIds))
          .orderBy(asc(volumePriceTiers.minQuantity))
      : Promise.resolve([]),
    listingIds.length > 0 && merchantIdsInPage.length > 0
      ? executor
          .select()
          .from(shippingOptions)
          .where(
            and(
              sql`${shippingOptions.costType} <> 'no_informado'`,
              or(
                inArray(shippingOptions.listingId, listingIds),
                and(
                  sql`${shippingOptions.listingId} IS NULL`,
                  inArray(shippingOptions.merchantId, merchantIdsInPage)
                )
              )
            )
          )
      : Promise.resolve([]),
    listingIds.length > 0
      ? executor
          .select({
            listingId: priceHistory.listingId,
            maxPrevPrice: sql<string>`MAX(${priceHistory.price})::text`,
          })
          .from(priceHistory)
          .where(
            and(
              inArray(priceHistory.listingId, listingIds),
              sql`${priceHistory.recordedAt} >= NOW() - INTERVAL '30 days'`
            )
          )
          .groupBy(priceHistory.listingId)
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const maxPrevPriceByListingId = new Map<string, string>();
  for (const row of prevPriceRows) {
    if (row.maxPrevPrice) {
      maxPrevPriceByListingId.set(row.listingId, row.maxPrevPrice);
    }
  }

  const tiersByListingId = new Map<string, typeof tierRows>();
  for (const tier of tierRows) {
    const arr = tiersByListingId.get(tier.listingId) ?? [];
    arr.push(tier);
    tiersByListingId.set(tier.listingId, arr);
  }

  const shippingByListingId = new Map<string, typeof shippingRows>();
  const shippingByMerchantWide = new Map<string, typeof shippingRows>();
  for (const opt of shippingRows) {
    if (opt.listingId) {
      const arr = shippingByListingId.get(opt.listingId) ?? [];
      arr.push(opt);
      shippingByListingId.set(opt.listingId, arr);
    } else {
      const arr = shippingByMerchantWide.get(opt.merchantId) ?? [];
      arr.push(opt);
      shippingByMerchantWide.set(opt.merchantId, arr);
    }
  }

  let items: SearchResultItem[] = rows.map((row) => {
    const rawBrand =
      typeof row.rawData?.brand === "string" && row.rawData.brand.trim().length > 0
        ? row.rawData.brand.trim()
        : null;
    const brand = row.productBrand ?? rawBrand;

    const qualityFlags = Array.isArray(row.rawData?.qualityFlags)
      ? row.rawData.qualityFlags.filter((f): f is string => typeof f === "string")
      : undefined;

    const comparableUnitPrice = computeComparableUnitPrice({
      price: row.unitPrice,
      presentationUnit: row.productPresentationUnit,
      quantity: row.productQuantity,
      rawTitle: row.rawTitle,
      qualityFlags,
    });

    const rawTiers = tiersByListingId.get(row.listingId) ?? [];
    const mappedTiers: SearchResultVolumeTier[] = rawTiers.map((t) => ({
      id: t.id,
      minQuantity: t.minQuantity,
      maxQuantity: t.maxQuantity,
      unitPrice: t.unitPrice,
      comparableUnitPrice: computeComparableUnitPrice({
        price: t.unitPrice,
        presentationUnit: row.productPresentationUnit,
        quantity: row.productQuantity,
        rawTitle: row.rawTitle,
        qualityFlags,
      }),
    }));

    const combinedShipping = [
      ...(shippingByListingId.get(row.listingId) ?? []),
      ...(shippingByMerchantWide.get(row.merchantId) ?? []),
    ];
    const mappedShipping: SearchResultShippingOption[] = combinedShipping.map(
      (s) => ({
        id: s.id,
        modality: s.modality,
        costType: s.costType,
        cost: s.cost,
        currency: s.currency,
        estimationMethod: s.estimationMethod,
        minOrderAmount: s.minOrderAmount,
        notes: s.notes,
      })
    );

    const parsedDistance =
      row.distanceMeters !== null && row.distanceMeters !== undefined
        ? Number(row.distanceMeters)
        : null;

    const productUrl = extractProductUrl(row.sourceUrl);
    const merchantUrl =
      extractStoreOriginUrl(row.merchantWebsiteUrl) ??
      extractStoreOriginUrl(row.sourceUrl);
    const cartAddUrl =
      row.availabilityStatus === "disponible"
        ? buildVerifiedCartAddUrl({
            merchantUrl,
            sourceUrl: row.sourceUrl,
            externalId: row.externalId,
            rawData: row.rawData,
            wcId:
              typeof row.rawData?.wcId === "number" ||
              typeof row.rawData?.wcId === "string"
                ? row.rawData.wcId
                : null,
            quantity: 1,
          })
        : null;

    const packInfo = extractWholesalePackInfo({
      rawData: row.rawData,
      unitPrice: row.unitPrice,
      volumeTiers: rawTiers.map((t) => ({
        minQuantity: t.minQuantity,
        unitPrice: t.unitPrice,
      })),
    });

    const rawListingImageUrl =
      typeof row.rawData?.imageUrl === "string" && row.rawData.imageUrl.trim().length > 0
        ? row.rawData.imageUrl.trim()
        : null;

    const prevPriceRaw = maxPrevPriceByListingId.get(row.listingId) ?? null;
    const prevPriceNum = prevPriceRaw !== null ? Number(prevPriceRaw) : Number.NaN;
    const currPriceNum = Number(row.unitPrice);
    let previousPrice: string | null = null;
    let discountPct: number | null = null;
    if (
      Number.isFinite(prevPriceNum) &&
      Number.isFinite(currPriceNum) &&
      prevPriceNum > currPriceNum &&
      currPriceNum > 0
    ) {
      const pct = Math.round(((prevPriceNum - currPriceNum) / prevPriceNum) * 100);
      if (pct >= 3 && pct < 90) {
        previousPrice = prevPriceRaw;
        discountPct = pct;
      }
    }

    return {
      id: row.listingId,
      rawTitle: row.rawTitle,
      rawDescription: row.rawDescription,
      sourceUrl: row.sourceUrl,
      productUrl,
      merchantUrl,
      cartAddUrl,
      imageUrl: row.productImageUrl ?? rawListingImageUrl,
      unitPrice: row.unitPrice,
      previousPrice,
      discountPct,
      packQuantity: packInfo?.packQuantity ?? null,
      packTotalPrice: packInfo?.packTotalPrice ?? null,
      currency: row.currency,
      comparableUnitPrice,
      origen: row.origen,
      verificacion: row.verificacion,
      availabilityStatus: row.availabilityStatus,
      observedAt: row.observedAt.toISOString(),
      fetchedAt: row.fetchedAt.toISOString(),
      source: {
        id: row.sourceId,
        name: row.sourceName,
        sourceType: row.sourceType,
      },
      merchant: {
        id: row.merchantId,
        name: row.merchantName,
        effectiveEstablishmentType:
          row.manualEstablishmentType ?? row.establishmentType ?? null,
        establishmentType: row.establishmentType,
        manualEstablishmentType: row.manualEstablishmentType,
        classificationStatus: row.classificationStatus,
      },
      branch: row.branchId
        ? {
            id: row.branchId,
            name: row.branchName,
            addressLine: row.branchAddressLine,
            locality: row.branchLocality,
            province: row.branchProvince,
            distanceMeters:
              parsedDistance !== null && Number.isFinite(parsedDistance)
                ? Math.round(parsedDistance)
                : null,
          }
        : parsedDistance !== null && Number.isFinite(parsedDistance)
          ? {
              id: "",
              name: null,
              addressLine: null,
              locality: null,
              province: null,
              distanceMeters: Math.round(parsedDistance),
            }
          : null,
      product: row.productId
        ? {
            id: row.productId,
            name: row.productName ?? "",
            brand: row.productBrand,
            category: row.productCategory,
            presentationUnit: row.productPresentationUnit,
            quantity: row.productQuantity,
            imageUrl: row.productImageUrl ?? null,
          }
        : null,
      brand,
      ...(qualityFlags && qualityFlags.length > 0 ? { qualityFlags } : {}),
      volumeTiers: mappedTiers,
      shippingOptions: mappedShipping,
    };
  });

  if (filters.groupBy === "product") {
    let groups = groupSearchItemsByProduct(items, {
      includeDiscontinued: filters.includeDiscontinued,
      includeOutOfStock: filters.includeOutOfStock,
    });

    if (filters.sort === "precio_unitario_asc") {
      groups.sort((a, b) => {
        const pa = a.minUnitPrice?.price ?? Number.POSITIVE_INFINITY;
        const pb = b.minUnitPrice?.price ?? Number.POSITIVE_INFINITY;
        if (pa !== pb) return pa - pb;
        return Number(a.minPrice) - Number(b.minPrice);
      });
      groups = groups.slice(filters.offset, filters.offset + filters.limit);
    } else if (pagedGroupKeys) {
      const orderIndex = new Map(pagedGroupKeys.map((key, idx) => [key, idx]));
      groups.sort(
        (a, b) =>
          (orderIndex.get(a.groupId) ?? Number.MAX_SAFE_INTEGER) -
          (orderIndex.get(b.groupId) ?? Number.MAX_SAFE_INTEGER)
      );
    }

    return {
      groupBy: "product",
      groups,
      items: groups.map((g) => g.offers[0]),
      total,
      limit: filters.limit,
      offset: filters.offset,
      appliedOrigin: filters.appliedOrigin,
      sort: filters.sort,
      emptyDiagnostics: [],
    };
  }

  if (filters.sort === "precio_unitario_asc") {
    items.sort((a, b) => {
      const pa = a.comparableUnitPrice?.price ?? Number.POSITIVE_INFINITY;
      const pb = b.comparableUnitPrice?.price ?? Number.POSITIVE_INFINITY;
      if (pa !== pb) return pa - pb;
      return Number(a.unitPrice) - Number(b.unitPrice);
    });
    items = items.slice(filters.offset, filters.offset + filters.limit);
  }

  return {
    groupBy: "offer",
    items,
    total,
    limit: filters.limit,
    offset: filters.offset,
    appliedOrigin: filters.appliedOrigin,
    sort: filters.sort,
    emptyDiagnostics: [],
  };
}

/**
 * Sugerencias livianas de autocompletado (`GET /api/search/suggestions`),
 * acotadas estrictamente a un máximo de 8 ítems para no disparar consultas pesadas por tecla.
 */
export async function getSearchSuggestions(
  executor: SearchDbExecutor,
  input: {
    readonly q: string;
    readonly limit?: number;
    readonly origen?: DataOrigin;
    readonly onlyOnlineInStock?: boolean;
  }
): Promise<SuggestionsResponse> {
  const q = input.q.trim();
  const appliedOrigin: DataOrigin = input.origen === "prueba" ? "prueba" : "real";
  const onlyOnlineInStock = Boolean(input.onlyOnlineInStock);
  const maxItems = Math.max(1, Math.min(input.limit ?? 8, 8));

  if (q.length < 2) {
    return { query: q, items: [], appliedOrigin };
  }

  const likePattern = `%${q}%`;
  const suggestions: SuggestionItem[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (item: SuggestionItem): void => {
    if (suggestions.length >= maxItems) return;
    const key = `${item.type}:${item.text.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    suggestions.push(item);
  };

  // 1. Títulos de publicaciones activas del origen solicitado (FTS español + ILIKE)
  const listingConditions: SQL[] = [
    eq(listings.origen, appliedOrigin),
    eq(listings.isActive, true),
    eq(merchants.isActive, true),
    sql`(
      ${listings.searchVector} @@ plainto_tsquery(${FTS_SPANISH_CONFIG}, ${q})
      OR ${listings.rawTitle} ILIKE ${likePattern}
    )`,
  ];
  if (onlyOnlineInStock) {
    listingConditions.push(eq(listings.availabilityStatus, "disponible"));
    listingConditions.push(sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`);
    listingConditions.push(
      sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
        DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
        sql`, `
      )}]::text[])`
    );
  } else {
    listingConditions.push(sql`${listings.availabilityStatus} <> 'no_disponible'`);
  }

  const listingMatches = await executor
    .selectDistinct({
      title: listings.rawTitle,
      brand: sql<string | null>`COALESCE(${products.brand}, ${listings.rawData}->>'brand')`,
    })
    .from(listings)
    .innerJoin(merchants, eq(listings.merchantId, merchants.id))
    .leftJoin(products, eq(listings.productId, products.id))
    .where(and(...listingConditions))
    .limit(maxItems);

  for (const row of listingMatches) {
    pushUnique({
      type: "publicacion",
      text: row.title,
      subtitle: row.brand,
    });
  }

  // 2. Productos normalizados, marcas y categorías (en modo online solo sobre productos con listing online activo)
  if (suggestions.length < maxItems && !onlyOnlineInStock) {
    const productMatches = await executor
      .selectDistinct({
        name: products.name,
        brand: products.brand,
        category: products.category,
      })
      .from(products)
      .where(
        sql`(
          ${products.searchVector} @@ plainto_tsquery(${FTS_SPANISH_CONFIG}, ${q})
          OR ${products.name} ILIKE ${likePattern}
          OR ${products.brand} ILIKE ${likePattern}
          OR ${products.category} ILIKE ${likePattern}
        )`
      )
      .limit(maxItems);

    for (const row of productMatches) {
      if (row.name.toLowerCase().includes(q.toLowerCase())) {
        pushUnique({
          type: "producto",
          text: row.name,
          subtitle: row.brand ?? row.category,
        });
      }
      if (row.brand && row.brand.toLowerCase().includes(q.toLowerCase())) {
        pushUnique({
          type: "marca",
          text: row.brand,
          subtitle: "Marca",
        });
      }
      if (row.category && row.category.toLowerCase().includes(q.toLowerCase())) {
        pushUnique({
          type: "categoria",
          text: row.category,
          subtitle: "Categoría",
        });
      }
    }
  }

  return {
    query: q,
    items: suggestions.slice(0, maxItems),
    appliedOrigin,
  };
}

function formatEstablishmentTypeLabel(value: string): string {
  if (value === PENDING_CLASSIFICATION_FILTER_VALUE) {
    return "Pendiente de clasificación";
  }
  if (value === "petshop" || value === "pet_shop") {
    return "Pet shop";
  }
  return value
    .replace(/^especializado_/, "Especializado: ")
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Facetas dinámicas (`GET /api/facets`) basadas en los datos activos de PostgreSQL
 * (sin listas cerradas ni comercios hardcodeados).
 */
export async function getSearchFacets(
  executor: SearchDbExecutor,
  input?: {
    readonly origen?: DataOrigin;
    readonly onlyOnlineInStock?: boolean;
  }
): Promise<FacetsResponse> {
  const appliedOrigin: DataOrigin = input?.origen === "prueba" ? "prueba" : "real";
  const onlyOnlineInStock = Boolean(input?.onlyOnlineInStock);

  const onlineJoinConds: SQL[] = [
    eq(listings.merchantId, merchants.id),
    eq(listings.isActive, true),
    eq(listings.origen, appliedOrigin),
    sql`${listings.mappingStatus} <> 'ignorado'`,
  ];
  if (onlyOnlineInStock) {
    onlineJoinConds.push(eq(listings.availabilityStatus, "disponible"));
    onlineJoinConds.push(sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`);
    onlineJoinConds.push(
      sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
        DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
        sql`, `
      )}]::text[])`
    );
  } else {
    onlineJoinConds.push(sql`${listings.availabilityStatus} <> 'no_disponible'`);
  }

  const brandWhereConds: SQL[] = [
    eq(listings.origen, appliedOrigin),
    eq(listings.isActive, true),
    eq(merchants.isActive, true),
    sql`${listings.mappingStatus} <> 'ignorado'`,
    sql`(${products.id} IS NULL OR ${products.catalogStatus} <> 'ignorado')`,
    sql`BTRIM(COALESCE(${products.brand}, ${listings.rawData}->>'brand', '')) <> ''`,
  ];
  if (onlyOnlineInStock) {
    brandWhereConds.push(eq(listings.availabilityStatus, "disponible"));
    brandWhereConds.push(sql`${listings.sourceUrl} ~ '^https?://[^/]+/.+'`);
    brandWhereConds.push(
      sql`NOT (COALESCE(${listings.rawData}->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
        DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
        sql`, `
      )}]::text[])`
    );
  }

  const [merchantRows, establishmentTypeRows, brandRows] = await Promise.all([
    executor
      .select({
        id: merchants.id,
        name: merchants.name,
        establishmentType: merchants.establishmentType,
        manualEstablishmentType: merchants.manualEstablishmentType,
        classificationStatus: merchants.classificationStatus,
        listingCount: sql<string>`COUNT(${listings.id})::text`,
      })
      .from(merchants)
      .innerJoin(listings, and(...onlineJoinConds))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(
        and(
          eq(merchants.isActive, true),
          sql`(${products.id} IS NULL OR ${products.catalogStatus} <> 'ignorado')`
        )
      )
      .groupBy(
        merchants.id,
        merchants.name,
        merchants.establishmentType,
        merchants.manualEstablishmentType,
        merchants.classificationStatus
      )
      .orderBy(asc(merchants.name)),
    executor
      .select({
        rubro: sql<string>`CASE WHEN ${merchants.classificationStatus} = 'pendiente_clasificacion' AND ${merchants.manualEstablishmentType} IS NULL THEN 'pendiente_clasificacion' ELSE LOWER(COALESCE(${merchants.manualEstablishmentType}, ${merchants.establishmentType}, 'pendiente_clasificacion')) END`,
        uniqueProducts: sql<string>`COUNT(DISTINCT COALESCE(${listings.productId}::text, ${listings.id}::text))::text`,
      })
      .from(merchants)
      .innerJoin(listings, and(...onlineJoinConds))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(
        and(
          eq(merchants.isActive, true),
          sql`(${products.id} IS NULL OR ${products.catalogStatus} <> 'ignorado')`
        )
      )
      .groupBy(sql`1`),
    executor
      .select({
        brand: sql<string>`BTRIM(COALESCE(${products.brand}, ${listings.rawData}->>'brand', ''))`,
        count: sql<string>`COUNT(*)::text`,
      })
      .from(listings)
      .innerJoin(merchants, eq(listings.merchantId, merchants.id))
      .leftJoin(products, eq(listings.productId, products.id))
      .where(and(...brandWhereConds))
      .groupBy(
        sql`BTRIM(COALESCE(${products.brand}, ${listings.rawData}->>'brand', ''))`
      )
      .orderBy(
        desc(sql`COUNT(*)`),
        asc(
          sql`BTRIM(COALESCE(${products.brand}, ${listings.rawData}->>'brand', ''))`
        )
      )
      .limit(120),
  ]);

  const facetMerchants: FacetMerchantOption[] = [];
  const typeCounts = new Map<string, number>();
  let hasPending = false;

  for (const row of merchantRows) {
    const count = Number.parseInt(row.listingCount ?? "0", 10);
    const effectiveType =
      row.manualEstablishmentType ?? row.establishmentType ?? null;

    facetMerchants.push({
      id: row.id,
      name: row.name,
      effectiveEstablishmentType: effectiveType,
      classificationStatus: row.classificationStatus,
      listingCount: count,
    });

    if (
      row.classificationStatus === "pendiente_clasificacion" &&
      !row.manualEstablishmentType
    ) {
      hasPending = true;
    }
  }

  for (const row of establishmentTypeRows) {
    const uniqueCount = Number.parseInt(row.uniqueProducts ?? "0", 10);
    if (uniqueCount <= 0) continue;
    if (row.rubro === PENDING_CLASSIFICATION_FILTER_VALUE) {
      hasPending = true;
    }
    typeCounts.set(row.rubro, uniqueCount);
  }

  const establishmentTypes: FacetValueOption[] = [...typeCounts.entries()]
    .map(([value, count]) => ({
      value,
      label: formatEstablishmentTypeLabel(value),
      count,
    }))
    .sort((a, b) => {
      if (a.value === PENDING_CLASSIFICATION_FILTER_VALUE) return 1;
      if (b.value === PENDING_CLASSIFICATION_FILTER_VALUE) return -1;
      return a.label.localeCompare(b.label, "es-AR");
    });

  const brands: FacetValueOption[] = brandRows.map((row) => ({
    value: row.brand,
    label: row.brand,
    count: Number.parseInt(row.count ?? "0", 10),
  }));

  return {
    merchants: facetMerchants,
    establishmentTypes,
    brands,
    hasPendingClassificationMerchants: hasPending,
    appliedOrigin,
  };
}

/**
 * Devuelve la grilla ordenada de los 19 sectores canónicos (`GET /api/sectors`)
 * con agregación directa en SQL (`GROUP BY products.sector_slug, products.subcategory_slug`),
 * evitando descargar 88k filas + `raw_data` JSONB a Node.js.
 */
export async function getCatalogSectors(
  executor: SearchDbExecutor,
  input?: {
    readonly origen?: DataOrigin;
    readonly onlyOnlineInStock?: boolean;
  }
): Promise<SectorsResponse> {
  const appliedOrigin: DataOrigin = input?.origen === "prueba" ? "prueba" : "real";
  const onlyOnlineInStock = input?.onlyOnlineInStock !== false;

  const listingExistsConds: SQL[] = [
    sql`l.product_id = ${products.id}`,
    sql`l.origen = ${appliedOrigin}`,
    sql`l.is_active = true`,
    sql`m.is_active = true`,
    sql`l.mapping_status <> 'ignorado'`,
    sql`NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| ARRAY[${sql.join(
      DEFAULT_EXCLUDED_QUALITY_FLAGS.map((f) => sql`${f}`),
      sql`, `
    )}]::text[])`,
  ];

  if (onlyOnlineInStock) {
    listingExistsConds.push(sql`l.availability_status = 'disponible'`);
    listingExistsConds.push(sql`l.source_url ~ '^https?://[^/]+/.+'`);
  } else {
    listingExistsConds.push(sql`l.availability_status <> 'no_disponible'`);
  }

  // Semi-join EXISTS desde `products` (evita COUNT(DISTINCT) sobre ~90k listings)
  const aggRows = await executor
    .select({
      sectorSlug: products.sectorSlug,
      subcategorySlug: products.subcategorySlug,
      productCount: sql<string>`COUNT(*)::text`,
    })
    .from(products)
    .where(
      and(
        sql`${products.catalogStatus} <> 'ignorado'`,
        sql`${products.sectorSlug} IS NOT NULL`,
        sql`EXISTS (
          SELECT 1
          FROM ${listings} l
          INNER JOIN ${merchants} m ON m.id = l.merchant_id
          WHERE ${and(...listingExistsConds)}
        )`
      )
    )
    .groupBy(products.sectorSlug, products.subcategorySlug);

  const countBySector = new Map<CatalogSectorSlug, number>();
  const countBySectorSub = new Map<string, number>();
  let totalOnlineProducts = 0;

  for (const row of aggRows) {
    const count = Number.parseInt(row.productCount ?? "0", 10);
    if (!Number.isFinite(count) || count <= 0) continue;
    const resolvedSector = resolveSectorSlugAlias(row.sectorSlug);
    if (!resolvedSector) continue;
    totalOnlineProducts += count;
    countBySector.set(
      resolvedSector,
      (countBySector.get(resolvedSector) ?? 0) + count
    );
    if (
      row.subcategorySlug &&
      isValidSubcategoryForSector(resolvedSector, row.subcategorySlug)
    ) {
      const subKey = `${resolvedSector}::${row.subcategorySlug.trim().toLowerCase()}`;
      countBySectorSub.set(subKey, (countBySectorSub.get(subKey) ?? 0) + count);
    }
  }

  const sectors: CatalogSectorSummary[] = CATALOG_SECTORS.map((def) => {
    const productCount = countBySector.get(def.slug) ?? 0;
    const subcategories: CatalogSubcategorySummary[] = def.subcategories
      .map((subDef) => ({
        slug: subDef.slug,
        label: subDef.label,
        productCount: countBySectorSub.get(`${def.slug}::${subDef.slug}`) ?? 0,
      }))
      .filter((s) => s.productCount > 0)
      .sort((a, b) => b.productCount - a.productCount);

    return {
      number: def.number,
      slug: def.slug,
      label: def.label,
      iconPath: def.iconPath,
      productCount,
      enabled: productCount > 0,
      subcategories,
    };
  });

  const activeSectorsCount = sectors.filter((s) => s.enabled).length;

  return {
    sectors,
    totalOnlineProducts,
    activeSectorsCount,
    appliedOrigin,
  };
}

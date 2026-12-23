import { NextRequest, NextResponse } from "next/server";

import {
  isValidSubcategoryForSector,
  resolveSectorSlugAlias,
  type CatalogSectorSlug,
} from "@/modules/catalog";
import { db } from "@/modules/db";
import { MAX_RADIUS_KM, MIN_RADIUS_KM, validateGeoRadius } from "@/modules/geo-shipping";
import {
  SEARCH_SORT_OPTIONS,
  searchListings,
  type SearchSortOption,
} from "@/modules/search-lists";

import {
  isValidUuid,
  MAX_FILTER_ARRAY_LENGTH,
  MAX_QUERY_LENGTH,
  parseBooleanParam,
  parseCsvListParam,
  parseOptionalNumberParam,
  resolveRequestedOrigin,
} from "../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VALID_SORTS = new Set<string>(SEARCH_SORT_OPTIONS);

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;

    const q = sp.get("q") ?? "";
    if (q.length > MAX_QUERY_LENGTH) {
      return NextResponse.json(
        {
          error: `El parámetro q excede el máximo permitido (${MAX_QUERY_LENGTH} caracteres).`,
        },
        { status: 400 }
      );
    }

    const rawMerchantIds = parseCsvListParam(sp, "merchantIds");
    const rawExcludeMerchantIds = parseCsvListParam(sp, "excludeMerchantIds");
    const establishmentTypes = parseCsvListParam(sp, "establishmentTypes");
    const brands = parseCsvListParam(sp, "brands");
    const excludeBrands = parseCsvListParam(sp, "excludeBrands");

    if (
      rawMerchantIds.length > MAX_FILTER_ARRAY_LENGTH ||
      rawExcludeMerchantIds.length > MAX_FILTER_ARRAY_LENGTH ||
      establishmentTypes.length > MAX_FILTER_ARRAY_LENGTH ||
      brands.length > MAX_FILTER_ARRAY_LENGTH ||
      excludeBrands.length > MAX_FILTER_ARRAY_LENGTH
    ) {
      return NextResponse.json(
        {
          error: `Los arrays de filtros admiten un máximo de ${MAX_FILTER_ARRAY_LENGTH} valores cada uno.`,
        },
        { status: 400 }
      );
    }

    const merchantIds = rawMerchantIds.filter(isValidUuid);
    const excludeMerchantIds = rawExcludeMerchantIds.filter(isValidUuid);

    const soloEnvioGratisConfirmado = parseBooleanParam(
      sp,
      "soloEnvioGratisConfirmado",
      false
    );
    const incluirEnvioPago = parseBooleanParam(sp, "incluirEnvioPago", true);
    const soloRetiroEnLocal = parseBooleanParam(sp, "soloRetiroEnLocal", false);

    const maxPrice = parseOptionalNumberParam(sp, "maxPrice");
    if (maxPrice !== null && maxPrice < 0) {
      return NextResponse.json(
        { error: "maxPrice debe ser un número mayor o igual a 0." },
        { status: 400 }
      );
    }

    const lat = parseOptionalNumberParam(sp, "lat");
    const lng = parseOptionalNumberParam(sp, "lng");
    const radiusKmParam = parseOptionalNumberParam(sp, "radiusKm");

    let location: { lat: number; lng: number; radiusKm: number } | null = null;
    if (lat !== null || lng !== null) {
      if (lat === null || lng === null) {
        return NextResponse.json(
          { error: "Debe enviar ambos parámetros lat y lng para filtrar por ubicación presencial." },
          { status: 400 }
        );
      }
      if (
        radiusKmParam !== null &&
        (radiusKmParam < MIN_RADIUS_KM || radiusKmParam > MAX_RADIUS_KM)
      ) {
        return NextResponse.json(
          {
            error: `radiusKm debe estar entre ${MIN_RADIUS_KM} y ${MAX_RADIUS_KM} km.`,
          },
          { status: 400 }
        );
      }
      const validated = validateGeoRadius({
        lat,
        lng,
        radiusKm: radiusKmParam ?? undefined,
      });
      if (!validated) {
        return NextResponse.json(
          { error: "Coordenadas lat/lng fuera de rango WGS 84 válido." },
          { status: 400 }
        );
      }
      location = {
        lat: validated.lat,
        lng: validated.lng,
        radiusKm: validated.radiusKm,
      };
    }

    const rawSort = sp.get("sort");
    const sort: SearchSortOption | undefined =
      rawSort && VALID_SORTS.has(rawSort) ? (rawSort as SearchSortOption) : undefined;

    const rawGroupBy = sp.get("groupBy");
    const groupBy = rawGroupBy === "product" ? ("product" as const) : ("offer" as const);
    const includeDiscontinued = parseBooleanParam(sp, "includeDiscontinued", false);
    const includeOutOfStock = parseBooleanParam(sp, "includeOutOfStock", false);
    // Pivote 100% compra online: stock confirmado (`disponible`) + `productUrl` real por defecto.
    const onlyOnlineInStock = parseBooleanParam(sp, "onlyOnlineInStock", true);
    const onlyWholesaleBulk = parseBooleanParam(sp, "onlyWholesaleBulk", false);

    const rawSector = sp.get("sector")?.trim() ?? "";
    let sector: CatalogSectorSlug | null = null;
    if (rawSector.length > 0) {
      const resolvedSector = resolveSectorSlugAlias(rawSector);
      if (!resolvedSector) {
        return NextResponse.json(
          { error: `Sector inválido: '${rawSector}'.` },
          { status: 400 }
        );
      }
      sector = resolvedSector;
    }

    const rawSub = sp.get("sub")?.trim() ?? "";
    let sub: string | null = null;
    if (rawSub.length > 0) {
      if (!sector) {
        return NextResponse.json(
          {
            error:
              "Para filtrar por subcategoría ('sub') debe indicar también un 'sector' válido.",
          },
          { status: 400 }
        );
      }
      if (!isValidSubcategoryForSector(sector, rawSub)) {
        return NextResponse.json(
          {
            error: `Subcategoría inválida '${rawSub}' para el sector '${sector}'.`,
          },
          { status: 400 }
        );
      }
      sub = rawSub.toLowerCase();
    }

    const limit = parseOptionalNumberParam(sp, "limit") ?? undefined;
    const offset = parseOptionalNumberParam(sp, "offset") ?? undefined;
    const origen = resolveRequestedOrigin(sp);

    const result = await searchListings(db, {
      q,
      merchantIds,
      excludeMerchantIds,
      establishmentTypes,
      brands,
      excludeBrands,
      soloEnvioGratisConfirmado,
      incluirEnvioPago,
      soloRetiroEnLocal,
      maxPrice,
      location,
      sort,
      groupBy,
      includeDiscontinued,
      includeOutOfStock,
      onlyOnlineInStock,
      onlyWholesaleBulk,
      sector,
      sub,
      origen,
      limit,
      offset,
    });

    const cacheControl =
      origen === "real" && location === null
        ? "public, s-maxage=60, stale-while-revalidate=180"
        : "no-store";
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Error interno en GET /api/search.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

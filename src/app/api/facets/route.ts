import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import { getSearchFacets } from "@/modules/search-lists";

import { resolveRequestedOrigin } from "../_utils/query-params";

export const runtime = "nodejs";

const getCachedRealSearchFacets = unstable_cache(
  async () =>
    getSearchFacets(db, {
      origen: "real",
      onlyOnlineInStock: true,
    }),
  ["catalog-facets-real-v1"],
  { revalidate: 1800, tags: ["catalog-facets"] }
);

export async function GET(request: NextRequest) {
  try {
    const origen = resolveRequestedOrigin(request.nextUrl.searchParams);
    const facets =
      origen === "real"
        ? await getCachedRealSearchFacets()
        : await getSearchFacets(db, {
            origen,
            onlyOnlineInStock: true,
          });
    const cacheControl =
      origen === "real"
        ? "public, s-maxage=1800, stale-while-revalidate=86400"
        : "no-store";
    return NextResponse.json(facets, {
      status: 200,
      headers: {
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Error interno en GET /api/facets.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

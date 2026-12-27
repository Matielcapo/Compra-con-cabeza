import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import { getCatalogSectors } from "@/modules/search-lists";

import { resolveRequestedOrigin } from "../_utils/query-params";

export const runtime = "nodejs";

const getCachedRealCatalogSectors = unstable_cache(
  async () =>
    getCatalogSectors(db, {
      origen: "real",
      onlyOnlineInStock: true,
    }),
  ["catalog-sectors-real-v1"],
  { revalidate: 1800, tags: ["catalog-sectors"] }
);

export async function GET(request: NextRequest) {
  try {
    const origen = resolveRequestedOrigin(request.nextUrl.searchParams);
    const response =
      origen === "real"
        ? await getCachedRealCatalogSectors()
        : await getCatalogSectors(db, {
            origen,
            onlyOnlineInStock: true,
          });
    const cacheControl =
      origen === "real"
        ? "public, s-maxage=1800, stale-while-revalidate=86400"
        : "no-store";
    return NextResponse.json(response, {
      status: 200,
      headers: {
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno en GET /api/sectors.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

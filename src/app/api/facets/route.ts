import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import { getSearchFacets } from "@/modules/search-lists";

import { resolveRequestedOrigin } from "../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const origen = resolveRequestedOrigin(request.nextUrl.searchParams);
    const facets = await getSearchFacets(db, {
      origen,
      onlyOnlineInStock: true,
    });
    return NextResponse.json(facets, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Error interno en GET /api/facets.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

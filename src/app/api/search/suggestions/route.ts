import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import { getSearchSuggestions } from "@/modules/search-lists";

import {
  MAX_QUERY_LENGTH,
  parseOptionalNumberParam,
  resolveRequestedOrigin,
} from "../../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
    const limitParam = parseOptionalNumberParam(sp, "limit");
    const limit = limitParam !== null ? Math.min(Math.max(1, limitParam), 8) : 8;
    const origen = resolveRequestedOrigin(sp);

    const response = await getSearchSuggestions(db, {
      q,
      limit,
      origen,
      onlyOnlineInStock: true,
    });

    return NextResponse.json(response, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno en GET /api/search/suggestions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

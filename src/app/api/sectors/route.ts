import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import { getCatalogSectors } from "@/modules/search-lists";

import { resolveRequestedOrigin } from "../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const origen = resolveRequestedOrigin(request.nextUrl.searchParams);
    const response = await getCatalogSectors(db, {
      origen,
      onlyOnlineInStock: true,
    });
    return NextResponse.json(response, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno en GET /api/sectors.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

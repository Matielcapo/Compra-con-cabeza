import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import { getPriceHistoryByListing } from "@/modules/pricing-history";

import {
  isValidUuid,
  parseOptionalNumberParam,
  resolveRequestedOrigin,
} from "../../../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "El parámetro id debe ser un UUID válido." },
        { status: 400 }
      );
    }

    const sp = request.nextUrl.searchParams;
    const origen = resolveRequestedOrigin(sp);
    const limitParam = parseOptionalNumberParam(sp, "limit");
    const limit =
      limitParam !== null ? Math.max(1, Math.min(limitParam, 200)) : 50;

    const points = await getPriceHistoryByListing(db, id, {
      origen,
      limit,
    });

    return NextResponse.json(
      {
        listingId: id,
        appliedOrigin: origen,
        count: points.length,
        history: points.map((p) => ({
          id: p.id,
          listingId: p.listingId,
          productId: p.productId,
          sourceId: p.sourceId,
          price: p.price,
          currency: p.currency,
          origen: p.origen,
          verificacion: p.verificacion,
          recordedAt: p.recordedAt.toISOString(),
        })),
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno en GET /api/listings/[id]/history.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

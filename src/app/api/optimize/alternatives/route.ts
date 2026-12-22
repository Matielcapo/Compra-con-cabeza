import { NextRequest, NextResponse } from "next/server";

import { db } from "@/modules/db";
import {
  findDbAlternativesForMerchant,
  type DbAlternativesLineRequest,
} from "@/modules/optimizer";

import {
  isValidUuid,
  MAX_OPTIMIZE_ITEMS,
  MAX_QUERY_LENGTH,
  resolveRequestedOrigin,
} from "../../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * POST /api/optimize/alternatives
 * Consulta on-demand, 100% desde DB (sin Groq/LLM en vivo), alternativas equivalentes
 * en stock para un ÚNICO comercio y otros comercios que sí tienen el producto exacto.
 */
export async function POST(request: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "El cuerpo de POST /api/optimize/alternatives debe ser JSON válido." },
        { status: 400 }
      );
    }

    if (!isRecord(body)) {
      return NextResponse.json(
        { error: "El payload debe ser un objeto JSON." },
        { status: 400 }
      );
    }

    const merchantId =
      typeof body.merchantId === "string" ? body.merchantId.trim() : "";
    if (!isValidUuid(merchantId)) {
      return NextResponse.json(
        { error: "merchantId es obligatorio y debe ser un UUID válido." },
        { status: 400 }
      );
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { error: "items es obligatorio y debe contener al menos 1 producto faltante." },
        { status: 400 }
      );
    }

    if (body.items.length > MAX_OPTIMIZE_ITEMS) {
      return NextResponse.json(
        { error: `items admite un máximo de ${MAX_OPTIMIZE_ITEMS} líneas.` },
        { status: 400 }
      );
    }

    const items: DbAlternativesLineRequest[] = [];
    for (let i = 0; i < body.items.length; i += 1) {
      const raw = body.items[i];
      if (!isRecord(raw)) {
        return NextResponse.json(
          { error: `items[${i}] debe ser un objeto.` },
          { status: 400 }
        );
      }

      const lineId =
        typeof raw.lineId === "string" && raw.lineId.trim().length > 0
          ? raw.lineId.trim()
          : "";
      const query = typeof raw.query === "string" ? raw.query.trim() : "";

      if (!lineId || !query) {
        return NextResponse.json(
          { error: `items[${i}] requiere lineId y query no vacíos.` },
          { status: 400 }
        );
      }
      if (query.length > MAX_QUERY_LENGTH) {
        return NextResponse.json(
          {
            error: `items[${i}].query excede el máximo de ${MAX_QUERY_LENGTH} caracteres.`,
          },
          { status: 400 }
        );
      }

      const productId =
        typeof raw.productId === "string" && isValidUuid(raw.productId.trim())
          ? raw.productId.trim()
          : null;
      const brand =
        typeof raw.brand === "string" && raw.brand.trim().length > 0
          ? raw.brand.trim()
          : null;
      const quantity =
        typeof raw.quantity === "number" && Number.isFinite(raw.quantity) && raw.quantity >= 1
          ? Math.round(raw.quantity)
          : 1;

      items.push({ lineId, productId, query, brand, quantity });
    }

    const origen = resolveRequestedOrigin(request.nextUrl.searchParams);
    const response = await findDbAlternativesForMerchant(db, {
      merchantId,
      items,
      origen,
      maxResults: 5,
    });

    return NextResponse.json(response, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno en POST /api/optimize/alternatives.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

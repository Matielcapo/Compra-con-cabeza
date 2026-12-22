import { NextRequest, NextResponse } from "next/server";

import {
  computeCartComparison,
  validateCartCompareInput,
  type CartListingOffer,
  type CartProductMeta,
} from "@/modules/cart/compare";
import { queryRaw } from "@/modules/db";
import { DEFAULT_EXCLUDED_ANOMALY_FLAGS } from "@/modules/pricing-history/quality-outliers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface CartCompareSqlRow {
  readonly product_id: string;
  readonly product_name: string;
  readonly product_brand: string | null;
  readonly product_image_url: string | null;
  readonly merchant_id: string | null;
  readonly merchant_name: string | null;
  readonly merchant_type: string | null;
  readonly unit_price: string | null;
  readonly source_url: string | null;
}

export async function POST(request: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "El cuerpo de la solicitud debe ser JSON válido." },
        { status: 400 }
      );
    }

    const validation = validateCartCompareInput(body);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const productIds = validation.items.map((i) => i.productId);

    // Consulta única parametrizada (solo lectura) en Neon `gru1`
    const result = await queryRaw<CartCompareSqlRow>(
      `
      SELECT
        p.id::text AS product_id,
        p.name AS product_name,
        p.brand AS product_brand,
        p.image_url AS product_image_url,
        m.id::text AS merchant_id,
        m.name AS merchant_name,
        COALESCE(m.manual_establishment_type, m.establishment_type) AS merchant_type,
        l.unit_price::text AS unit_price,
        l.source_url AS source_url
      FROM products p
      LEFT JOIN listings l
        ON l.product_id = p.id
       AND l.origen = 'real'
       AND l.is_active = true
       AND l.availability_status = 'disponible'
       AND l.mapping_status <> 'ignorado'
       AND l.unit_price > 0
       AND l.source_url ~ '^https?://[^/]+/.+'
       AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| $2::text[])
      LEFT JOIN merchants m
        ON m.id = l.merchant_id
       AND m.is_active = true
      LEFT JOIN sources s
        ON s.id = l.source_id
       AND s.status = 'activo'
       AND s.source_type <> 'sepa_mayoristas_zip'
      WHERE p.id = ANY($1::uuid[])
        AND p.catalog_status <> 'ignorado'
        AND (l.id IS NULL OR (m.id IS NOT NULL AND s.id IS NOT NULL))
      `,
      [productIds, [...DEFAULT_EXCLUDED_ANOMALY_FLAGS]]
    );

    const metaMap = new Map<string, CartProductMeta>();
    const offers: CartListingOffer[] = [];

    for (const row of result.rows) {
      if (!metaMap.has(row.product_id)) {
        metaMap.set(row.product_id, {
          productId: row.product_id,
          name: row.product_name,
          brand: row.product_brand,
          imageUrl: row.product_image_url,
        });
      }
      if (row.merchant_id && row.merchant_name && row.unit_price) {
        const parsedPrice = Number(row.unit_price);
        if (Number.isFinite(parsedPrice) && parsedPrice > 0) {
          offers.push({
            productId: row.product_id,
            merchantId: row.merchant_id,
            merchantName: row.merchant_name,
            merchantType: row.merchant_type,
            unitPrice: parsedPrice,
            sourceUrl: row.source_url,
          });
        }
      }
    }

    const comparison = computeCartComparison(
      validation.items,
      [...metaMap.values()],
      offers
    );

    return NextResponse.json(comparison, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno al comparar el changuito.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

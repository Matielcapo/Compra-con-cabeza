import { NextRequest, NextResponse } from "next/server";

import {
  attachSubstitutesToComparison,
  computeCartComparison,
  validateCartCompareInput,
  type CartListingOffer,
  type CartProductMeta,
} from "@/modules/cart/compare";
import type { SubstituteMerchantCandidate } from "@/modules/cart/substitutes";
import { queryRaw } from "@/modules/db";
import { DEFAULT_EXCLUDED_ANOMALY_FLAGS } from "@/modules/pricing-history/quality-outliers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface CartCompareSqlRow {
  readonly product_id: string;
  readonly product_name: string;
  readonly product_brand: string | null;
  readonly product_image_url: string | null;
  readonly sector_slug: string | null;
  readonly subcategory_slug: string | null;
  readonly presentation_unit: string | null;
  readonly product_quantity: string | null;
  readonly merchant_id: string | null;
  readonly merchant_name: string | null;
  readonly merchant_type: string | null;
  readonly unit_price: string | null;
  readonly source_url: string | null;
}

interface SubstituteCandidateSqlRow {
  readonly merchant_id: string;
  readonly product_id: string;
  readonly product_name: string;
  readonly product_brand: string | null;
  readonly sector_slug: string | null;
  readonly subcategory_slug: string | null;
  readonly presentation_unit: string | null;
  readonly product_quantity: string | null;
  readonly unit_price: string;
  readonly source_url: string | null;
  readonly quality_flags: unknown;
}

const MAX_STORES_FOR_SUBSTITUTES = 15;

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

    const includeSubstitutes =
      typeof body === "object" &&
      body !== null &&
      !Array.isArray(body) &&
      (body as { includeSubstitutes?: unknown }).includeSubstitutes === true;

    const productIds = validation.items.map((i) => i.productId);

    // Consulta única parametrizada (solo lectura) en Neon `gru1`
    const result = await queryRaw<CartCompareSqlRow>(
      `
      SELECT
        p.id::text AS product_id,
        p.name AS product_name,
        p.brand AS product_brand,
        p.image_url AS product_image_url,
        p.sector_slug,
        p.subcategory_slug,
        p.presentation_unit,
        p.quantity::text AS product_quantity,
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
        const parsedQty =
          row.product_quantity !== null ? Number(row.product_quantity) : null;
        metaMap.set(row.product_id, {
          productId: row.product_id,
          name: row.product_name,
          brand: row.product_brand,
          imageUrl: row.product_image_url,
          sectorSlug: row.sector_slug,
          subcategorySlug: row.subcategory_slug,
          presentationUnit: row.presentation_unit,
          quantity:
            parsedQty !== null && Number.isFinite(parsedQty) && parsedQty > 0
              ? parsedQty
              : null,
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

    const productsMeta = [...metaMap.values()];
    let comparison = computeCartComparison(
      validation.items,
      productsMeta,
      offers
    );

    if (includeSubstitutes) {
      const storesNeedingSubs = comparison.singleStoreRanking
        .filter((s) => s.missingProductIds.length > 0)
        .slice(0, MAX_STORES_FOR_SUBSTITUTES);

      const targetSubcategories = new Set<string>();
      const targetMerchantIds = new Set<string>();

      for (const store of storesNeedingSubs) {
        let storeHasEligibleMissing = false;
        for (const missingId of store.missingProductIds) {
          const meta = metaMap.get(missingId);
          if (meta?.subcategorySlug) {
            targetSubcategories.add(meta.subcategorySlug);
            storeHasEligibleMissing = true;
          }
        }
        if (storeHasEligibleMissing) {
          targetMerchantIds.add(store.merchantId);
        }
      }

      if (targetSubcategories.size > 0 && targetMerchantIds.size > 0) {
        const subRows = await queryRaw<SubstituteCandidateSqlRow>(
          `
          SELECT DISTINCT ON (l.merchant_id, p.id)
            l.merchant_id::text AS merchant_id,
            p.id::text AS product_id,
            p.name AS product_name,
            p.brand AS product_brand,
            p.sector_slug,
            p.subcategory_slug,
            p.presentation_unit,
            p.quantity::text AS product_quantity,
            l.unit_price::text AS unit_price,
            l.source_url AS source_url,
            COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) AS quality_flags
          FROM products p
          INNER JOIN listings l
            ON l.product_id = p.id
           AND l.origen = 'real'
           AND l.is_active = true
           AND l.availability_status = 'disponible'
           AND l.mapping_status <> 'ignorado'
           AND l.unit_price > 0
           AND l.source_url ~ '^https?://[^/]+/.+'
           AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| $3::text[])
          INNER JOIN merchants m
            ON m.id = l.merchant_id
           AND m.is_active = true
          INNER JOIN sources s
            ON s.id = l.source_id
           AND s.status = 'activo'
           AND s.source_type <> 'sepa_mayoristas_zip'
          WHERE p.catalog_status <> 'ignorado'
            AND p.subcategory_slug = ANY($1::text[])
            AND l.merchant_id = ANY($2::uuid[])
          ORDER BY l.merchant_id, p.id, l.unit_price ASC
          `,
          [
            [...targetSubcategories],
            [...targetMerchantIds],
            [...DEFAULT_EXCLUDED_ANOMALY_FLAGS],
          ]
        );

        const candidatesByStore = new Map<string, SubstituteMerchantCandidate[]>();
        for (const r of subRows.rows) {
          const price = Number(r.unit_price);
          if (!Number.isFinite(price) || price <= 0) continue;
          const parsedQty =
            r.product_quantity !== null ? Number(r.product_quantity) : null;
          const flags = Array.isArray(r.quality_flags)
            ? r.quality_flags.filter((f): f is string => typeof f === "string")
            : [];
          const arr = candidatesByStore.get(r.merchant_id) ?? [];
          arr.push({
            merchantId: r.merchant_id,
            productId: r.product_id,
            name: r.product_name,
            brand: r.product_brand,
            sectorSlug: r.sector_slug,
            subcategorySlug: r.subcategory_slug,
            presentationUnit: r.presentation_unit,
            quantity:
              parsedQty !== null && Number.isFinite(parsedQty) && parsedQty > 0
                ? parsedQty
                : null,
            price,
            sourceUrl: r.source_url,
            qualityFlags: flags,
          });
          candidatesByStore.set(r.merchant_id, arr);
        }

        comparison = attachSubstitutesToComparison(
          comparison,
          validation.items,
          productsMeta,
          offers,
          candidatesByStore
        );
      }
    }

    return NextResponse.json(comparison, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno al comparar el changuito.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

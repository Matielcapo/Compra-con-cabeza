import { sanitizeExternalUrl } from "./external-links";
import type {
  ComparableUnitPrice,
  SearchProductGroup,
  SearchResultItem,
} from "./types";
import {
  computeComparableUnitPrice,
  isNonConsumableContainerTitle,
} from "./unit-price";

export const DISCONTINUED_ERP_Z_FLAG = "possible_discontinued_erp_suffix_z";

/**
 * Banderas de anomalías excluidas por defecto en `groupBy=product` y `POST /api/optimize`
 * (sin borrar ni alterar montos en la base de datos).
 */
export const DEFAULT_EXCLUDED_QUALITY_FLAGS = [
  "possible_discontinued_erp_suffix_z",
  "precio_atipico_bajo",
  "outlier_relativo_bajo",
  "outlier_relativo_alto",
  "salto_historico",
  "posible_placeholder",
] as const;

export function hasExcludedQualityFlag(
  qualityFlags?: readonly string[] | null
): boolean {
  if (!qualityFlags || qualityFlags.length === 0) return false;
  return qualityFlags.some((f) =>
    (DEFAULT_EXCLUDED_QUALITY_FLAGS as readonly string[]).includes(f)
  );
}

function isMostlyUpper(text: string): boolean {
  const letters = text.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g);
  if (!letters || letters.length < 4) return false;
  const upper = letters.filter((c) => c === c.toUpperCase()).length;
  return upper / letters.length >= 0.78;
}

function pickRepresentativeTitle(offers: readonly SearchResultItem[]): string {
  // Preferir un título con mayúsculas/minúsculas legibles y unidad explícita
  let best = offers[0]?.rawTitle ?? "";
  let bestScore = -1;

  for (const offer of offers) {
    const candidate = offer.rawTitle.trim();
    if (!candidate) continue;
    let score = 0;
    if (!isMostlyUpper(candidate)) score += 3;
    if (!/[a-z]\.[a-z]/i.test(candidate)) score += 2;
    if (!/^[A-ZÁÉÍÓÚÜÑ]{4,}\b/.test(candidate)) score += 1;
    if (/\d+\s*(kg|g|gr|ml|l|lt|cc|u|un)\b/i.test(candidate)) score += 2;
    if (!/\(z\)\s*$/i.test(candidate)) score += 2;
    if (candidate.length >= 12 && candidate.length <= 75) score += 1;

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best || offers[0]?.product?.name || "";
}

/**
 * Agrupa publicaciones por `product.id` (y conserva como grupo individual las publicaciones
 * sin producto normalizado).
 * Política de calidad consistente (sin borrar ni alterar montos en DB):
 * - Excluye por defecto publicaciones con banderas confirmadas de anomalía
 *   (`possible_discontinued_erp_suffix_z`, `precio_atipico_bajo`, `outlier_relativo_bajo`,
 *   `outlier_relativo_alto`, `salto_historico`, `posible_placeholder`) salvo inspección explícita.
 * - Conserva visibles pares en revisión (`par_discrepante`) con etiqueta "Precio a confirmar".
 * - Suprime `$/kg` / `$/l` cuando está presente `unidad_atipica_origen` o el producto es un recipiente de bazar.
 */
export function groupSearchItemsByProduct(
  items: readonly SearchResultItem[],
  options?: {
    readonly includeDiscontinued?: boolean;
    readonly includeOutOfStock?: boolean;
  }
): SearchProductGroup[] {
  const includeDiscontinued = Boolean(options?.includeDiscontinued);
  const includeOutOfStock = Boolean(options?.includeOutOfStock);
  const filtered = items.filter((item) => {
    if (!includeDiscontinued && hasExcludedQualityFlag(item.qualityFlags)) {
      return false;
    }
    if (!includeOutOfStock && item.availabilityStatus === "no_disponible") {
      return false;
    }
    return true;
  });

  const buckets = new Map<string, SearchResultItem[]>();
  const keyOrder: string[] = [];

  for (const item of filtered) {
    const groupKey = item.product?.id ?? item.id;
    const existing = buckets.get(groupKey);
    if (existing) {
      existing.push(item);
    } else {
      buckets.set(groupKey, [item]);
      keyOrder.push(groupKey);
    }
  }

  const groups: SearchProductGroup[] = [];

  for (const groupKey of keyOrder) {
    const rawOffers = buckets.get(groupKey)!;
    const offers = [...rawOffers].sort((a, b) => {
      const pA = Number(a.unitPrice);
      const pB = Number(b.unitPrice);
      if (Number.isFinite(pA) && Number.isFinite(pB) && pA !== pB) {
        return pA - pB;
      }
      return b.observedAt.localeCompare(a.observedAt);
    });

    const first = offers[0];
    const last = offers[offers.length - 1];
    const merchantCount = new Set(offers.map((o) => o.merchant.id)).size;
    const representativeTitle = pickRepresentativeTitle(offers);
    const firstWithProduct = offers.find((o) => o.product !== null)?.product ?? null;

    // Calcular `minUnitPrice` de forma coherente con el título y precio mínimo mostrados
    // en la tarjeta agrupada (sin mezclar el título de un comercio con el peso de otro).
    const firstFlags = first.qualityFlags ?? [];
    let minUnitPrice: ComparableUnitPrice | null = computeComparableUnitPrice({
      price: first.unitPrice,
      rawTitle: representativeTitle,
      presentationUnit: firstWithProduct?.presentationUnit ?? null,
      quantity: firstWithProduct?.quantity ?? null,
      qualityFlags: firstFlags,
    });

    if (
      minUnitPrice === null &&
      !firstFlags.includes("unidad_atipica_origen") &&
      !isNonConsumableContainerTitle(representativeTitle)
    ) {
      for (const o of offers) {
        if (!o.comparableUnitPrice) continue;
        if (
          minUnitPrice === null ||
          o.comparableUnitPrice.price < minUnitPrice.price
        ) {
          minUnitPrice = o.comparableUnitPrice;
        }
      }
    }

    const brand =
      firstWithProduct?.brand ??
      offers.find((o) => Boolean(o.brand))?.brand ??
      null;

    const rawImageUrl =
      offers.find((o) => Boolean(o.product?.imageUrl))?.product?.imageUrl ??
      offers.find((o) => Boolean(o.imageUrl))?.imageUrl ??
      null;
    const imageUrl = sanitizeExternalUrl(rawImageUrl);

    const bestDiscountOffer = offers.reduce<SearchResultItem | null>((best, o) => {
      if (!o.discountPct || o.discountPct <= 0) return best;
      if (!best || (best.discountPct ?? 0) < o.discountPct) return o;
      return best;
    }, null);

    groups.push({
      groupId: groupKey,
      productId: firstWithProduct?.id ?? null,
      title: representativeTitle,
      brand,
      imageUrl,
      presentationUnit: firstWithProduct?.presentationUnit ?? null,
      quantity: firstWithProduct?.quantity ?? null,
      merchantCount,
      minPrice: first.unitPrice,
      maxPrice: last.unitPrice,
      previousPrice: first.previousPrice ?? bestDiscountOffer?.previousPrice ?? null,
      maxDiscountPct: bestDiscountOffer?.discountPct ?? null,
      currency: first.currency,
      minUnitPrice,
      offers,
    });
  }

  return groups;
}

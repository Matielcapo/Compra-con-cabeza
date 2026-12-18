import {
  normalizeArgentineMeasure,
  normalizeUnitToken,
} from "@/modules/catalog";

import type { ComparableUnitPrice } from "./types";

/**
 * Calcula un precio unitario comparable por kg, litro o unidad a partir del precio
 * de la publicación y la presentación normalizada (del producto o inferida del título).
 */
export function computeComparableUnitPrice(input: {
  readonly price: string | number;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | number | null;
  readonly rawTitle?: string;
}): ComparableUnitPrice | null {
  const numericPrice =
    typeof input.price === "number"
      ? input.price
      : Number(String(input.price).replace(",", "."));
  if (!Number.isFinite(numericPrice) || numericPrice < 0) return null;

  let unit = normalizeUnitToken(input.presentationUnit);
  let qty =
    input.quantity !== null && input.quantity !== undefined
      ? Number(String(input.quantity).replace(",", "."))
      : Number.NaN;

  if (!unit || !Number.isFinite(qty) || qty <= 0) {
    const inferred = normalizeArgentineMeasure({ title: input.rawTitle });
    if (!inferred) return null;
    unit = inferred.presentationUnit;
    qty = inferred.numericQuantity;
    if (inferred.packCount && inferred.packCount > 1 && unit !== "pack") {
      qty *= inferred.packCount;
    }
  }

  let baseUnit: "kg" | "l" | "u";
  let baseQty: number;

  if (unit === "kg") {
    baseUnit = "kg";
    baseQty = qty;
  } else if (unit === "g") {
    baseUnit = "kg";
    baseQty = qty / 1000;
  } else if (unit === "l") {
    baseUnit = "l";
    baseQty = qty;
  } else if (unit === "ml") {
    baseUnit = "l";
    baseQty = qty / 1000;
  } else {
    baseUnit = "u";
    baseQty = qty;
  }

  if (!Number.isFinite(baseQty) || baseQty <= 0) return null;
  const comparable = numericPrice / baseQty;
  if (!Number.isFinite(comparable)) return null;

  const rounded = Math.round(comparable * 100) / 100;
  const formattedPrice = rounded.toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return {
    price: rounded,
    baseUnit,
    formatted: `$ ${formattedPrice} / ${baseUnit}`,
  };
}

import {
  normalizeArgentineMeasure,
  normalizeUnitToken,
} from "@/modules/catalog";

import type { ComparableUnitPrice } from "./types";

function normalizeForContainerCheck(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const CONTAINER_START_REGEX =
  /^(?:(?:baz\.?|set|juego(?:\s+de)?|pack)\s+)?(?:tazas?|tazon(?:es)?|vasos?|copas?|jarras?|jarros?|mugs?|bowls?|baldes?|tuppers?|hermeticos?|termos?|cantimploras?|mamaderas?|conservadoras?|ollas?|cacerolas?|sartenes?|pavas?|cafeteras?|ensaladeras?|compoteras?|recipientes?|cestos?|canastos?|macetas?|floreros?)\b/;

const CONTAINER_ANYWHERE_REGEX =
  /\b(?:tazas?|tazon(?:es)?|vasos?|copas?|jarras?|jarros?|mugs?|bowls?|baldes?|tuppers?|hermeticos?|termos?|cantimploras?|mamaderas?|conservadoras?|ollas?|cacerolas?|sartenes?|pavas?|cafeteras?|ensaladeras?|compoteras?|recipientes?|cestos?|canastos?|macetas?|floreros?)\b/;

const REUSABLE_BOTTLE_REGEX =
  /^(?:(?:baz\.?|set)\s+)?botellas?\b.*\b(?:deportiv\w*|termic\w*|acero|plasti\w*|vidrio|aluminio|silicona|reutiliz\w*|vacia|pico|infusor|tritan)\b|\bbotellas?\s+(?:deportiv\w*|termic\w*|vacia|de\s+acero|de\s+plastico|reutiliz\w*)\b|\bbidon(?:es)?\s+vacios?\b/;

const CONSUMABLE_PRODUCT_REGEX =
  /\b(?:chocolate|choco|cacao|sopa|postre|helado|dulce|gomitas?|caramelos?|limpiador\w*|lavandina|detergente|jabon|desinfectante|suavizante|shampoo|acondicionador|crema|aceite|vinagre|vino|cerveza|gaseosa|agua|jugo|leche|yogur|manteca|queso|arroz|fideos?|harina|azucar|yerba|cafe|te|torta|bizcochuelo|mermelada|miel|salsa|mayonesa|ketchup|mostaza|combo)\b/;

/**
 * Detecta artículos reutilizables de bazar/envases cuya medida en ml/L/g indica
 * capacidad del recipiente y no contenido consumible (ej. "Taza Plastica Color 300ML",
 * "Vaso Juliana 250cc", "Botella Okey Deportiva 550 Ml", "BALDE TREYE 14LT").
 * Preserva consumibles legítimos como "Chocolate Águila Taza 100 Gr" o "Postre Nucrem balde 5.5Kg".
 */
export function isNonConsumableContainerTitle(
  rawTitle?: string | null
): boolean {
  if (!rawTitle) return false;
  const normalized = normalizeForContainerCheck(rawTitle);
  if (!normalized) return false;

  if (REUSABLE_BOTTLE_REGEX.test(normalized)) {
    return true;
  }

  if (CONTAINER_START_REGEX.test(normalized)) {
    return true;
  }

  if (
    CONTAINER_ANYWHERE_REGEX.test(normalized) &&
    !CONSUMABLE_PRODUCT_REGEX.test(normalized)
  ) {
    return true;
  }

  return false;
}

export const ATYPICAL_ORIGIN_UNIT_FLAG = "unidad_atipica_origen";

/**
 * Calcula un precio unitario comparable por kg, litro o unidad a partir del precio
 * de la publicación y la presentación del título propio (con fallback a la del producto).
 * Priorizar `rawTitle` evita mezclar el título de un comercio (ej. "10 Gr") con el peso
 * parseado de otro comercio compartido por EAN-13 (ej. "7 g").
 * Suprime el cálculo de `$/kg` / `$/l` cuando existe bandera `unidad_atipica_origen`
 * o una unidad de origen claramente absurda (ej. `500 kg` a `$ 3.359,88` -> `$ 6,72 / kg`).
 */
export function computeComparableUnitPrice(input: {
  readonly price: string | number;
  readonly presentationUnit?: string | null;
  readonly quantity?: string | number | null;
  readonly rawTitle?: string;
  readonly qualityFlags?: readonly string[] | null;
}): ComparableUnitPrice | null {
  if (input.qualityFlags?.includes(ATYPICAL_ORIGIN_UNIT_FLAG)) {
    return null;
  }
  const numericPrice =
    typeof input.price === "number"
      ? input.price
      : Number(String(input.price).replace(",", "."));
  if (!Number.isFinite(numericPrice) || numericPrice < 0) return null;

  let unit: ReturnType<typeof normalizeUnitToken> = null;
  let qty = Number.NaN;

  // 1. Priorizar siempre la presentación explícita del título mostrado para garantizar coherencia visual
  const inferredFromTitle = input.rawTitle
    ? normalizeArgentineMeasure({ title: input.rawTitle })
    : null;
  if (inferredFromTitle) {
    unit = inferredFromTitle.presentationUnit;
    qty = inferredFromTitle.numericQuantity;
    if (
      inferredFromTitle.packCount &&
      inferredFromTitle.packCount > 1 &&
      unit !== "pack"
    ) {
      qty *= inferredFromTitle.packCount;
    }
  }

  // 2. Fallback a la presentación del producto normalizado solo si el título no informó medida
  if (!unit || !Number.isFinite(qty) || qty <= 0) {
    unit = normalizeUnitToken(input.presentationUnit);
    qty =
      input.quantity !== null && input.quantity !== undefined
        ? Number(String(input.quantity).replace(",", "."))
        : Number.NaN;
  }

  if (!unit || !Number.isFinite(qty) || qty <= 0) return null;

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

  // No mostrar $/l ni $/kg cuando la capacidad pertenece a un recipiente reutilizable de bazar
  if (
    (baseUnit === "l" || baseUnit === "kg") &&
    isNonConsumableContainerTitle(input.rawTitle)
  ) {
    return null;
  }

  if (!Number.isFinite(baseQty) || baseQty <= 0) return null;
  const comparable = numericPrice / baseQty;
  if (!Number.isFinite(comparable)) return null;

  // Resguardo ante unidad absurda en CSV origen (ej. "YERBA LIEBIG 500 kg" -> $6,72/kg o "CREMA X200L" -> $18,20/l)
  if ((unit === "kg" || unit === "l") && qty >= 50 && comparable < 50) {
    return null;
  }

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

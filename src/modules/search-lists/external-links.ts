/**
 * Utilidades seguras para URLs externas de comercios, productos, mapas de sucursales
 * y generación de texto para copiar la lista de compras.
 */

export function sanitizeExternalUrl(
  url: string | null | undefined
): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname || parsed.hostname.length < 3) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Extrae el origen oficial limpio de una URL (`https://dominio.com`),
 * evitando usar por error una página de producto como enlace principal de la tienda.
 */
export function extractStoreOriginUrl(
  url: string | null | undefined
): string | null {
  const safe = sanitizeExternalUrl(url);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Devuelve la URL de página de producto únicamente si apunta a una ruta real
 * de artículo (no a la portada raíz `/` del comercio, como ocurre en registros SEPA).
 */
export function extractProductUrl(
  sourceUrl: string | null | undefined
): string | null {
  const safe = sanitizeExternalUrl(sourceUrl);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    if (!cleanPath && !parsed.search) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export interface BranchMapQueryInput {
  readonly merchantName: string;
  readonly addressLine?: string | null;
  readonly locality?: string | null;
  readonly province?: string | null;
}

/**
 * Construye un enlace seguro a Google Maps para ubicar la sucursal física.
 */
export function buildGoogleMapsBranchUrl(
  input: BranchMapQueryInput
): string | null {
  const name = input.merchantName.trim();
  if (!name) return null;

  const parts = [
    name,
    input.addressLine?.trim() ?? "",
    input.locality?.trim() ?? "",
    input.province?.trim() ?? "",
    "Argentina",
  ].filter((p) => p.length > 0);

  if (parts.length < 2) return null;

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    parts.join(", ")
  )}`;
}

export interface CopyableListLine {
  readonly title: string;
  readonly quantity: number;
  readonly lineSubtotalFormatted: string;
}

export interface CopyShoppingListInput {
  readonly storeName: string;
  readonly lines: readonly CopyableListLine[];
  readonly totalFormatted: string;
  readonly shippingNote?: string | null;
  readonly missingCount?: number;
}

/**
 * Genera texto plano limpio para copiar al portapapeles la compra de un comercio.
 */
export function buildCopyShoppingListText(
  input: CopyShoppingListInput
): string {
  const header = `Lista para ${input.storeName}`;
  const itemLines = input.lines.map(
    (l) => `- ${l.quantity}× ${l.title} — ${l.lineSubtotalFormatted}`
  );
  const totalSuffix = input.shippingNote ? ` (${input.shippingNote})` : "";
  const footerLines = [`Total estimado: ${input.totalFormatted}${totalSuffix}`];

  if (input.missingCount && input.missingCount > 0) {
    footerLines.push(
      `Faltantes en este comercio: ${input.missingCount} ${
        input.missingCount === 1 ? "producto" : "productos"
      }`
    );
  }

  return [header, ...itemLines, ...footerLines].join("\n");
}

/**
 * Hosts VTEX verificados con respuesta HTTP 200 directa a `/checkout/#/cart`
 * usando `/checkout/cart/add?sku=<itemId>&qty=<qty>&seller=1&sc=1`.
 */
const VERIFIED_VTEX_CART_HOSTS = new Set([
  "diaonline.supermercadosdia.com.ar",
  "www.masonline.com.ar",
  "www.thefoodmarket.com.ar",
  "www.farmacity.com",
  "www.simplicity.com.ar",
  "www.farmaonline.com",
]);

/**
 * Hosts WooCommerce verificados con respuesta HTTP 200 limpia (sin error de
 * variación/seguridad) usando `/?add-to-cart=<wcId>&quantity=<qty>`.
 */
const VERIFIED_WOOCOMMERCE_CART_HOSTS = new Set([
  "companiadegolosinas.com",
  "kiosco.ar",
]);

export interface VerifiedCartAddInput {
  readonly merchantUrl?: string | null;
  readonly sourceUrl?: string | null;
  readonly externalId?: string | null;
  readonly wcId?: string | number | null;
  readonly quantity?: number;
}

/**
 * Construye un enlace seguro de agregado directo al carrito ÚNICAMENTE para
 * tiendas verificadas en vivo y con identificador numérico válido.
 * En el resto de las tiendas devuelve `null` (manteniendo el link a la página del producto).
 */
export function buildVerifiedCartAddUrl(
  input: VerifiedCartAddInput
): string | null {
  const origin =
    extractStoreOriginUrl(input.merchantUrl) ??
    extractStoreOriginUrl(input.sourceUrl);
  if (!origin) return null;

  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }

  const safeQty =
    typeof input.quantity === "number" &&
    Number.isFinite(input.quantity) &&
    input.quantity >= 1
      ? Math.min(99, Math.round(input.quantity))
      : 1;

  if (VERIFIED_VTEX_CART_HOSTS.has(host)) {
    const rawExt = (input.externalId ?? "").trim();
    if (!/^\d+$/.test(rawExt)) return null;
    const itemId = rawExt.replace(/^0+/, "");
    if (!itemId) return null;
    return `${origin}/checkout/cart/add?sku=${encodeURIComponent(itemId)}&qty=${safeQty}&seller=1&sc=1`;
  }

  if (VERIFIED_WOOCOMMERCE_CART_HOSTS.has(host)) {
    const rawWc =
      input.wcId !== null && input.wcId !== undefined
        ? String(input.wcId).trim()
        : "";
    if (!/^\d+$/.test(rawWc) || rawWc === "0") return null;
    return `${origin}/?add-to-cart=${encodeURIComponent(rawWc)}&quantity=${safeQty}`;
  }

  return null;
}


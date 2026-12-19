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

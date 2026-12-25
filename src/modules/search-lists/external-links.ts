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

export type VtexCartMode = "vtex_direct" | "vtex_requires_login";

export interface VtexCartHostConfig {
  readonly mode: VtexCartMode;
  readonly enabled: boolean;
  readonly requiresLogin: boolean;
}

/**
 * Fuente única de verdad para soporte de carrito VTEX (`/checkout/cart/add`)
 * matcheado por hostname normalizado (sin `www.`).
 * Jumbo, Disco, Vea y tiendas no-VTEX quedan explícitamente fuera de esta lista.
 */
export const VTEX_CART_ALLOWLIST: Readonly<Record<string, VtexCartHostConfig>> = {
  // Directos (11)
  "masonline.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "cordiez.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "toledodigital.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "josimar.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "thefoodmarket.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "farmaplus.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "farmacity.com": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "farmaonline.com": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "simplicity.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "perfumeriaspigmento.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  "puppis.com.ar": { mode: "vtex_direct", enabled: true, requiresLogin: false },
  // Con login/mail (2) — Carrefour apagado temporalmente hasta resolver ordenamiento de sku/qty
  "carrefour.com.ar": { mode: "vtex_requires_login", enabled: false, requiresLogin: true },
  "diaonline.supermercadosdia.com.ar": { mode: "vtex_requires_login", enabled: true, requiresLogin: true },
};

/**
 * Hosts WooCommerce verificados con respuesta HTTP 200 limpia (sin error de
 * variación/seguridad) usando `/?add-to-cart=<wcId>&quantity=<qty>` (solo 1 ítem).
 */
const VERIFIED_WOOCOMMERCE_CART_HOSTS = new Set([
  "companiadegolosinas.com",
  "kiosco.ar",
]);

export const MAX_VTEX_CART_URL_LENGTH = 1800;

export function normalizeCartHost(urlOrHost: string | null | undefined): string | null {
  if (typeof urlOrHost !== "string") return null;
  const trimmed = urlOrHost.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    return host.length >= 3 ? host : null;
  } catch {
    return null;
  }
}

export function getVtexCartHostConfig(
  urlOrHost: string | null | undefined
): VtexCartHostConfig | null {
  const host = normalizeCartHost(urlOrHost);
  if (!host) return null;
  const cfg = VTEX_CART_ALLOWLIST[host];
  if (!cfg || !cfg.enabled) return null;
  return cfg;
}

function asTrimmedIdString(value: unknown): string | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === "string") {
    const t = value.trim();
    return t.length > 0 ? t : null;
  }
  return null;
}

export interface VtexResolvedCartItem {
  readonly sku: string;
  readonly qty: number;
  readonly seller: string;
  readonly sc: string;
}

export interface VtexCartItemInput {
  readonly externalId?: string | null;
  readonly rawData?: Record<string, unknown> | null;
  readonly quantity?: number;
  readonly sku?: string | null;
  readonly seller?: string | null;
  readonly sc?: string | null;
}

/**
 * Resuelve `sku`, `seller` y `sc` de forma estricta:
 * - `sku`: `sku` -> `rawData.itemId` -> `rawData.skuId` -> `externalId` (estrictamente `/^\d+$/`, sin ceros a la izquierda).
 * - `seller`: `seller` -> `rawData.seller` -> `rawData.sellerId` -> `"1"`.
 * - `sc`: `sc` -> `rawData.sc` -> `"1"`.
 */
export function resolveVtexCartItemParams(
  input: VtexCartItemInput
): VtexResolvedCartItem | null {
  const rawCandidate =
    asTrimmedIdString(input.sku) ??
    asTrimmedIdString(input.rawData?.itemId) ??
    asTrimmedIdString(input.rawData?.skuId) ??
    asTrimmedIdString(input.externalId);

  if (!rawCandidate || !/^\d+$/.test(rawCandidate)) {
    return null;
  }
  const sku = rawCandidate.replace(/^0+/, "");
  if (!sku) return null;

  const qty =
    typeof input.quantity === "number" &&
    Number.isFinite(input.quantity) &&
    input.quantity >= 1
      ? Math.min(99, Math.round(input.quantity))
      : 1;

  const sellerRaw =
    asTrimmedIdString(input.seller) ??
    asTrimmedIdString(input.rawData?.seller) ??
    asTrimmedIdString(input.rawData?.sellerId);
  const seller = sellerRaw && /^[a-z0-9_-]+$/i.test(sellerRaw) ? sellerRaw : "1";

  const scRaw =
    asTrimmedIdString(input.sc) ?? asTrimmedIdString(input.rawData?.sc);
  const sc = scRaw && /^\d+$/.test(scRaw) ? scRaw : "1";

  return { sku, qty, seller, sc };
}

export interface VtexMultiSkuCartResult {
  readonly supported: boolean;
  readonly mode: VtexCartMode | null;
  readonly requiresLogin: boolean;
  readonly cartUrl: string | null;
  readonly cartUrls: readonly string[];
  readonly includedCount: number;
  readonly omittedCount: number;
}

/**
 * Construye una o más URLs `/checkout/cart/add` multi-SKU para tiendas en `VTEX_CART_ALLOWLIST`.
 * Si la lista supera `MAX_VTEX_CART_URL_LENGTH`, la divide en tandas seguras.
 * Si la tienda no está habilitada o ningún ítem tiene SKU numérico válido, devuelve `cartUrl: null`.
 */
export function buildVtexMultiSkuCart(
  merchantOrSourceUrl: string | null | undefined,
  items: readonly VtexCartItemInput[],
  maxUrlLength: number = MAX_VTEX_CART_URL_LENGTH
): VtexMultiSkuCartResult {
  const origin = extractStoreOriginUrl(merchantOrSourceUrl);
  const cfg = origin ? getVtexCartHostConfig(origin) : null;
  if (!origin || !cfg) {
    return {
      supported: false,
      mode: null,
      requiresLogin: false,
      cartUrl: null,
      cartUrls: [],
      includedCount: 0,
      omittedCount: items.length,
    };
  }

  const validItems: VtexResolvedCartItem[] = [];
  let omittedCount = 0;

  for (const item of items) {
    const resolved = resolveVtexCartItemParams(item);
    if (resolved) {
      validItems.push(resolved);
    } else {
      omittedCount += 1;
    }
  }

  if (validItems.length === 0) {
    return {
      supported: true,
      mode: cfg.mode,
      requiresLogin: cfg.requiresLogin,
      cartUrl: null,
      cartUrls: [],
      includedCount: 0,
      omittedCount,
    };
  }

  const basePrefix = `${origin}/checkout/cart/add?`;
  const sc = validItems[0].sc;
  const suffix = `&redirect=true&sc=${encodeURIComponent(sc)}`;
  const cartUrls: string[] = [];
  let currentParts: string[] = [];
  let currentLength = basePrefix.length + suffix.length;

  for (const it of validItems) {
    const segment = `sku=${encodeURIComponent(it.sku)}&qty=${it.qty}&seller=${encodeURIComponent(it.seller)}`;
    const addedLen = (currentParts.length > 0 ? 1 : 0) + segment.length;
    if (currentParts.length > 0 && currentLength + addedLen > maxUrlLength) {
      cartUrls.push(`${basePrefix}${currentParts.join("&")}${suffix}`);
      currentParts = [segment];
      currentLength = basePrefix.length + suffix.length + segment.length;
    } else {
      currentParts.push(segment);
      currentLength += addedLen;
    }
  }
  if (currentParts.length > 0) {
    cartUrls.push(`${basePrefix}${currentParts.join("&")}${suffix}`);
  }

  return {
    supported: true,
    mode: cfg.mode,
    requiresLogin: cfg.requiresLogin,
    cartUrl: cartUrls[0] ?? null,
    cartUrls,
    includedCount: validItems.length,
    omittedCount,
  };
}

export interface VerifiedCartAddInput {
  readonly merchantUrl?: string | null;
  readonly sourceUrl?: string | null;
  readonly externalId?: string | null;
  readonly rawData?: Record<string, unknown> | null;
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

  const vtexCfg = getVtexCartHostConfig(origin);
  if (vtexCfg) {
    const res = buildVtexMultiSkuCart(origin, [
      {
        externalId: input.externalId,
        rawData: input.rawData,
        quantity: input.quantity,
      },
    ]);
    return res.cartUrl;
  }

  const host = normalizeCartHost(origin);
  if (host && VERIFIED_WOOCOMMERCE_CART_HOSTS.has(host)) {
    const safeQty =
      typeof input.quantity === "number" &&
      Number.isFinite(input.quantity) &&
      input.quantity >= 1
        ? Math.min(99, Math.round(input.quantity))
        : 1;
    const rawWc =
      input.wcId !== null && input.wcId !== undefined
        ? String(input.wcId).trim()
        : "";
    if (!/^\d+$/.test(rawWc) || rawWc === "0") return null;
    return `${origin}/?add-to-cart=${encodeURIComponent(rawWc)}&quantity=${safeQty}`;
  }

  return null;
}


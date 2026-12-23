import { XMLParser } from "fast-xml-parser";

import {
  extractJsonLdBlocksFromHtml,
  isPathAllowedByRobots,
  parseRobotsTxt,
  validateOutboundUrl,
} from "./adapters";

export type DetectedStorePlatform =
  | "vtex"
  | "woocommerce_store_api"
  | "tiendanube"
  | "shopify"
  | "sitemap_jsonld"
  | "unknown";

export interface StoreProbeResult {
  readonly inputUrl: string;
  readonly origin: string;
  readonly robotsTxt: {
    readonly reachable: boolean;
    readonly status: number | null;
    readonly crawlDelaySec: number | null;
    readonly sitemapUrls: readonly string[];
    readonly blocksRoot: boolean;
    readonly blocksApiCatalog: boolean;
  };
  readonly platform: DetectedStorePlatform;
  readonly homepageStatus: number | null;
  readonly publicApi: {
    readonly kind: "vtex_catalog_pub" | "woocommerce_store_api" | "shopify_products_json" | null;
    readonly endpoint: string | null;
    readonly status: number | null;
    readonly sampleCount: number;
    readonly hasEan13: boolean;
    readonly hasStockSignal: boolean;
    readonly sampleGtin: string | null;
  };
  readonly sitemap: {
    readonly url: string | null;
    readonly status: number | null;
    readonly kind: "urlset" | "sitemapindex" | "unknown";
    readonly estimatedEntries: number;
    readonly hasLastmod: boolean;
    readonly sampleProductUrl: string | null;
  };
  readonly sampleProduct: {
    readonly url: string | null;
    readonly status: number | null;
    readonly hasJsonLdProduct: boolean;
    readonly hasPrice: boolean;
    readonly hasEan13: boolean;
    readonly sampleGtin: string | null;
    readonly availability: string | null;
  };
  readonly recommendedConnector:
    | "woocommerce-store-api"
    | "sitemap-jsonld"
    | "schema-org-jsonld"
    | "blocked_or_incompatible";
  readonly notes: readonly string[];
}

export interface DeclarativeStoreDefinition {
  readonly key: string;
  readonly name: string;
  readonly origin: string;
  readonly platform: DetectedStorePlatform;
  readonly connectorKey: "woocommerce-store-api" | "sitemap-jsonld" | "schema-org-jsonld";
  readonly sourceType: string;
  readonly establishmentTypeHint: string;
  readonly sitemapUrl?: string;
  readonly includePatterns?: readonly string[];
  readonly excludePatterns?: readonly string[];
  readonly maxUrlsPerRun?: number;
  readonly delayMs?: number;
  readonly prioritizeDailyGrocery?: boolean;
  readonly verifiedAddToCart?: "vtex" | "vtex_direct" | "vtex_requires_login" | "woocommerce" | null;
}

const PROBE_UA = "ComparadorPreciosAR/1.0 (open price aggregator; polite probe)";
const DEFAULT_TIMEOUT_MS = 12_000;

export function detectPlatformFromHtmlAndHeaders(
  html: string,
  headers: Headers
): DetectedStorePlatform {
  const poweredBy = (headers.get("x-powered-by") ?? "").toLowerCase();
  const server = (headers.get("server") ?? "").toLowerCase();
  const lower = html.toLowerCase();

  if (
    lower.includes("vtexassets.com") ||
    lower.includes("vteximg.com.br") ||
    lower.includes("__runtime__") && lower.includes("vtex") ||
    headers.has("x-vtex-janus-router-backend-app")
  ) {
    return "vtex";
  }
  if (
    lower.includes("tiendanube.com") ||
    lower.includes("nuvemshop") ||
    lower.includes("d26lpennugtm8s.cloudfront.net") ||
    lower.includes("acdn.mitiendanube.com")
  ) {
    return "tiendanube";
  }
  if (
    lower.includes("cdn.shopify.com") ||
    headers.has("x-shopify-stage") ||
    poweredBy.includes("shopify")
  ) {
    return "shopify";
  }
  if (
    lower.includes("wp-content/plugins/woocommerce") ||
    lower.includes("woocommerce")
  ) {
    return "woocommerce_store_api";
  }
  if (server.includes("cloudflare") && lower.includes("just a moment")) {
    return "unknown";
  }
  return "sitemap_jsonld";
}

export function extractSampleGtinFromText(text: string): string | null {
  const m779 = text.match(/\b(779\d{10})\b/);
  if (m779) return m779[1];
  const mAny = text.match(/"(?:ean|gtin13|gtin|sku)"\s*:\s*"(\d{12,14})"/i);
  if (mAny) return mAny[1];
  return null;
}

async function safeFetch(
  url: string,
  fetchFn: typeof fetch,
  accept = "text/html,application/json,application/xml,*/*"
): Promise<{ ok: boolean; status: number; text: string; headers: Headers } | null> {
  const ssrf = validateOutboundUrl(url);
  if (!ssrf.valid) return null;
  try {
    const res = await fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": PROBE_UA,
        Accept: accept,
      },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, headers: res.headers };
  } catch {
    return null;
  }
}

export async function probeStoreUrl(
  rawUrl: string,
  deps?: { readonly fetchFn?: typeof fetch }
): Promise<StoreProbeResult> {
  const fetchFn = deps?.fetchFn ?? fetch;
  const parsed = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
  const origin = parsed.origin;
  const notes: string[] = [];

  // 1. robots.txt
  const robotsRes = await safeFetch(`${origin}/robots.txt`, fetchFn, "text/plain,*/*");
  let sitemapUrls: string[] = [];
  let crawlDelaySec: number | null = null;
  let blocksRoot = false;
  let blocksApiCatalog = false;

  if (robotsRes && robotsRes.ok) {
    const parsedRobots = parseRobotsTxt(robotsRes.text);
    crawlDelaySec =
      typeof parsedRobots.crawlDelayMs === "number"
        ? Math.round(parsedRobots.crawlDelayMs / 1000)
        : null;
    blocksRoot = !isPathAllowedByRobots("/", parsedRobots);
    blocksApiCatalog = !isPathAllowedByRobots(
      "/api/catalog_system/pub/products/search",
      parsedRobots
    );
    sitemapUrls = [...robotsRes.text.matchAll(/^Sitemap:\s*(\S+)/gim)].map((m) =>
      m[1].trim()
    );
  } else {
    notes.push(`robots.txt no accesible (HTTP ${robotsRes?.status ?? "error"}).`);
  }

  // 2. Homepage (detección de plataforma)
  const homeRes = await safeFetch(origin, fetchFn);
  const homepageStatus = homeRes?.status ?? null;
  let platform: DetectedStorePlatform = "unknown";
  if (homeRes && homeRes.ok) {
    platform = detectPlatformFromHtmlAndHeaders(homeRes.text, homeRes.headers);
  } else {
    notes.push(`Homepage devolvió HTTP ${homepageStatus ?? "error"}.`);
  }

  // 3. Probar API pública paginada según plataforma (1 solo request liviano, respetando robots.txt)
  const publicApi: {
    kind: "vtex_catalog_pub" | "woocommerce_store_api" | "shopify_products_json" | null;
    endpoint: string | null;
    status: number | null;
    sampleCount: number;
    hasEan13: boolean;
    hasStockSignal: boolean;
    sampleGtin: string | null;
  } = {
    kind: null,
    endpoint: null,
    status: null,
    sampleCount: 0,
    hasEan13: false,
    hasStockSignal: false,
    sampleGtin: null,
  };

  if (platform === "vtex" && !blocksApiCatalog) {
    const ep = `${origin}/api/catalog_system/pub/products/search?_from=0&_to=4`;
    const apiRes = await safeFetch(ep, fetchFn, "application/json");
    publicApi.kind = "vtex_catalog_pub";
    publicApi.endpoint = ep;
    publicApi.status = apiRes?.status ?? null;
    if (apiRes && (apiRes.status === 200 || apiRes.status === 206)) {
      try {
        const arr = JSON.parse(apiRes.text) as unknown;
        if (Array.isArray(arr) && arr.length > 0) {
          publicApi.sampleCount = arr.length;
          publicApi.sampleGtin = extractSampleGtinFromText(apiRes.text);
          publicApi.hasEan13 = Boolean(publicApi.sampleGtin);
          publicApi.hasStockSignal =
            apiRes.text.includes("IsAvailable") ||
            apiRes.text.includes("AvailableQuantity");
        }
      } catch {
        notes.push("VTEX catalog API devolvió JSON no parseable.");
      }
    }
  } else if (platform === "woocommerce_store_api") {
    const ep = `${origin}/wp-json/wc/store/v1/products?per_page=5&page=1`;
    const apiRes = await safeFetch(ep, fetchFn, "application/json");
    publicApi.kind = "woocommerce_store_api";
    publicApi.endpoint = ep;
    publicApi.status = apiRes?.status ?? null;
    if (apiRes && apiRes.ok) {
      try {
        const arr = JSON.parse(apiRes.text) as unknown;
        if (Array.isArray(arr) && arr.length > 0) {
          publicApi.sampleCount = arr.length;
          publicApi.sampleGtin = extractSampleGtinFromText(apiRes.text);
          publicApi.hasEan13 = Boolean(publicApi.sampleGtin);
          publicApi.hasStockSignal = apiRes.text.includes("is_in_stock");
        }
      } catch {
        notes.push("WooCommerce Store API no devolvió JSON válido.");
      }
    }
  } else if (platform === "shopify") {
    const ep = `${origin}/products.json?limit=5`;
    const apiRes = await safeFetch(ep, fetchFn, "application/json");
    publicApi.kind = "shopify_products_json";
    publicApi.endpoint = ep;
    publicApi.status = apiRes?.status ?? null;
    if (apiRes && apiRes.ok) {
      try {
        const parsedJson = JSON.parse(apiRes.text) as { products?: unknown[] };
        if (Array.isArray(parsedJson.products)) {
          publicApi.sampleCount = parsedJson.products.length;
          publicApi.sampleGtin = extractSampleGtinFromText(apiRes.text);
          publicApi.hasEan13 = Boolean(publicApi.sampleGtin);
          publicApi.hasStockSignal = apiRes.text.includes("available");
        }
      } catch {
        notes.push("Shopify products.json no devolvió JSON válido.");
      }
    }
  }

  // 4. Probar Sitemap (1 request)
  const sitemapCandidate = sitemapUrls[0] ?? `${origin}/sitemap.xml`;
  const smRes = await safeFetch(sitemapCandidate, fetchFn, "application/xml,text/xml,*/*");
  let smKind: "urlset" | "sitemapindex" | "unknown" = "unknown";
  let estimatedEntries = 0;
  let hasLastmod = false;
  let sampleProductUrl: string | null = null;

  if (smRes && smRes.ok && smRes.text.includes("<")) {
    hasLastmod = /<lastmod>/i.test(smRes.text);
    const xmlParser = new XMLParser({ ignoreAttributes: true });
    try {
      const xml = xmlParser.parse(smRes.text) as Record<string, unknown>;
      if (xml.sitemapindex && typeof xml.sitemapindex === "object") {
        smKind = "sitemapindex";
        const smList = (xml.sitemapindex as { sitemap?: unknown }).sitemap;
        const arr = Array.isArray(smList) ? smList : smList ? [smList] : [];
        estimatedEntries = arr.length;
      } else if (xml.urlset && typeof xml.urlset === "object") {
        smKind = "urlset";
        const uList = (xml.urlset as { url?: unknown }).url;
        const arr = Array.isArray(uList) ? uList : uList ? [uList] : [];
        estimatedEntries = arr.length;
        const prodMatch = arr.find((entry) => {
          const loc =
            entry && typeof entry === "object" && "loc" in entry
              ? String((entry as { loc: unknown }).loc)
              : "";
          return /\/(producto|productos)\/|\/p$/i.test(loc);
        });
        if (prodMatch && typeof prodMatch === "object" && "loc" in prodMatch) {
          sampleProductUrl = String((prodMatch as { loc: unknown }).loc);
        }
      }
    } catch {
      notes.push("No se pudo parsear sitemap XML.");
    }
  }

  // 5. Muestra de 1 página de producto (si encontramos sampleProductUrl)
  const sampleProduct = {
    url: sampleProductUrl,
    status: null as number | null,
    hasJsonLdProduct: false,
    hasPrice: false,
    hasEan13: false,
    sampleGtin: null as string | null,
    availability: null as string | null,
  };

  if (sampleProductUrl && !blocksRoot) {
    const pRes = await safeFetch(sampleProductUrl, fetchFn);
    sampleProduct.status = pRes?.status ?? null;
    if (pRes && pRes.ok) {
      const ldObjs = extractJsonLdBlocksFromHtml(pRes.text);
      const ldText = JSON.stringify(ldObjs);
      sampleProduct.hasJsonLdProduct = /"@type"\s*:\s*"Product"/i.test(ldText);
      sampleProduct.hasPrice = /"price"\s*:/i.test(ldText);
      sampleProduct.sampleGtin = extractSampleGtinFromText(pRes.text);
      sampleProduct.hasEan13 = Boolean(sampleProduct.sampleGtin);
      const availMatch = ldText.match(/"availability"\s*:\s*"([^"]+)"/i);
      sampleProduct.availability = availMatch ? availMatch[1] : null;
    }
  }

  let recommendedConnector: StoreProbeResult["recommendedConnector"] =
    "blocked_or_incompatible";
  if (
    publicApi.kind === "woocommerce_store_api" &&
    publicApi.status === 200 &&
    publicApi.sampleCount > 0
  ) {
    recommendedConnector = "woocommerce-store-api";
  } else if (
    !blocksRoot &&
    smRes?.ok &&
    (smKind === "sitemapindex" || smKind === "urlset")
  ) {
    recommendedConnector = "sitemap-jsonld";
  } else if (sampleProduct.hasJsonLdProduct && sampleProduct.hasPrice) {
    recommendedConnector = "schema-org-jsonld";
  }

  return {
    inputUrl: rawUrl,
    origin,
    robotsTxt: {
      reachable: Boolean(robotsRes?.ok),
      status: robotsRes?.status ?? null,
      crawlDelaySec,
      sitemapUrls: sitemapUrls.slice(0, 10),
      blocksRoot,
      blocksApiCatalog,
    },
    platform,
    homepageStatus,
    publicApi,
    sitemap: {
      url: sitemapCandidate,
      status: smRes?.status ?? null,
      kind: smKind,
      estimatedEntries,
      hasLastmod,
      sampleProductUrl,
    },
    sampleProduct,
    recommendedConnector,
    notes,
  };
}

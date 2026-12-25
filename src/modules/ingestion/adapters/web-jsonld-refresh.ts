import type {
  AvailabilityStatus,
  DataOrigin,
  VerificationStatus,
} from "@/modules/db/schema/enums";

import type {
  ConfigValidationResult,
  ConnectorAdapter,
  ConnectorMetadata,
  IngestionBatch,
  IngestionContext,
  RawListingRecord,
  RawMerchantRecord,
  SourceConfig,
} from "../contracts";
import {
  asNonEmptyString,
  decodeHtmlEntities,
  type FetchLike,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
  normalizeGtin,
  parseAvailabilityStatus,
  parseMoneyString,
} from "./helpers";
import { extractJsonLdBlocksFromHtml } from "./schema-org-jsonld";
import { isPathAllowedByRobots, parseRobotsTxt } from "./sitemap-jsonld";
import { validateOutboundUrl } from "./ssrf";

export interface TrackedRefreshListing {
  readonly externalId: string | null;
  readonly sourceUrl: string;
  readonly rawTitle: string;
}

export interface WebJsonLdRefreshConfig extends SourceConfig {
  readonly baseUrl: string;
  readonly merchantName: string;
  readonly merchantExternalRef: string;
  readonly merchantTypeHint?: string;
  readonly websiteUrl?: string;
  readonly origen: DataOrigin;
  readonly defaultVerificacion: VerificationStatus;
  /** Pausa cortés entre páginas en ms (default: 400). */
  readonly delayMs?: number;
  /** Timeout HTTP por página en ms (default: 12000). */
  readonly timeoutMs?: number;
  /** Máximo de URLs a refrescar por corrida (default: 300). */
  readonly maxUrlsPerRun?: number;
  readonly respectRobotsTxt?: boolean;
  /** Inyectado en memoria por `IngestionRunner.runSource` para refresco `price_only`. */
  readonly trackedListings?: readonly TrackedRefreshListing[];
}

export interface ParsedHtmlProductPrice {
  readonly title: string | null;
  readonly unitPrice: string | null;
  readonly currency: string;
  readonly availabilityStatus: AvailabilityStatus;
  readonly brand: string | null;
  readonly gtin: string | null;
  readonly imageUrl: string | null;
  readonly parserSource: "jsonld" | "tiendanube_ls" | "opengraph";
}

const USER_AGENT = "ComparadorPreciosAR/1.0 (open price aggregator)";

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectJsonLdProducts(node: unknown, out: Record<string, unknown>[]): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdProducts(item, out);
    return;
  }
  if (!isPlainObject(node)) return;
  const rawType = node["@type"];
  const types = Array.isArray(rawType) ? rawType : rawType ? [rawType] : [];
  if (types.some((t) => typeof t === "string" && /Product/i.test(t))) {
    out.push(node);
  }
  if (Array.isArray(node["@graph"])) {
    collectJsonLdProducts(node["@graph"], out);
  }
}

function parseLsVariants(html: string): Array<Record<string, unknown>> {
  const m = html.match(/LS\.variants\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is Record<string, unknown> => isPlainObject(v))
      : [];
  } catch {
    return [];
  }
}

function extractMetaContent(html: string, propOrName: string): string | null {
  const escaped = propOrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
    "i"
  );
  const match = html.match(re1) ?? html.match(re2);
  return match ? decodeHtmlEntities(match[1]).trim() : null;
}

/**
 * Extrae precio y disponibilidad desde HTML real con prioridad:
 * 1) JSON-LD `@type: Product` (TiendaNube, WooCommerce HTML, Schema.org genérico)
 * 2) TiendaNube `LS.variants`
 * 3) OpenGraph / meta (`product:price:amount`, `og:price:amount`, `product:availability`)
 */
export function parseProductPriceAndStockFromHtml(
  html: string,
  context?: { readonly externalId?: string | null; readonly sourceUrl?: string | null }
): ParsedHtmlProductPrice | null {
  // 1. JSON-LD Product
  const blocks = extractJsonLdBlocksFromHtml(html);
  const products: Record<string, unknown>[] = [];
  for (const b of blocks) collectJsonLdProducts(b, products);

  const hashIdxMatch = context?.externalId?.match(/#(\d+)$/);
  const preferredOfferIdx = hashIdxMatch ? Number.parseInt(hashIdxMatch[1], 10) : null;

  for (const prod of products) {
    const rawOffers = prod.offers;
    const flatOffers: Record<string, unknown>[] = [];
    const pushOffer = (o: unknown) => {
      if (!o) return;
      if (Array.isArray(o)) {
        for (const item of o) pushOffer(item);
      } else if (isPlainObject(o)) {
        if (Array.isArray(o.offers)) {
          for (const sub of o.offers) pushOffer(sub);
        } else {
          flatOffers.push(o);
        }
      }
    };
    pushOffer(rawOffers);

    let chosenOffer: Record<string, unknown> | null = null;
    if (flatOffers.length > 0) {
      if (context?.sourceUrl) {
        chosenOffer =
          flatOffers.find(
            (o) => typeof o.url === "string" && o.url.trim() === context.sourceUrl?.trim()
          ) ?? null;
      }
      if (
        !chosenOffer &&
        preferredOfferIdx !== null &&
        preferredOfferIdx >= 0 &&
        preferredOfferIdx < flatOffers.length
      ) {
        chosenOffer = flatOffers[preferredOfferIdx];
      }
      if (!chosenOffer) {
        chosenOffer =
          flatOffers.find((o) => {
            const p = parseMoneyString(o.price ?? o.lowPrice);
            return p !== null && Number(p) > 0;
          }) ?? flatOffers[0];
      }
    }

    if (chosenOffer) {
      const unitPrice = parseMoneyString(chosenOffer.price ?? chosenOffer.lowPrice);
      const currency =
        (asNonEmptyString(chosenOffer.priceCurrency) ?? "ARS").toUpperCase();
      let availabilityStatus = parseAvailabilityStatus(chosenOffer.availability);

      // En TiendaNube, LS.variants suele reflejar stock exacto por variante
      const variants = parseLsVariants(html);
      if (variants.length > 0 && availabilityStatus === "desconocido") {
        const anyAvail = variants.some(
          (v) => v.available === true || (typeof v.stock === "number" && v.stock > 0)
        );
        availabilityStatus = anyAvail ? "disponible" : "no_disponible";
      }

      const brandObj = prod.brand;
      const brand =
        asNonEmptyString(
          isPlainObject(brandObj) ? brandObj.name : brandObj
        ) ?? null;
      const gtin = normalizeGtin(prod.gtin13 ?? prod.gtin ?? prod.gtin14 ?? prod.sku);
      const rawImg = Array.isArray(prod.image) ? prod.image[0] : prod.image;
      const imageUrl =
        typeof rawImg === "string" && /^https?:\/\//i.test(rawImg.trim())
          ? rawImg.trim()
          : null;
      const title = asNonEmptyString(prod.name)
        ? decodeHtmlEntities(String(prod.name)).trim()
        : null;

      if (unitPrice !== null || availabilityStatus === "no_disponible") {
        return {
          title,
          unitPrice,
          currency,
          availabilityStatus,
          brand,
          gtin,
          imageUrl,
          parserSource: "jsonld",
        };
      }
    }
  }

  // 2. TiendaNube LS.variants fallback
  const variants = parseLsVariants(html);
  if (variants.length > 0) {
    const skuMatch = context?.externalId
      ? variants.find(
          (v) =>
            asNonEmptyString(v.sku) === context.externalId ||
            asNonEmptyString(v.id) === context.externalId
        )
      : undefined;
    const chosen =
      skuMatch ??
      variants.find((v) => v.available === true) ??
      variants[0];
    const unitPrice = parseMoneyString(
      chosen.price_number ?? chosen.price_short ?? chosen.price
    );
    const availabilityStatus: AvailabilityStatus =
      chosen.available === true || (typeof chosen.stock === "number" && chosen.stock > 0)
        ? "disponible"
        : chosen.available === false || chosen.stock === 0
          ? "no_disponible"
          : "desconocido";
    const imageUrl =
      typeof chosen.image_url === "string" && /^https?:\/\//i.test(chosen.image_url)
        ? chosen.image_url
        : null;
    if (unitPrice !== null || availabilityStatus === "no_disponible") {
      return {
        title: extractMetaContent(html, "og:title"),
        unitPrice,
        currency: "ARS",
        availabilityStatus,
        brand: null,
        gtin: normalizeGtin(chosen.sku),
        imageUrl,
        parserSource: "tiendanube_ls",
      };
    }
  }

  // 3. OpenGraph / meta fallback
  const ogPriceRaw =
    extractMetaContent(html, "product:price:amount") ??
    extractMetaContent(html, "og:price:amount");
  const ogPrice = parseMoneyString(ogPriceRaw);
  const ogAvailRaw =
    extractMetaContent(html, "product:availability") ??
    extractMetaContent(html, "og:availability");
  const availabilityStatus = parseAvailabilityStatus(ogAvailRaw);
  if (ogPrice !== null) {
    return {
      title: extractMetaContent(html, "og:title"),
      unitPrice: ogPrice,
      currency: (
        extractMetaContent(html, "product:price:currency") ??
        extractMetaContent(html, "og:price:currency") ??
        "ARS"
      ).toUpperCase(),
      availabilityStatus:
        availabilityStatus === "desconocido" ? "disponible" : availabilityStatus,
      brand: null,
      gtin: null,
      imageUrl: extractMetaContent(html, "og:image"),
      parserSource: "opengraph",
    };
  }

  return null;
}

/**
 * Adaptador `web-jsonld-refresh`:
 * Refresca en modo `price_only` precios y stock de `listings` existentes leyendo sus `source_url`
 * por HTTP `fetch` liviano (JSON-LD `@type: Product`, TiendaNube `LS.variants`, OpenGraph),
 * respetando `robots.txt`, SSRF, pausas corteses y corte limpio ante `403`/`429`.
 */
export class WebJsonLdRefreshAdapter
  implements ConnectorAdapter<WebJsonLdRefreshConfig>
{
  public readonly metadata: ConnectorMetadata = {
    key: "web-jsonld-refresh",
    name: "Adaptador Refresco Web JSON-LD / TiendaNube",
    version: "1.0.0",
    protocol: "web_jsonld_refresh",
    description:
      "Refresca precios y stock de listings existentes vía HTML JSON-LD, TiendaNube LS.variants y OpenGraph con rate-limiting respetuoso.",
  };

  private readonly fetchFn: FetchLike;
  private readonly allowPrivateHostsForTest: boolean;

  constructor(deps?: {
    readonly fetchFn?: FetchLike;
    readonly allowPrivateHostsForTest?: boolean;
  }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.allowPrivateHostsForTest = deps?.allowPrivateHostsForTest ?? false;
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }
    const baseUrl = asNonEmptyString(config.baseUrl);
    if (!baseUrl) {
      errors.push("baseUrl es obligatorio.");
    } else {
      const ssrf = validateOutboundUrl(baseUrl, {
        allowPrivateHostsForTest: this.allowPrivateHostsForTest,
      });
      if (!ssrf.valid) errors.push(ssrf.reason ?? "baseUrl inválida.");
    }
    if (!asNonEmptyString(config.merchantName)) {
      errors.push("merchantName es obligatorio.");
    }
    if (!asNonEmptyString(config.merchantExternalRef)) {
      errors.push("merchantExternalRef es obligatorio.");
    }
    if (!isValidOrigin(config.origen)) {
      errors.push("origen debe ser 'real' o 'prueba'.");
    }
    if (!isValidVerification(config.defaultVerificacion)) {
      errors.push("defaultVerificacion es obligatorio.");
    }
    return { valid: errors.length === 0, errors };
  }

  public async fetchBatch(
    context: IngestionContext<WebJsonLdRefreshConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida en web-jsonld-refresh: ${validation.errors.join("; ")}`
      );
    }

    const origin = new URL(cfg.baseUrl).origin;
    const timeoutMs = cfg.timeoutMs ?? 12_000;
    const delayMs = Math.max(0, cfg.delayMs ?? 400);
    const maxUrlsPerRun = Math.max(1, Math.min(cfg.maxUrlsPerRun ?? 300, 1000));
    const tracked = (cfg.trackedListings ?? []).slice(0, maxUrlsPerRun);

    let parsedRobots: ReturnType<typeof parseRobotsTxt> | null = null;
    if (cfg.respectRobotsTxt !== false) {
      try {
        const robotsRes = await this.fetchFn(`${origin}/robots.txt`, {
          method: "GET",
          headers: { "User-Agent": USER_AGENT, Accept: "text/plain,*/*" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (robotsRes.ok) {
          parsedRobots = parseRobotsTxt(await robotsRes.text());
        }
      } catch {
        // continuar si robots.txt no responde
      }
    }

    const merchant: RawMerchantRecord = {
      externalRef: cfg.merchantExternalRef.trim(),
      name: cfg.merchantName.trim(),
      websiteUrl: cfg.websiteUrl?.trim() || origin,
      establishmentTypeHint: cfg.merchantTypeHint?.trim() || "especializado",
      rawData: {
        platform: "web_jsonld_refresh",
        origin,
      },
    };

    const fetchedAt = new Date();
    const outListings: RawListingRecord[] = [];
    const htmlCache = new Map<string, string | null>();
    let requestsMade = 0;
    let pagesFailed = 0;
    let consecutiveBlocks = 0;
    let stoppedEarlyReason: string | null = null;

    for (const item of tracked) {
      if (stoppedEarlyReason) break;
      const ssrf = validateOutboundUrl(item.sourceUrl, {
        allowPrivateHostsForTest: this.allowPrivateHostsForTest,
      });
      if (!ssrf.valid) continue;

      if (parsedRobots) {
        try {
          const urlPath = new URL(item.sourceUrl).pathname;
          if (!isPathAllowedByRobots(urlPath, parsedRobots)) continue;
        } catch {
          continue;
        }
      }

      let html: string | null = null;
      if (htmlCache.has(item.sourceUrl)) {
        html = htmlCache.get(item.sourceUrl) ?? null;
      } else {
        if (requestsMade > 0 && delayMs > 0) {
          await sleep(delayMs);
        }
        requestsMade += 1;
        try {
          const res = await this.fetchFn(item.sourceUrl, {
            method: "GET",
            headers: {
              "User-Agent": USER_AGENT,
              Accept: "text/html,application/xhtml+xml,*/*",
            },
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res.status === 403 || res.status === 429) {
            pagesFailed += 1;
            consecutiveBlocks += 1;
            htmlCache.set(item.sourceUrl, null);
            if (consecutiveBlocks >= 3) {
              stoppedEarlyReason = `http_${res.status}`;
            }
            continue;
          }
          consecutiveBlocks = 0;
          if (!res.ok) {
            pagesFailed += 1;
            htmlCache.set(item.sourceUrl, null);
            continue;
          }
          html = await res.text();
          htmlCache.set(item.sourceUrl, html);
        } catch {
          pagesFailed += 1;
          htmlCache.set(item.sourceUrl, null);
          continue;
        }
      }

      if (!html) continue;
      const parsed = parseProductPriceAndStockFromHtml(html, {
        externalId: item.externalId,
        sourceUrl: item.sourceUrl,
      });
      if (!parsed) continue;

      const reportedZeroPrice =
        parsed.availabilityStatus === "no_disponible" &&
        (parsed.unitPrice === null || Number(parsed.unitPrice) <= 0);
      const unitPrice = reportedZeroPrice ? "0.00" : parsed.unitPrice;
      if (!unitPrice) continue;
      if (!reportedZeroPrice && Number(unitPrice) <= 0) continue;

      outListings.push({
        externalId: item.externalId ?? item.sourceUrl,
        merchantExternalRef: merchant.externalRef,
        gtin: parsed.gtin,
        brand: parsed.brand,
        rawTitle: parsed.title || item.rawTitle,
        rawDescription: null,
        sourceUrl: item.sourceUrl,
        imageUrl: parsed.imageUrl,
        unitPrice,
        currency: parsed.currency,
        origen: cfg.origen,
        verificacion: cfg.defaultVerificacion,
        availabilityStatus: parsed.availabilityStatus,
        observedAt: fetchedAt,
        rawData: {
          platform: "web_jsonld_refresh",
          parserSource: parsed.parserSource,
          ...(parsed.gtin ? { gtin: parsed.gtin } : {}),
          ...(parsed.brand ? { brand: parsed.brand } : {}),
          ...(reportedZeroPrice ? { reportedZeroPrice: true } : {}),
        },
      });
    }

    return {
      sourceId: context.source.id,
      connectorKey: this.metadata.key,
      origen: cfg.origen,
      defaultVerificacion: cfg.defaultVerificacion,
      fetchedAt,
      merchants: [merchant],
      branches: [],
      listings: outListings,
      metadata: {
        origin,
        trackedInputCount: tracked.length,
        requestsMade,
        pagesFailed,
        listingsCollected: outListings.length,
        stoppedEarlyReason,
      },
    };
  }
}

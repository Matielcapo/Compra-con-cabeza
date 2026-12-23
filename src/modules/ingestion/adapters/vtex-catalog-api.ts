import type { DataOrigin, VerificationStatus } from "@/modules/db/schema";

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
  parseMoneyString,
} from "./helpers";
import { isPathAllowedByRobots, parseRobotsTxt } from "./sitemap-jsonld";
import { validateOutboundUrl } from "./ssrf";
import { normalizeVtexExternalId } from "../vtex-expansion";

export interface VtexCatalogApiConfig extends SourceConfig {
  /** Origen HTTPS del comercio VTEX (ej. `https://www.carrefour.com.ar`). */
  readonly baseUrl: string;
  readonly merchantName: string;
  readonly merchantExternalRef: string;
  readonly merchantTypeHint?: string;
  readonly websiteUrl?: string;
  readonly origen: DataOrigin;
  readonly defaultVerificacion: VerificationStatus;
  /** Lista de términos o filtros de búsqueda (`ft=...` o `fq=...`) para rotar categorías de compra diaria. */
  readonly queries?: readonly string[];
  /** Máximo de páginas por query (50 ítems por página, límite VTEX 2500 por query). Default: 3. */
  readonly maxPagesPerQuery?: number;
  /** Máximo total de listings útiles a devolver en esta corrida. Default: 600. */
  readonly maxListingsPerRun?: number;
  /** Pausa cortés entre páginas en ms. Default: 350. */
  readonly delayMs?: number;
  readonly timeoutMs?: number;
  readonly respectRobotsTxt?: boolean;
  readonly skipOutOfStock?: boolean;
}

interface VtexCommertialOffer {
  readonly Price?: number;
  readonly AvailableQuantity?: number;
  readonly IsAvailable?: boolean;
}

interface VtexSeller {
  readonly sellerId?: string;
  readonly sellerDefault?: boolean;
  readonly commertialOffer?: VtexCommertialOffer;
}

interface VtexSkuItem {
  readonly itemId?: string;
  readonly name?: string;
  readonly nameComplete?: string;
  readonly ean?: string;
  readonly images?: ReadonlyArray<{ readonly imageUrl?: string }>;
  readonly sellers?: readonly VtexSeller[];
}

interface VtexProductEntry {
  readonly productId?: string;
  readonly productName?: string;
  readonly brand?: string;
  readonly categories?: readonly string[];
  readonly link?: string;
  readonly items?: readonly VtexSkuItem[];
}

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_DELAY_MS = 350;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_PAGES_PER_QUERY = 3;
const DEFAULT_MAX_LISTINGS_PER_RUN = 600;
const USER_AGENT = "ComparadorPreciosAR/1.0 (open price aggregator)";

export const DEFAULT_GROCERY_QUERIES = [
  "ft=arroz",
  "ft=fideos",
  "ft=aceite",
  "ft=leche",
  "ft=yerba",
  "ft=azucar",
  "ft=harina",
  "ft=galletitas",
  "ft=gaseosa",
  "ft=agua",
  "ft=cerveza",
  "ft=vino",
  "ft=cafe",
  "ft=queso",
  "ft=yogur",
  "ft=lavandina",
  "ft=detergente",
  "ft=jabon",
  "ft=shampoo",
  "ft=papel higienico",
  "ft=panales",
  "ft=perro",
] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeVtexCategories(raw: readonly string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const cat of raw) {
    if (typeof cat !== "string") continue;
    const parts = cat
      .split("/")
      .map((p) => decodeHtmlEntities(p).trim())
      .filter(Boolean);
    for (const p of parts) {
      out.add(p);
    }
  }
  return [...out].slice(0, 6);
}

/**
 * Adaptador enchufable `vtex-catalog-api`:
 * Consume la API pública paginada de catálogo VTEX (`/api/catalog_system/pub/products/search`)
 * respetando `robots.txt`, SSRF, pausas corteses y corte limpio ante `403`/`429`/`5xx`.
 * Produce `rawData` liviano (~180 bytes/fila) con EAN-13 nativo, stock real y categorías.
 */
export class VtexCatalogApiAdapter
  implements ConnectorAdapter<VtexCatalogApiConfig>
{
  public readonly metadata: ConnectorMetadata = {
    key: "vtex-catalog-api",
    name: "Adaptador VTEX Catalog Public API",
    version: "1.0.0",
    protocol: "vtex_catalog_api",
    description:
      "Consume /api/catalog_system/pub/products/search paginado (50 SKUs/req) con EAN-13 nativo, stock real y raw_data liviano.",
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
    context: IngestionContext<VtexCatalogApiConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida en vtex-catalog-api: ${validation.errors.join("; ")}`
      );
    }

    const origin = new URL(cfg.baseUrl).origin;
    const timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const delayMs = Math.max(0, cfg.delayMs ?? DEFAULT_DELAY_MS);
    const maxPagesPerQuery = Math.max(
      1,
      Math.min(cfg.maxPagesPerQuery ?? DEFAULT_MAX_PAGES_PER_QUERY, 50)
    );
    const maxListingsPerRun = Math.max(
      1,
      Math.min(cfg.maxListingsPerRun ?? DEFAULT_MAX_LISTINGS_PER_RUN, 50_000)
    );
    const skipOutOfStock = cfg.skipOutOfStock !== false;
    const queries =
      Array.isArray(cfg.queries) && cfg.queries.length > 0
        ? cfg.queries
        : [...DEFAULT_GROCERY_QUERIES];

    // 1. Verificar robots.txt
    if (cfg.respectRobotsTxt !== false) {
      try {
        const robotsRes = await this.fetchFn(`${origin}/robots.txt`, {
          method: "GET",
          headers: { "User-Agent": USER_AGENT, Accept: "text/plain,*/*" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (robotsRes.ok) {
          const parsed = parseRobotsTxt(await robotsRes.text());
          if (!isPathAllowedByRobots("/api/catalog_system/pub/products/search", parsed)) {
            throw new Error(
              `robots.txt de ${origin} prohíbe /api/catalog_system/pub/products/search.`
            );
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes("robots.txt")) {
          throw err;
        }
      }
    }

    const merchant: RawMerchantRecord = {
      externalRef: cfg.merchantExternalRef.trim(),
      name: cfg.merchantName.trim(),
      websiteUrl: cfg.websiteUrl?.trim() || origin,
      establishmentTypeHint: cfg.merchantTypeHint?.trim() || "supermercado",
      rawData: {
        platform: "vtex_catalog_api",
        origin,
      },
    };

    const fetchedAt = new Date();
    const listingsByKey = new Map<string, RawListingRecord>();
    let requestsMade = 0;
    let pagesRetried = 0;
    let pagesFailed = 0;
    let consecutiveRateLimits = 0;
    let skippedOutOfStockCount = 0;
    let stoppedEarlyReason: string | null = null;

    for (const rawQuery of queries) {
      if (listingsByKey.size >= maxListingsPerRun || stoppedEarlyReason) break;

      for (let page = 0; page < maxPagesPerQuery; page += 1) {
        if (listingsByKey.size >= maxListingsPerRun || stoppedEarlyReason) break;

        const from = page * DEFAULT_PAGE_SIZE;
        const to = from + DEFAULT_PAGE_SIZE - 1;
        if (to >= 2500) break;
        const sep = rawQuery.includes("=") ? rawQuery : `ft=${encodeURIComponent(rawQuery)}`;
        const url = `${origin}/api/catalog_system/pub/products/search?${sep}&_from=${from}&_to=${to}`;

        const ssrf = validateOutboundUrl(url, {
          allowPrivateHostsForTest: this.allowPrivateHostsForTest,
        });
        if (!ssrf.valid) continue;

        if (requestsMade > 0 && delayMs > 0) {
          await sleep(delayMs);
        }
        requestsMade += 1;

        let res: Response | null = null;
        let lastStatus = 0;
        const maxRetries = 3;
        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
          try {
            const candidate = await this.fetchFn(url, {
              method: "GET",
              headers: {
                "User-Agent": USER_AGENT,
                Accept: "application/json",
              },
              signal: AbortSignal.timeout(timeoutMs),
            });
            lastStatus = candidate.status;
            if (candidate.status === 200 || candidate.status === 206) {
              res = candidate;
              break;
            }
            if ((candidate.status === 429 || candidate.status >= 500) && attempt < maxRetries) {
              pagesRetried += 1;
              const retryAfter = Number(candidate.headers.get("retry-after") ?? "0");
              const waitMs =
                Number.isFinite(retryAfter) && retryAfter > 0
                  ? Math.min(retryAfter * 1000, 10_000)
                  : 800 * Math.pow(2, attempt);
              await sleep(waitMs);
              continue;
            }
            break;
          } catch {
            lastStatus = 0;
            if (attempt < maxRetries) {
              pagesRetried += 1;
              await sleep(800 * Math.pow(2, attempt));
              continue;
            }
          }
        }

        if (!res) {
          pagesFailed += 1;
          if (lastStatus === 403 || lastStatus === 429) {
            consecutiveRateLimits += 1;
            if (consecutiveRateLimits >= 3) {
              stoppedEarlyReason = `http_${lastStatus}`;
            }
          }
          break;
        }
        consecutiveRateLimits = 0;

        try {
          const payload = (await res.json()) as unknown;
          if (!Array.isArray(payload) || payload.length === 0) {
            break;
          }

          for (const entry of payload as VtexProductEntry[]) {
            if (listingsByKey.size >= maxListingsPerRun) break;
            if (!entry || !Array.isArray(entry.items) || entry.items.length === 0) {
              continue;
            }

            const brand = asNonEmptyString(entry.brand)
              ? decodeHtmlEntities(entry.brand!.trim())
              : null;
            const categories = normalizeVtexCategories(entry.categories);
            const productUrl = asNonEmptyString(entry.link);
            if (!productUrl || !/^https?:\/\//i.test(productUrl)) continue;

            for (const sku of entry.items) {
              if (listingsByKey.size >= maxListingsPerRun) break;
              if (!sku) continue;

              const sellers = Array.isArray(sku.sellers) ? sku.sellers : [];
              const defaultSeller =
                sellers.find((s: VtexSeller) => s.sellerDefault) ?? sellers[0] ?? null;
              const fallbackAvailSeller = sellers.find((s: VtexSeller) => {
                const o = s.commertialOffer;
                return (
                  o &&
                  typeof o.Price === "number" &&
                  o.Price > 0 &&
                  (o.IsAvailable === true ||
                    (typeof o.AvailableQuantity === "number" && o.AvailableQuantity > 0))
                );
              });
              const defaultOffer = defaultSeller?.commertialOffer;
              const defaultUsable =
                defaultOffer &&
                typeof defaultOffer.Price === "number" &&
                defaultOffer.Price > 0 &&
                (defaultOffer.IsAvailable === true ||
                  (typeof defaultOffer.AvailableQuantity === "number" &&
                    defaultOffer.AvailableQuantity > 0));
              const seller = defaultUsable
                ? defaultSeller
                : (fallbackAvailSeller ?? defaultSeller);
              const offer = seller?.commertialOffer;
              if (!offer) {
                continue;
              }

              const rawPrice =
                typeof offer.Price === "number" && Number.isFinite(offer.Price)
                  ? offer.Price
                  : 0;
              const offerHasStock =
                offer.IsAvailable === true ||
                (typeof offer.AvailableQuantity === "number" &&
                  offer.AvailableQuantity > 0);
              const isAvailable = offerHasStock && rawPrice > 0;

              if (!isAvailable && skipOutOfStock) {
                skippedOutOfStockCount += 1;
                continue;
              }

              const reportedZeroPrice = !isAvailable && rawPrice <= 0;
              const unitPrice = reportedZeroPrice
                ? "0.00"
                : parseMoneyString(rawPrice);
              if (!unitPrice) continue;
              if (!reportedZeroPrice && Number(unitPrice) <= 0) continue;

              const rawTitle = decodeHtmlEntities(
                asNonEmptyString(sku.nameComplete) ??
                  asNonEmptyString(entry.productName) ??
                  asNonEmptyString(sku.name) ??
                  ""
              ).trim();
              if (!rawTitle) continue;

              const itemId = asNonEmptyString(sku.itemId);
              const gtin = normalizeGtin(sku.ean);
              const rawImg = Array.isArray(sku.images)
                ? asNonEmptyString(sku.images[0]?.imageUrl)
                : null;
              const imageUrl = rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : null;

              const rawExtId = itemId ?? entry.productId ?? productUrl;
              const externalId = normalizeVtexExternalId(rawExtId) || rawExtId;
              const dedupKey = `${merchant.externalRef}::${externalId}`;
              if (listingsByKey.has(dedupKey)) continue;

              listingsByKey.set(dedupKey, {
                externalId,
                merchantExternalRef: merchant.externalRef,
                gtin,
                brand,
                rawTitle,
                rawDescription: null,
                sourceUrl: productUrl,
                imageUrl,
                unitPrice,
                currency: "ARS",
                origen: cfg.origen,
                verificacion: cfg.defaultVerificacion,
                availabilityStatus: isAvailable ? "disponible" : "no_disponible",
                observedAt: fetchedAt,
                shippingOptions: [
                  {
                    modality: "envio",
                    costType: "no_informado",
                    cost: null,
                    currency: "ARS",
                  },
                ],
                rawData: {
                  platform: "vtex_catalog_api",
                  ...(itemId ? { itemId } : {}),
                  ...(seller?.sellerId ? { seller: seller.sellerId } : {}),
                  sc: "1",
                  ...(gtin ? { gtin } : {}),
                  ...(brand ? { brand } : {}),
                  ...(categories.length > 0 ? { categories } : {}),
                  ...(reportedZeroPrice ? { reportedZeroPrice: true } : {}),
                },
              });
            }
          }

          if (payload.length < DEFAULT_PAGE_SIZE) {
            break;
          }
        } catch {
          pagesFailed += 1;
          break;
        }
      }
    }

    return {
      sourceId: context.source.id,
      connectorKey: this.metadata.key,
      origen: cfg.origen,
      defaultVerificacion: cfg.defaultVerificacion,
      fetchedAt,
      merchants: [merchant],
      branches: [],
      listings: [...listingsByKey.values()],
      metadata: {
        origin,
        requestsMade,
        pagesRetried,
        pagesFailed,
        listingsCollected: listingsByKey.size,
        skippedOutOfStockCount,
        stoppedEarlyReason,
      },
    };
  }
}

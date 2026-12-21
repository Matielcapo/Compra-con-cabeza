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
} from "@/modules/ingestion/contracts";

import {
  asNonEmptyString,
  decodeHtmlEntities,
  type FetchLike,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
  normalizeGtin,
} from "./helpers";
import { validateOutboundUrl } from "./ssrf";

export interface WooCommerceStoreApiConfig extends SourceConfig {
  /** URL base de la tienda WooCommerce (ej. "https://dieteticamari.com"). */
  readonly baseUrl: string;
  /** Ruta del Store API v1 (default: "/wp-json/wc/store/v1/products"). */
  readonly endpointPath?: string;
  /** Productos por página (1..100, default 50). */
  readonly perPage?: number;
  /** Cantidad máxima de páginas por corrida (1..20, default 3). */
  readonly maxPages?: number;
  /** Pausa cortés entre páginas en ms (default 600). */
  readonly delayMs?: number;
  /** Timeout HTTP por página en ms (default 12000). */
  readonly timeoutMs?: number;
  readonly origen: DataOrigin;
  /** Default recomendado: 'no_verificado' (WC Store API no siempre expone timestamp oficial de precio). */
  readonly defaultVerificacion: VerificationStatus;
  readonly merchantName: string;
  readonly merchantExternalRef?: string;
  readonly merchantTypeHint?: string;
  readonly websiteUrl?: string;
}

interface WooStoreProductPrice {
  readonly price?: string | number;
  readonly regular_price?: string | number;
  readonly sale_price?: string | number;
  readonly currency_code?: string;
  readonly currency_minor_unit?: number;
}

interface WooStoreProduct {
  readonly id?: number | string;
  readonly name?: string;
  readonly short_description?: string;
  readonly sku?: string;
  readonly permalink?: string;
  readonly is_in_stock?: boolean;
  readonly prices?: WooStoreProductPrice;
  readonly images?: ReadonlyArray<{
    readonly src?: string;
    readonly thumbnail?: string;
  }>;
  readonly categories?: ReadonlyArray<{ readonly name?: string }>;
  readonly brands?: ReadonlyArray<{ readonly name?: string }>;
  readonly attributes?: ReadonlyArray<{
    readonly name?: string;
    readonly terms?: ReadonlyArray<{ readonly name?: string }>;
  }>;
}

/**
 * Convierte un precio en unidades menores de WooCommerce Store API a string decimal en moneda principal.
 * Ej.: ("320000", 2) -> "3200.00"; ("17600", 0) -> "17600.00".
 */
export function normalizeWooCommerceMinorUnitPrice(
  rawPrice: string | number | undefined,
  minorUnitInput: number | undefined
): string | null {
  if (rawPrice === undefined || rawPrice === null) return null;
  const rawStr = String(rawPrice).trim();
  if (rawStr.length === 0) return null;
  const rawNum = Number(rawStr);
  if (!Number.isFinite(rawNum) || rawNum < 0) return null;

  const minorUnit =
    typeof minorUnitInput === "number" &&
    Number.isInteger(minorUnitInput) &&
    minorUnitInput >= 0 &&
    minorUnitInput <= 6
      ? minorUnitInput
      : 0;

  const majorValue = rawNum / Math.pow(10, minorUnit);
  if (!Number.isFinite(majorValue) || majorValue < 0) return null;
  return majorValue.toFixed(2);
}

function mapWooAvailability(isInStock: unknown): AvailabilityStatus {
  if (isInStock === true) return "disponible";
  if (isInStock === false) return "no_disponible";
  return "desconocido";
}

function stripBasicHtmlTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "));
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Adaptador enchufable para tiendas con WooCommerce Store API v1 (`/wp-json/wc/store/v1/products`).
 * - Normaliza obligatoriamente `currency_minor_unit` (evita precios multiplicados por 100).
 * - Decodifica entidades HTML (`&#8211;`, `&amp;`, etc.).
 * - Mapea `is_in_stock` a los 3 estados de disponibilidad (`disponible` | `no_disponible` | `desconocido`).
 * - Reutiliza `validateOutboundUrl` contra SSRF y respeta pausas corteses entre páginas.
 */
export class WooCommerceStoreApiAdapter
  implements ConnectorAdapter<WooCommerceStoreApiConfig>
{
  public readonly metadata: ConnectorMetadata = {
    key: "woocommerce-store-api",
    name: "Adaptador WooCommerce Store API v1",
    version: "1.0.0",
    protocol: "woocommerce_store_api",
    description:
      "Consume /wp-json/wc/store/v1/products con paginación cortés, normalización de currency_minor_unit, decodificación de entidades HTML y stock en 3 estados.",
  };

  private readonly fetchFn: FetchLike;
  private readonly allowPrivateHostsForTest: boolean;

  constructor(deps?: {
    readonly fetchFn?: FetchLike;
    readonly allowPrivateHostsForTest?: boolean;
  }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.allowPrivateHostsForTest = Boolean(deps?.allowPrivateHostsForTest);
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }

    if (typeof config.baseUrl !== "string" || config.baseUrl.trim() === "") {
      errors.push("baseUrl es obligatorio.");
    } else {
      const ssrf = validateOutboundUrl(config.baseUrl, {
        allowPrivateHostsForTest: this.allowPrivateHostsForTest,
      });
      if (!ssrf.valid) {
        errors.push(ssrf.reason ?? "baseUrl inválida.");
      }
    }

    if (
      typeof config.merchantName !== "string" ||
      config.merchantName.trim() === ""
    ) {
      errors.push("merchantName es obligatorio.");
    }

    if (config.perPage !== undefined) {
      if (
        typeof config.perPage !== "number" ||
        !Number.isInteger(config.perPage) ||
        config.perPage < 1 ||
        config.perPage > 100
      ) {
        errors.push("perPage debe ser un entero entre 1 y 100.");
      }
    }

    if (config.maxPages !== undefined) {
      if (
        typeof config.maxPages !== "number" ||
        !Number.isInteger(config.maxPages) ||
        config.maxPages < 1 ||
        config.maxPages > 20
      ) {
        errors.push("maxPages debe ser un entero entre 1 y 20.");
      }
    }

    if (!isValidOrigin(config.origen)) {
      errors.push("origen es obligatorio y debe ser 'real' o 'prueba'.");
    }

    if (!isValidVerification(config.defaultVerificacion)) {
      errors.push(
        "defaultVerificacion es obligatorio y debe ser 'verificado', 'no_verificado' o 'desactualizado'."
      );
    }

    return { valid: errors.length === 0, errors };
  }

  public async fetchBatch(
    context: IngestionContext<WooCommerceStoreApiConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para woocommerce-store-api: ${validation.errors.join(" ")}`
      );
    }

    const base = cfg.baseUrl.replace(/\/+$/, "");
    const endpointPath = cfg.endpointPath ?? "/wp-json/wc/store/v1/products";
    const perPage = cfg.perPage ?? 50;
    const maxPages = cfg.maxPages ?? 3;
    const delayMs = cfg.delayMs ?? 600;
    const timeoutMs = cfg.timeoutMs ?? 12_000;

    const merchantRef =
      cfg.merchantExternalRef?.trim() ||
      `wc:${new URL(base).hostname.toLowerCase()}`;

    const merchant: RawMerchantRecord = {
      externalRef: merchantRef,
      name: cfg.merchantName.trim(),
      websiteUrl: cfg.websiteUrl?.trim() || base,
      establishmentTypeHint: cfg.merchantTypeHint?.trim() || null,
      rawData: {
        platform: "woocommerce_store_api",
        baseUrl: base,
      },
    };

    const fetchedAt = new Date();
    const listings: RawListingRecord[] = [];
    const seenExternalIds = new Set<string>();
    let pagesFetched = 0;

    for (let page = 1; page <= maxPages; page += 1) {
      if (page > 1 && delayMs > 0) {
        await sleep(delayMs);
      }

      const url = new URL(`${base}${endpointPath}`);
      url.searchParams.set("per_page", String(perPage));
      url.searchParams.set("page", String(page));

      const ssrfCheck = validateOutboundUrl(url.toString(), {
        allowPrivateHostsForTest: this.allowPrivateHostsForTest,
      });
      if (!ssrfCheck.valid) {
        throw new Error(ssrfCheck.reason ?? "URL bloqueada por SSRF.");
      }

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = context.abortSignal
        ? AbortSignal.any([context.abortSignal, timeoutSignal])
        : timeoutSignal;

      const response = await this.fetchFn(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "ComparadorPreciosAR/1.0 (open price aggregator)",
        },
        signal,
      });

      if (!response.ok) {
        if (page > 1 && response.status === 400) {
          // Fin de paginación en WooCommerce
          break;
        }
        throw new Error(
          `WooCommerce Store API respondió HTTP ${response.status} en ${url.origin}${url.pathname} (page=${page}).`
        );
      }

      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload) || payload.length === 0) {
        break;
      }

      pagesFetched += 1;

      for (const rawEntry of payload as unknown[]) {
        if (!isPlainObject(rawEntry)) continue;
        const rawItem = rawEntry as WooStoreProduct;
        const rawName = asNonEmptyString(rawItem.name);
        if (!rawName) continue;

        const cleanedTitle = decodeHtmlEntities(rawName);
        const unitPrice = normalizeWooCommerceMinorUnitPrice(
          rawItem.prices?.price,
          rawItem.prices?.currency_minor_unit
        );
        if (unitPrice === null || Number(unitPrice) <= 0) continue;

        const currency =
          asNonEmptyString(rawItem.prices?.currency_code)?.toUpperCase() ?? "ARS";
        const sku = asNonEmptyString(rawItem.sku);
        const wcId = asNonEmptyString(rawItem.id);
        const externalId = sku ? `sku:${sku}` : wcId ? `wc:${wcId}` : null;
        if (externalId && seenExternalIds.has(externalId)) continue;
        if (externalId) seenExternalIds.add(externalId);

        const gtin = normalizeGtin(sku);
        const brandFromField =
          Array.isArray(rawItem.brands) && rawItem.brands[0]?.name
            ? decodeHtmlEntities(rawItem.brands[0].name)
            : null;
        const brandFromAttr = Array.isArray(rawItem.attributes)
          ? (() => {
              const bAttr = rawItem.attributes.find(
                (a) => a.name && /^marca|brand$/i.test(a.name.trim())
              );
              const val = bAttr?.terms?.[0]?.name;
              return val ? decodeHtmlEntities(val) : null;
            })()
          : null;
        const brand = brandFromField ?? brandFromAttr;

        const categories = Array.isArray(rawItem.categories)
          ? rawItem.categories
              .map((c) => (c.name ? decodeHtmlEntities(c.name) : null))
              .filter((c): c is string => Boolean(c))
          : [];

        const shortDesc =
          typeof rawItem.short_description === "string" &&
          rawItem.short_description.trim().length > 0
            ? stripBasicHtmlTags(rawItem.short_description).slice(0, 400)
            : null;

        const rawImg = Array.isArray(rawItem.images)
          ? asNonEmptyString(rawItem.images[0]?.thumbnail) ??
            asNonEmptyString(rawItem.images[0]?.src)
          : null;
        const imageUrl = rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : null;

        listings.push({
          externalId,
          merchantExternalRef: merchantRef,
          gtin,
          brand,
          rawTitle: cleanedTitle,
          rawDescription: shortDesc,
          sourceUrl: asNonEmptyString(rawItem.permalink),
          imageUrl,
          unitPrice,
          currency,
          origen: cfg.origen,
          verificacion: cfg.defaultVerificacion,
          availabilityStatus: mapWooAvailability(rawItem.is_in_stock),
          observedAt: fetchedAt,
          shippingOptions: [
            {
              modality: "envio",
              costType: "no_informado",
              cost: null,
              currency,
            },
          ],
          rawData: {
            platform: "woocommerce_store_api",
            wcId,
            sku,
            ...(gtin ? { gtin } : {}),
            ...(brand ? { brand } : {}),
            currencyMinorUnit: rawItem.prices?.currency_minor_unit ?? 0,
            rawMinorPrice: rawItem.prices?.price ?? null,
            categories,
          },
        });
      }

      if (payload.length < perPage) {
        break;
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
      listings,
      metadata: {
        baseUrl: base,
        pagesFetched,
        listingsExtracted: listings.length,
      },
    };
  }
}

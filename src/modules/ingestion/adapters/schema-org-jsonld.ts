import type {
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
  RawShippingOptionRecord,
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
  parseAvailabilityStatus,
  parseDateOrFallback,
  parseMoneyString,
} from "./helpers";
import { validateOutboundUrl } from "./ssrf";

export interface SchemaOrgJsonLdConfig extends SourceConfig {
  /** HTML completo que contiene uno o más `<script type="application/ld+json">`. */
  readonly html?: string;
  /** Bloque JSON-LD directo (string JSON o estructura parseada). */
  readonly jsonLd?: string | Record<string, unknown> | readonly Record<string, unknown>[];
  /** URL opcional desde la cual descargar el HTML/JSON-LD. */
  readonly url?: string;
  /** Timeout HTTP en milisegundos (solo cuando se usa `url`). Default: 10000. */
  readonly timeoutMs?: number;
  /** Procedencia obligatoria (`'real'` | `'prueba'`). */
  readonly origen: DataOrigin;
  /** Estado de verificación por defecto (`'verificado'` | `'no_verificado'` | `'desactualizado'`). */
  readonly defaultVerificacion: VerificationStatus;
  /** Nombre fallback del comercio si el JSON-LD no declara `seller` ni `Organization`. */
  readonly merchantFallbackName?: string;
  readonly merchantFallbackExternalRef?: string;
  readonly merchantFallbackTypeHint?: string;
  readonly sourceUrl?: string;
}

const JSON_LD_SCRIPT_REGEX =
  /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

function normalizeTypes(typeField: unknown): string[] {
  if (typeof typeField === "string") return [typeField];
  if (Array.isArray(typeField)) {
    return typeField.filter((t): t is string => typeof t === "string");
  }
  return [];
}

function hasAnySchemaType(node: Record<string, unknown>, targets: readonly string[]): boolean {
  const types = normalizeTypes(node["@type"]).map((t) =>
    t.replace(/^https?:\/\/schema\.org\//i, "").toLowerCase()
  );
  return targets.some((target) => types.includes(target.toLowerCase()));
}

/**
 * Extrae bloques JSON-LD desde HTML (`<script type="application/ld+json">`) o texto JSON directo.
 */
export function extractJsonLdBlocksFromHtml(html: string): unknown[] {
  const blocks: unknown[] = [];
  JSON_LD_SCRIPT_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null = JSON_LD_SCRIPT_REGEX.exec(html);
  while (match !== null) {
    const rawJson = match[1]
      .replace(/^\s*<!--/, "")
      .replace(/-->\s*$/, "")
      .trim();
    if (rawJson.length > 0) {
      try {
        blocks.push(JSON.parse(rawJson));
      } catch {
        // Ignorar bloque JSON-LD malformado sin romper el resto del documento
      }
    }
    match = JSON_LD_SCRIPT_REGEX.exec(html);
  }

  return blocks;
}

function extractImageUrlFromJsonLd(rawImage: unknown): string | null {
  if (!rawImage) return null;
  if (typeof rawImage === "string") {
    const t = rawImage.trim();
    if (/^https?:\/\//i.test(t)) return t;
    if (t.startsWith("//")) return `https:${t}`;
    return null;
  }
  if (Array.isArray(rawImage)) {
    for (const item of rawImage) {
      const url = extractImageUrlFromJsonLd(item);
      if (url) return url;
    }
    return null;
  }
  if (isPlainObject(rawImage)) {
    return (
      extractImageUrlFromJsonLd(rawImage.url) ??
      extractImageUrlFromJsonLd(rawImage.contentUrl)
    );
  }
  return null;
}

function flattenJsonLdNodes(root: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (!isPlainObject(item)) return;

    if (Array.isArray(item["@graph"])) {
      for (const graphNode of item["@graph"]) {
        visit(graphNode);
      }
    }
    nodes.push(item);
  };
  visit(root);
  return nodes;
}

function extractMerchantFromNode(
  node: Record<string, unknown>
): RawMerchantRecord | null {
  const rawName = asNonEmptyString(node.name ?? node.legalName);
  if (!rawName) return null;
  const name = decodeHtmlEntities(rawName);
  const rawLegalName = asNonEmptyString(node.legalName);
  const legalName = rawLegalName ? decodeHtmlEntities(rawLegalName) : null;

  const schemaTypes = normalizeTypes(node["@type"]).map((t) =>
    t.replace(/^https?:\/\/schema\.org\//i, "")
  );
  const specificHint = schemaTypes.find(
    (t) =>
      !["organization", "localbusiness", "store", "thing"].includes(
        t.toLowerCase()
      )
  );

  const externalRef =
    asNonEmptyString(node["@id"] ?? node.identifier ?? node.url) ??
    `schemaorg:${name.toLowerCase().replace(/\s+/g, "_")}`;

  return {
    externalRef,
    name,
    legalName,
    taxId: asNonEmptyString(node.taxID ?? node.vatID),
    websiteUrl: asNonEmptyString(node.url),
    establishmentTypeHint: specificHint ?? null,
    rawData: {
      schemaOrgTypes: schemaTypes,
      jsonLd: node,
    },
  };
}

function extractShippingOptionsFromOffer(
  offer: Record<string, unknown>
): RawShippingOptionRecord[] {
  const detailsRaw = offer.shippingDetails;
  if (!detailsRaw) return [];

  const detailsList = Array.isArray(detailsRaw) ? detailsRaw : [detailsRaw];
  const options: RawShippingOptionRecord[] = [];

  for (const detail of detailsList) {
    if (!isPlainObject(detail)) continue;

    const rate = isPlainObject(detail.shippingRate) ? detail.shippingRate : null;
    const rawValue = rate ? rate.value : undefined;
    const currency =
      (rate ? asNonEmptyString(rate.currency) : null) ??
      asNonEmptyString(offer.priceCurrency) ??
      "ARS";

    const parsedCost = parseMoneyString(rawValue);
    if (parsedCost !== null) {
      if (Number(parsedCost) === 0) {
        options.push({
          modality: "envio",
          costType: "envio_gratis_confirmado",
          cost: "0.00",
          currency,
          rawData: detail,
        });
      } else {
        options.push({
          modality: "envio",
          costType: "tarifa_publicada",
          cost: parsedCost,
          currency,
          rawData: detail,
        });
      }
    } else {
      // Existe bloque shippingDetails pero sin costo explícito -> nunca inventar tarifa
      options.push({
        modality: "envio",
        costType: "no_informado",
        cost: null,
        currency,
        rawData: detail,
      });
    }
  }

  return options;
}

function extractOfferObjects(rawOffers: unknown): Record<string, unknown>[] {
  if (!rawOffers) return [];
  const list = Array.isArray(rawOffers) ? rawOffers : [rawOffers];
  const result: Record<string, unknown>[] = [];

  for (const item of list) {
    if (!isPlainObject(item)) continue;
    // AggregateOffer puede contener `offers` internos o `lowPrice` directo
    if (hasAnySchemaType(item, ["AggregateOffer"])) {
      if (item.offers) {
        const nested = extractOfferObjects(item.offers);
        if (nested.length > 0) {
          result.push(...nested);
          continue;
        }
      }
      result.push(item);
      continue;
    }
    result.push(item);
  }

  return result;
}

/**
 * Adaptador 1: Schema.org / JSON-LD (`schema-org-jsonld`).
 * Extrae `Product`, `Offer`, `AggregateOffer` y `Organization`/`LocalBusiness`
 * preservando siempre el bloque JSON-LD original en `rawData`.
 */
export class SchemaOrgJsonLdAdapter
  implements ConnectorAdapter<SchemaOrgJsonLdConfig>
{
  public readonly metadata: ConnectorMetadata = {
    key: "schema-org-jsonld",
    name: "Adaptador Schema.org / JSON-LD",
    version: "1.0.0",
    protocol: "schema_org_jsonld",
    description:
      "Extrae entidades Product, Offer, AggregateOffer y Organization/LocalBusiness desde HTML o bloques JSON-LD preservando el bloque original en raw_data.",
  };

  private readonly fetchFn: FetchLike;

  constructor(deps?: { readonly fetchFn?: FetchLike }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }

    const hasInput =
      typeof config.html === "string" ||
      config.jsonLd !== undefined ||
      typeof config.url === "string";
    if (!hasInput) {
      errors.push("Debe especificar al menos uno de: html, jsonLd o url.");
    }

    if (typeof config.url === "string") {
      const ssrf = validateOutboundUrl(config.url);
      if (!ssrf.valid) {
        errors.push(ssrf.reason ?? "url inválida.");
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
    context: IngestionContext<SchemaOrgJsonLdConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para schema-org-jsonld: ${validation.errors.join(" ")}`
      );
    }

    const fetchedAt = new Date();
    const rawBlocks: unknown[] = [];

    if (cfg.jsonLd !== undefined) {
      if (typeof cfg.jsonLd === "string") {
        try {
          rawBlocks.push(JSON.parse(cfg.jsonLd));
        } catch {
          // JSON-LD truncado o malformado: devolver lote vacío controlado sin excepción no controlada
        }
      } else {
        rawBlocks.push(cfg.jsonLd);
      }
    } else if (typeof cfg.html === "string") {
      rawBlocks.push(...extractJsonLdBlocksFromHtml(cfg.html));
    } else if (typeof cfg.url === "string") {
      const timeoutMs =
        typeof cfg.timeoutMs === "number" && cfg.timeoutMs > 0
          ? cfg.timeoutMs
          : 10_000;
      const response = await this.fetchFn(cfg.url, {
        method: "GET",
        headers: {
          Accept: "text/html,application/ld+json,application/json",
        },
        signal: context.abortSignal ?? AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(
          `Error HTTP ${response.status} al obtener Schema.org desde ${cfg.url}.`
        );
      }
      const bodyText = await response.text();
      if (bodyText.trim().startsWith("{") || bodyText.trim().startsWith("[")) {
        rawBlocks.push(JSON.parse(bodyText));
      } else {
        rawBlocks.push(...extractJsonLdBlocksFromHtml(bodyText));
      }
    }

    const allNodes = rawBlocks.flatMap((block) => flattenJsonLdNodes(block));
    const merchantMap = new Map<string, RawMerchantRecord>();
    const merchantRefByNormalizedName = new Map<string, string>();
    const normalizeMerchantNameKey = (value: string): string =>
      value
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ")
        // Unificar variantes de seller storefront VTEX (ej. "Jumbo Argentina IO" -> "jumbo argentina")
        .replace(/\s+io$/i, "")
        .trim();

    const registerMerchantCandidate = (merchant: RawMerchantRecord): string => {
      const nameKey = normalizeMerchantNameKey(merchant.name);
      const existingRefByName = merchantRefByNormalizedName.get(nameKey);
      if (existingRefByName) {
        const existing = merchantMap.get(existingRefByName);
        if (existing) {
          // Preferir el nombre limpio sin sufijo " IO" cuando ambos existen en la misma página
          const prefersNewName =
            /\s+io$/i.test(existing.name.trim()) &&
            !/\s+io$/i.test(merchant.name.trim());
          merchantMap.set(existingRefByName, {
            ...existing,
            name: prefersNewName ? merchant.name : existing.name,
            websiteUrl: existing.websiteUrl ?? merchant.websiteUrl ?? null,
            legalName: existing.legalName ?? merchant.legalName ?? null,
            taxId: existing.taxId ?? merchant.taxId ?? null,
            establishmentTypeHint:
              existing.establishmentTypeHint ?? merchant.establishmentTypeHint ?? null,
          });
          return existingRefByName;
        }
      }
      const ref = merchant.externalRef ?? `schemaorg:${nameKey}`;
      merchantMap.set(ref, { ...merchant, externalRef: ref });
      merchantRefByNormalizedName.set(nameKey, ref);
      return ref;
    };

    // 1. Extraer Organization / LocalBusiness / Store declarados en el documento
    let primaryOrgRef: string | null = null;
    for (const node of allNodes) {
      if (
        hasAnySchemaType(node, [
          "Organization",
          "LocalBusiness",
          "Store",
          "GroceryStore",
          "Supermarket",
          "ConvenienceStore",
          "WholesaleStore",
          "Pharmacy",
          "Bakery",
          "LiquorStore",
          "HardwareStore",
        ])
      ) {
        const merchant = extractMerchantFromNode(node);
        if (merchant) {
          const ref = registerMerchantCandidate(merchant);
          if (!primaryOrgRef) primaryOrgRef = ref;
        }
      }
    }

    const ensureFallbackMerchant = (): string => {
      if (primaryOrgRef) return primaryOrgRef;
      const fallbackName = decodeHtmlEntities(
        cfg.merchantFallbackName?.trim() || context.source.name
      );
      const fallbackRef =
        cfg.merchantFallbackExternalRef?.trim() ||
        `source:${context.source.id}`;
      if (!merchantMap.has(fallbackRef)) {
        merchantMap.set(fallbackRef, {
          externalRef: fallbackRef,
          name: fallbackName,
          websiteUrl: cfg.sourceUrl ?? cfg.url ?? null,
          establishmentTypeHint: cfg.merchantFallbackTypeHint?.trim() || null,
          rawData: {
            inferredFromSource: true,
            sourceUrl: cfg.sourceUrl ?? cfg.url ?? null,
          },
        });
      }
      return fallbackRef;
    };

    const listings: RawListingRecord[] = [];
    const seenOfferNodes = new Set<Record<string, unknown>>();

    // 2. Extraer Product + sus Offer / AggregateOffer
    for (const node of allNodes) {
      if (!hasAnySchemaType(node, ["Product"])) continue;

      const rawProductTitle = asNonEmptyString(node.name);
      if (!rawProductTitle) continue;
      const productTitle = decodeHtmlEntities(rawProductTitle);

      const rawProductDesc = asNonEmptyString(node.description);
      const productDesc = rawProductDesc ? decodeHtmlEntities(rawProductDesc) : null;
      const productUrl = asNonEmptyString(node.url) ?? cfg.sourceUrl ?? cfg.url ?? null;
      const productImageUrl = extractImageUrlFromJsonLd(node.image);
      const rawBrand = isPlainObject(node.brand)
        ? asNonEmptyString(node.brand.name)
        : asNonEmptyString(node.brand);
      const brand = rawBrand ? decodeHtmlEntities(rawBrand) : null;
      const gtin = normalizeGtin(
        node.gtin13 ?? node.gtin ?? node.gtin14 ?? node.gtin8 ?? node.sku
      );
      const sku = asNonEmptyString(node.sku ?? node.gtin13 ?? node.gtin ?? node.mpn);
      const offers = extractOfferObjects(node.offers);

      for (let idx = 0; idx < offers.length; idx += 1) {
        const offer = offers[idx];
        seenOfferNodes.add(offer);

        const rawPrice = offer.price ?? offer.lowPrice;
        const unitPrice = parseMoneyString(rawPrice);
        if (unitPrice === null) continue;

        let merchantRef: string | null = null;
        if (isPlainObject(offer.seller)) {
          const sellerMerchant = extractMerchantFromNode(offer.seller);
          if (sellerMerchant) {
            merchantRef = registerMerchantCandidate(sellerMerchant);
          }
        }
        if (!merchantRef) {
          merchantRef = ensureFallbackMerchant();
        }

        const currency =
          asNonEmptyString(offer.priceCurrency)?.toUpperCase() ?? "ARS";
        const offerUrl = asNonEmptyString(offer.url) ?? productUrl;
        const availability = asNonEmptyString(offer.availability);
        const extractedShipping = extractShippingOptionsFromOffer(offer);
        const shippingOptions: RawShippingOptionRecord[] =
          extractedShipping.length > 0
            ? extractedShipping
            : [
                {
                  modality: "envio",
                  costType: "no_informado",
                  cost: null,
                  currency,
                },
              ];
        const observedAt = parseDateOrFallback(
          offer.priceValidUntil ? fetchedAt : offer.validFrom ?? fetchedAt,
          fetchedAt
        );
        const baseExternalId =
          sku ??
          asNonEmptyString(offer.sku ?? offer["@id"] ?? node["@id"]) ??
          offerUrl;
        const externalId = baseExternalId
          ? offers.length > 1
            ? `${baseExternalId}#${idx}`
            : baseExternalId
          : null;

        const rawCategory = asNonEmptyString(node.category);
        const sellerName =
          isPlainObject(offer.seller) ? asNonEmptyString(offer.seller.name) : null;
        const compactProduct: Record<string, unknown> = {
          "@type": node["@type"] ?? "Product",
          ...(externalId ? { sku: externalId } : {}),
          ...(asNonEmptyString(node.mpn) ? { mpn: asNonEmptyString(node.mpn) } : {}),
          ...(rawCategory ? { category: decodeHtmlEntities(rawCategory).slice(0, 120) } : {}),
        };
        const compactOffer: Record<string, unknown> = {
          "@type": offer["@type"] ?? "Offer",
          ...(asNonEmptyString(offer.sku) ? { sku: asNonEmptyString(offer.sku) } : {}),
          price: unitPrice,
          ...(sellerName ? { seller: sellerName } : {}),
        };

        listings.push({
          externalId,
          merchantExternalRef: merchantRef,
          rawTitle: productTitle,
          rawDescription: productDesc,
          brand,
          gtin,
          sourceUrl: offerUrl,
          imageUrl: productImageUrl,
          unitPrice,
          currency,
          origen: cfg.origen,
          verificacion: cfg.defaultVerificacion,
          availabilityStatus: parseAvailabilityStatus(availability),
          observedAt,
          shippingOptions,
          rawData: {
            ...(brand ? { brand } : {}),
            ...(gtin ? { gtin } : {}),
            ...(availability ? { availability } : {}),
            ...(rawCategory ? { categories: [decodeHtmlEntities(rawCategory).slice(0, 120)] } : {}),
            schemaOrgProduct: compactProduct,
            schemaOrgOffer: compactOffer,
          },
        });
      }
    }

    // 3. Extraer Offer / AggregateOffer sueltos no anidados en Product
    for (const node of allNodes) {
      if (seenOfferNodes.has(node)) continue;
      if (!hasAnySchemaType(node, ["Offer", "AggregateOffer"])) continue;

      const unitPrice = parseMoneyString(node.price ?? node.lowPrice);
      const itemOffered = isPlainObject(node.itemOffered)
        ? node.itemOffered
        : null;
      const rawTitle =
        asNonEmptyString(node.name) ??
        (itemOffered ? asNonEmptyString(itemOffered.name) : null);
      if (!rawTitle || unitPrice === null) continue;
      const title = decodeHtmlEntities(rawTitle);
      const rawDesc = asNonEmptyString(node.description);
      const description = rawDesc ? decodeHtmlEntities(rawDesc) : null;

      let merchantRef: string | null = null;
      if (isPlainObject(node.seller)) {
        const sellerMerchant = extractMerchantFromNode(node.seller);
        if (sellerMerchant) {
          merchantRef = registerMerchantCandidate(sellerMerchant);
        }
      }
      if (!merchantRef) {
        merchantRef = ensureFallbackMerchant();
      }

      const currency =
        asNonEmptyString(node.priceCurrency)?.toUpperCase() ?? "ARS";
      const offerUrl = asNonEmptyString(node.url) ?? cfg.sourceUrl ?? cfg.url ?? null;
      const extractedShipping = extractShippingOptionsFromOffer(node);
      const shippingOptions: RawShippingOptionRecord[] =
        extractedShipping.length > 0
          ? extractedShipping
          : [
              {
                modality: "envio",
                costType: "no_informado",
                cost: null,
                currency,
              },
            ];

      const looseSellerName =
        isPlainObject(node.seller) ? asNonEmptyString(node.seller.name) : null;
      listings.push({
        externalId: asNonEmptyString(node.sku ?? node["@id"]) ?? offerUrl,
        merchantExternalRef: merchantRef,
        rawTitle: title,
        rawDescription: description,
        sourceUrl: offerUrl,
        unitPrice,
        currency,
        origen: cfg.origen,
        verificacion: cfg.defaultVerificacion,
        availabilityStatus: parseAvailabilityStatus(node.availability),
        observedAt: fetchedAt,
        shippingOptions,
        rawData: {
          ...(asNonEmptyString(node.availability)
            ? { availability: asNonEmptyString(node.availability) }
            : {}),
          schemaOrgOffer: {
            "@type": node["@type"] ?? "Offer",
            ...(asNonEmptyString(node.sku) ? { sku: asNonEmptyString(node.sku) } : {}),
            price: unitPrice,
            ...(looseSellerName ? { seller: looseSellerName } : {}),
          },
        },
      });
    }

    const referencedMerchantRefs = new Set(
      listings
        .map((l) => l.merchantExternalRef)
        .filter((ref): ref is string => Boolean(ref))
    );
    const finalMerchants =
      referencedMerchantRefs.size > 0
        ? [...merchantMap.values()].filter(
            (m) => m.externalRef && referencedMerchantRefs.has(m.externalRef)
          )
        : [...merchantMap.values()];

    return {
      sourceId: context.source.id,
      connectorKey: this.metadata.key,
      origen: cfg.origen,
      defaultVerificacion: cfg.defaultVerificacion,
      fetchedAt,
      merchants: finalMerchants,
      branches: [],
      listings,
      metadata: {
        blocksFound: rawBlocks.length,
        nodesInspected: allNodes.length,
      },
    };
  }
}

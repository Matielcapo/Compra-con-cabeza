import { XMLParser } from "fast-xml-parser";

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
  buildShippingOptionFromFlatFields,
  type FetchLike,
  getByPath,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
  parseAvailabilityStatus,
  parseCsvRecords,
  parseDateOrFallback,
  parseExplicitShippingOptions,
  parseMoneyString,
  parseVolumeTiers,
} from "./helpers";
import { validateOutboundUrl } from "./ssrf";

export type StructuredFeedFormat = "csv" | "json" | "xml";

export interface StructuredFeedFieldMapping {
  readonly externalId?: string;
  readonly title: string;
  readonly description?: string;
  readonly price: string;
  readonly currency?: string;
  readonly sourceUrl?: string;
  readonly brand?: string;
  readonly availability?: string;
  readonly observedAt?: string;
  readonly merchantName?: string;
  readonly merchantExternalRef?: string;
  readonly merchantTypeHint?: string;
  readonly volumeTiers?: string;
  readonly shippingOptions?: string;
  readonly shippingModality?: string;
  readonly shippingCostType?: string;
  readonly shippingCost?: string;
  readonly shippingEstimationMethod?: string;
}

export interface StructuredFeedConfig extends SourceConfig {
  readonly format: StructuredFeedFormat;
  /** Contenido directo del feed (CSV, JSON o XML). */
  readonly content?: string;
  /** URL opcional del feed (cuando no se pasa `content`). */
  readonly url?: string;
  readonly timeoutMs?: number;
  /** Delimitador para CSV (default: ","). */
  readonly delimiter?: string;
  /** Ruta con puntos hacia el array de ítems en JSON/XML (ej. "catalog.items.item"). */
  readonly itemsPath?: string;
  readonly mapping: StructuredFeedFieldMapping;
  readonly origen: DataOrigin;
  readonly defaultVerificacion: VerificationStatus;
  readonly merchantFallbackName?: string;
  readonly merchantFallbackExternalRef?: string;
  readonly merchantFallbackTypeHint?: string;
}

const VALID_FORMATS = new Set<string>(["csv", "json", "xml"]);

/**
 * Adaptador 2: Importador de feeds estructurados CSV, JSON y XML (`structured-feed`).
 * - Mapeo 100% configurable por fuente (`source.config.mapping`).
 * - Soporta escalas mayoristas por volumen (`volume_price_tiers`).
 * - Preserva cada fila/objeto original íntegro en `rawData`.
 */
export class StructuredFeedAdapter
  implements ConnectorAdapter<StructuredFeedConfig>
{
  public readonly metadata: ConnectorMetadata = {
    key: "structured-feed",
    name: "Importador de Feeds Estructurados (CSV / JSON / XML)",
    version: "1.0.0",
    protocol: "structured_feed",
    description:
      "Parsea catálogos CSV, JSON y XML con mapeo configurable por fuente, soporte de escalas por volumen y preservación de raw_data.",
  };

  private readonly fetchFn: FetchLike;
  private readonly xmlParser: XMLParser;

  constructor(deps?: { readonly fetchFn?: FetchLike }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.xmlParser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      trimValues: true,
      parseTagValue: false,
    });
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }

    if (typeof config.format !== "string" || !VALID_FORMATS.has(config.format)) {
      errors.push("format es obligatorio y debe ser 'csv', 'json' o 'xml'.");
    }

    if (typeof config.content !== "string" && typeof config.url !== "string") {
      errors.push("Debe especificar content o url para el feed.");
    }

    if (typeof config.url === "string") {
      const ssrf = validateOutboundUrl(config.url);
      if (!ssrf.valid) {
        errors.push(ssrf.reason ?? "url inválida.");
      }
    }

    if (!isPlainObject(config.mapping)) {
      errors.push("mapping es obligatorio y debe ser un objeto.");
    } else {
      if (typeof config.mapping.title !== "string" || config.mapping.title.trim() === "") {
        errors.push("mapping.title es obligatorio.");
      }
      if (typeof config.mapping.price !== "string" || config.mapping.price.trim() === "") {
        errors.push("mapping.price es obligatorio.");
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

  private extractItemsFromPayload(
    format: StructuredFeedFormat,
    rawText: string,
    cfg: StructuredFeedConfig
  ): Record<string, unknown>[] {
    if (format === "csv") {
      return parseCsvRecords(rawText, cfg.delimiter ?? ",");
    }

    let parsed: unknown;
    try {
      parsed =
        format === "json" ? JSON.parse(rawText) : this.xmlParser.parse(rawText);
    } catch {
      return [];
    }

    const target = cfg.itemsPath ? getByPath(parsed, cfg.itemsPath) : parsed;
    if (Array.isArray(target)) {
      return target.filter((item): item is Record<string, unknown> =>
        isPlainObject(item)
      );
    }
    if (isPlainObject(target)) {
      return [target];
    }
    return [];
  }

  public async fetchBatch(
    context: IngestionContext<StructuredFeedConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para structured-feed: ${validation.errors.join(" ")}`
      );
    }

    const fetchedAt = new Date();
    let rawText: string;

    if (typeof cfg.content === "string") {
      rawText = cfg.content;
    } else if (typeof cfg.url === "string") {
      const timeoutMs =
        typeof cfg.timeoutMs === "number" && cfg.timeoutMs > 0
          ? cfg.timeoutMs
          : 10_000;
      const response = await this.fetchFn(cfg.url, {
        method: "GET",
        signal: context.abortSignal ?? AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(
          `Error HTTP ${response.status} al descargar feed ${cfg.format} desde ${cfg.url}.`
        );
      }
      rawText = await response.text();
    } else {
      throw new Error("structured-feed requiere content o url.");
    }

    const rows = this.extractItemsFromPayload(cfg.format, rawText, cfg);
    const map = cfg.mapping;
    const merchantMap = new Map<string, RawMerchantRecord>();
    const listings: RawListingRecord[] = [];

    for (const row of rows) {
      const rawTitle = asNonEmptyString(getByPath(row, map.title)) ?? "";
      const rawPriceVal = getByPath(row, map.price);
      // Conservamos el valor tal cual si es inválido para que IngestionRunner lo rechace con trazabilidad
      const parsedPrice = parseMoneyString(rawPriceVal);
      const unitPrice = parsedPrice ?? String(rawPriceVal ?? "");

      const merchantName =
        asNonEmptyString(getByPath(row, map.merchantName)) ??
        cfg.merchantFallbackName?.trim() ??
        context.source.name;

      const merchantRef =
        asNonEmptyString(getByPath(row, map.merchantExternalRef)) ??
        cfg.merchantFallbackExternalRef?.trim() ??
        `feed:${context.source.id}:${merchantName.toLowerCase().replace(/\s+/g, "_")}`;

      const merchantTypeHint =
        asNonEmptyString(getByPath(row, map.merchantTypeHint)) ??
        cfg.merchantFallbackTypeHint ??
        null;

      if (!merchantMap.has(merchantRef)) {
        merchantMap.set(merchantRef, {
          externalRef: merchantRef,
          name: merchantName,
          establishmentTypeHint: merchantTypeHint,
          rawData: {
            feedFormat: cfg.format,
            sampleRow: row,
          },
        });
      }

      // Escalas por volumen (soporta array JSON, objeto XML anidado `tier`, o texto delimitado en CSV)
      let rawTiersValue = getByPath(row, map.volumeTiers);
      if (isPlainObject(rawTiersValue) && rawTiersValue.tier !== undefined) {
        rawTiersValue = rawTiersValue.tier;
      }
      const volumeTiers = parseVolumeTiers(rawTiersValue);

      // Opciones de envío explícitas (sin inventar tarifas)
      const shippingOptions: RawShippingOptionRecord[] = [];
      let rawShippingList = getByPath(row, map.shippingOptions);
      if (
        isPlainObject(rawShippingList) &&
        rawShippingList.option !== undefined
      ) {
        rawShippingList = rawShippingList.option;
      }
      shippingOptions.push(...parseExplicitShippingOptions(rawShippingList));

      const flatShipping = buildShippingOptionFromFlatFields({
        modality: getByPath(row, map.shippingModality),
        costType: getByPath(row, map.shippingCostType),
        cost: getByPath(row, map.shippingCost),
        currency: getByPath(row, map.currency),
        estimationMethod: getByPath(row, map.shippingEstimationMethod),
        rawData: row,
      });
      if (flatShipping) {
        shippingOptions.push(flatShipping);
      }

      const brand = asNonEmptyString(getByPath(row, map.brand));
      const observedAt = parseDateOrFallback(
        getByPath(row, map.observedAt),
        fetchedAt
      );

      listings.push({
        externalId: asNonEmptyString(getByPath(row, map.externalId)),
        merchantExternalRef: merchantRef,
        rawTitle,
        rawDescription: asNonEmptyString(getByPath(row, map.description)),
        sourceUrl: asNonEmptyString(getByPath(row, map.sourceUrl)),
        unitPrice,
        currency:
          asNonEmptyString(getByPath(row, map.currency))?.toUpperCase() ?? "ARS",
        origen: cfg.origen,
        verificacion: cfg.defaultVerificacion,
        availabilityStatus: parseAvailabilityStatus(
          getByPath(row, map.availability)
        ),
        observedAt,
        volumeTiers: volumeTiers.length > 0 ? volumeTiers : undefined,
        shippingOptions: shippingOptions.length > 0 ? shippingOptions : undefined,
        rawData: {
          feedFormat: cfg.format,
          ...(brand ? { brand } : {}),
          originalRow: row,
        },
      });
    }

    return {
      sourceId: context.source.id,
      connectorKey: this.metadata.key,
      origen: cfg.origen,
      defaultVerificacion: cfg.defaultVerificacion,
      fetchedAt,
      merchants: [...merchantMap.values()],
      branches: [],
      listings,
      metadata: {
        format: cfg.format,
        rowsParsed: rows.length,
      },
    };
  }
}

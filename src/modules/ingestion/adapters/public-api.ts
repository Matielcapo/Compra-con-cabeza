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
  RawBranchRecord,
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
  parseDateOrFallback,
  parseExplicitShippingOptions,
  parseMoneyString,
  parseVolumeTiers,
} from "./helpers";
import { validateOutboundUrl } from "./ssrf";

export interface PublicApiFieldMapping {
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
  readonly branchName?: string;
  readonly branchAddress?: string;
  readonly branchLocality?: string;
  readonly branchProvince?: string;
  readonly branchLat?: string;
  readonly branchLng?: string;
  readonly volumeTiers?: string;
  readonly shippingOptions?: string;
  readonly shippingModality?: string;
  readonly shippingCostType?: string;
  readonly shippingCost?: string;
  readonly shippingEstimationMethod?: string;
}

export interface PublicApiConfig extends SourceConfig {
  /** Endpoint HTTP/HTTPS público o fuente abierta configurable. */
  readonly endpoint: string;
  readonly method?: "GET" | "POST";
  /** Headers no sensibles (ej. Accept, User-Agent). Rechaza encabezados de secretos hardcodeados en config. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly queryParams?: Readonly<Record<string, string>>;
  readonly body?: Record<string, unknown>;
  /** Timeout HTTP en ms (default 10000, máx 60000). */
  readonly timeoutMs?: number;
  /** Ruta con puntos al array de registros en la respuesta JSON (ej. "data.items"). */
  readonly itemsPath?: string;
  readonly mapping: PublicApiFieldMapping;
  readonly origen: DataOrigin;
  readonly defaultVerificacion: VerificationStatus;
  readonly merchantFallbackName?: string;
  readonly merchantFallbackExternalRef?: string;
  readonly merchantFallbackTypeHint?: string;
}

const FORBIDDEN_SECRET_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-api-key",
  "api-key",
]);

function parseOptionalNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Adaptador 3: Cliente HTTP genérico para APIs y fuentes públicas (`public-api`).
 * - Totalmente configurable por fuente (`source.config`), sin acoplamiento a ninguna empresa fija.
 * - Timeout controlado (`AbortSignal.timeout`) y manejo explícito de errores HTTP/red/JSON.
 * - Soporta inyección de `fetchFn` para pruebas automatizadas con mocks (`origen = 'prueba'`).
 */
export class PublicApiAdapter implements ConnectorAdapter<PublicApiConfig> {
  public readonly metadata: ConnectorMetadata = {
    key: "public-api",
    name: "Adaptador Genérico para APIs y Fuentes Públicas",
    version: "1.0.0",
    protocol: "public_api",
    description:
      "Cliente HTTP genérico con timeout, headers no sensibles y mapeo declarativo por fuente para APIs y fuentes públicas.",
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

    if (typeof config.endpoint !== "string" || config.endpoint.trim() === "") {
      errors.push("endpoint es obligatorio.");
    } else {
      const ssrfCheck = validateOutboundUrl(config.endpoint, {
        allowPrivateHostsForTest: this.allowPrivateHostsForTest,
      });
      if (!ssrfCheck.valid) {
        errors.push(ssrfCheck.reason ?? "endpoint inválido.");
      }
    }

    if (
      config.method !== undefined &&
      config.method !== "GET" &&
      config.method !== "POST"
    ) {
      errors.push("method debe ser 'GET' o 'POST'.");
    }

    if (config.timeoutMs !== undefined) {
      if (
        typeof config.timeoutMs !== "number" ||
        !Number.isFinite(config.timeoutMs) ||
        config.timeoutMs <= 0 ||
        config.timeoutMs > 60_000
      ) {
        errors.push("timeoutMs debe ser un número entre 1 y 60000.");
      }
    }

    if (config.headers !== undefined) {
      if (!isPlainObject(config.headers)) {
        errors.push("headers debe ser un objeto clave-valor.");
      } else {
        for (const headerName of Object.keys(config.headers)) {
          if (FORBIDDEN_SECRET_HEADERS.has(headerName.toLowerCase())) {
            errors.push(
              `El header '${headerName}' no está permitido en source.config (solo headers no sensibles).`
            );
          }
        }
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

  public async fetchBatch(
    context: IngestionContext<PublicApiConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para public-api: ${validation.errors.join(" ")}`
      );
    }

    const url = new URL(cfg.endpoint);
    if (cfg.queryParams) {
      for (const [key, value] of Object.entries(cfg.queryParams)) {
        url.searchParams.set(key, value);
      }
    }

    const timeoutMs = cfg.timeoutMs ?? 10_000;
    const method = cfg.method ?? "GET";
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(cfg.headers ?? {}),
    };
    if (method === "POST" && cfg.body) {
      headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = context.abortSignal
      ? AbortSignal.any([context.abortSignal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await this.fetchFn(url.toString(), {
        method,
        headers,
        body: method === "POST" && cfg.body ? JSON.stringify(cfg.body) : undefined,
        signal,
      });
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Error de red/timeout al consultar API pública (${url.origin}${url.pathname}): ${reason}`
      );
    }

    if (!response.ok) {
      throw new Error(
        `API pública respondió HTTP ${response.status} ${response.statusText} (${url.origin}${url.pathname}).`
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `La respuesta de la API pública no es JSON válido (${url.origin}${url.pathname}): ${reason}`
      );
    }

    const fetchedAt = new Date();
    const itemsNode = cfg.itemsPath ? getByPath(payload, cfg.itemsPath) : payload;
    const items = Array.isArray(itemsNode)
      ? itemsNode.filter((item): item is Record<string, unknown> =>
          isPlainObject(item)
        )
      : isPlainObject(itemsNode)
        ? [itemsNode]
        : [];

    const map = cfg.mapping;
    const merchantMap = new Map<string, RawMerchantRecord>();
    const branchMap = new Map<string, RawBranchRecord>();
    const listings: RawListingRecord[] = [];

    for (const item of items) {
      const rawTitle = asNonEmptyString(getByPath(item, map.title)) ?? "";
      const rawPriceVal = getByPath(item, map.price);
      const parsedPrice = parseMoneyString(rawPriceVal);
      const unitPrice = parsedPrice ?? String(rawPriceVal ?? "");

      const merchantName =
        asNonEmptyString(getByPath(item, map.merchantName)) ??
        cfg.merchantFallbackName?.trim() ??
        context.source.name;

      const merchantRef =
        asNonEmptyString(getByPath(item, map.merchantExternalRef)) ??
        cfg.merchantFallbackExternalRef?.trim() ??
        `api:${context.source.id}:${merchantName.toLowerCase().replace(/\s+/g, "_")}`;

      const merchantTypeHint =
        asNonEmptyString(getByPath(item, map.merchantTypeHint)) ??
        cfg.merchantFallbackTypeHint ??
        null;

      if (!merchantMap.has(merchantRef)) {
        merchantMap.set(merchantRef, {
          externalRef: merchantRef,
          name: merchantName,
          establishmentTypeHint: merchantTypeHint,
          rawData: {
            endpoint: `${url.origin}${url.pathname}`,
            sampleItem: item,
          },
        });
      }

      const branchLat = parseOptionalNumber(getByPath(item, map.branchLat));
      const branchLng = parseOptionalNumber(getByPath(item, map.branchLng));
      const branchName = asNonEmptyString(getByPath(item, map.branchName));
      const branchAddress = asNonEmptyString(getByPath(item, map.branchAddress));
      const branchLocality = asNonEmptyString(getByPath(item, map.branchLocality));
      const branchProvince = asNonEmptyString(getByPath(item, map.branchProvince));

      if (branchName || branchAddress || (branchLat !== null && branchLng !== null)) {
        const branchKey = `${merchantRef}::${branchName ?? branchAddress ?? `${branchLat},${branchLng}`}`;
        if (!branchMap.has(branchKey)) {
          branchMap.set(branchKey, {
            merchantExternalRef: merchantRef,
            name: branchName,
            addressLine: branchAddress,
            locality: branchLocality,
            province: branchProvince,
            countryCode: "AR",
            latitude: branchLat,
            longitude: branchLng,
            rawData: item,
          });
        }
      }

      const volumeTiers = parseVolumeTiers(getByPath(item, map.volumeTiers));

      const shippingOptions: RawShippingOptionRecord[] = [
        ...parseExplicitShippingOptions(getByPath(item, map.shippingOptions)),
      ];
      const flatShipping = buildShippingOptionFromFlatFields({
        modality: getByPath(item, map.shippingModality),
        costType: getByPath(item, map.shippingCostType),
        cost: getByPath(item, map.shippingCost),
        currency: getByPath(item, map.currency),
        estimationMethod: getByPath(item, map.shippingEstimationMethod),
        rawData: item,
      });
      if (flatShipping) {
        shippingOptions.push(flatShipping);
      }

      const brand = asNonEmptyString(getByPath(item, map.brand));
      const observedAt = parseDateOrFallback(
        getByPath(item, map.observedAt),
        fetchedAt
      );

      listings.push({
        externalId: asNonEmptyString(getByPath(item, map.externalId)),
        merchantExternalRef: merchantRef,
        rawTitle,
        rawDescription: asNonEmptyString(getByPath(item, map.description)),
        sourceUrl: asNonEmptyString(getByPath(item, map.sourceUrl)),
        unitPrice,
        currency:
          asNonEmptyString(getByPath(item, map.currency))?.toUpperCase() ?? "ARS",
        origen: cfg.origen,
        verificacion: cfg.defaultVerificacion,
        availabilityStatus: parseAvailabilityStatus(
          getByPath(item, map.availability)
        ),
        observedAt,
        volumeTiers: volumeTiers.length > 0 ? volumeTiers : undefined,
        shippingOptions: shippingOptions.length > 0 ? shippingOptions : undefined,
        rawData: {
          endpoint: `${url.origin}${url.pathname}`,
          ...(brand ? { brand } : {}),
          originalItem: item,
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
      branches: [...branchMap.values()],
      listings,
      metadata: {
        endpoint: `${url.origin}${url.pathname}`,
        httpStatus: response.status,
        itemsReceived: items.length,
      },
    };
  }
}

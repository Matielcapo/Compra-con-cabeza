import { and, eq, inArray, sql } from "drizzle-orm";

import {
  buildNormalizedProductCandidate,
  classifyProductSectorAndSubcategory,
  findConfidentProductMatch,
  normalizeBrandAlias,
  normalizeShippingOption,
} from "@/modules/catalog";
import { classifyMerchant } from "@/modules/classification";
import { computeProductEquivalenceGroupKey } from "@/modules/optimizer/nearby-alternatives";
import { postgisSql } from "@/modules/db";
import {
  listings,
  merchantBranches,
  merchants,
  priceHistory,
  products,
  shippingOptions,
  volumePriceTiers,
  type AvailabilityStatus,
  type DataOrigin,
  type VerificationStatus,
} from "@/modules/db/schema";

import {
  asNonEmptyString,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
  normalizeGtin,
  parseAvailabilityStatus,
  parseMoneyString,
} from "./adapters/helpers";
import type {
  ConnectorRegistryContract,
  IngestionBatch,
  RawListingRecord,
  RawMerchantRecord,
  SourceRegistryContract,
} from "./contracts";
import type { IngestionDbExecutor } from "./registry";
import { hasPackUnitDivergence, normalizeVtexExternalId } from "./vtex-expansion";

const LISTING_INSERT_CHUNK_SIZE = 100;
const LISTING_UPDATE_CHUNK_SIZE = 250;
const AUX_INSERT_CHUNK_SIZE = 200;
const GTIN_QUERY_CHUNK_SIZE = 400;

export interface IngestionRecordError {
  readonly entity:
    | "merchant"
    | "branch"
    | "listing"
    | "volume_tier"
    | "shipping_option";
  readonly index: number;
  readonly externalRef?: string | null;
  readonly reason: string;
}

export interface IngestionRunReport {
  readonly sourceId: string;
  readonly connectorKey: string;
  readonly origen: DataOrigin;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly merchantsInserted: number;
  readonly merchantsUpdated: number;
  readonly branchesInserted: number;
  readonly listingsInserted: number;
  readonly listingsUpdated: number;
  readonly listingsSkipped: number;
  readonly listingsFailed: number;
  readonly volumeTiersInserted: number;
  readonly shippingOptionsInserted: number;
  readonly priceHistoryRecorded: number;
  readonly errors: readonly IngestionRecordError[];
  readonly batchMetadata?: Record<string, unknown>;
}

interface ValidatedListingPayload {
  readonly externalId: string | null;
  readonly merchantExternalRef: string | null;
  readonly rawTitle: string;
  readonly rawDescription: string | null;
  readonly brand: string | null;
  readonly gtin: string | null;
  readonly sourceUrl: string | null;
  readonly imageUrl: string | null;
  readonly unitPrice: string;
  readonly currency: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly availabilityStatus: AvailabilityStatus;
  readonly observedAt: Date;
  readonly rawData: Record<string, unknown>;
}

export type IngestionRunMode = "default" | "price_only" | "new_as_pending";

export function resolveIngestionRunMode(
  explicitMode?: IngestionRunMode
): IngestionRunMode {
  if (explicitMode) return explicitMode;
  const envVal = (process.env.INGEST_MODE ?? "").trim().toLowerCase();
  if (envVal === "price_only" || envVal === "price-only") return "price_only";
  if (envVal === "new_as_pending" || envVal === "new-as-pending") {
    return "new_as_pending";
  }
  return "default";
}

export type ListingPersistenceAction =
  | { readonly action: "skip_new" }
  | { readonly action: "insert_pending" }
  | { readonly action: "insert_default" }
  | { readonly action: "update_locked_price"; readonly recordHistory: boolean }
  | { readonly action: "update_full"; readonly recordHistory: boolean }
  | { readonly action: "refresh_observed_at" }
  | { readonly action: "touch_only" };

export function planListingPersistenceAction(
  existing: {
    readonly productId: string | null;
    readonly rawTitle: string;
    readonly merchantBranchId: string | null;
    readonly sourceUrl: string | null;
    readonly unitPrice: string;
    readonly currency: string;
    readonly verificacion: VerificationStatus;
    readonly availabilityStatus: AvailabilityStatus;
    readonly observedAt: Date;
    readonly mappingLocked: boolean;
    readonly productLockedByMaster: boolean;
  } | null,
  incoming: {
    readonly productId: string | null;
    readonly rawTitle: string;
    readonly merchantBranchId: string | null;
    readonly sourceUrl: string | null;
    readonly unitPrice: string;
    readonly currency: string;
    readonly verificacion: VerificationStatus;
    readonly availabilityStatus: AvailabilityStatus;
    readonly observedAt: Date;
  },
  runMode: IngestionRunMode = "default"
): ListingPersistenceAction {
  if (!existing) {
    if (runMode === "price_only") return { action: "skip_new" };
    if (runMode === "new_as_pending") return { action: "insert_pending" };
    return { action: "insert_default" };
  }

  const historyChanged = shouldRecordPriceHistoryOnUpdate(existing, incoming);
  const isLocked = existing.mappingLocked || existing.productLockedByMaster;

  if (isLocked) {
    if (historyChanged) {
      return { action: "update_locked_price", recordHistory: true };
    }
    if (existing.observedAt.getTime() !== incoming.observedAt.getTime()) {
      return { action: "refresh_observed_at" };
    }
    return { action: "touch_only" };
  }

  const coreOrMetaChanged =
    historyChanged ||
    existing.rawTitle !== incoming.rawTitle ||
    existing.productId !== incoming.productId ||
    existing.merchantBranchId !== incoming.merchantBranchId ||
    existing.sourceUrl !== incoming.sourceUrl;

  if (coreOrMetaChanged) {
    return { action: "update_full", recordHistory: historyChanged };
  }
  if (existing.observedAt.getTime() !== incoming.observedAt.getTime()) {
    return { action: "refresh_observed_at" };
  }
  return { action: "touch_only" };
}

export function normalizeMerchantWebsiteHost(
  url: string | null | undefined
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    return host.length > 0 ? host : null;
  } catch {
    return null;
  }
}

export interface CanonicalMerchantCandidate {
  readonly id: string;
  readonly sourceId?: string | null;
  readonly externalRef?: string | null;
  readonly name: string;
  readonly websiteUrl: string | null;
  readonly manualEstablishmentType: string | null;
}

/**
 * Resuelve si un comercio entrante corresponde a un comercio canónico ya existente
 * (incluso creado por otra fuente de la misma cadena, ej. VTEX Sitemap vs VTEX Catalog API)
 * para evitar filas duplicadas en `merchants`.
 */
export function findCanonicalExistingMerchant(
  existingMerchants: readonly CanonicalMerchantCandidate[],
  incoming: {
    readonly sourceId: string;
    readonly externalRef: string | null;
    readonly name: string;
    readonly websiteUrl: string | null;
  }
): CanonicalMerchantCandidate | null {
  const incomingName = incoming.name.trim().toLowerCase();
  const incomingHost = normalizeMerchantWebsiteHost(incoming.websiteUrl);

  // 1. Misma fuente + mismo externalRef
  if (incoming.externalRef) {
    const bySourceRef = existingMerchants.find(
      (m) =>
        m.sourceId === incoming.sourceId &&
        m.externalRef === incoming.externalRef
    );
    if (bySourceRef) return bySourceRef;
  }

  // 2. Mismo host de sitio web normalizado (unifica Sitemap + Catalog API de la misma cadena)
  if (incomingHost) {
    const byHost = existingMerchants.find(
      (m) => normalizeMerchantWebsiteHost(m.websiteUrl) === incomingHost
    );
    if (byHost) return byHost;
  }

  // 3. Mismo externalRef en otra fuente
  if (incoming.externalRef) {
    const byRef = existingMerchants.find(
      (m) => m.externalRef === incoming.externalRef
    );
    if (byRef) return byRef;
  }

  // 4. Mismo nombre normalizado
  if (incomingName) {
    const byName = existingMerchants.find(
      (m) => m.name.trim().toLowerCase() === incomingName
    );
    if (byName) return byName;
  }

  return null;
}

interface ExistingListingRow {
  readonly id: string;
  readonly merchantId: string;
  readonly merchantBranchId: string | null;
  readonly productId: string | null;
  readonly externalId: string | null;
  readonly sourceUrl: string | null;
  readonly rawTitle: string;
  readonly unitPrice: string;
  readonly currency: string;
  readonly verificacion: VerificationStatus;
  readonly availabilityStatus: AvailabilityStatus;
  readonly observedAt: Date;
  readonly mappingStatus: string;
  readonly mappingLocked: boolean;
  readonly productLockedByMaster: boolean;
  readonly productImageUrl: string | null;
}

interface PreparedListingWork {
  readonly index: number;
  readonly rawListing: RawListingRecord;
  readonly data: ValidatedListingPayload;
  readonly merchantId: string;
  readonly merchantBranchId: string | null;
  readonly productId: string | null;
  readonly existing: ExistingListingRow | null;
  readonly insertAsPending?: boolean;
  readonly preserveExistingPriceOnOos?: boolean;
}

const SAME_MERCHANT_PACK_SET_REGEX =
  /\b(?:set\s*(?:de\s*)?\d+|pack\s*x?\s*\d+|x\s*(?:2|3|4|6|8|10|12|16|18|20|24|25|30|36|48|50)\b|bateria\s+de\s+cocina|combo\b)/i;

function extractNormalizedTitleTokens(title: string): Set<string> {
  const cleaned = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return new Set(cleaned.split(/\s+/).filter((t) => t.length > 1));
}

/**
 * Impide fusionar por GTIN dos listings del MISMO comercio con distinto `external_id`
 * cuando difieren en pack/set (`x2`/`x6`/`x12`/`x24`/`x48`/`Set`) o cuando el título
 * diverge fuertemente (ej. distintos perfumes o distintas ollas reutilizando un EAN).
 */
export function shouldBlockSameMerchantGtinCollision(
  incomingTitle: string,
  incomingExternalId: string | null,
  existingTitle: string,
  existingExternalId: string | null
): boolean {
  if (!incomingExternalId || !existingExternalId) return false;
  if (incomingExternalId === existingExternalId) return false;

  if (hasPackUnitDivergence(incomingTitle, existingTitle)) return true;

  const packA = (incomingTitle.match(SAME_MERCHANT_PACK_SET_REGEX)?.[0] ?? "")
    .toLowerCase()
    .replace(/\s+/g, "");
  const packB = (existingTitle.match(SAME_MERCHANT_PACK_SET_REGEX)?.[0] ?? "")
    .toLowerCase()
    .replace(/\s+/g, "");
  if (packA !== packB) return true;

  const tokA = extractNormalizedTitleTokens(incomingTitle);
  const tokB = extractNormalizedTitleTokens(existingTitle);
  if (tokA.size === 0 || tokB.size === 0) return false;
  let inter = 0;
  for (const t of tokA) if (tokB.has(t)) inter += 1;
  const minSize = Math.min(tokA.size, tokB.size);
  return minSize > 0 && inter / minSize < 0.55;
}

export function normalizeExternalIdKey(externalId: string): string {
  const trimmed = externalId.trim();
  if (/^\d+$/.test(trimmed)) {
    return trimmed.replace(/^0+/, "") || "0";
  }
  return trimmed;
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function normalizePriceComparable(value: string): string {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(2) : value.trim();
}

/**
 * Determina si una actualización sobre una publicación existente amerita insertar
 * una nueva observación en `price_history`.
 * Solo registra historial cuando cambió el precio, la moneda, la disponibilidad o
 * el estado de verificación — nunca duplica filas si solo se refrescó `observed_at`.
 */
export function shouldRecordPriceHistoryOnUpdate(
  existing: {
    readonly unitPrice: string;
    readonly currency: string;
    readonly verificacion: VerificationStatus;
    readonly availabilityStatus: AvailabilityStatus;
  },
  next: {
    readonly unitPrice: string;
    readonly currency: string;
    readonly verificacion: VerificationStatus;
    readonly availabilityStatus: AvailabilityStatus;
  }
): boolean {
  return (
    normalizePriceComparable(existing.unitPrice) !==
      normalizePriceComparable(next.unitPrice) ||
    existing.currency !== next.currency ||
    existing.verificacion !== next.verificacion ||
    existing.availabilityStatus !== next.availabilityStatus
  );
}

function buildBranchIdentityKey(params: {
  readonly name?: string | null;
  readonly addressLine?: string | null;
  readonly locality?: string | null;
  readonly rawData?: Record<string, unknown> | null;
}): string {
  const sepaId = params.rawData
    ? asNonEmptyString(params.rawData.sepaIdSucursal)
    : null;
  if (sepaId) {
    return `sepa:${sepaId}`;
  }
  const n = (params.name ?? "").trim().toLowerCase();
  const a = (params.addressLine ?? "").trim().toLowerCase();
  const l = (params.locality ?? "").trim().toLowerCase();
  return `addr:${n}|${a}|${l}`;
}

export function resolveListingGtin(
  recordGtin: unknown,
  rawData: Record<string, unknown>
): string | null {
  return normalizeGtin(
    recordGtin ?? rawData.gtin ?? rawData.ean ?? rawData.ean13 ?? rawData.vtexEan
  );
}

function validateListingRecord(
  record: RawListingRecord
):
  | { valid: true; data: ValidatedListingPayload }
  | { valid: false; reason: string } {
  if (!isValidOrigin(record.origen)) {
    return {
      valid: false,
      reason: `Procedencia 'origen' ausente o inválida: ${String(record.origen)}.`,
    };
  }
  if (!isValidVerification(record.verificacion)) {
    return {
      valid: false,
      reason: `Estado 'verificacion' ausente o inválido: ${String(record.verificacion)}.`,
    };
  }

  const stripNul = (s: string) => s.replace(/\u0000/g, "");
  const rawTitle = stripNul(record.rawTitle ?? "").trim();
  if (rawTitle.length === 0) {
    return { valid: false, reason: "rawTitle vacío o ausente." };
  }

  const unitPrice = parseMoneyString(record.unitPrice);
  if (unitPrice === null || Number(unitPrice) >= 10_000_000_000) {
    return {
      valid: false,
      reason: `Precio unitario inválido, negativo o fuera de rango numeric(12,2): ${String(record.unitPrice)}.`,
    };
  }

  if (
    !(record.observedAt instanceof Date) ||
    Number.isNaN(record.observedAt.getTime())
  ) {
    return { valid: false, reason: "observedAt inválido." };
  }

  const currency = (record.currency ?? "ARS").trim().toUpperCase() || "ARS";
  const rawData = isPlainObject(record.rawData) ? record.rawData : {};
  const brand =
    asNonEmptyString(record.brand) ?? asNonEmptyString(rawData.brand);
  const gtin = resolveListingGtin(record.gtin, rawData);

  const rawImageUrl =
    asNonEmptyString(record.imageUrl) ?? asNonEmptyString(rawData.imageUrl);
  const imageUrl =
    rawImageUrl && /^https?:\/\//i.test(rawImageUrl) ? rawImageUrl : null;

  return {
    valid: true,
    data: {
      externalId: record.externalId?.trim() || null,
      merchantExternalRef: record.merchantExternalRef?.trim() || null,
      rawTitle,
      rawDescription: record.rawDescription?.trim() || null,
      brand,
      gtin,
      sourceUrl: record.sourceUrl?.trim() || null,
      imageUrl,
      unitPrice,
      currency,
      origen: record.origen,
      verificacion: record.verificacion,
      availabilityStatus:
        record.availabilityStatus ??
        parseAvailabilityStatus(rawData.availability),
      observedAt: record.observedAt,
      rawData,
    },
  };
}

function extractSchemaOrgTypes(rawData: Record<string, unknown>): string[] {
  const types = rawData.schemaOrgTypes;
  if (Array.isArray(types)) {
    return types.filter((t): t is string => typeof t === "string");
  }
  return [];
}

/**
 * Orquestador de ejecución de ingesta (Fase 2 + optimización/idempotencia Fase 6B).
 * - Resuelve fuente y adaptador dinámicamente sin lógica acoplada a comercios fijos.
 * - Valida cada registro y aísla errores por ítem sin abortar el resto del lote.
 * - Clasifica comercios conservadoramente (preservando `raw_data` y publicaciones aunque queden en `pendiente_clasificacion`).
 * - Vincula `products` de forma determinística por GTIN/EAN-13 (cruzando comercios) o conservadora por catálogo (`product_id = null` si hay duda).
 * - Re-ejecuciones idempotentes: actualiza publicaciones existentes sin duplicar filas ni inflar `price_history` cuando no cambió la observación.
 * - Persiste `volume_price_tiers`, `shipping_options` (sin inventar tarifas) y entradas en `price_history`.
 */
export class IngestionRunner {
  constructor(
    private readonly executor: IngestionDbExecutor,
    private readonly connectorRegistry: ConnectorRegistryContract,
    private readonly sourceRegistry: SourceRegistryContract
  ) {}

  /**
   * Ejecuta una corrida de ingesta para una fuente registrada por `sourceId`.
   */
  public async runSource(
    sourceId: string,
    options?: {
      readonly abortSignal?: AbortSignal;
      readonly cursor?: string | null;
      readonly runMode?: IngestionRunMode;
    }
  ): Promise<IngestionRunReport> {
    const source = await this.sourceRegistry.getById(sourceId);
    if (!source) {
      throw new Error(`No se encontró la fuente con id '${sourceId}'.`);
    }
    if (source.status !== "activo") {
      throw new Error(
        `La fuente '${source.name}' (${source.id}) no está activa (estado='${source.status}').`
      );
    }

    const adapter = this.connectorRegistry.get(source.connectorKey);
    if (!adapter) {
      throw new Error(
        `No existe adaptador registrado para connectorKey='${source.connectorKey}'.`
      );
    }

    const validation = adapter.validateConfig(source.config);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida en fuente '${source.name}': ${validation.errors.join(" ")}`
      );
    }

    const startedAt = new Date();
    const effectiveRunMode = resolveIngestionRunMode(options?.runMode);

    // Para `sitemap-jsonld`, inyectar en memoria las URLs ya conocidas en DB
    // (agotadas y rastreadas) para priorizar URLs nuevas/activas, limitar re-chequeos
    // de agotados y no desperdiciar cupo/disco en páginas nuevas ya agotadas.
    let runtimeSource = source;
    if (
      effectiveRunMode === "price_only" &&
      source.connectorKey === "vtex-catalog-api"
    ) {
      runtimeSource = {
        ...source,
        config: {
          ...source.config,
          skipOutOfStock: false,
        },
      };
    } else if (source.connectorKey === "web-jsonld-refresh") {
      const existingRows = await this.executor
        .select({
          externalId: listings.externalId,
          sourceUrl: listings.sourceUrl,
          rawTitle: listings.rawTitle,
        })
        .from(listings)
        .where(
          and(
            eq(listings.sourceId, source.id),
            eq(listings.isActive, true)
          )
        );
      const trackedListings = existingRows
        .filter((r) => typeof r.sourceUrl === "string" && r.sourceUrl.trim().length > 0)
        .map((r) => ({
          externalId: r.externalId,
          sourceUrl: r.sourceUrl!.trim(),
          rawTitle: r.rawTitle,
        }));
      runtimeSource = {
        ...source,
        config: {
          ...source.config,
          trackedListings,
        },
      };
    } else if (source.connectorKey === "sitemap-jsonld") {
      const existingRows = await this.executor
        .select({
          sourceUrl: listings.sourceUrl,
          availabilityStatus: listings.availabilityStatus,
        })
        .from(listings)
        .where(
          and(
            eq(listings.sourceId, source.id),
            eq(listings.isActive, true)
          )
        );
      const knownTrackedUrls = existingRows
        .map((r) => r.sourceUrl)
        .filter((u): u is string => typeof u === "string" && u.length > 0);
      const knownOutOfStockUrls = existingRows
        .filter((r) => r.availabilityStatus === "no_disponible")
        .map((r) => r.sourceUrl)
        .filter((u): u is string => typeof u === "string" && u.length > 0);
      runtimeSource = {
        ...source,
        config: {
          ...source.config,
          knownOutOfStockUrls,
          knownTrackedUrls,
          skipNewOutOfStock:
            source.config.skipNewOutOfStock !== undefined
              ? source.config.skipNewOutOfStock
              : true,
        },
      };
    }

    const batch = await adapter.fetchBatch({
      source: runtimeSource,
      requestedAt: startedAt,
      abortSignal: options?.abortSignal,
      cursor: options?.cursor ?? null,
    });

    return this.persistBatch(batch, startedAt, {
      runMode: options?.runMode,
    });
  }

  /**
   * Persiste un `IngestionBatch` ya obtenido (útil también para pruebas unitarias/integración directas).
   */
  public async persistBatch(
    batch: IngestionBatch,
    startedAt: Date = new Date(),
    options?: { readonly runMode?: IngestionRunMode }
  ): Promise<IngestionRunReport> {
    const runMode = resolveIngestionRunMode(options?.runMode);
    const persistStartedAt = Date.now();
    if (!isValidOrigin(batch.origen)) {
      throw new Error(
        `El lote de ingesta no declara un 'origen' válido (${String(batch.origen)}).`
      );
    }

    const errors: IngestionRecordError[] = [];
    let merchantsInserted = 0;
    let merchantsUpdated = 0;
    let branchesInserted = 0;
    let listingsInserted = 0;
    let listingsUpdated = 0;
    let listingsSkipped = 0;
    let listingsFailed = 0;
    let volumeTiersInserted = 0;
    let shippingOptionsInserted = 0;
    let priceHistoryRecorded = 0;

    // Pre-cálculo de señales de volumen por comercio dentro del lote
    const listingCountByMerchant = new Map<string, number>();
    const volumeTierCountByMerchant = new Map<string, number>();
    for (const listing of batch.listings) {
      const ref = listing.merchantExternalRef ?? "";
      listingCountByMerchant.set(ref, (listingCountByMerchant.get(ref) ?? 0) + 1);
      if (listing.volumeTiers && listing.volumeTiers.length > 0) {
        volumeTierCountByMerchant.set(
          ref,
          (volumeTierCountByMerchant.get(ref) ?? 0) + 1
        );
      }
    }

    // 1. Pre-cargar comercios activos (transversal a fuentes) para resolver siempre la cadena canónica
    //    y evitar crear comercios duplicados cuando una misma tienda tiene múltiples fuentes (ej. Sitemap + API)
    const existingMerchantsRows = await this.executor
      .select({
        id: merchants.id,
        sourceId: merchants.sourceId,
        name: merchants.name,
        externalRef: merchants.externalRef,
        websiteUrl: merchants.websiteUrl,
        manualEstablishmentType: merchants.manualEstablishmentType,
      })
      .from(merchants)
      .where(eq(merchants.isActive, true));

    const knownMerchants: CanonicalMerchantCandidate[] = existingMerchantsRows.map(
      (row) => ({
        id: row.id,
        sourceId: row.sourceId,
        externalRef: row.externalRef,
        name: row.name,
        websiteUrl: row.websiteUrl,
        manualEstablishmentType: row.manualEstablishmentType,
      })
    );

    const merchantIdByRef = new Map<string, string>();
    let defaultMerchantId: string | null = null;

    const upsertMerchantRecord = async (
      rawMerchant: RawMerchantRecord,
      index: number
    ): Promise<string | null> => {
      const name = rawMerchant.name?.trim() ?? "";
      if (name.length === 0) {
        errors.push({
          entity: "merchant",
          index,
          externalRef: rawMerchant.externalRef,
          reason: "Nombre de comercio vacío.",
        });
        return null;
      }

      const externalRef = rawMerchant.externalRef?.trim() || null;
      const totalForMerchant = externalRef
        ? listingCountByMerchant.get(externalRef) ?? 0
        : 0;
      const volumeForMerchant = externalRef
        ? volumeTierCountByMerchant.get(externalRef) ?? 0
        : 0;

      const classification = classifyMerchant({
        name,
        legalName: rawMerchant.legalName,
        websiteUrl: rawMerchant.websiteUrl,
        establishmentTypeHint: rawMerchant.establishmentTypeHint,
        schemaOrgTypes: extractSchemaOrgTypes(rawMerchant.rawData),
        hasVolumePriceTiers: volumeForMerchant > 0,
        volumeTierListingsCount: volumeForMerchant,
        totalListingsCount: totalForMerchant,
        rawData: rawMerchant.rawData,
      });

      const existing = findCanonicalExistingMerchant(knownMerchants, {
        sourceId: batch.sourceId,
        externalRef,
        name,
        websiteUrl: rawMerchant.websiteUrl ?? null,
      });
      if (existing) {
        await this.executor
          .update(merchants)
          .set({
            name: existing.name || name,
            ...(rawMerchant.legalName ? { legalName: rawMerchant.legalName } : {}),
            ...(rawMerchant.taxId ? { taxId: rawMerchant.taxId } : {}),
            websiteUrl: rawMerchant.websiteUrl ?? existing.websiteUrl ?? null,
            // Nunca sobrescribimos manualEstablishmentType / manualOverrideAt / manualOverrideNotes ni rawData
            establishmentType: classification.establishmentType,
            classificationStatus: existing.manualEstablishmentType
              ? "clasificado"
              : classification.classificationStatus,
            classificationConfidence: classification.classificationConfidence,
            updatedAt: new Date(),
          })
          .where(eq(merchants.id, existing.id));
        merchantsUpdated += 1;
        return existing.id;
      }

      const [inserted] = await this.executor
        .insert(merchants)
        .values({
          sourceId: batch.sourceId,
          externalRef,
          name,
          legalName: rawMerchant.legalName ?? null,
          taxId: rawMerchant.taxId ?? null,
          websiteUrl: rawMerchant.websiteUrl ?? null,
          rawData: isPlainObject(rawMerchant.rawData) ? rawMerchant.rawData : {},
          establishmentType: classification.establishmentType,
          classificationStatus: classification.classificationStatus,
          classificationConfidence: classification.classificationConfidence,
        })
        .returning({ id: merchants.id });

      knownMerchants.push({
        id: inserted.id,
        sourceId: batch.sourceId,
        externalRef,
        name,
        websiteUrl: rawMerchant.websiteUrl ?? null,
        manualEstablishmentType: null,
      });
      merchantsInserted += 1;
      return inserted.id;
    };

    for (let i = 0; i < batch.merchants.length; i += 1) {
      const m = batch.merchants[i];
      try {
        const id = await upsertMerchantRecord(m, i);
        if (id) {
          if (m.externalRef) merchantIdByRef.set(m.externalRef.trim(), id);
          if (!defaultMerchantId) defaultMerchantId = id;
        }
      } catch (error: unknown) {
        errors.push({
          entity: "merchant",
          index: i,
          externalRef: m.externalRef,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // 2. Persistir sucursales idempotentes (PostGIS SRID 4326 solo cuando lat/lng son válidos)
    const firstBranchIdByMerchantId = new Map<string, string>();
    const branchIdByMerchantAndSepaId = new Map<string, string>();
    const merchantIdsInBatch = [...new Set(merchantIdByRef.values())];
    const existingBranchByMerchantKey = new Map<string, string>();

    if (merchantIdsInBatch.length > 0 && batch.branches.length > 0) {
      const existingBranches = await this.executor
        .select({
          id: merchantBranches.id,
          merchantId: merchantBranches.merchantId,
          name: merchantBranches.name,
          addressLine: merchantBranches.addressLine,
          locality: merchantBranches.locality,
          rawData: merchantBranches.rawData,
        })
        .from(merchantBranches)
        .where(inArray(merchantBranches.merchantId, merchantIdsInBatch));

      for (const eb of existingBranches) {
        const key = buildBranchIdentityKey({
          name: eb.name,
          addressLine: eb.addressLine,
          locality: eb.locality,
          rawData: eb.rawData,
        });
        existingBranchByMerchantKey.set(`${eb.merchantId}::${key}`, eb.id);
        if (!firstBranchIdByMerchantId.has(eb.merchantId)) {
          firstBranchIdByMerchantId.set(eb.merchantId, eb.id);
        }
        const sepaId = eb.rawData
          ? asNonEmptyString(eb.rawData.sepaIdSucursal)
          : null;
        if (sepaId) {
          branchIdByMerchantAndSepaId.set(`${eb.merchantId}::${sepaId}`, eb.id);
        }
      }
    }

    for (let i = 0; i < batch.branches.length; i += 1) {
      const b = batch.branches[i];
      const merchantId =
        (b.merchantExternalRef
          ? merchantIdByRef.get(b.merchantExternalRef.trim())
          : undefined) ?? defaultMerchantId;

      if (!merchantId) {
        errors.push({
          entity: "branch",
          index: i,
          externalRef: b.merchantExternalRef,
          reason:
            "No se pudo asociar la sucursal a ningún comercio válido del lote.",
        });
        continue;
      }

      const hasCoords =
        typeof b.latitude === "number" &&
        typeof b.longitude === "number" &&
        Number.isFinite(b.latitude) &&
        Number.isFinite(b.longitude) &&
        b.latitude >= -90 &&
        b.latitude <= 90 &&
        b.longitude >= -180 &&
        b.longitude <= 180;

      const branchRawData = isPlainObject(b.rawData) ? b.rawData : {};
      const identityKey = buildBranchIdentityKey({
        name: b.name,
        addressLine: b.addressLine,
        locality: b.locality,
        rawData: branchRawData,
      });
      const existingBranchId = existingBranchByMerchantKey.get(
        `${merchantId}::${identityKey}`
      );

      try {
        let branchId: string;
        if (existingBranchId) {
          await this.executor
            .update(merchantBranches)
            .set({
              name: b.name ?? null,
              addressLine: b.addressLine ?? null,
              locality: b.locality ?? null,
              province: b.province ?? null,
              postalCode: b.postalCode ?? null,
              countryCode: b.countryCode ?? "AR",
              location: hasCoords
                ? (postgisSql.makePoint4326(
                    b.longitude as number,
                    b.latitude as number
                  ) as unknown as { x: number; y: number })
                : null,
              coverageRadiusMeters:
                typeof b.coverageRadiusMeters === "number" &&
                b.coverageRadiusMeters >= 0
                  ? Math.round(b.coverageRadiusMeters)
                  : null,
              updatedAt: new Date(),
            })
            .where(eq(merchantBranches.id, existingBranchId));
          branchId = existingBranchId;
        } else {
          const [insertedBranch] = await this.executor
            .insert(merchantBranches)
            .values({
              merchantId,
              name: b.name ?? null,
              addressLine: b.addressLine ?? null,
              locality: b.locality ?? null,
              province: b.province ?? null,
              postalCode: b.postalCode ?? null,
              countryCode: b.countryCode ?? "AR",
              location: hasCoords
                ? (postgisSql.makePoint4326(
                    b.longitude as number,
                    b.latitude as number
                  ) as unknown as { x: number; y: number })
                : null,
              coverageRadiusMeters:
                typeof b.coverageRadiusMeters === "number" &&
                b.coverageRadiusMeters >= 0
                  ? Math.round(b.coverageRadiusMeters)
                  : null,
              rawData: branchRawData,
            })
            .returning({ id: merchantBranches.id });

          branchId = insertedBranch.id;
          existingBranchByMerchantKey.set(
            `${merchantId}::${identityKey}`,
            branchId
          );
          branchesInserted += 1;
        }

        if (!firstBranchIdByMerchantId.has(merchantId)) {
          firstBranchIdByMerchantId.set(merchantId, branchId);
        }
        const sepaId = asNonEmptyString(branchRawData.sepaIdSucursal);
        if (sepaId) {
          branchIdByMerchantAndSepaId.set(`${merchantId}::${sepaId}`, branchId);
        }
      } catch (error: unknown) {
        errors.push({
          entity: "branch",
          index: i,
          externalRef: b.merchantExternalRef,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // 3. Validar publicaciones y deduplicar dentro del mismo lote
    const validatedEntries: Array<{
      readonly index: number;
      readonly rawListing: RawListingRecord;
      readonly data: ValidatedListingPayload;
      readonly merchantId: string;
    }> = [];
    const seenBatchListingKeys = new Set<string>();

    for (let i = 0; i < batch.listings.length; i += 1) {
      const rawListing = batch.listings[i];
      const validated = validateListingRecord(rawListing);

      if (!validated.valid) {
        listingsSkipped += 1;
        errors.push({
          entity: "listing",
          index: i,
          externalRef: rawListing.externalId,
          reason: validated.reason,
        });
        continue;
      }

      const data = validated.data;
      const merchantId =
        (data.merchantExternalRef
          ? merchantIdByRef.get(data.merchantExternalRef)
          : undefined) ?? defaultMerchantId;

      if (!merchantId) {
        listingsFailed += 1;
        errors.push({
          entity: "listing",
          index: i,
          externalRef: data.externalId,
          reason: "La publicación no tiene un comercio asociado válido.",
        });
        continue;
      }

      const normalizedExternalId = data.externalId
        ? normalizeVtexExternalId(data.externalId) || data.externalId
        : null;
      const normalizedData: ValidatedListingPayload =
        normalizedExternalId !== data.externalId
          ? { ...data, externalId: normalizedExternalId }
          : data;

      const batchDedupKey = normalizedData.externalId
        ? `${merchantId}::ext::${normalizeExternalIdKey(normalizedData.externalId)}`
        : normalizedData.sourceUrl
          ? `${merchantId}::url::${normalizedData.sourceUrl}`
          : null;
      if (batchDedupKey) {
        if (seenBatchListingKeys.has(batchDedupKey)) {
          listingsSkipped += 1;
          continue;
        }
        seenBatchListingKeys.add(batchDedupKey);
      }

      validatedEntries.push({
        index: i,
        rawListing,
        data: normalizedData,
        merchantId,
      });
    }

    // 4. Vinculación determinística por GTIN/EAN-13 entre comercios (crea producto normalizado si no existe)
    const productIdByGtin = new Map<string, string>();
    const productNameByGtin = new Map<string, string>();
    const merchantNameById = new Map<string, string>();
    for (const km of knownMerchants) {
      merchantNameById.set(km.id, km.name);
    }
    for (const m of batch.merchants) {
      const mId = m.externalRef ? merchantIdByRef.get(m.externalRef) : undefined;
      if (mId && m.name) merchantNameById.set(mId, m.name);
    }

    const gtinSampleMap = new Map<string, { readonly data: ValidatedListingPayload; readonly merchantName: string | null }>();
    for (const entry of validatedEntries) {
      if (entry.data.gtin && !gtinSampleMap.has(entry.data.gtin)) {
        gtinSampleMap.set(entry.data.gtin, {
          data: entry.data,
          merchantName: merchantNameById.get(entry.merchantId) ?? null,
        });
      }
    }

    const uniqueGtins = [...gtinSampleMap.keys()];
    if (uniqueGtins.length > 0) {
      // Incluir variantes GTIN-14 con cero inicial ("0" + EAN-13) y EAN-13 sin cero inicial
      const expandedGtinQuerySet = new Set<string>();
      for (const g of uniqueGtins) {
        expandedGtinQuerySet.add(g);
        if (g.length === 13) expandedGtinQuerySet.add(`0${g}`);
        if (g.length === 14 && g.startsWith("0")) expandedGtinQuerySet.add(g.slice(1));
      }
      for (const gtinChunk of chunkArray([...expandedGtinQuerySet], GTIN_QUERY_CHUNK_SIZE)) {
        const existingGtinRows = await this.executor
          .select({
            id: products.id,
            name: products.name,
            gtin: sql<string>`${products.attributes}->>'gtin'`,
          })
          .from(products)
          .where(
            and(
              sql`${products.catalogStatus} <> 'ignorado'`,
              inArray(sql`${products.attributes}->>'gtin'`, gtinChunk)
            )
          );

        for (const row of existingGtinRows) {
          if (row.gtin) {
            productIdByGtin.set(row.gtin, row.id);
            if (row.name) productNameByGtin.set(row.gtin, row.name);
            if (row.gtin.length === 14 && row.gtin.startsWith("0")) {
              const ean13 = row.gtin.slice(1);
              if (!productIdByGtin.has(ean13)) {
                productIdByGtin.set(ean13, row.id);
                if (row.name) productNameByGtin.set(ean13, row.name);
              }
            } else if (row.gtin.length === 13) {
              const g14 = `0${row.gtin}`;
              if (!productIdByGtin.has(g14)) {
                productIdByGtin.set(g14, row.id);
                if (row.name) productNameByGtin.set(g14, row.name);
              }
            }
          }
        }
      }

      const missingGtins = uniqueGtins.filter((g) => !productIdByGtin.has(g));
      // En modos `price_only` / `new_as_pending` el Catálogo Maestro controla la creación de `products`
      if (missingGtins.length > 0 && runMode === "default") {
        const newProductPayloads = missingGtins.map((gtin) => {
          const { data: sample, merchantName } = gtinSampleMap.get(gtin)!;
          const candidate = buildNormalizedProductCandidate({
            rawTitle: sample.rawTitle,
            brand: sample.brand,
          });
          const rawCategories = Array.isArray(sample.rawData.categories)
            ? sample.rawData.categories.filter(
                (c): c is string => typeof c === "string"
              )
            : [];
          const classified = classifyProductSectorAndSubcategory({
            title: candidate.cleanedTitle || sample.rawTitle,
            brand: candidate.brand,
            rawCategories,
            merchantName,
          });
          return {
            gtin,
            values: {
              name: candidate.cleanedTitle || sample.rawTitle,
              brand: normalizeBrandAlias(candidate.brand) ?? candidate.brand,
              sectorSlug: classified.sector,
              subcategorySlug: classified.subcategory,
              groupKey: computeProductEquivalenceGroupKey({
                title: candidate.cleanedTitle || sample.rawTitle,
                brand: candidate.brand,
                sectorSlug: classified.sector,
                subcategorySlug: classified.subcategory,
                presentationUnit: candidate.presentationUnit,
                quantity: candidate.quantity,
              }),
              classificationSource: "rule",
              classifiedAt: new Date(),
              presentationUnit: candidate.presentationUnit,
              quantity: candidate.quantity,
              imageUrl: sample.imageUrl,
              attributes: { gtin },
            },
          };
        });

        for (const prodChunk of chunkArray(
          newProductPayloads,
          LISTING_INSERT_CHUNK_SIZE
        )) {
          const insertedProducts = await this.executor
            .insert(products)
            .values(prodChunk.map((p) => p.values))
            .returning({ id: products.id });

          for (let j = 0; j < insertedProducts.length; j += 1) {
            productIdByGtin.set(prodChunk[j].gtin, insertedProducts[j].id);
            productNameByGtin.set(prodChunk[j].gtin, prodChunk[j].values.name);
          }
        }
      }
    }

    // 5. Pre-cargar publicaciones existentes de los comercios del lote (transversal a fuentes) para actualización idempotente
    const existingByMerchantExt = new Map<string, ExistingListingRow>();
    const existingByMerchantUrl = new Map<string, ExistingListingRow>();
    const existingByMerchantProduct = new Map<
      string,
      { readonly externalId: string | null; readonly rawTitle: string }
    >();

    if (validatedEntries.length > 0) {
      const batchMerchantIds = [
        ...new Set(validatedEntries.map((e) => e.merchantId)),
      ];
      const existingListingRows = await this.executor
        .select({
          id: listings.id,
          merchantId: listings.merchantId,
          merchantBranchId: listings.merchantBranchId,
          productId: listings.productId,
          externalId: listings.externalId,
          sourceUrl: listings.sourceUrl,
          rawTitle: listings.rawTitle,
          unitPrice: listings.unitPrice,
          currency: listings.currency,
          verificacion: listings.verificacion,
          availabilityStatus: listings.availabilityStatus,
          observedAt: listings.observedAt,
          mappingStatus: listings.mappingStatus,
          mappingLocked: listings.mappingLocked,
        })
        .from(listings)
        .where(
          batchMerchantIds.length > 0
            ? inArray(listings.merchantId, batchMerchantIds)
            : eq(listings.sourceId, batch.sourceId)
        );

      const existingProductIds = [
        ...new Set(
          existingListingRows
            .map((r) => r.productId)
            .filter((id): id is string => typeof id === "string" && id.length > 0)
        ),
      ];
      const productLockInfo = new Map<
        string,
        { readonly lockedByMaster: boolean; readonly imageUrl: string | null }
      >();
      for (const pidChunk of chunkArray(existingProductIds, GTIN_QUERY_CHUNK_SIZE)) {
        const prodRows = await this.executor
          .select({
            id: products.id,
            lockedByMaster: products.lockedByMaster,
            imageUrl: products.imageUrl,
          })
          .from(products)
          .where(inArray(products.id, pidChunk));
        for (const pr of prodRows) {
          productLockInfo.set(pr.id, {
            lockedByMaster: Boolean(pr.lockedByMaster),
            imageUrl: pr.imageUrl ?? null,
          });
        }
      }

      for (const rawRow of existingListingRows) {
        const lockInfo = rawRow.productId
          ? productLockInfo.get(rawRow.productId)
          : undefined;
        const row: ExistingListingRow = {
          ...rawRow,
          mappingStatus: rawRow.mappingStatus ?? "auto",
          mappingLocked: Boolean(rawRow.mappingLocked),
          productLockedByMaster: lockInfo?.lockedByMaster ?? false,
          productImageUrl: lockInfo?.imageUrl ?? null,
        };
        if (row.externalId) {
          existingByMerchantExt.set(`${row.merchantId}::${row.externalId}`, row);
          const normExt = normalizeExternalIdKey(row.externalId);
          const normKey = `${row.merchantId}::${normExt}`;
          if (!existingByMerchantExt.has(normKey)) {
            existingByMerchantExt.set(normKey, row);
          }
        }
        if (row.sourceUrl) {
          existingByMerchantUrl.set(`${row.merchantId}::${row.sourceUrl}`, row);
        }
        if (row.productId && row.mappingStatus !== "ignorado") {
          const mpKey = `${row.merchantId}::${row.productId}`;
          if (!existingByMerchantProduct.has(mpKey)) {
            existingByMerchantProduct.set(mpKey, {
              externalId: row.externalId,
              rawTitle: row.rawTitle,
            });
          }
        }
      }
    }

    // 6. Resolver productId (GTIN directo o matching conservador para sin-GTIN) y separar inserts vs updates
    const ftsMatchCache = new Map<string, string | null>();
    const toInsert: PreparedListingWork[] = [];
    const toUpdateFull: PreparedListingWork[] = [];
    const toUpdateLockedPrice: PreparedListingWork[] = [];
    const productImageBackfill = new Map<string, string>();
    const toRefreshObservedAtByIso = new Map<
      string,
      { readonly observedAt: Date; readonly ids: string[] }
    >();
    const toTouchOnlyIds: string[] = [];

    for (const entry of validatedEntries) {
      const { data, merchantId, rawListing, index } = entry;
      try {
        const existing =
          (data.externalId
            ? existingByMerchantExt.get(`${merchantId}::${data.externalId}`) ??
              existingByMerchantExt.get(
                `${merchantId}::${normalizeExternalIdKey(data.externalId)}`
              )
            : undefined) ??
          (!data.externalId && data.sourceUrl
            ? existingByMerchantUrl.get(`${merchantId}::${data.sourceUrl}`)
            : undefined) ??
          null;

        const incomingPriceNum = Number(data.unitPrice);
        const isZeroPriceOutOfStock =
          data.availabilityStatus === "no_disponible" &&
          (!Number.isFinite(incomingPriceNum) ||
            incomingPriceNum <= 0 ||
            data.rawData.reportedZeroPrice === true);

        if (isZeroPriceOutOfStock) {
          if (!existing) {
            listingsSkipped += 1;
            continue;
          }
          const existingPriceNum = Number(existing.unitPrice);
          if (!Number.isFinite(existingPriceNum) || existingPriceNum <= 0) {
            listingsSkipped += 1;
            continue;
          }
        }

        const effectiveVerificacion: VerificationStatus =
          existing &&
          existing.verificacion === "verificado" &&
          data.verificacion === "no_verificado"
            ? "verificado"
            : data.verificacion;

        const effectiveData: ValidatedListingPayload =
          isZeroPriceOutOfStock && existing
            ? {
                ...data,
                unitPrice: existing.unitPrice,
                currency: existing.currency,
                verificacion: effectiveVerificacion,
              }
            : effectiveVerificacion !== data.verificacion
              ? {
                  ...data,
                  verificacion: effectiveVerificacion,
                }
              : data;

        const isExistingLocked = Boolean(
          existing && (existing.mappingLocked || existing.productLockedByMaster)
        );

        let productId: string | null = existing?.productId ?? null;
        if (!isExistingLocked && !(runMode === "new_as_pending" && !existing)) {
          if (data.gtin) {
            const candidatePid = productIdByGtin.get(data.gtin) ?? null;
            const candidateName = productNameByGtin.get(data.gtin) ?? "";
            const sameMerchantPrior = candidatePid
              ? existingByMerchantProduct.get(`${merchantId}::${candidatePid}`)
              : undefined;
            const blockedSameMerchant = Boolean(
              sameMerchantPrior &&
                shouldBlockSameMerchantGtinCollision(
                  data.rawTitle,
                  data.externalId,
                  sameMerchantPrior.rawTitle,
                  sameMerchantPrior.externalId
                )
            );
            // Evitar mezclar multipack/sixpack/caja cerrada o distintos SKUs del mismo comercio bajo el mismo product_id
            // sin pisar a `null` un `product_id` existente.
            const gtinCollisionBlocked =
              blockedSameMerchant ||
              (candidateName && hasPackUnitDivergence(data.rawTitle, candidateName));
            if (candidatePid && !gtinCollisionBlocked) {
              productId = candidatePid;
            } else {
              productId = existing?.productId ?? null;
            }
            if (productId && !sameMerchantPrior) {
              existingByMerchantProduct.set(`${merchantId}::${productId}`, {
                externalId: data.externalId,
                rawTitle: data.rawTitle,
              });
            }
          } else if (runMode === "default") {
            const candidate = buildNormalizedProductCandidate({
              rawTitle: data.rawTitle,
              brand: data.brand,
            });
            const cacheKey = `${candidate.normalizedKey}|${candidate.brand ?? ""}|${candidate.presentationUnit ?? ""}|${candidate.quantity ?? ""}`;
            if (ftsMatchCache.has(cacheKey)) {
              productId = ftsMatchCache.get(cacheKey) ?? null;
            } else {
              const productMatch = await findConfidentProductMatch(
                this.executor,
                candidate
              );
              productId = productMatch?.productId ?? null;
              ftsMatchCache.set(cacheKey, productId);
            }
          }
        }

        const sepaBranchId = asNonEmptyString(data.rawData.sepaIdSucursal);
        const merchantBranchId =
          (sepaBranchId
            ? branchIdByMerchantAndSepaId.get(`${merchantId}::${sepaBranchId}`)
            : undefined) ??
          firstBranchIdByMerchantId.get(merchantId) ??
          null;

        // Backfill no destructivo de image_url en producto bloqueado si estaba NULL
        if (
          existing &&
          existing.productId &&
          !existing.productImageUrl &&
          data.imageUrl &&
          !productImageBackfill.has(existing.productId)
        ) {
          productImageBackfill.set(existing.productId, data.imageUrl);
        }

        const decision = planListingPersistenceAction(
          existing,
          {
            productId:
              isZeroPriceOutOfStock && existing
                ? existing.productId
                : productId,
            rawTitle:
              isZeroPriceOutOfStock && existing
                ? existing.rawTitle
                : effectiveData.rawTitle,
            merchantBranchId:
              isZeroPriceOutOfStock && existing
                ? existing.merchantBranchId
                : merchantBranchId,
            sourceUrl:
              isZeroPriceOutOfStock && existing
                ? existing.sourceUrl
                : effectiveData.sourceUrl,
            unitPrice: effectiveData.unitPrice,
            currency: effectiveData.currency,
            verificacion: effectiveData.verificacion,
            availabilityStatus: effectiveData.availabilityStatus,
            observedAt: effectiveData.observedAt,
          },
          runMode
        );

        const work: PreparedListingWork = {
          index,
          rawListing,
          data: effectiveData,
          merchantId,
          merchantBranchId,
          productId:
            decision.action === "insert_pending"
              ? null
              : isExistingLocked || (isZeroPriceOutOfStock && existing)
                ? existing!.productId
                : productId,
          existing,
          insertAsPending: decision.action === "insert_pending",
          preserveExistingPriceOnOos: Boolean(isZeroPriceOutOfStock && existing),
        };

        if (decision.action === "skip_new") {
          listingsSkipped += 1;
        } else if (
          decision.action === "insert_default" ||
          decision.action === "insert_pending"
        ) {
          toInsert.push(work);
        } else if (decision.action === "update_locked_price") {
          toUpdateLockedPrice.push(work);
        } else if (decision.action === "update_full") {
          toUpdateFull.push(work);
        } else if (decision.action === "refresh_observed_at") {
          const isoKey = data.observedAt.toISOString();
          const bucket = toRefreshObservedAtByIso.get(isoKey);
          if (bucket) {
            bucket.ids.push(existing!.id);
          } else {
            toRefreshObservedAtByIso.set(isoKey, {
              observedAt: data.observedAt,
              ids: [existing!.id],
            });
          }
        } else {
          toTouchOnlyIds.push(existing!.id);
        }
      } catch (error: unknown) {
        listingsFailed += 1;
        errors.push({
          entity: "listing",
          index,
          externalRef: data.externalId,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const pendingHistoryRows: Array<typeof priceHistory.$inferInsert> = [];
    const pendingVolumeTierRows: Array<typeof volumePriceTiers.$inferInsert> = [];
    const pendingShippingRows: Array<typeof shippingOptions.$inferInsert> = [];

    const collectAuxRows = (work: PreparedListingWork, listingId: string): void => {
      const { rawListing, data, merchantId, merchantBranchId, index } = work;

      if (rawListing.volumeTiers && rawListing.volumeTiers.length > 0) {
        const seenMinQty = new Set<number>();
        for (const tier of rawListing.volumeTiers) {
          const parsedTierPrice = parseMoneyString(tier.unitPrice);
          if (
            !Number.isInteger(tier.minQuantity) ||
            tier.minQuantity < 1 ||
            (tier.maxQuantity !== undefined &&
              tier.maxQuantity !== null &&
              (!Number.isInteger(tier.maxQuantity) ||
                tier.maxQuantity < tier.minQuantity)) ||
            parsedTierPrice === null
          ) {
            errors.push({
              entity: "volume_tier",
              index,
              externalRef: data.externalId,
              reason: `Escala de volumen inválida (min=${tier.minQuantity}, max=${tier.maxQuantity}, price=${tier.unitPrice}).`,
            });
            continue;
          }
          if (seenMinQty.has(tier.minQuantity)) continue;
          seenMinQty.add(tier.minQuantity);

          pendingVolumeTierRows.push({
            listingId,
            minQuantity: tier.minQuantity,
            maxQuantity: tier.maxQuantity ?? null,
            unitPrice: parsedTierPrice,
          });
        }
      }

      if (rawListing.shippingOptions && rawListing.shippingOptions.length > 0) {
        for (const rawOpt of rawListing.shippingOptions) {
          const normalizedOpt = normalizeShippingOption(rawOpt);
          if (!normalizedOpt.valid) {
            errors.push({
              entity: "shipping_option",
              index,
              externalRef: data.externalId,
              reason: normalizedOpt.reason,
            });
            continue;
          }

          pendingShippingRows.push({
            merchantId,
            listingId,
            merchantBranchId,
            modality: normalizedOpt.option.modality,
            costType: normalizedOpt.option.costType,
            cost: normalizedOpt.option.cost,
            currency: normalizedOpt.option.currency,
            estimationMethod: normalizedOpt.option.estimationMethod,
            minOrderAmount: normalizedOpt.option.minOrderAmount,
            notes: normalizedOpt.option.notes,
            rawData: normalizedOpt.option.rawData,
          });
        }
      }
    };

    // 7A. Insertar nuevas publicaciones en bloques (con fallback fila-a-fila ante error)
    for (const chunk of chunkArray(toInsert, LISTING_INSERT_CHUNK_SIZE)) {
      try {
        const insertedRows = await this.executor
          .insert(listings)
          .values(
            chunk.map((w) => ({
              merchantId: w.merchantId,
              merchantBranchId: w.merchantBranchId,
              sourceId: batch.sourceId,
              productId: w.productId,
              externalId: w.data.externalId,
              rawTitle: w.data.rawTitle,
              rawDescription: w.data.rawDescription,
              rawData: w.data.rawData,
              sourceUrl: w.data.sourceUrl,
              unitPrice: w.data.unitPrice,
              currency: w.data.currency,
              origen: w.data.origen,
              verificacion: w.data.verificacion,
              availabilityStatus: w.data.availabilityStatus,
              observedAt: w.data.observedAt,
              fetchedAt: batch.fetchedAt,
              isActive: true,
              mappingStatus: w.insertAsPending ? "pendiente" : "auto",
              mappingLocked: false,
            }))
          )
          .returning({ id: listings.id });

        for (let j = 0; j < insertedRows.length; j += 1) {
          const listingId = insertedRows[j].id;
          const work = chunk[j];
          listingsInserted += 1;
          pendingHistoryRows.push({
            listingId,
            productId: work.productId,
            sourceId: batch.sourceId,
            price: work.data.unitPrice,
            currency: work.data.currency,
            origen: work.data.origen,
            verificacion: work.data.verificacion,
            recordedAt: work.data.observedAt,
          });
          collectAuxRows(work, listingId);
        }
      } catch {
        // Fallback fila a fila para aislar cualquier error puntual sin abortar el bloque
        for (const work of chunk) {
          try {
            const [insertedListing] = await this.executor
              .insert(listings)
              .values({
                merchantId: work.merchantId,
                merchantBranchId: work.merchantBranchId,
                sourceId: batch.sourceId,
                productId: work.productId,
                externalId: work.data.externalId,
                rawTitle: work.data.rawTitle,
                rawDescription: work.data.rawDescription,
                rawData: work.data.rawData,
                sourceUrl: work.data.sourceUrl,
                unitPrice: work.data.unitPrice,
                currency: work.data.currency,
                origen: work.data.origen,
                verificacion: work.data.verificacion,
                availabilityStatus: work.data.availabilityStatus,
                observedAt: work.data.observedAt,
                fetchedAt: batch.fetchedAt,
                isActive: true,
                mappingStatus: work.insertAsPending ? "pendiente" : "auto",
                mappingLocked: false,
              })
              .returning({ id: listings.id });

            listingsInserted += 1;
            pendingHistoryRows.push({
              listingId: insertedListing.id,
              productId: work.productId,
              sourceId: batch.sourceId,
              price: work.data.unitPrice,
              currency: work.data.currency,
              origen: work.data.origen,
              verificacion: work.data.verificacion,
              recordedAt: work.data.observedAt,
            });
            collectAuxRows(work, insertedListing.id);
          } catch (rowError: unknown) {
            listingsFailed += 1;
            errors.push({
              entity: "listing",
              index: work.index,
              externalRef: work.data.externalId,
              reason:
                rowError instanceof Error ? rowError.message : String(rowError),
            });
          }
        }
      }
    }

    // 7B. Actualizar publicaciones modificadas en bloques (con fallback fila-a-fila ante error)
    const updatedWithTiersIds: string[] = [];
    const updatedWithShippingIds: string[] = [];
    const now = new Date();
    const nowIso = now.toISOString();
    const fetchedAtIso = batch.fetchedAt.toISOString();
    const canBulkExecute = typeof this.executor.execute === "function";

    const finalizeFullUpdatedRow = (work: PreparedListingWork): void => {
      const existing = work.existing!;
      listingsUpdated += 1;

      const historyChanged = shouldRecordPriceHistoryOnUpdate(existing, work.data);
      if (historyChanged) {
        pendingHistoryRows.push({
          listingId: existing.id,
          productId: work.productId,
          sourceId: batch.sourceId,
          price: work.preserveExistingPriceOnOos
            ? existing.unitPrice
            : work.data.unitPrice,
          currency: work.preserveExistingPriceOnOos
            ? existing.currency
            : work.data.currency,
          origen: work.data.origen,
          verificacion: work.data.verificacion,
          recordedAt: work.data.observedAt,
        });
      }

      if (!work.preserveExistingPriceOnOos) {
        if (work.rawListing.volumeTiers && work.rawListing.volumeTiers.length > 0) {
          updatedWithTiersIds.push(existing.id);
        }
        if (
          work.rawListing.shippingOptions &&
          work.rawListing.shippingOptions.length > 0
        ) {
          updatedWithShippingIds.push(existing.id);
        }
        collectAuxRows(work, existing.id);
      }
    };

    const toUpdateFullNormal = toUpdateFull.filter(
      (w) => !w.preserveExistingPriceOnOos
    );
    const toUpdateFullPreserveOos = toUpdateFull.filter(
      (w) => w.preserveExistingPriceOnOos
    );

    for (const chunk of chunkArray(toUpdateFullNormal, LISTING_UPDATE_CHUNK_SIZE)) {
      let bulkOk = false;
      if (canBulkExecute) {
        try {
          const valuesSql = sql.join(
            chunk.map((w) => {
              const ex = w.existing!;
              return sql`(${ex.id}::uuid, ${batch.sourceId}::uuid, ${w.merchantId}::uuid, ${w.merchantBranchId}::uuid, ${w.productId}::uuid, ${w.data.rawTitle}::text, ${w.data.rawDescription}::text, ${JSON.stringify(w.data.rawData)}::jsonb, ${w.data.sourceUrl}::text, ${w.data.unitPrice}::numeric(12,2), ${w.data.currency}::text, ${w.data.origen}::data_origin, ${w.data.verificacion}::verification_status, ${w.data.availabilityStatus}::availability_status, ${w.data.observedAt.toISOString()}::timestamptz, ${fetchedAtIso}::timestamptz, ${nowIso}::timestamptz)`;
            }),
            sql`, `
          );
          await this.executor.execute!(sql`
            UPDATE listings AS l
            SET
              source_id = v.source_id,
              merchant_id = v.merchant_id,
              merchant_branch_id = v.merchant_branch_id,
              product_id = v.product_id,
              raw_title = v.raw_title,
              raw_description = v.raw_description,
              raw_data = v.raw_data,
              source_url = v.source_url,
              unit_price = v.unit_price,
              currency = v.currency,
              origen = v.origen,
              verificacion = v.verificacion,
              availability_status = v.availability_status,
              observed_at = v.observed_at,
              fetched_at = v.fetched_at,
              is_active = true,
              updated_at = v.updated_at
            FROM (VALUES ${valuesSql}) AS v(
              id, source_id, merchant_id, merchant_branch_id, product_id,
              raw_title, raw_description, raw_data, source_url,
              unit_price, currency, origen, verificacion,
              availability_status, observed_at, fetched_at, updated_at
            )
            WHERE l.id = v.id
          `);
          for (const work of chunk) {
            finalizeFullUpdatedRow(work);
          }
          bulkOk = true;
        } catch {
          bulkOk = false;
        }
      }

      if (!bulkOk) {
        for (const work of chunk) {
          const existing = work.existing!;
          try {
            await this.executor
              .update(listings)
              .set({
                sourceId: batch.sourceId,
                merchantId: work.merchantId,
                merchantBranchId: work.merchantBranchId,
                productId: work.productId,
                rawTitle: work.data.rawTitle,
                rawDescription: work.data.rawDescription,
                rawData: work.data.rawData,
                sourceUrl: work.data.sourceUrl,
                unitPrice: work.data.unitPrice,
                currency: work.data.currency,
                origen: work.data.origen,
                verificacion: work.data.verificacion,
                availabilityStatus: work.data.availabilityStatus,
                observedAt: work.data.observedAt,
                fetchedAt: batch.fetchedAt,
                isActive: true,
                updatedAt: now,
              })
              .where(eq(listings.id, existing.id));
            finalizeFullUpdatedRow(work);
          } catch (error: unknown) {
            listingsFailed += 1;
            errors.push({
              entity: "listing",
              index: work.index,
              externalRef: work.data.externalId,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    // 7B-OOS. Updates que preservan unit_price/currency (no_disponible con Price <= 0)
    const toUpdateLockedNormal = toUpdateLockedPrice.filter(
      (w) => !w.preserveExistingPriceOnOos
    );
    const toUpdateLockedPreserveOos = toUpdateLockedPrice.filter(
      (w) => w.preserveExistingPriceOnOos
    );
    const allPreserveOosUpdates = [
      ...toUpdateFullPreserveOos,
      ...toUpdateLockedPreserveOos,
    ];

    const finalizePreserveOosRow = (work: PreparedListingWork): void => {
      const existing = work.existing!;
      listingsUpdated += 1;
      if (shouldRecordPriceHistoryOnUpdate(existing, work.data)) {
        pendingHistoryRows.push({
          listingId: existing.id,
          productId: existing.productId,
          sourceId: batch.sourceId,
          price: existing.unitPrice,
          currency: existing.currency,
          origen: work.data.origen,
          verificacion: work.data.verificacion,
          recordedAt: work.data.observedAt,
        });
      }
    };

    for (const chunk of chunkArray(
      allPreserveOosUpdates,
      LISTING_UPDATE_CHUNK_SIZE
    )) {
      let bulkOk = false;
      if (canBulkExecute) {
        try {
          const valuesSql = sql.join(
            chunk.map((w) => {
              const ex = w.existing!;
              return sql`(${ex.id}::uuid, ${batch.sourceId}::uuid, ${JSON.stringify(w.data.rawData)}::jsonb, ${w.data.verificacion}::verification_status, ${"no_disponible"}::availability_status, ${w.data.observedAt.toISOString()}::timestamptz, ${fetchedAtIso}::timestamptz, ${nowIso}::timestamptz)`;
            }),
            sql`, `
          );
          await this.executor.execute!(sql`
            UPDATE listings AS l
            SET
              source_id = v.source_id,
              raw_data = v.raw_data,
              verificacion = v.verificacion,
              availability_status = v.availability_status,
              observed_at = v.observed_at,
              fetched_at = v.fetched_at,
              is_active = true,
              updated_at = v.updated_at
            FROM (VALUES ${valuesSql}) AS v(
              id, source_id, raw_data, verificacion, availability_status,
              observed_at, fetched_at, updated_at
            )
            WHERE l.id = v.id
          `);
          for (const work of chunk) {
            finalizePreserveOosRow(work);
          }
          bulkOk = true;
        } catch {
          bulkOk = false;
        }
      }

      if (!bulkOk) {
        for (const work of chunk) {
          const existing = work.existing!;
          try {
            await this.executor
              .update(listings)
              .set({
                sourceId: batch.sourceId,
                rawData: work.data.rawData,
                verificacion: work.data.verificacion,
                availabilityStatus: "no_disponible",
                observedAt: work.data.observedAt,
                fetchedAt: batch.fetchedAt,
                isActive: true,
                updatedAt: now,
              })
              .where(eq(listings.id, existing.id));
            finalizePreserveOosRow(work);
          } catch (error: unknown) {
            listingsFailed += 1;
            errors.push({
              entity: "listing",
              index: work.index,
              externalRef: work.data.externalId,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    // 7B-Lock. Actualizar SOLO precio/stock/fechas en publicaciones bloqueadas por Catálogo Maestro (en bloques)
    const finalizeLockedRow = (work: PreparedListingWork): void => {
      const existing = work.existing!;
      listingsUpdated += 1;
      pendingHistoryRows.push({
        listingId: existing.id,
        productId: existing.productId,
        sourceId: batch.sourceId,
        price: work.data.unitPrice,
        currency: work.data.currency,
        origen: work.data.origen,
        verificacion: work.data.verificacion,
        recordedAt: work.data.observedAt,
      });
    };

    for (const chunk of chunkArray(
      toUpdateLockedNormal,
      LISTING_UPDATE_CHUNK_SIZE
    )) {
      let bulkOk = false;
      if (canBulkExecute) {
        try {
          const valuesSql = sql.join(
            chunk.map((w) => {
              const ex = w.existing!;
              return sql`(${ex.id}::uuid, ${batch.sourceId}::uuid, ${w.data.unitPrice}::numeric(12,2), ${w.data.currency}::text, ${w.data.verificacion}::verification_status, ${w.data.availabilityStatus}::availability_status, ${w.data.observedAt.toISOString()}::timestamptz, ${fetchedAtIso}::timestamptz, ${nowIso}::timestamptz)`;
            }),
            sql`, `
          );
          await this.executor.execute!(sql`
            UPDATE listings AS l
            SET
              source_id = v.source_id,
              unit_price = v.unit_price,
              currency = v.currency,
              verificacion = v.verificacion,
              availability_status = v.availability_status,
              observed_at = v.observed_at,
              fetched_at = v.fetched_at,
              is_active = true,
              updated_at = v.updated_at
            FROM (VALUES ${valuesSql}) AS v(
              id, source_id, unit_price, currency, verificacion,
              availability_status, observed_at, fetched_at, updated_at
            )
            WHERE l.id = v.id
          `);
          for (const work of chunk) {
            finalizeLockedRow(work);
          }
          bulkOk = true;
        } catch {
          bulkOk = false;
        }
      }

      if (!bulkOk) {
        for (const work of chunk) {
          const existing = work.existing!;
          try {
            await this.executor
              .update(listings)
              .set({
                sourceId: batch.sourceId,
                unitPrice: work.data.unitPrice,
                currency: work.data.currency,
                verificacion: work.data.verificacion,
                availabilityStatus: work.data.availabilityStatus,
                observedAt: work.data.observedAt,
                fetchedAt: batch.fetchedAt,
                isActive: true,
                updatedAt: now,
              })
              .where(eq(listings.id, existing.id));
            finalizeLockedRow(work);
          } catch (error: unknown) {
            listingsFailed += 1;
            errors.push({
              entity: "listing",
              index: work.index,
              externalRef: work.data.externalId,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    // Backfill no destructivo de `products.image_url` si estaba NULL (en bloques)
    const imageBackfillEntries = [...productImageBackfill.entries()];
    for (const chunk of chunkArray(
      imageBackfillEntries,
      LISTING_UPDATE_CHUNK_SIZE
    )) {
      let bulkOk = false;
      if (canBulkExecute) {
        try {
          const valuesSql = sql.join(
            chunk.map(
              ([prodId, imgUrl]) =>
                sql`(${prodId}::uuid, ${imgUrl}::text, ${nowIso}::timestamptz)`
            ),
            sql`, `
          );
          await this.executor.execute!(sql`
            UPDATE products AS p
            SET image_url = v.image_url, updated_at = v.updated_at
            FROM (VALUES ${valuesSql}) AS v(id, image_url, updated_at)
            WHERE p.id = v.id AND p.image_url IS NULL
          `);
          bulkOk = true;
        } catch {
          bulkOk = false;
        }
      }
      if (!bulkOk) {
        for (const [prodId, imgUrl] of chunk) {
          await this.executor
            .update(products)
            .set({ imageUrl: imgUrl, updatedAt: now })
            .where(and(eq(products.id, prodId), sql`${products.imageUrl} IS NULL`));
        }
      }
    }

    // 7C. Refrescar observedAt y fetchedAt en bloque cuando precio/stock/verificación no cambiaron
    //     (sin insertar filas duplicadas en `price_history`).
    for (const bucket of toRefreshObservedAtByIso.values()) {
      for (const idChunk of chunkArray(bucket.ids, AUX_INSERT_CHUNK_SIZE)) {
        await this.executor
          .update(listings)
          .set({
            observedAt: bucket.observedAt,
            fetchedAt: batch.fetchedAt,
            isActive: true,
            updatedAt: now,
          })
          .where(inArray(listings.id, idChunk));
      }
      listingsUpdated += bucket.ids.length;
    }

    // 7D. Actualizar fetchedAt en bloque para publicaciones sin cambios (re-ejecución idempotente rápida)
    if (toTouchOnlyIds.length > 0) {
      for (const idChunk of chunkArray(toTouchOnlyIds, AUX_INSERT_CHUNK_SIZE)) {
        await this.executor
          .update(listings)
          .set({
            fetchedAt: batch.fetchedAt,
            isActive: true,
            updatedAt: now,
          })
          .where(inArray(listings.id, idChunk));
      }
      listingsUpdated += toTouchOnlyIds.length;
    }

    // 8. Persistir price_history, volume_price_tiers y shipping_options en bloques
    for (const histChunk of chunkArray(pendingHistoryRows, AUX_INSERT_CHUNK_SIZE)) {
      await this.executor.insert(priceHistory).values(histChunk);
      priceHistoryRecorded += histChunk.length;
    }

    if (updatedWithTiersIds.length > 0) {
      for (const idChunk of chunkArray(updatedWithTiersIds, AUX_INSERT_CHUNK_SIZE)) {
        await this.executor
          .delete(volumePriceTiers)
          .where(inArray(volumePriceTiers.listingId, idChunk));
      }
    }
    for (const tierChunk of chunkArray(pendingVolumeTierRows, AUX_INSERT_CHUNK_SIZE)) {
      await this.executor.insert(volumePriceTiers).values(tierChunk);
      volumeTiersInserted += tierChunk.length;
    }

    if (updatedWithShippingIds.length > 0) {
      for (const idChunk of chunkArray(updatedWithShippingIds, AUX_INSERT_CHUNK_SIZE)) {
        await this.executor
          .delete(shippingOptions)
          .where(inArray(shippingOptions.listingId, idChunk));
      }
    }
    for (const shipChunk of chunkArray(pendingShippingRows, AUX_INSERT_CHUNK_SIZE)) {
      await this.executor.insert(shippingOptions).values(shipChunk);
      shippingOptionsInserted += shipChunk.length;
    }

    const refreshCount = [...toRefreshObservedAtByIso.values()].reduce(
      (acc, b) => acc + b.ids.length,
      0
    );
    const persistMs = Date.now() - persistStartedAt;
    const persistMetrics = {
      full: toUpdateFull.length,
      locked: toUpdateLockedPrice.length,
      refresh: refreshCount,
      touch: toTouchOnlyIds.length,
      hist: priceHistoryRecorded,
      persistMs,
    };
    console.info(
      `[ingestion:persist] source=${batch.sourceId} full=${persistMetrics.full} locked=${persistMetrics.locked} refresh=${persistMetrics.refresh} touch=${persistMetrics.touch} hist=${persistMetrics.hist} persistMs=${persistMetrics.persistMs}`
    );

    return {
      sourceId: batch.sourceId,
      connectorKey: batch.connectorKey,
      origen: batch.origen,
      startedAt,
      finishedAt: new Date(),
      merchantsInserted,
      merchantsUpdated,
      branchesInserted,
      listingsInserted,
      listingsUpdated,
      listingsSkipped,
      listingsFailed,
      volumeTiersInserted,
      shippingOptionsInserted,
      priceHistoryRecorded,
      errors,
      batchMetadata: {
        ...(batch.metadata ?? {}),
        persistMetrics,
      },
    };
  }
}

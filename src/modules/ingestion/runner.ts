import { and, eq } from "drizzle-orm";

import {
  buildNormalizedProductCandidate,
  findConfidentProductMatch,
  normalizeShippingOption,
} from "@/modules/catalog";
import { classifyMerchant } from "@/modules/classification";
import { postgisSql } from "@/modules/db";
import {
  listings,
  merchantBranches,
  merchants,
  shippingOptions,
  volumePriceTiers,
  type AvailabilityStatus,
  type DataOrigin,
  type VerificationStatus,
} from "@/modules/db/schema";
import { recordPriceHistoryEntry } from "@/modules/pricing-history";

import {
  asNonEmptyString,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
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

export interface IngestionRecordError {
  readonly entity: "merchant" | "branch" | "listing" | "volume_tier" | "shipping_option";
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
}

interface ValidatedListingPayload {
  readonly externalId: string | null;
  readonly merchantExternalRef: string | null;
  readonly rawTitle: string;
  readonly rawDescription: string | null;
  readonly sourceUrl: string | null;
  readonly unitPrice: string;
  readonly currency: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly availabilityStatus: AvailabilityStatus;
  readonly observedAt: Date;
  readonly rawData: Record<string, unknown>;
}

function validateListingRecord(
  record: RawListingRecord
): { valid: true; data: ValidatedListingPayload } | { valid: false; reason: string } {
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

  const rawTitle = record.rawTitle?.trim() ?? "";
  if (rawTitle.length === 0) {
    return { valid: false, reason: "rawTitle vacío o ausente." };
  }

  const unitPrice = parseMoneyString(record.unitPrice);
  if (unitPrice === null) {
    return {
      valid: false,
      reason: `Precio unitario inválido o negativo: ${String(record.unitPrice)}.`,
    };
  }

  if (!(record.observedAt instanceof Date) || Number.isNaN(record.observedAt.getTime())) {
    return { valid: false, reason: "observedAt inválido." };
  }

  const currency = (record.currency ?? "ARS").trim().toUpperCase() || "ARS";
  const rawData = isPlainObject(record.rawData) ? record.rawData : {};

  return {
    valid: true,
    data: {
      externalId: record.externalId?.trim() || null,
      merchantExternalRef: record.merchantExternalRef?.trim() || null,
      rawTitle,
      rawDescription: record.rawDescription?.trim() || null,
      sourceUrl: record.sourceUrl?.trim() || null,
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
 * Orquestador de ejecución de ingesta (Fase 2).
 * - Resuelve fuente y adaptador dinámicamente sin lógica acoplada a comercios fijos.
 * - Valida cada registro y aísla errores por ítem sin abortar el resto del lote.
 * - Clasifica comercios conservadoramente (preservando `raw_data` y publicaciones aunque queden en `pendiente_clasificacion`).
 * - Vincula `products` solo ante coincidencia confiable (`product_id = null` si hay duda).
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
    options?: { readonly abortSignal?: AbortSignal; readonly cursor?: string | null }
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
    const batch = await adapter.fetchBatch({
      source,
      requestedAt: startedAt,
      abortSignal: options?.abortSignal,
      cursor: options?.cursor ?? null,
    });

    return this.persistBatch(batch, startedAt);
  }

  /**
   * Persiste un `IngestionBatch` ya obtenido (útil también para pruebas unitarias/integración directas).
   */
  public async persistBatch(
    batch: IngestionBatch,
    startedAt: Date = new Date()
  ): Promise<IngestionRunReport> {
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

    // 1. Persistir comercios dinámicamente (sin perder raw_data ni sobrescribir correcciones manuales)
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

      const existingRows = externalRef
        ? await this.executor
            .select({
              id: merchants.id,
              manualEstablishmentType: merchants.manualEstablishmentType,
            })
            .from(merchants)
            .where(
              and(
                eq(merchants.sourceId, batch.sourceId),
                eq(merchants.externalRef, externalRef)
              )
            )
            .limit(1)
        : [];

      const existing = existingRows[0];
      if (existing) {
        await this.executor
          .update(merchants)
          .set({
            name,
            legalName: rawMerchant.legalName ?? null,
            taxId: rawMerchant.taxId ?? null,
            websiteUrl: rawMerchant.websiteUrl ?? null,
            // Nunca sobrescribimos manualEstablishmentType / manualOverrideAt / manualOverrideNotes
            establishmentType: classification.establishmentType,
            classificationStatus: classification.classificationStatus,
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

    // 2. Persistir sucursales (con PostGIS SRID 4326 cuando haya lat/lng válidos)
    const firstBranchIdByMerchantId = new Map<string, string>();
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
          reason: "No se pudo asociar la sucursal a ningún comercio válido del lote.",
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

      try {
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
            rawData: isPlainObject(b.rawData) ? b.rawData : {},
          })
          .returning({ id: merchantBranches.id });

        branchesInserted += 1;
        if (!firstBranchIdByMerchantId.has(merchantId)) {
          firstBranchIdByMerchantId.set(merchantId, insertedBranch.id);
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

    // 3. Validar y persistir publicaciones, escalas de volumen, opciones de envío e historial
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

      try {
        const brandHint = asNonEmptyString(data.rawData.brand);
        const candidate = buildNormalizedProductCandidate({
          rawTitle: data.rawTitle,
          brand: brandHint,
        });
        const productMatch = await findConfidentProductMatch(
          this.executor,
          candidate
        );
        const productId = productMatch?.productId ?? null;
        const merchantBranchId = firstBranchIdByMerchantId.get(merchantId) ?? null;

        // Buscar publicación existente por (source_id, external_id) si tiene externalId
        const existingListingRows = data.externalId
          ? await this.executor
              .select({ id: listings.id })
              .from(listings)
              .where(
                and(
                  eq(listings.sourceId, batch.sourceId),
                  eq(listings.externalId, data.externalId)
                )
              )
              .limit(1)
          : [];

        let listingId: string;
        if (existingListingRows[0]) {
          listingId = existingListingRows[0].id;
          await this.executor
            .update(listings)
            .set({
              merchantId,
              merchantBranchId,
              productId,
              rawTitle: data.rawTitle,
              rawDescription: data.rawDescription,
              rawData: data.rawData,
              sourceUrl: data.sourceUrl,
              unitPrice: data.unitPrice,
              currency: data.currency,
              origen: data.origen,
              verificacion: data.verificacion,
              availabilityStatus: data.availabilityStatus,
              observedAt: data.observedAt,
              fetchedAt: batch.fetchedAt,
              isActive: true,
              updatedAt: new Date(),
            })
            .where(eq(listings.id, listingId));
          listingsUpdated += 1;
        } else {
          const [insertedListing] = await this.executor
            .insert(listings)
            .values({
              merchantId,
              merchantBranchId,
              sourceId: batch.sourceId,
              productId,
              externalId: data.externalId,
              rawTitle: data.rawTitle,
              rawDescription: data.rawDescription,
              rawData: data.rawData,
              sourceUrl: data.sourceUrl,
              unitPrice: data.unitPrice,
              currency: data.currency,
              origen: data.origen,
              verificacion: data.verificacion,
              availabilityStatus: data.availabilityStatus,
              observedAt: data.observedAt,
              fetchedAt: batch.fetchedAt,
              isActive: true,
            })
            .returning({ id: listings.id });
          listingId = insertedListing.id;
          listingsInserted += 1;
        }

        // Registrar entrada en price_history preservando source_id, origen y verificacion
        await recordPriceHistoryEntry(this.executor, {
          listingId,
          productId,
          sourceId: batch.sourceId,
          price: data.unitPrice,
          currency: data.currency,
          origen: data.origen,
          verificacion: data.verificacion,
          recordedAt: data.observedAt,
        });
        priceHistoryRecorded += 1;

        // Persistir escalas mayoristas por volumen (reemplaza escalas previas del listing si se actualizó)
        if (rawListing.volumeTiers && rawListing.volumeTiers.length > 0) {
          await this.executor
            .delete(volumePriceTiers)
            .where(eq(volumePriceTiers.listingId, listingId));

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
                index: i,
                externalRef: data.externalId,
                reason: `Escala de volumen inválida (min=${tier.minQuantity}, max=${tier.maxQuantity}, price=${tier.unitPrice}).`,
              });
              continue;
            }
            if (seenMinQty.has(tier.minQuantity)) continue;
            seenMinQty.add(tier.minQuantity);

            await this.executor.insert(volumePriceTiers).values({
              listingId,
              minQuantity: tier.minQuantity,
              maxQuantity: tier.maxQuantity ?? null,
              unitPrice: parsedTierPrice,
            });
            volumeTiersInserted += 1;
          }
        }

        // Persistir opciones de entrega explícitas (validación estricta, sin inventar tarifas)
        if (rawListing.shippingOptions && rawListing.shippingOptions.length > 0) {
          await this.executor
            .delete(shippingOptions)
            .where(eq(shippingOptions.listingId, listingId));

          for (const rawOpt of rawListing.shippingOptions) {
            const normalizedOpt = normalizeShippingOption(rawOpt);
            if (!normalizedOpt.valid) {
              errors.push({
                entity: "shipping_option",
                index: i,
                externalRef: data.externalId,
                reason: normalizedOpt.reason,
              });
              continue;
            }

            await this.executor.insert(shippingOptions).values({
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
            shippingOptionsInserted += 1;
          }
        }
      } catch (error: unknown) {
        listingsFailed += 1;
        errors.push({
          entity: "listing",
          index: i,
          externalRef: data.externalId,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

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
    };
  }
}

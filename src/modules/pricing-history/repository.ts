import { and, desc, eq, gte, inArray, lte, type SQL } from "drizzle-orm";

import type { Database } from "@/modules/db";
import {
  DATA_ORIGIN_VALUES,
  priceHistory,
  VERIFICATION_STATUS_VALUES,
  type DataOrigin,
  type VerificationStatus,
} from "@/modules/db/schema";

export interface PriceObservationPoint {
  readonly id?: string;
  readonly listingId: string;
  readonly productId: string | null;
  readonly sourceId: string;
  readonly price: string;
  readonly currency: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly recordedAt: Date;
}

export interface RecordPriceHistoryInput {
  readonly listingId: string;
  readonly productId?: string | null;
  readonly sourceId: string;
  readonly price: string | number;
  readonly currency?: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly recordedAt?: Date;
}

export interface PriceHistoryQueryOptions {
  /**
   * Filtro obligatorio de procedencia.
   * Por defecto es `'real'` para uso comercial, impidiendo mezclar `'prueba'` con `'real'`.
   * Solo consultará `'prueba'` si se especifica explícitamente `{ origen: 'prueba' }`.
   */
  readonly origen?: DataOrigin;
  readonly verificacion?: VerificationStatus | readonly VerificationStatus[];
  readonly from?: Date;
  readonly to?: Date;
  readonly limit?: number;
}

const VALID_ORIGINS = new Set<string>(DATA_ORIGIN_VALUES);
const VALID_VERIFICATIONS = new Set<string>(VERIFICATION_STATUS_VALUES);

function assertValidOrigin(origen: DataOrigin): void {
  if (!VALID_ORIGINS.has(origen)) {
    throw new Error(`Valor inválido para origen: ${String(origen)}.`);
  }
}

function assertValidVerification(verificacion: VerificationStatus): void {
  if (!VALID_VERIFICATIONS.has(verificacion)) {
    throw new Error(
      `Valor inválido para verificacion: ${String(verificacion)}.`
    );
  }
}

function formatValidPrice(price: string | number): string {
  const numeric =
    typeof price === "number"
      ? price
      : Number(String(price).replace(",", ".").trim());
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new Error(`Precio inválido para price_history: ${String(price)}.`);
  }
  return numeric.toFixed(2);
}

/**
 * Registra una nueva observación en la serie temporal propia `price_history`,
 * preservando `source_id`, `origen` y `verificacion` estrictamente separados.
 */
export async function recordPriceHistoryEntry(
  executor: Pick<Database, "insert">,
  input: RecordPriceHistoryInput
): Promise<PriceObservationPoint> {
  assertValidOrigin(input.origen);
  assertValidVerification(input.verificacion);
  const formattedPrice = formatValidPrice(input.price);
  const currency = (input.currency ?? "ARS").trim().toUpperCase() || "ARS";
  const recordedAt = input.recordedAt ?? new Date();

  const [inserted] = await executor
    .insert(priceHistory)
    .values({
      listingId: input.listingId,
      productId: input.productId ?? null,
      sourceId: input.sourceId,
      price: formattedPrice,
      currency,
      origen: input.origen,
      verificacion: input.verificacion,
      recordedAt,
    })
    .returning();

  return {
    id: inserted.id,
    listingId: inserted.listingId,
    productId: inserted.productId,
    sourceId: inserted.sourceId,
    price: inserted.price,
    currency: inserted.currency,
    origen: inserted.origen,
    verificacion: inserted.verificacion,
    recordedAt: inserted.recordedAt,
  };
}

function buildCommonHistoryConditions(
  options: PriceHistoryQueryOptions
): SQL[] {
  // Por defecto SIEMPRE filtra únicamente origen = 'real' para impedir mezclar datos de prueba
  const origen: DataOrigin = options.origen ?? "real";
  assertValidOrigin(origen);

  const conditions: SQL[] = [eq(priceHistory.origen, origen)];

  if (options.verificacion) {
    const statuses = Array.isArray(options.verificacion)
      ? options.verificacion
      : [options.verificacion];
    for (const st of statuses) assertValidVerification(st);
    if (statuses.length === 1) {
      conditions.push(eq(priceHistory.verificacion, statuses[0]));
    } else if (statuses.length > 1) {
      conditions.push(inArray(priceHistory.verificacion, [...statuses]));
    }
  }

  if (options.from) {
    conditions.push(gte(priceHistory.recordedAt, options.from));
  }
  if (options.to) {
    conditions.push(lte(priceHistory.recordedAt, options.to));
  }

  return conditions;
}

/**
 * Consulta la serie temporal de precios por `listing_id`.
 * Por defecto filtra estrictamente `origen = 'real'`.
 */
export async function getPriceHistoryByListing(
  executor: Pick<Database, "select">,
  listingId: string,
  options: PriceHistoryQueryOptions = {}
): Promise<PriceObservationPoint[]> {
  const conditions = [
    eq(priceHistory.listingId, listingId),
    ...buildCommonHistoryConditions(options),
  ];

  const limit = Math.max(1, Math.min(options.limit ?? 200, 1000));
  const rows = await executor
    .select()
    .from(priceHistory)
    .where(and(...conditions))
    .orderBy(desc(priceHistory.recordedAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    listingId: row.listingId,
    productId: row.productId,
    sourceId: row.sourceId,
    price: row.price,
    currency: row.currency,
    origen: row.origen,
    verificacion: row.verificacion,
    recordedAt: row.recordedAt,
  }));
}

/**
 * Consulta la serie temporal de precios por `product_id`.
 * Por defecto filtra estrictamente `origen = 'real'`.
 */
export async function getPriceHistoryByProduct(
  executor: Pick<Database, "select">,
  productId: string,
  options: PriceHistoryQueryOptions = {}
): Promise<PriceObservationPoint[]> {
  const conditions = [
    eq(priceHistory.productId, productId),
    ...buildCommonHistoryConditions(options),
  ];

  const limit = Math.max(1, Math.min(options.limit ?? 200, 1000));
  const rows = await executor
    .select()
    .from(priceHistory)
    .where(and(...conditions))
    .orderBy(desc(priceHistory.recordedAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    listingId: row.listingId,
    productId: row.productId,
    sourceId: row.sourceId,
    price: row.price,
    currency: row.currency,
    origen: row.origen,
    verificacion: row.verificacion,
    recordedAt: row.recordedAt,
  }));
}

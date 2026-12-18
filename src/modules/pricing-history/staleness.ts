import { and, eq, lt, ne } from "drizzle-orm";

import type { Database } from "@/modules/db";
import { listings, type DataOrigin } from "@/modules/db/schema";

export const DEFAULT_STALE_THRESHOLD_HOURS = 72;

export interface MarkStaleListingsOptions {
  /** Antigüedad máxima en horas desde `observed_at` antes de marcar `'desactualizado'`. Default: 72. */
  readonly thresholdHours?: number;
  /** Procedencia a evaluar. Default: `'real'` (nunca mezcla `'prueba'` salvo pedido explícito). */
  readonly origen?: DataOrigin;
  /** Si es `true`, solo cuenta y reporta sin mutar la base. */
  readonly dryRun?: boolean;
  /** Reloj de referencia (inyectable en tests). Default: `new Date()`. */
  readonly now?: Date;
}

export interface MarkStaleListingsResult {
  readonly dryRun: boolean;
  readonly origen: DataOrigin;
  readonly thresholdHours: number;
  readonly cutoff: Date;
  readonly matchedCount: number;
  readonly updatedCount: number;
  readonly affectedListingIds: readonly string[];
}

export type StalenessDbExecutor = Pick<Database, "select" | "update">;

/**
 * Política operativa de obsolescencia de precios:
 * - Marca `verificacion = 'desactualizado'` únicamente sobre publicaciones cuya `observed_at`
 *   supere el umbral de antigüedad y aún no estén en `'desactualizado'`.
 * - NO borra precios, NO altera `origen`, NO sobrescribe `raw_data` ni inventa filas en `price_history`.
 */
export async function markStaleListings(
  executor: StalenessDbExecutor,
  options: MarkStaleListingsOptions = {}
): Promise<MarkStaleListingsResult> {
  const thresholdHours =
    options.thresholdHours ?? DEFAULT_STALE_THRESHOLD_HOURS;
  if (!Number.isFinite(thresholdHours) || thresholdHours <= 0) {
    throw new Error(
      `thresholdHours debe ser un número finito mayor a 0 (recibido: ${String(thresholdHours)}).`
    );
  }

  const origen: DataOrigin = options.origen === "prueba" ? "prueba" : "real";
  const dryRun = Boolean(options.dryRun);
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - thresholdHours * 3600 * 1000);

  const condition = and(
    eq(listings.origen, origen),
    eq(listings.isActive, true),
    lt(listings.observedAt, cutoff),
    ne(listings.verificacion, "desactualizado")
  );

  if (dryRun) {
    const candidates = await executor
      .select({ id: listings.id })
      .from(listings)
      .where(condition);

    return {
      dryRun: true,
      origen,
      thresholdHours,
      cutoff,
      matchedCount: candidates.length,
      updatedCount: 0,
      affectedListingIds: candidates.map((c) => c.id),
    };
  }

  const updated = await executor
    .update(listings)
    .set({
      verificacion: "desactualizado",
      updatedAt: now,
    })
    .where(condition)
    .returning({ id: listings.id });

  return {
    dryRun: false,
    origen,
    thresholdHours,
    cutoff,
    matchedCount: updated.length,
    updatedCount: updated.length,
    affectedListingIds: updated.map((u) => u.id),
  };
}

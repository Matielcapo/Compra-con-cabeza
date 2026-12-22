import "dotenv/config";

import { closePool, db, queryRaw } from "@/modules/db";
import {
  DEFAULT_STALE_THRESHOLD_HOURS,
  flagQualityOutliers,
  markStaleListings,
} from "@/modules/pricing-history";

import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  IngestionRunner,
  syncConnectorsToDb,
} from "./index";

interface SourceSyncLog {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly connectorKey: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly listingsInserted?: number;
  readonly listingsUpdated?: number;
  readonly listingsSkipped?: number;
  readonly listingsFailed?: number;
  readonly priceHistoryRecorded?: number;
  readonly errorsCount?: number;
  readonly httpStatus?: number;
  readonly error?: string;
}

function parseArgs(argv: readonly string[]): {
  readonly dryRun: boolean;
  readonly probeHttp: boolean;
  readonly skipIngestion: boolean;
  readonly staleHours: number;
  readonly maxDbMb: number;
  readonly runMode?: "price_only" | "new_as_pending";
} {
  let dryRun = false;
  let probeHttp = false;
  let skipIngestion = false;
  let staleHours = DEFAULT_STALE_THRESHOLD_HOURS;
  let maxDbMb = 360;
  let runMode: "price_only" | "new_as_pending" | undefined;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--probe-http") {
      probeHttp = true;
    } else if (arg === "--skip-ingestion") {
      skipIngestion = true;
    } else if (arg === "--price-only") {
      runMode = "price_only";
    } else if (arg === "--new-as-pending") {
      runMode = "new_as_pending";
    } else if (arg.startsWith("--hours=")) {
      const parsed = Number(arg.slice("--hours=".length));
      if (Number.isFinite(parsed) && parsed > 0) {
        staleHours = parsed;
      }
    } else if (arg.startsWith("--max-db-mb=")) {
      const parsed = Number(arg.slice("--max-db-mb=".length));
      if (Number.isFinite(parsed) && parsed > 0) {
        maxDbMb = parsed;
      }
    }
  }

  return { dryRun, probeHttp, skipIngestion, staleHours, maxDbMb, runMode };
}

function extractProbeUrlFromSource(config: Record<string, unknown> | null | undefined): string | null {
  if (!config) return null;
  for (const key of ["endpointUrl", "baseUrl", "sitemapUrl", "feedUrl", "url"]) {
    const val = config[key];
    if (typeof val === "string" && /^https?:\/\//i.test(val.trim())) {
      return val.trim();
    }
  }
  return null;
}

async function main(): Promise<void> {
  const startedAt = new Date();
  const args = parseArgs(process.argv.slice(2));
  const dbSizeRes = await queryRaw<{ mb: string }>(
    "SELECT round(pg_database_size(current_database()) / 1048576.0, 2)::text AS mb"
  );
  const currentDbMb = Number(dbSizeRes.rows[0]?.mb ?? "0");
  if (!args.dryRun && currentDbMb >= args.maxDbMb) {
    throw new Error(
      `[sync:daily] Freno de storage Neon activado: ${currentDbMb} MB >= ${args.maxDbMb} MB.`
    );
  }
  const connectorRegistry = createDefaultConnectorRegistry();
  const sourceRegistry = new DbSourceRegistry(db, connectorRegistry);

  if (!args.dryRun) {
    await syncConnectorsToDb(db, connectorRegistry);
  }

  // Pivote 100% compra online: excluir `sepa-zip` del sincronizador diario automático
  const activeSources = (await sourceRegistry.listActive()).filter(
    (s) => s.connectorKey !== "sepa-zip"
  );
  const runner = new IngestionRunner(db, connectorRegistry, sourceRegistry);
  const sourceLogs: SourceSyncLog[] = [];

  if (!args.skipIngestion && args.dryRun && args.probeHttp) {
    for (const source of activeSources) {
      const t0 = Date.now();
      const probeUrl = extractProbeUrlFromSource(
        (source as { config?: Record<string, unknown> }).config
      );
      if (!probeUrl) {
        sourceLogs.push({
          sourceId: source.id,
          sourceName: source.name,
          connectorKey: source.connectorKey,
          ok: true,
          durationMs: 0,
          error: "no_probe_url",
        });
        continue;
      }
      try {
        const res = await fetch(probeUrl, {
          method: "GET",
          headers: { "User-Agent": "ComparadorPreciosAR/1.0 (probe)" },
          signal: AbortSignal.timeout(8_000),
        });
        sourceLogs.push({
          sourceId: source.id,
          sourceName: source.name,
          connectorKey: source.connectorKey,
          ok: res.status >= 200 && res.status < 400,
          httpStatus: res.status,
          durationMs: Date.now() - t0,
          ...(res.status >= 400 ? { error: `HTTP ${res.status}` } : {}),
        });
      } catch (err: unknown) {
        sourceLogs.push({
          sourceId: source.id,
          sourceName: source.name,
          connectorKey: source.connectorKey,
          ok: false,
          durationMs: Date.now() - t0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } else if (!args.skipIngestion && !args.dryRun) {
    for (const source of activeSources) {
      const t0 = Date.now();
      try {
        const report = await runner.runSource(source.id, {
          runMode: args.runMode,
        });
        sourceLogs.push({
          sourceId: source.id,
          sourceName: source.name,
          connectorKey: source.connectorKey,
          ok: true,
          durationMs: Date.now() - t0,
          listingsInserted: report.listingsInserted,
          listingsUpdated: report.listingsUpdated,
          listingsSkipped: report.listingsSkipped,
          listingsFailed: report.listingsFailed,
          priceHistoryRecorded: report.priceHistoryRecorded,
          errorsCount: report.errors.length,
        });
      } catch (err: unknown) {
        sourceLogs.push({
          sourceId: source.id,
          sourceName: source.name,
          connectorKey: source.connectorKey,
          ok: false,
          durationMs: Date.now() - t0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // Paso 2: Marcación no destructiva de desvíos de calidad
  const outliers = await flagQualityOutliers(db, {
    origen: "real",
    dryRun: args.dryRun,
  });

  // Paso 3: Política de obsolescencia (> 72 h -> verificacion = 'desactualizado')
  const staleness = await markStaleListings(db, {
    thresholdHours: args.staleHours,
    origen: "real",
    dryRun: args.dryRun,
  });

  const failedSources = sourceLogs.filter((l) => !l.ok);
  const summary = {
    action: "sync:daily",
    dryRun: args.dryRun,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    totalDurationMs: Date.now() - startedAt.getTime(),
    activeSourcesCount: activeSources.length,
    sourcesSucceeded: sourceLogs.filter((l) => l.ok).length,
    sourcesFailed: failedSources.length,
    sources: sourceLogs,
    qualityOutliers: {
      placeholdersDetected: outliers.placeholders.length,
      crossMerchantDetected: outliers.crossMerchantOutliers.length,
      discrepantPairsDetected: outliers.discrepantPairs.length,
      historicalJumpsDetected: outliers.historicalJumps.length,
      singleMerchantUnitOutliersDetected:
        outliers.singleMerchantUnitOutliers.length,
      atypicalOriginUnitDetected: outliers.atypicalOriginUnits.length,
      updatedByFlag: outliers.updatedByFlag,
    },
    staleness: {
      thresholdHours: staleness.thresholdHours,
      matchedCount: staleness.matchedCount,
      updatedCount: staleness.updatedCount,
    },
  };

  console.log(JSON.stringify(summary, null, 2));

  // Solo fallar el workflow si existían fuentes activas y TODAS fallaron
  if (
    !args.dryRun &&
    !args.skipIngestion &&
    activeSources.length > 0 &&
    failedSources.length === activeSources.length
  ) {
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    console.error("[sync:daily] Error fatal:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

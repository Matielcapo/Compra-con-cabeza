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
  readonly skipped?: boolean;
  readonly skipReason?: string;
  readonly durationMs: number;
  readonly listingsInserted?: number;
  readonly listingsUpdated?: number;
  readonly listingsSkipped?: number;
  readonly listingsFailed?: number;
  readonly priceHistoryRecorded?: number;
  readonly errorsCount?: number;
  readonly requestsMade?: number;
  readonly skippedOutOfStockCount?: number;
  readonly stoppedEarlyReason?: string | null;
  readonly httpStatus?: number;
  readonly error?: string;
}

export function partitionSourcesByConnector<
  T extends { readonly connectorKey: string },
>(
  sources: readonly T[],
  hasConnector: (connectorKey: string) => boolean
): { readonly runnable: T[]; readonly skipped: T[] } {
  const runnable: T[] = [];
  const skipped: T[] = [];
  for (const s of sources.filter((item) => item.connectorKey !== "sepa-zip")) {
    if (hasConnector(s.connectorKey)) {
      runnable.push(s);
    } else {
      skipped.push(s);
    }
  }
  return { runnable, skipped };
}

export interface DailySyncArgs {
  readonly dryRun: boolean;
  readonly probeHttp: boolean;
  readonly skipIngestion: boolean;
  readonly skipFinalize: boolean;
  readonly finalizeOnly: boolean;
  readonly includeNonVtex: boolean;
  readonly nonVtexOnly: boolean;
  readonly sourcesFilter: readonly string[];
  readonly staleHours: number;
  readonly maxDbMb: number;
  readonly runMode?: "price_only" | "new_as_pending";
}

export const NON_VTEX_CONNECTOR_KEYS = new Set([
  "woocommerce-store-api",
  "web-jsonld-refresh",
  "csv-snapshot",
]);

function normalizeSourceToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function filterSourcesByTokens<
  T extends {
    readonly id?: string;
    readonly name: string;
    readonly config?: Record<string, unknown>;
  },
>(sources: readonly T[], tokens: readonly string[]): T[] {
  const cleaned = tokens
    .map(normalizeSourceToken)
    .filter((t) => t.length > 0);
  if (cleaned.length === 0) return [...sources];

  return sources.filter((s) => {
    const cfg = s.config ?? {};
    const haystack = normalizeSourceToken(
      [
        s.id ?? "",
        s.name,
        typeof cfg.merchantName === "string" ? cfg.merchantName : "",
        typeof cfg.merchantExternalRef === "string" ? cfg.merchantExternalRef : "",
        typeof cfg.baseUrl === "string" ? cfg.baseUrl : "",
      ].join(" ")
    );
    return cleaned.some((tok) => {
      const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(tok)}(?:$|[^a-z0-9])`);
      return re.test(haystack);
    });
  });
}

export function parseDailySyncArgs(argv: readonly string[]): DailySyncArgs {
  let dryRun = false;
  let probeHttp = false;
  let skipIngestion = false;
  let skipFinalize = false;
  let finalizeOnly = false;
  let includeNonVtex = false;
  let nonVtexOnly = false;
  const sourcesFilter: string[] = [];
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
    } else if (arg === "--skip-finalize") {
      skipFinalize = true;
    } else if (arg === "--finalize-only") {
      finalizeOnly = true;
    } else if (arg === "--include-non-vtex") {
      includeNonVtex = true;
    } else if (arg === "--non-vtex-only") {
      nonVtexOnly = true;
      includeNonVtex = true;
    } else if (arg.startsWith("--sources=")) {
      const rawList = arg.slice("--sources=".length);
      for (const part of rawList.split(",")) {
        const trimmed = part.trim();
        if (trimmed.length > 0) sourcesFilter.push(trimmed);
      }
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

  return {
    dryRun,
    probeHttp,
    skipIngestion,
    skipFinalize,
    finalizeOnly,
    includeNonVtex,
    nonVtexOnly,
    sourcesFilter,
    staleHours,
    maxDbMb,
    runMode,
  };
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
  const args = parseDailySyncArgs(process.argv.slice(2));
  const dbSizeRes = await queryRaw<{ mb: string }>(
    "SELECT round(pg_database_size(current_database()) / 1048576.0, 2)::text AS mb"
  );
  const currentDbMb = Number(dbSizeRes.rows[0]?.mb ?? "0");
  if (!args.dryRun && currentDbMb >= args.maxDbMb) {
    throw new Error(
      `[sync:daily] Freno de storage Supabase/PostgreSQL activado: ${currentDbMb} MB >= ${args.maxDbMb} MB.`
    );
  }
  const connectorRegistry = createDefaultConnectorRegistry();
  const sourceRegistry = new DbSourceRegistry(db, connectorRegistry);

  if (!args.dryRun && !args.finalizeOnly) {
    await syncConnectorsToDb(db, connectorRegistry);
  }

  // Pivote 100% compra online: excluir `sepa-zip` y omitir conectores no registrados (ej. `master-csv-restore`)
  const allActiveSources = args.finalizeOnly
    ? []
    : await sourceRegistry.listActive();
  const { runnable: allRunnableSources, skipped: unregisteredSources } =
    partitionSourcesByConnector(allActiveSources, (k) => connectorRegistry.has(k));
  const eligibleSources = args.nonVtexOnly
    ? allRunnableSources.filter((s) => NON_VTEX_CONNECTOR_KEYS.has(s.connectorKey))
    : args.includeNonVtex
      ? allRunnableSources
      : allRunnableSources.filter((s) => !NON_VTEX_CONNECTOR_KEYS.has(s.connectorKey));
  const skippedNonVtex = args.nonVtexOnly
    ? []
    : args.includeNonVtex
      ? []
      : allRunnableSources.filter((s) => NON_VTEX_CONNECTOR_KEYS.has(s.connectorKey));
  const activeSources = filterSourcesByTokens(
    eligibleSources,
    args.sourcesFilter
  );
  const runner = new IngestionRunner(db, connectorRegistry, sourceRegistry);
  const sourceLogs: SourceSyncLog[] = [
    ...unregisteredSources.map((s) => ({
      sourceId: s.id,
      sourceName: s.name,
      connectorKey: s.connectorKey,
      ok: true,
      skipped: true,
      skipReason: "unregistered_connector",
      durationMs: 0,
    })),
    ...skippedNonVtex.map((s) => ({
      sourceId: s.id,
      sourceName: s.name,
      connectorKey: s.connectorKey,
      ok: true,
      skipped: true,
      skipReason: "non_vtex_opt_in",
      durationMs: 0,
    })),
  ];

  const shouldIngest = !args.skipIngestion && !args.finalizeOnly;
  if (shouldIngest && args.dryRun && args.probeHttp) {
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
  } else if (shouldIngest && !args.dryRun) {
    for (const source of activeSources) {
      const t0 = Date.now();
      try {
        const report = await runner.runSource(source.id, {
          runMode: args.runMode,
        });
        const meta = report.batchMetadata ?? {};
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
          ...(typeof meta.requestsMade === "number"
            ? { requestsMade: meta.requestsMade }
            : {}),
          ...(typeof meta.skippedOutOfStockCount === "number"
            ? { skippedOutOfStockCount: meta.skippedOutOfStockCount }
            : {}),
          ...(meta.stoppedEarlyReason !== undefined
            ? {
                stoppedEarlyReason:
                  typeof meta.stoppedEarlyReason === "string"
                    ? meta.stoppedEarlyReason
                    : null,
              }
            : {}),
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

  // Paso 2 y 3: Marcación no destructiva de desvíos de calidad y obsolescencia (> 72 h)
  const shouldFinalize = !args.skipFinalize || args.finalizeOnly;
  const outliers = shouldFinalize
    ? await flagQualityOutliers(db, {
        origen: "real",
        dryRun: args.dryRun,
      })
    : null;

  const staleness = shouldFinalize
    ? await markStaleListings(db, {
        thresholdHours: args.staleHours,
        origen: "real",
        dryRun: args.dryRun,
      })
    : null;

  const failedSources = sourceLogs.filter((l) => !l.ok);
  const summary = {
    action: "sync:daily",
    dryRun: args.dryRun,
    finalizeOnly: args.finalizeOnly,
    skipFinalize: args.skipFinalize,
    sourcesFilter: args.sourcesFilter,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    totalDurationMs: Date.now() - startedAt.getTime(),
    activeSourcesCount: activeSources.length,
    sourcesSucceeded: sourceLogs.filter((l) => l.ok).length,
    sourcesFailed: failedSources.length,
    sources: sourceLogs,
    qualityOutliers: outliers
      ? {
          placeholdersDetected: outliers.placeholders.length,
          crossMerchantDetected: outliers.crossMerchantOutliers.length,
          discrepantPairsDetected: outliers.discrepantPairs.length,
          historicalJumpsDetected: outliers.historicalJumps.length,
          singleMerchantUnitOutliersDetected:
            outliers.singleMerchantUnitOutliers.length,
          atypicalOriginUnitDetected: outliers.atypicalOriginUnits.length,
          updatedByFlag: outliers.updatedByFlag,
        }
      : null,
    staleness: staleness
      ? {
          thresholdHours: staleness.thresholdHours,
          matchedCount: staleness.matchedCount,
          updatedCount: staleness.updatedCount,
        }
      : null,
  };

  console.log(JSON.stringify(summary, null, 2));

  // Solo fallar el workflow si existían fuentes activas y TODAS fallaron
  if (
    !args.dryRun &&
    shouldIngest &&
    activeSources.length > 0 &&
    failedSources.length === activeSources.length
  ) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main()
    .catch((error: unknown) => {
      console.error("[sync:daily] Error fatal:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closePool();
    });
}

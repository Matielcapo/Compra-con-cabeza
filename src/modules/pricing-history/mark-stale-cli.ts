import "dotenv/config";

import { closePool, db, type DataOrigin } from "@/modules/db";

import {
  DEFAULT_STALE_THRESHOLD_HOURS,
  markStaleListings,
} from "./staleness";

function parseCliArgs(argv: readonly string[]): {
  readonly dryRun: boolean;
  readonly thresholdHours: number;
  readonly origen: DataOrigin;
} {
  let dryRun = false;
  let thresholdHours = DEFAULT_STALE_THRESHOLD_HOURS;
  let origen: DataOrigin = "real";

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--hours=")) {
      const parsed = Number(arg.slice("--hours=".length));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Argumento inválido: ${arg}. Use un número > 0.`);
      }
      thresholdHours = parsed;
    } else if (arg.startsWith("--origen=")) {
      const val = arg.slice("--origen=".length);
      if (val !== "real" && val !== "prueba") {
        throw new Error(`Argumento inválido: ${arg}. Use 'real' o 'prueba'.`);
      }
      origen = val;
    }
  }

  return { dryRun, thresholdHours, origen };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const result = await markStaleListings(db, {
    thresholdHours: args.thresholdHours,
    origen: args.origen,
    dryRun: args.dryRun,
  });

  console.log(
    JSON.stringify(
      {
        action: "pricing:mark-stale",
        dryRun: result.dryRun,
        origen: result.origen,
        thresholdHours: result.thresholdHours,
        cutoff: result.cutoff.toISOString(),
        matchedCount: result.matchedCount,
        updatedCount: result.updatedCount,
      },
      null,
      2
    )
  );
}

main()
  .catch((error: unknown) => {
    console.error("[pricing:mark-stale] Error:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

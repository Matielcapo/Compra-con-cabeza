import "dotenv/config";

import { closePool, db, type DataOrigin } from "@/modules/db";

import { flagQualityOutliers } from "./quality-outliers";

function parseArgs(argv: readonly string[]): {
  readonly dryRun: boolean;
  readonly origen: DataOrigin;
} {
  let dryRun = false;
  let origen: DataOrigin = "real";

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--origen=")) {
      const val = arg.slice("--origen=".length);
      if (val !== "real" && val !== "prueba") {
        throw new Error(`Argumento inválido: ${arg}. Use 'real' o 'prueba'.`);
      }
      origen = val;
    }
  }

  return { dryRun, origen };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const result = await flagQualityOutliers(db, {
    origen: args.origen,
    dryRun: args.dryRun,
  });

  console.log(
    JSON.stringify(
      {
        action: "quality:flag-outliers",
        dryRun: result.dryRun,
        origen: result.origen,
        placeholdersDetected: result.placeholders.length,
        placeholdersSample: result.placeholders.slice(0, 8),
        crossMerchantDetected: result.crossMerchantOutliers.length,
        crossMerchantSample: result.crossMerchantOutliers.slice(0, 10),
        discrepantPairsDetected: result.discrepantPairs.length,
        discrepantPairsSample: result.discrepantPairs.slice(0, 8),
        historicalJumpsDetected: result.historicalJumps.length,
        historicalJumpsSample: result.historicalJumps.slice(0, 8),
        singleMerchantUnitOutliersDetected:
          result.singleMerchantUnitOutliers.length,
        singleMerchantUnitOutliersSample:
          result.singleMerchantUnitOutliers.slice(0, 10),
        atypicalOriginUnitDetected: result.atypicalOriginUnits.length,
        atypicalOriginUnitSample: result.atypicalOriginUnits.slice(0, 8),
        updatedByFlag: result.updatedByFlag,
      },
      null,
      2
    )
  );
}

main()
  .catch((error: unknown) => {
    console.error("[quality:flag-outliers] Error:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

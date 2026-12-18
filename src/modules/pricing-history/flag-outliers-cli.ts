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
        crossMerchantDetected: result.crossMerchantOutliers.length,
        crossMerchantUpdated: result.crossMerchantUpdatedCount,
        crossMerchantSample: result.crossMerchantOutliers.slice(0, 10),
        singleMerchantDetected: result.singleMerchantLowPrices.length,
        singleMerchantUpdated: result.singleMerchantUpdatedCount,
        singleMerchantSample: result.singleMerchantLowPrices.slice(0, 10),
        atypicalOriginUnitDetected: result.atypicalOriginUnits.length,
        atypicalOriginUnitUpdated: result.atypicalOriginUpdatedCount,
        atypicalOriginUnitSample: result.atypicalOriginUnits.slice(0, 10),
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

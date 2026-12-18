import "dotenv/config";

import { closePool, db } from "@/modules/db";

import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  IngestionRunner,
  syncConnectorsToDb,
} from "./index";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getArgValue(argv: readonly string[], prefix: string): string | null {
  const found = argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : null;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const connectorRegistry = createDefaultConnectorRegistry();
  const sourceRegistry = new DbSourceRegistry(db, connectorRegistry);

  if (command === "list") {
    const activeSources = await sourceRegistry.listActive();
    console.log(
      JSON.stringify(
        {
          connectors: connectorRegistry.list(),
          activeSources: activeSources.map((s) => ({
            id: s.id,
            connectorKey: s.connectorKey,
            name: s.name,
            sourceType: s.sourceType,
            status: s.status,
          })),
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "sync-connectors") {
    const synced = await syncConnectorsToDb(db, connectorRegistry);
    console.log(JSON.stringify({ syncedConnectors: synced }, null, 2));
    return;
  }

  if (command === "run") {
    const sourceId = getArgValue(rest, "--source-id=");
    if (!sourceId || !UUID_REGEX.test(sourceId)) {
      throw new Error(
        "Debe indicar --source-id=<uuid-valido>. Ejemplo: npm run ingestion:run-source -- --source-id=<uuid>"
      );
    }

    const runner = new IngestionRunner(db, connectorRegistry, sourceRegistry);
    const report = await runner.runSource(sourceId);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(
    "Uso:\n" +
      "  npm run sources:list\n" +
      "  npm run ingestion:run-source -- --source-id=<uuid>\n" +
      "  tsx src/modules/ingestion/cli.ts sync-connectors"
  );
}

main()
  .catch((error: unknown) => {
    console.error("[ingestion:cli] Error:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

import "dotenv/config";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { closePool, db } from "@/modules/db";

import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  IngestionRunner,
  syncConnectorsToDb,
  type RegisterDynamicSourceInput,
} from "./index";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getArgValue(argv: readonly string[], prefix: string): string | null {
  const found = argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : null;
}

function parseSourcesPayload(raw: unknown): RegisterDynamicSourceInput[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === "object" &&
        raw !== null &&
        Array.isArray((raw as { sources?: unknown }).sources)
      ? (raw as { sources: unknown[] }).sources
      : [raw];

  const result: RegisterDynamicSourceInput[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error(`La entrada #${i} del archivo JSON no es un objeto válido.`);
    }
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.connectorKey !== "string" ||
      typeof obj.name !== "string" ||
      typeof obj.sourceType !== "string" ||
      typeof obj.config !== "object" ||
      obj.config === null ||
      Array.isArray(obj.config)
    ) {
      throw new Error(
        `La entrada #${i} debe incluir connectorKey, name, sourceType y config (objeto).`
      );
    }
    result.push({
      connectorKey: obj.connectorKey,
      name: obj.name,
      sourceType: obj.sourceType,
      config: obj.config as RegisterDynamicSourceInput["config"],
      status:
        obj.status === "activo" ||
        obj.status === "pausado" ||
        obj.status === "inactivo" ||
        obj.status === "error"
          ? obj.status
          : "activo",
      metadata:
        typeof obj.metadata === "object" &&
        obj.metadata !== null &&
        !Array.isArray(obj.metadata)
          ? (obj.metadata as Record<string, unknown>)
          : {},
    });
  }
  return result;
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

  if (command === "register") {
    const filePath = getArgValue(rest, "--file=");
    if (!filePath) {
      throw new Error(
        "Debe indicar --file=<ruta.json>. Ejemplo: npm run sources:register -- --file=sources.json"
      );
    }

    const resolved = path.resolve(filePath);
    const content = (await readFile(resolved, "utf8")).replace(/^\uFEFF/, "");
    const parsed = JSON.parse(content) as unknown;
    const entries = parseSourcesPayload(parsed);

    const results: Array<{
      id: string;
      connectorKey: string;
      name: string;
      action: "created" | "updated";
    }> = [];

    for (const entry of entries) {
      const upserted = await sourceRegistry.upsertSource(entry);
      results.push({
        id: upserted.source.id,
        connectorKey: upserted.source.connectorKey,
        name: upserted.source.name,
        action: upserted.action,
      });
    }

    console.log(JSON.stringify({ registeredSources: results }, null, 2));
    return;
  }

  if (command === "run") {
    const sourceId = getArgValue(rest, "--source-id=");
    if (!sourceId || !UUID_REGEX.test(sourceId)) {
      throw new Error(
        "Debe indicar --source-id=<uuid-valido>. Ejemplo: npm run ingestion:run-source -- --source-id=<uuid>"
      );
    }
    const runMode = rest.includes("--price-only")
      ? ("price_only" as const)
      : rest.includes("--new-as-pending")
        ? ("new_as_pending" as const)
        : undefined;

    const runner = new IngestionRunner(db, connectorRegistry, sourceRegistry);
    const report = await runner.runSource(sourceId, { runMode });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (command === "run-all") {
    const runMode = rest.includes("--price-only")
      ? ("price_only" as const)
      : rest.includes("--new-as-pending")
        ? ("new_as_pending" as const)
        : undefined;
    const activeSources = await sourceRegistry.listActive();
    const runner = new IngestionRunner(db, connectorRegistry, sourceRegistry);
    const reports: Array<Record<string, unknown>> = [];

    for (const source of activeSources) {
      try {
        const report = await runner.runSource(source.id, { runMode });
        reports.push({
          ok: true,
          sourceName: source.name,
          ...report,
          errorsCount: report.errors.length,
          errorsSample: report.errors.slice(0, 5),
        });
      } catch (error: unknown) {
        reports.push({
          ok: false,
          sourceId: source.id,
          sourceName: source.name,
          connectorKey: source.connectorKey,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    console.log(JSON.stringify({ totalSources: activeSources.length, reports }, null, 2));
    return;
  }

  console.log(
    "Uso:\n" +
      "  npm run sources:list\n" +
      "  npm run sources:register -- --file=<ruta.json>\n" +
      "  npm run ingestion:run-source -- --source-id=<uuid>\n" +
      "  npm run ingestion:run-all\n" +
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

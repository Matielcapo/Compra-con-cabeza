import "dotenv/config";

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/modules/db";
import { listings, products, sources } from "@/modules/db/schema";

import {
  canOverwriteClassification,
  classifyBatchWithAi,
  type AiClassifyProductInput,
  type AiClassifyProvider,
} from "./ai-classifier";

function parseArgValue(prefix: string): string | null {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const providerArg =
    parseArgValue("--provider=") ?? process.env.CLASSIFY_PROVIDER ?? "groq";
  const provider: AiClassifyProvider =
    providerArg === "ollama" ? "ollama" : "groq";
  const onlyUnclassified = process.argv.includes("--only-unclassified");
  const reclassifyRules = process.argv.includes("--reclassify-rules");
  const dryRun = process.argv.includes("--dry-run");
  const limit = Number(parseArgValue("--limit=") ?? "0");
  const batchSize = Math.max(
    1,
    Math.min(Number(parseArgValue("--batch-size=") ?? "25"), 40)
  );
  const delayMs = Math.max(0, Number(parseArgValue("--delay-ms=") ?? "600"));

  const apiKey = process.env.GROQ_API_KEY?.trim() || "";
  const model =
    provider === "groq"
      ? process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-20b"
      : process.env.OLLAMA_MODEL?.trim() || "llama3.1:8b";
  const ollamaBaseUrl =
    process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434";

  if (provider === "groq" && !apiKey) {
    console.error(
      "[catalog:classify] GROQ_API_KEY no está configurada en el entorno local. Configurala antes de ejecutar con --provider=groq (o usá --provider=ollama)."
    );
    process.exit(2);
  }

  const rows = await db
    .select({
      productId: products.id,
      productName: products.name,
      productBrand: products.brand,
      productCategory: products.category,
      sectorSlug: products.sectorSlug,
      subcategorySlug: products.subcategorySlug,
      classificationSource: products.classificationSource,
      rawTitle: listings.rawTitle,
      rawData: listings.rawData,
    })
    .from(products)
    .innerJoin(listings, eq(listings.productId, products.id))
    .innerJoin(sources, eq(listings.sourceId, sources.id))
    .where(
      and(
        eq(listings.origen, "real"),
        eq(listings.isActive, true),
        eq(listings.availabilityStatus, "disponible"),
        eq(sources.status, "activo"),
        sql`${sources.sourceType} <> 'sepa_mayoristas_zip'`,
        eq(products.lockedByMaster, false),
        sql`${products.catalogStatus} NOT IN ('curado', 'ignorado')`,
        sql`COALESCE(${products.classificationSource}, '') <> 'manual'`
      )
    );

  const uniqueMap = new Map<
    string,
    { input: AiClassifyProductInput; currentSource: string | null }
  >();

  for (const r of rows) {
    if (uniqueMap.has(r.productId)) continue;
    if (!canOverwriteClassification(r.classificationSource, "ai")) continue;
    if (onlyUnclassified && r.sectorSlug && r.subcategorySlug) continue;
    if (
      reclassifyRules &&
      r.classificationSource !== "rule" &&
      r.classificationSource !== null
    ) {
      continue;
    }

    const rawCategories = Array.isArray(r.rawData?.categories)
      ? r.rawData.categories.filter((c): c is string => typeof c === "string")
      : [];
    const rawCategory =
      r.productCategory ?? (rawCategories.length > 0 ? rawCategories.join(" > ") : null);

    uniqueMap.set(r.productId, {
      currentSource: r.classificationSource,
      input: {
        id: r.productId,
        title: r.rawTitle || r.productName,
        brand: r.productBrand ?? (typeof r.rawData?.brand === "string" ? r.rawData.brand : null),
        rawCategory,
      },
    });
  }

  let queue = [...uniqueMap.values()].map((x) => x.input);
  if (limit > 0) {
    queue = queue.slice(0, limit);
  }

  let batchesProcessed = 0;
  let totalValid = 0;
  let totalInvalid = 0;
  let totalMissing = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalRetries = 0;
  const batchErrors: string[] = [];

  for (let i = 0; i < queue.length; i += batchSize) {
    if (batchesProcessed > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    const chunk = queue.slice(i, i + batchSize);
    const res = await classifyBatchWithAi(chunk, {
      provider,
      apiKey,
      model,
      ollamaBaseUrl,
    });

    batchesProcessed += 1;
    totalPromptTokens += res.promptTokens;
    totalCompletionTokens += res.completionTokens;
    totalRetries += Math.max(0, res.attempts - 1);
    totalValid += res.validation.valid.length;
    totalInvalid += res.validation.invalidIds.length;
    totalMissing += res.validation.missingIds.length;
    if (res.rawError) {
      batchErrors.push(`batch ${batchesProcessed}: ${res.rawError}`);
    }
    console.error(
      `[catalog:classify] batch ${batchesProcessed}/${Math.ceil(queue.length / batchSize)}: valid=${res.validation.valid.length} invalid=${res.validation.invalidIds.length} missing=${res.validation.missingIds.length} attempts=${res.attempts} tokens=${res.promptTokens + res.completionTokens}${res.rawError ? ` err=${res.rawError}` : ""}`
    );

    if (res.quotaExhausted) {
      console.error(
        `[catalog:classify] Corte rápido activado por cuota diaria / Retry-After largo (${res.rawError}).`
      );
      break;
    }

    if (!dryRun && res.validation.valid.length > 0) {
      const now = new Date();
      for (const item of res.validation.valid) {
        await db
          .update(products)
          .set({
            sectorSlug: item.sector,
            subcategorySlug: item.subcategory,
            classificationSource: "ai",
            classifiedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(products.id, item.id),
              eq(products.lockedByMaster, false),
              sql`${products.catalogStatus} NOT IN ('curado', 'ignorado')`,
              sql`COALESCE(${products.classificationSource}, '') <> 'manual'`
            )
          );
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        provider,
        model,
        dryRun,
        candidatesQueued: queue.length,
        batchesProcessed,
        totalValid,
        totalInvalid,
        totalMissing,
        totalRetries,
        totalPromptTokens,
        totalCompletionTokens,
        batchErrors,
      },
      null,
      2
    )
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

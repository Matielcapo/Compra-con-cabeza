import "dotenv/config";

import { db, queryRaw } from "@/modules/db";
import { productMergeLog } from "@/modules/db/schema";

import {
  findDedupCandidatePairs,
  judgeDedupPairsWithAi,
  type DedupCandidatePair,
  type DedupProductNode,
} from "./smart-dedup";

function parseArgValue(prefix: string): string | null {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const dryRun = !apply;
  const maxPairs = Math.max(10, Math.min(Number(parseArgValue("--limit=") ?? "100"), 300));
  const batchSize = Math.max(5, Math.min(Number(parseArgValue("--batch-size=") ?? "15"), 20));
  const apiKey = process.env.GROQ_API_KEY?.trim() || "";
  const model = process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-20b";

  if (!apiKey) {
    console.error("[catalog:dedup] GROQ_API_KEY requerida para el juez IA conservador.");
    process.exit(2);
  }

  const rows = await queryRaw<{
    id: string;
    name: string;
    brand: string | null;
    sector_slug: string | null;
    gtin: string | null;
    merchant_cnt: string;
  }>(`
    SELECT
      p.id,
      p.name,
      p.brand,
      p.sector_slug,
      p.attributes->>'gtin' AS gtin,
      count(DISTINCT l.merchant_id)::text AS merchant_cnt
    FROM products p
    JOIN listings l ON l.product_id = p.id
    JOIN merchants m ON m.id = l.merchant_id
    JOIN sources s ON s.id = l.source_id
    WHERE l.origen = 'real'
      AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND m.is_active = true
      AND s.status = 'activo'
      AND s.source_type <> 'sepa_mayoristas_zip'
      AND l.source_url ~ '^https?://[^/]+/.+'
      AND p.sector_slug IS NOT NULL
      AND p.locked_by_master = false
      AND p.catalog_status NOT IN ('curado', 'ignorado')
      AND l.mapping_locked = false
      AND l.mapping_status <> 'ignorado'
    GROUP BY p.id, p.name, p.brand, p.sector_slug, p.attributes
  `);

  const nodes: DedupProductNode[] = rows.rows.map((r) => ({
    id: r.id,
    name: r.name,
    brand: r.brand,
    sectorSlug: r.sector_slug,
    gtin: r.gtin,
    merchantCount: Number(r.merchant_cnt),
  }));

  const candidates = findDedupCandidatePairs(nodes, { maxPairs });
  const pairById = new Map<string, DedupCandidatePair>(
    candidates.map((c) => [c.pairId, c])
  );

  const approved: Array<{ pair: DedupCandidatePair; reason: string }> = [];
  const rejected: Array<{ pair: DedupCandidatePair; reason: string }> = [];
  const pendingDueToQuota: DedupCandidatePair[] = [];
  let quotaExhausted = false;
  let quotaError: string | null = null;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;

  for (let i = 0; i < candidates.length; i += batchSize) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1200));
    const chunk = candidates.slice(i, i + batchSize);
    const judged = await judgeDedupPairsWithAi(chunk, { apiKey, model });
    totalPromptTokens += judged.promptTokens;
    totalCompletionTokens += judged.completionTokens;

    if (judged.quotaExhausted) {
      quotaExhausted = true;
      quotaError = judged.rawError ?? "daily_quota_exhausted";
      pendingDueToQuota.push(...candidates.slice(i));
      break;
    }

    for (const d of judged.decisions) {
      const pair = pairById.get(d.pairId);
      if (!pair) continue;
      if (d.sameProduct) {
        approved.push({ pair, reason: d.reason });
      } else {
        rejected.push({ pair, reason: d.reason });
      }
    }
  }

  let appliedCount = 0;
  if (!dryRun) {
    const mergedIds = new Set<string>();
    for (const entry of approved) {
      const { canonical, duplicate } = entry.pair;
      if (mergedIds.has(canonical.id) || mergedIds.has(duplicate.id)) continue;
      mergedIds.add(duplicate.id);

      await db.insert(productMergeLog).values({
        mergedProductId: duplicate.id,
        canonicalProductId: canonical.id,
        reason: entry.reason,
        method: `ai_judge:${model}`,
        snapshotJsonb: {
          canonicalName: canonical.name,
          duplicateName: duplicate.name,
          canonicalBrand: canonical.brand,
          duplicateBrand: duplicate.brand,
          duplicateGtin: duplicate.gtin,
          editDistance: entry.pair.editDistance,
          tokenSimilarity: entry.pair.tokenSimilarity,
        },
      });

      await queryRaw(
        `UPDATE listings SET product_id = $2, updated_at = now() WHERE product_id = $1 AND mapping_locked = false`,
        [duplicate.id, canonical.id]
      );
      appliedCount += 1;
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: dryRun ? "dry-run" : "apply",
        model,
        onlineProductsScanned: nodes.length,
        candidatePairsFound: candidates.length,
        approvedCount: approved.length,
        rejectedCount: rejected.length,
        appliedMerges: appliedCount,
        quotaExhausted,
        quotaError,
        pendingDueToQuotaCount: pendingDueToQuota.length,
        pendingDueToQuotaSample: pendingDueToQuota.slice(0, 25).map((p) => ({
          canonical: p.canonical.name,
          duplicate: p.duplicate.name,
          dist: p.editDistance,
          sim: p.tokenSimilarity,
        })),
        totalPromptTokens,
        totalCompletionTokens,
        approvedSample: approved.slice(0, 20).map((a) => ({
          canonical: a.pair.canonical.name,
          duplicate: a.pair.duplicate.name,
          dist: a.pair.editDistance,
          reason: a.reason,
        })),
        rejectedSample: rejected.slice(0, 10).map((r) => ({
          a: r.pair.canonical.name,
          b: r.pair.duplicate.name,
          dist: r.pair.editDistance,
          reason: r.reason,
        })),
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

import "dotenv/config";
import { randomUUID } from "node:crypto";

import {
  buildNormalizedProductCandidate,
  classifyProductSectorAndSubcategory,
} from "@/modules/catalog";
import { closePool, getPool, queryRaw } from "@/modules/db";
import {
  isPlaceholderGtin,
  normalizeGtin,
} from "@/modules/ingestion/adapters/helpers";
import {
  normalizeExternalIdKey,
  shouldBlockSameMerchantGtinCollision,
} from "@/modules/ingestion/runner";
import {
  cleanVtexProductTitle,
  hasPackUnitDivergence,
  isExcludedNonSupermarketTitle,
  isMultipackOrBulkTitle,
  normalizeVtexExternalId,
  type VtexTreeNode,
} from "@/modules/ingestion/vtex-expansion";
import { computeProductEquivalenceGroupKey } from "@/modules/optimizer/nearby-alternatives";
import { DEFAULT_EXCLUDED_ANOMALY_FLAGS } from "@/modules/pricing-history/quality-outliers";

const USER_AGENT = "ComparadorPreciosAR/1.0 (open price aggregator)";
const PAGE_SIZE = 50;
const MAX_VTEX_OFFSET = 2500;
const NEON_SOFT_STOP_MB = 360;

interface ChainSpec {
  readonly key: string;
  readonly merchantName: string;
  readonly baseUrl: string;
}

const NINE_CHAINS: readonly ChainSpec[] = [
  { key: "carrefour", merchantName: "Carrefour", baseUrl: "https://www.carrefour.com.ar" },
  { key: "jumbo", merchantName: "Jumbo Argentina", baseUrl: "https://www.jumbo.com.ar" },
  { key: "disco", merchantName: "Disco Argentina", baseUrl: "https://www.disco.com.ar" },
  { key: "vea", merchantName: "Vea Argentina", baseUrl: "https://www.vea.com.ar" },
  { key: "masonline", merchantName: "MasOnline", baseUrl: "https://www.masonline.com.ar" },
  { key: "dia", merchantName: "Supermercados DIA", baseUrl: "https://diaonline.supermercadosdia.com.ar" },
  { key: "toledo", merchantName: "Toledo Digital", baseUrl: "https://www.toledodigital.com.ar" },
  { key: "cordiez", merchantName: "Cordiez", baseUrl: "https://www.cordiez.com.ar" },
  { key: "josimar", merchantName: "Josimar", baseUrl: "https://www.josimar.com.ar" },
];

const TARGET_SUBCATEGORIES = new Set<string>([
  "pollo-y-aves",
  "pescados-y-mariscos",
  "cerdo",
  "polenta-y-semola",
  "tomate-y-pure",
  "atun-y-pescados",
  "verduras-en-conserva",
  "aceitunas-y-encurtidos",
]);

const REPORT_SUBCATEGORIES = [
  "carne-vacuna",
  "cerdo",
  "pescados-y-mariscos",
  "pollo-y-aves",
  "polenta-y-semola",
  "aceitunas-y-encurtidos",
  "verduras-en-conserva",
  "atun-y-pescados",
  "tomate-y-pure",
];

const TREE_TARGET_NODE_REGEX =
  /\b(?:carnicer|poller|granja|pollo|aves|cerdo|pescader|pescados?|mariscos?|polenta|semola|harina de maiz|conservas?|enlatados?|tomates?|pure|salsas?|fileto|filetto|tuco|pomarola|atun|caballa|frutas? en almibar|almibar|aceitunas?|encurtidos?|pickles?|legumbres? en conserva)\b/i;

const TREE_EXCLUDE_NODE_REGEX =
  /\b(?:mascotas?|perros?|gatos?|congelad|helad|rebozad|hamburgues|limpieza|perfumer|bazar|electro|juguete|bebe|panales|bebidas|vinos|cervezas|lacteos|quesos|fiambres|galletitas|golosinas)\b/i;

const TARGETED_SEARCH_TERMS: readonly string[] = [
  // Polenta y Sémola
  "polenta",
  "presto pronta",
  "presta pronta",
  "semola",
  "semolin",
  "harina de maiz",
  // Carnicería y Pollería (pollo, cerdo, pescados)
  "pollo",
  "pechuga",
  "suprema",
  "pata muslo",
  "alitas",
  "cerdo",
  "bondiola",
  "carre",
  "solomillo",
  "pechito",
  "matambrito",
  "pescado",
  "merluza",
  "salmon",
  "trucha",
  "pejerrey",
  "camaron",
  "langostino",
  "calamar",
  "kanikama",
  "mejillon",
  // Conservas y Enlatados
  "pure de tomate",
  "tomate triturado",
  "tomate perita",
  "passata",
  "extracto de tomate",
  "pulpa de tomate",
  "salsa lista",
  "filetto",
  "pomarola",
  "tuco",
  "atun",
  "caballa",
  "sardina",
  "jurel",
  "berberechos",
  "mejillones",
  "anchoas",
  "durazno en almibar",
  "anana en almibar",
  "coctel de frutas",
  "pera en almibar",
  "arvejas",
  "choclo",
  "palmitos",
  "champignon",
  "lentejas lata",
  "porotos lata",
  "garbanzos lata",
  "remolacha lata",
  "aceitunas",
  "pickles",
  "pepinillos",
  "alcaparras",
  "morrones en conserva",
  "berenjenas en escabeche",
];

interface VtexProductEntry {
  readonly productId?: string;
  readonly productName?: string;
  readonly brand?: string;
  readonly categories?: readonly string[];
  readonly link?: string;
  readonly items?: ReadonlyArray<{
    readonly itemId?: string;
    readonly name?: string;
    readonly nameComplete?: string;
    readonly ean?: string;
    readonly images?: ReadonlyArray<{ readonly imageUrl?: string }>;
    readonly sellers?: ReadonlyArray<{
      readonly sellerDefault?: boolean;
      readonly commertialOffer?: {
        readonly Price?: number;
        readonly AvailableQuantity?: number;
        readonly IsAvailable?: boolean;
      };
    }>;
  }>;
}

interface ScrapedItem {
  readonly chainKey: string;
  readonly merchantId: string;
  readonly merchantName: string;
  readonly sourceId: string;
  readonly branchId: string | null;
  readonly externalId: string;
  readonly rawTitle: string;
  readonly cleanTitle: string;
  readonly brand: string | null;
  readonly gtin: string | null;
  readonly unitPrice: number;
  readonly sourceUrl: string;
  readonly imageUrl: string | null;
  readonly rawCategories: readonly string[];
  readonly sector: string;
  readonly subcategory: string;
  readonly presentationUnit: string | null;
  readonly quantity: number | null;
}

function norm(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson<T>(url: string, timeoutMs = 15_000): Promise<T | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 200 || res.status === 206) {
        return (await res.json()) as T;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }
      return null;
    } catch {
      if (attempt < 2) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }
      return null;
    }
  }
  return null;
}

function collectTargetTreeNodes(
  nodes: readonly VtexTreeNode[],
  parentPath = "",
  out: Array<{ id: number; name: string; path: string }> = []
): Array<{ id: number; name: string; path: string }> {
  for (const node of nodes) {
    const name = (node.name ?? "").trim();
    const path = parentPath ? `${parentPath} > ${name}` : name;
    const normPath = norm(path);
    const hasKids = Array.isArray(node.children) && node.children.length > 0;
    if (TREE_TARGET_NODE_REGEX.test(normPath) && !TREE_EXCLUDE_NODE_REGEX.test(normPath)) {
      if (!hasKids) {
        out.push({ id: node.id, name, path });
      } else {
        const before = out.length;
        collectTargetTreeNodes(node.children!, path, out);
        if (out.length === before) {
          out.push({ id: node.id, name, path });
        }
      }
    } else if (hasKids && !TREE_EXCLUDE_NODE_REGEX.test(norm(name))) {
      collectTargetTreeNodes(node.children!, path, out);
    }
  }
  return out;
}

function canonicalGtin13(raw: string | null | undefined): string | null {
  const g = normalizeGtin(raw);
  if (!g || isPlaceholderGtin(g)) return null;
  if (g.length === 14 && g.startsWith("0")) return g.slice(1);
  if (g.length === 13 || g.length === 12 || g.length === 8) return g;
  return null;
}

function extractSizeGrade(text: string): string | null {
  const withoutMeasures = norm(text).replace(
    /\b\d+(?:[.,]\d+)?\s*(?:l|lt|lts|ml|cc|m|mt|mts|cm|mm|g|gr|grs|kg)\b/gi,
    " "
  );
  const explicit = withoutMeasures.match(/\b(?:talle|tamano|size)\s*(xxxl|xxl|xl|xs|[sml])\b/i);
  if (explicit) return explicit[1].toLowerCase();
  const wide = withoutMeasures.match(/\b(xxxl|xxl|xl|xs)\b/i);
  return wide ? wide[1].toLowerCase() : null;
}

function extractCalibre(text: string): string | null {
  const m = norm(text).match(/\bcalibre\s*(\d+)\b/i);
  return m ? m[1] : null;
}

function extractPackCount(text: string): number | null {
  const m = norm(text).match(
    /\b(?:pack\s*x?\s*(\d+)|(?:x\s*)?(\d+)\s*(?:u|un|uni|unid(?:ades)?|latas?|bot(?:ellas?)?|bricks?|rollos?)|x\s*(\d+)\b)/i
  );
  if (!m) return null;
  const val = Number.parseInt(m[1] ?? m[2] ?? m[3] ?? "", 10);
  return Number.isFinite(val) && val > 1 ? val : null;
}

function areTitlesGuardCompatible(titleA: string, titleB: string): boolean {
  if (hasPackUnitDivergence(titleA, titleB)) return false;
  if (isMultipackOrBulkTitle(titleA) !== isMultipackOrBulkTitle(titleB)) return false;
  const pA = extractPackCount(titleA);
  const pB = extractPackCount(titleB);
  if ((pA !== null || pB !== null) && pA !== pB) return false;
  const sA = extractSizeGrade(titleA);
  const sB = extractSizeGrade(titleB);
  if ((sA !== null || sB !== null) && sA !== sB) return false;
  const cA = extractCalibre(titleA);
  const cB = extractCalibre(titleB);
  if ((cA !== null || cB !== null) && cA !== cB) return false;
  return true;
}

async function fetchPaginatedVtex(
  baseUrl: string,
  queryParams: string,
  maxPages = 8
): Promise<VtexProductEntry[]> {
  const out: VtexProductEntry[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    if (from >= MAX_VTEX_OFFSET) break;
    const url = `${baseUrl}/api/catalog_system/pub/products/search?${queryParams}&_from=${from}&_to=${to}`;
    const data = await fetchJson<VtexProductEntry[]>(url);
    if (!Array.isArray(data) || data.length === 0) break;
    out.push(...data);
    if (data.length < PAGE_SIZE) break;
    await sleep(120);
  }
  return out;
}

async function getSnapshot(flags: string[]) {
  const overall = await queryRaw<{
    active_products: number;
    ge2: number;
    ge3: number;
    db_mb: string;
  }>(
    `
    WITH per_prod AS (
      SELECT p.id, COUNT(DISTINCT l.merchant_id)::int AS stores
      FROM products p
      INNER JOIN listings l ON l.product_id = p.id
        AND l.origen = 'real' AND l.is_active = true
        AND l.availability_status = 'disponible'
        AND l.mapping_status <> 'ignorado'
        AND l.unit_price > 0
        AND l.source_url ~ '^https?://[^/]+/.+'
        AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| $1::text[])
      INNER JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
      INNER JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
      WHERE p.catalog_status <> 'ignorado'
      GROUP BY p.id
    )
    SELECT
      COUNT(*)::int AS active_products,
      COUNT(*) FILTER (WHERE stores >= 2)::int AS ge2,
      COUNT(*) FILTER (WHERE stores >= 3)::int AS ge3,
      ROUND(pg_database_size(current_database())::numeric / (1024 * 1024), 2)::text AS db_mb
    FROM per_prod
    `,
    [flags]
  );

  const bySubcat = await queryRaw<{ subcat: string; cnt: number }>(
    `
    SELECT p.subcategory_slug AS subcat, COUNT(DISTINCT p.id)::int AS cnt
    FROM products p
    INNER JOIN listings l ON l.product_id = p.id
      AND l.origen = 'real' AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND l.mapping_status <> 'ignorado'
      AND l.unit_price > 0
      AND l.source_url ~ '^https?://[^/]+/.+'
      AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| $2::text[])
    INNER JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    INNER JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE p.catalog_status <> 'ignorado'
      AND p.subcategory_slug = ANY($1::text[])
    GROUP BY 1
    ORDER BY 1
    `,
    [REPORT_SUBCATEGORIES, flags]
  );

  const byChain = await queryRaw<{ merchant: string; cnt: number }>(
    `
    SELECT m.name AS merchant, COUNT(DISTINCT p.id)::int AS cnt
    FROM products p
    INNER JOIN listings l ON l.product_id = p.id
      AND l.origen = 'real' AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND l.mapping_status <> 'ignorado'
      AND l.unit_price > 0
      AND l.source_url ~ '^https?://[^/]+/.+'
      AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| $2::text[])
    INNER JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    INNER JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE p.catalog_status <> 'ignorado'
      AND p.subcategory_slug = ANY($1::text[])
      AND m.name = ANY($3::text[])
    GROUP BY 1
    ORDER BY 1
    `,
    [REPORT_SUBCATEGORIES, flags, NINE_CHAINS.map((c) => c.merchantName)]
  );

  const locks = await queryRaw<{ catalog_status: string; locked: boolean; cnt: number }>(
    `SELECT catalog_status, locked_by_master AS locked, COUNT(*)::int AS cnt FROM products GROUP BY 1, 2 ORDER BY 1, 2`
  );

  const ratio4x = await queryRaw<{ product_id: string; name: string; ratio: string }>(
    `
    SELECT p.id::text AS product_id, p.name, ROUND(MAX(l.unit_price) / NULLIF(MIN(l.unit_price), 0), 2)::text AS ratio
    FROM products p
    INNER JOIN listings l ON l.product_id = p.id
      AND l.origen = 'real' AND l.is_active = true
      AND l.availability_status = 'disponible'
      AND l.mapping_status = 'auto'
      AND l.unit_price > 0
      AND l.source_url ~ '^https?://[^/]+/.+'
      AND NOT (COALESCE(l.raw_data->'qualityFlags', '[]'::jsonb) ?| $1::text[])
    INNER JOIN merchants m ON m.id = l.merchant_id AND m.is_active = true
    INNER JOIN sources s ON s.id = l.source_id AND s.status = 'activo' AND s.source_type <> 'sepa_mayoristas_zip'
    WHERE p.catalog_status <> 'ignorado'
    GROUP BY p.id, p.name
    HAVING COUNT(DISTINCT l.merchant_id) >= 2 AND MAX(l.unit_price) / NULLIF(MIN(l.unit_price), 0) >= 4
    ORDER BY 3 DESC
    LIMIT 15
    `,
    [flags]
  );

  return {
    overall: overall.rows[0],
    bySubcat: Object.fromEntries(bySubcat.rows.map((r) => [r.subcat, r.cnt])),
    byChain: Object.fromEntries(byChain.rows.map((r) => [r.merchant, r.cnt])),
    locks: locks.rows,
    ratio4x: ratio4x.rows,
  };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const flags = [...DEFAULT_EXCLUDED_ANOMALY_FLAGS];
  const before = await getSnapshot(flags);

  if (Number(before.overall.db_mb) >= NEON_SOFT_STOP_MB) {
    throw new Error(`Neon DB size ${before.overall.db_mb} MB >= soft stop ${NEON_SOFT_STOP_MB} MB`);
  }

  // Resolve merchant_id, canonical source_id, and default branch_id for the 9 existing chains
  const merchantRows = await queryRaw<{
    merchant_id: string;
    merchant_name: string;
    source_id: string;
    branch_id: string | null;
  }>(
    `
    SELECT DISTINCT ON (m.id)
      m.id::text AS merchant_id,
      m.name AS merchant_name,
      COALESCE(
        (SELECT l.source_id FROM listings l INNER JOIN sources s ON s.id = l.source_id WHERE l.merchant_id = m.id AND s.status = 'activo' AND s.source_type = 'vtex_catalog_api' LIMIT 1),
        m.source_id
      )::text AS source_id,
      (SELECT b.id::text FROM merchant_branches b WHERE b.merchant_id = m.id ORDER BY b.created_at ASC LIMIT 1) AS branch_id
    FROM merchants m
    WHERE m.is_active = true AND m.name = ANY($1::text[])
    `,
    [NINE_CHAINS.map((c) => c.merchantName)]
  );

  const merchantMetaByName = new Map(merchantRows.rows.map((r) => [r.merchant_name, r]));

  // Load existing listings (by merchant_id + normalized external_id & source_url)
  const existingListingsRes = await queryRaw<{
    merchant_id: string;
    external_id: string | null;
    source_url: string | null;
    product_id: string | null;
    raw_title: string;
  }>(
    `
    SELECT merchant_id::text, external_id, source_url, product_id::text, raw_title
    FROM listings
    WHERE merchant_id = ANY($1::uuid[]) AND origen = 'real'
    `,
    [merchantRows.rows.map((r) => r.merchant_id)]
  );

  const existingExtKeys = new Set<string>();
  const existingUrlKeys = new Set<string>();
  const existingMerchantProd = new Map<string, { externalId: string | null; rawTitle: string }>();
  for (const r of existingListingsRes.rows) {
    if (r.external_id) {
      existingExtKeys.add(`${r.merchant_id}::${normalizeExternalIdKey(r.external_id)}`);
    }
    if (r.source_url) {
      existingUrlKeys.add(`${r.merchant_id}::${r.source_url}`);
    }
    if (r.product_id) {
      const mpKey = `${r.merchant_id}::${r.product_id}`;
      if (!existingMerchantProd.has(mpKey)) {
        existingMerchantProd.set(mpKey, { externalId: r.external_id, rawTitle: r.raw_title });
      }
    }
  }

  // Load existing active products by canonical GTIN for exact matching
  const activeProdsRes = await queryRaw<{
    id: string;
    name: string;
    gtin: string | null;
    min_price: string;
    max_price: string;
  }>(
    `
    SELECT p.id::text AS id, p.name, NULLIF(TRIM(COALESCE(p.attributes->>'gtin', '')), '') AS gtin,
      COALESCE(MIN(l.unit_price), 0)::text AS min_price,
      COALESCE(MAX(l.unit_price), 0)::text AS max_price
    FROM products p
    LEFT JOIN listings l ON l.product_id = p.id AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado' AND l.unit_price > 0
    WHERE p.catalog_status <> 'ignorado'
    GROUP BY p.id
    `
  );
  const prodByGtin = new Map<string, { id: string; name: string; minPrice: number; maxPrice: number }>();
  for (const p of activeProdsRes.rows) {
    const g = canonicalGtin13(p.gtin);
    if (g && !prodByGtin.has(g)) {
      prodByGtin.set(g, {
        id: p.id,
        name: p.name,
        minPrice: Number(p.min_price) || 0,
        maxPrice: Number(p.max_price) || 0,
      });
    }
  }

  // Audit Step 3.2: pure tomato sauces currently in fideos-secos + PRESTA PRONTA vs Presto Pronta 730g
  const misplacedSalsasRes = await queryRaw<{ id: string; name: string; catalog_status: string; locked_by_master: boolean }>(
    `
    SELECT p.id::text, p.name, p.catalog_status, p.locked_by_master
    FROM products p
    WHERE p.catalog_status <> 'ignorado'
      AND p.subcategory_slug = 'fideos-secos'
      AND p.name ~* '(salsa lista|fileto|filetto|pomarola|tuco|bolognesa|bolonesa|portuguesa|pure de tomate)'
      AND p.name !~* '(^fid\.|\bfid\.|fideos?|spaghetti|tallarin|ravioles|sorrentinos|noquis|gnocchi|lasagna|canelones|pasta seca)'
    `
  );

  const prestoPairRes = await queryRaw<{
    id: string;
    name: string;
    catalog_status: string;
    locked_by_master: boolean;
    min_p: string | null;
    max_p: string | null;
    listings_cnt: number;
  }>(
    `
    SELECT p.id::text, p.name, p.catalog_status, p.locked_by_master,
      MIN(l.unit_price)::text AS min_p, MAX(l.unit_price)::text AS max_p, COUNT(l.id)::int AS listings_cnt
    FROM products p
    LEFT JOIN listings l ON l.product_id = p.id AND l.origen = 'real' AND l.is_active = true AND l.availability_status = 'disponible' AND l.mapping_status <> 'ignorado' AND l.unit_price > 0
    WHERE p.id IN ('f8e6827e-f412-494e-b0ad-eac0b94db4dc'::uuid, '72acbea9-99a3-430d-8b1d-f7cd3da41024'::uuid)
    GROUP BY p.id
    `
  );

  // Scan all 9 chains in parallel (3 concurrent chains at a time)
  const treeSummary: Record<string, number> = {};
  const perChainStats: Record<
    string,
    {
      treeNodes: number;
      rawFetched: number;
      alreadyInDb: number;
      discardedOutOfScope: number;
      newTargetListings: number;
      newWithGtin: number;
      newWithoutGtin: number;
      bySubcat: Record<string, number>;
    }
  > = {};
  const allNewItems: ScrapedItem[] = [];

  async function scanChain(chain: ChainSpec) {
    const meta = merchantMetaByName.get(chain.merchantName);
    if (!meta) return;

    const stats = {
      treeNodes: 0,
      rawFetched: 0,
      alreadyInDb: 0,
      discardedOutOfScope: 0,
      newTargetListings: 0,
      newWithGtin: 0,
      newWithoutGtin: 0,
      bySubcat: {} as Record<string, number>,
    };
    perChainStats[chain.merchantName] = stats;

    // 1. Discover target category nodes from VTEX tree/3
    const tree = await fetchJson<VtexTreeNode[]>(`${chain.baseUrl}/api/catalog_system/pub/category/tree/3`);
    const targetNodes = Array.isArray(tree) ? collectTargetTreeNodes(tree) : [];
    stats.treeNodes = targetNodes.length;
    treeSummary[chain.merchantName] = targetNodes.length;

    const seenProductItemKeys = new Set<string>();
    const rawProducts: VtexProductEntry[] = [];

    // Fetch discovered category nodes (up to 4 pages = 200 items per leaf node)
    for (const node of targetNodes) {
      const items = await fetchPaginatedVtex(chain.baseUrl, `fq=C:/${node.id}/`, 4);
      rawProducts.push(...items);
    }

    // Fetch targeted search terms (up to 3 pages = 150 items per term)
    for (const term of TARGETED_SEARCH_TERMS) {
      const items = await fetchPaginatedVtex(chain.baseUrl, `ft=${encodeURIComponent(term)}`, 3);
      rawProducts.push(...items);
    }

    stats.rawFetched = rawProducts.length;

    for (const prod of rawProducts) {
      const prodName = prod.productName ?? "";
      const brand = typeof prod.brand === "string" && prod.brand.trim() ? prod.brand.trim() : null;
      const link = typeof prod.link === "string" && /^https?:\/\//i.test(prod.link) ? prod.link : null;
      if (!link) continue;
      const rawCats = Array.isArray(prod.categories)
        ? prod.categories.flatMap((c: string) => c.split("/").map((s: string) => s.trim()).filter(Boolean)).slice(0, 6)
        : [];

      for (const sku of prod.items ?? []) {
        const extId = (sku.itemId ?? prod.productId ?? "").trim();
        if (!extId) continue;
        const dedupeLocal = `${meta.merchant_id}::${normalizeExternalIdKey(extId)}`;
        if (seenProductItemKeys.has(dedupeLocal)) continue;
        seenProductItemKeys.add(dedupeLocal);

        const defaultSeller =
          sku.sellers?.find((s) => s.sellerDefault) ?? sku.sellers?.[0];
        const offer = defaultSeller?.commertialOffer;
        const price = typeof offer?.Price === "number" ? offer.Price : 0;
        const availQty = typeof offer?.AvailableQuantity === "number" ? offer.AvailableQuantity : 0;
        if (price <= 0 || price >= 9_000_000 || availQty <= 0) continue;

        const rawTitle = (sku.nameComplete || sku.name || prodName || "").trim();
        if (!rawTitle || isExcludedNonSupermarketTitle(rawTitle)) {
          stats.discardedOutOfScope += 1;
          continue;
        }

        const cleanTitle = cleanVtexProductTitle(rawTitle);
        const cls = classifyProductSectorAndSubcategory({
          title: cleanTitle,
          brand,
          rawCategories: rawCats,
          merchantName: chain.merchantName,
        });

        // Strict target subcategory check (excludes pet food, frozen breaded, snacks, etc.)
        if (!cls.sector || !cls.subcategory || !TARGET_SUBCATEGORIES.has(cls.subcategory)) {
          stats.discardedOutOfScope += 1;
          continue;
        }

        // Check if already in DB for this merchant
        if (existingExtKeys.has(dedupeLocal) || existingUrlKeys.has(`${meta.merchant_id}::${link}`)) {
          stats.alreadyInDb += 1;
          continue;
        }

        const gtin = canonicalGtin13(sku.ean);
        const normCand = buildNormalizedProductCandidate({ rawTitle: cleanTitle, brand });
        const qtyNum = normCand.quantity ? Number(normCand.quantity) : null;
        const imageUrl = sku.images?.[0]?.imageUrl ?? null;

        stats.newTargetListings += 1;
        if (gtin) stats.newWithGtin += 1;
        else stats.newWithoutGtin += 1;
        stats.bySubcat[cls.subcategory] = (stats.bySubcat[cls.subcategory] ?? 0) + 1;

        allNewItems.push({
          chainKey: chain.key,
          merchantId: meta.merchant_id,
          merchantName: chain.merchantName,
          sourceId: meta.source_id,
          branchId: meta.branch_id,
          externalId: extId,
          rawTitle: cleanTitle,
          cleanTitle: normCand.cleanedTitle || cleanTitle,
          brand: normCand.brand,
          gtin,
          unitPrice: price,
          sourceUrl: link,
          imageUrl: imageUrl && /^https?:\/\//i.test(imageUrl) ? imageUrl : null,
          rawCategories: rawCats,
          sector: cls.sector,
          subcategory: cls.subcategory,
          presentationUnit: normCand.presentationUnit,
          quantity: qtyNum !== null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null,
        });
      }
    }
  }

  // Run chains in batches of 3 for speed & politeness
  for (let i = 0; i < NINE_CHAINS.length; i += 3) {
    await Promise.all(NINE_CHAINS.slice(i, i + 3).map((c) => scanChain(c)));
  }

  // Plan product matching / creation for allNewItems
  const newProductsToInsert: Array<{
    id: string;
    name: string;
    brand: string | null;
    sector: string;
    subcategory: string;
    presentationUnit: string | null;
    quantity: number | null;
    imageUrl: string | null;
    gtin: string | null;
  }> = [];
  const listingsToInsert: Array<{
    item: ScrapedItem;
    productId: string;
  }> = [];

  // Group new items by canonical GTIN first to consolidate cross-chain new items
  const newProdByGtin = new Map<string, { id: string; name: string; minPrice: number; maxPrice: number }>();

  for (const item of allNewItems) {
    let productId: string | null = null;

    if (item.gtin) {
      const existingProd = prodByGtin.get(item.gtin) ?? newProdByGtin.get(item.gtin);
      if (existingProd) {
        const minP = existingProd.minPrice > 0 ? Math.min(existingProd.minPrice, item.unitPrice) : item.unitPrice;
        const maxP = existingProd.maxPrice > 0 ? Math.max(existingProd.maxPrice, item.unitPrice) : item.unitPrice;
        const ratioOk = minP > 0 && maxP / minP <= 2.0;
        const guardOk = areTitlesGuardCompatible(item.cleanTitle, existingProd.name);
        const priorSameMerchant = existingMerchantProd.get(`${item.merchantId}::${existingProd.id}`);
        const sameMerchantBlocked = Boolean(
          priorSameMerchant &&
            shouldBlockSameMerchantGtinCollision(
              item.cleanTitle,
              item.externalId,
              priorSameMerchant.rawTitle,
              priorSameMerchant.externalId
            )
        );
        if (ratioOk && guardOk && !sameMerchantBlocked) {
          productId = existingProd.id;
          existingProd.minPrice = minP;
          existingProd.maxPrice = maxP;
        }
      }
    }

    if (!productId) {
      const newId = randomUUID();
      newProductsToInsert.push({
        id: newId,
        name: item.cleanTitle,
        brand: item.brand,
        sector: item.sector,
        subcategory: item.subcategory,
        presentationUnit: item.presentationUnit,
        quantity: item.quantity,
        imageUrl: item.imageUrl,
        gtin: item.gtin,
      });
      productId = newId;
      if (item.gtin && !prodByGtin.has(item.gtin) && !newProdByGtin.has(item.gtin)) {
        newProdByGtin.set(item.gtin, {
          id: newId,
          name: item.cleanTitle,
          minPrice: item.unitPrice,
          maxPrice: item.unitPrice,
        });
      }
    }

    existingMerchantProd.set(`${item.merchantId}::${productId}`, {
      externalId: item.externalId,
      rawTitle: item.cleanTitle,
    });
    listingsToInsert.push({
      item: { ...item, externalId: normalizeVtexExternalId(item.externalId) || item.externalId },
      productId,
    });
  }

  // Evaluate Presto Pronta 730g pair merge eligibility
  const prestaRow = prestoPairRes.rows.find((r) => r.id === "f8e6827e-f412-494e-b0ad-eac0b94db4dc");
  const prestoCanonicalRow = prestoPairRes.rows.find((r) => r.id === "72acbea9-99a3-430d-8b1d-f7cd3da41024");
  let canMergePresto = false;
  let prestoRatio: number | null = null;
  if (
    prestaRow &&
    prestoCanonicalRow &&
    prestaRow.catalog_status !== "ignorado" &&
    prestoCanonicalRow.catalog_status !== "ignorado"
  ) {
    const prices = [
      prestaRow.min_p,
      prestaRow.max_p,
      prestoCanonicalRow.min_p,
      prestoCanonicalRow.max_p,
    ]
      .map((v) => (v ? Number(v) : 0))
      .filter((n) => n > 0);
    if (prices.length >= 2) {
      prestoRatio = Math.round((Math.max(...prices) / Math.min(...prices)) * 100) / 100;
      canMergePresto = prestoRatio <= 2.0 && !prestaRow.locked_by_master;
    }
  }

  const salsaMovable = misplacedSalsasRes.rows.filter(
    (r) => r.catalog_status === "borrador" && !r.locked_by_master
  );

  if (apply) {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");

      // 1. Insert new borrador products in chunks of 500
      const CHUNK = 500;
      for (let i = 0; i < newProductsToInsert.length; i += CHUNK) {
        const chunk = newProductsToInsert.slice(i, i + CHUNK);
        await client.query(
          `
          INSERT INTO products (
            id, name, brand, sector_slug, subcategory_slug, group_key,
            classification_source, classified_at,
            presentation_unit, quantity, image_url,
            catalog_status, locked_by_master, attributes
          )
          SELECT
            v.id, v.name, v.brand, v.sector_slug, v.subcategory_slug, v.group_key,
            'rule', NOW(),
            v.presentation_unit, v.quantity, v.image_url,
            'borrador', false, v.attributes
          FROM UNNEST(
            $1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
            $7::text[], $8::numeric[], $9::text[], $10::jsonb[]
          ) AS v(id, name, brand, sector_slug, subcategory_slug, group_key, presentation_unit, quantity, image_url, attributes)
          `,
          [
            chunk.map((p) => p.id),
            chunk.map((p) => p.name),
            chunk.map((p) => p.brand),
            chunk.map((p) => p.sector),
            chunk.map((p) => p.subcategory),
            chunk.map((p) =>
              computeProductEquivalenceGroupKey({
                title: p.name,
                brand: p.brand,
                sectorSlug: p.sector,
                subcategorySlug: p.subcategory,
                presentationUnit: p.presentationUnit,
                quantity: p.quantity !== null && p.quantity !== undefined ? String(p.quantity) : null,
              })
            ),
            chunk.map((p) => p.presentationUnit),
            chunk.map((p) => p.quantity),
            chunk.map((p) => p.imageUrl),
            chunk.map((p) => (p.gtin ? JSON.stringify({ gtin: p.gtin }) : "{}")),
          ]
        );
      }

      // 2. Insert new listings in chunks of 500
      for (let i = 0; i < listingsToInsert.length; i += CHUNK) {
        const chunk = listingsToInsert.slice(i, i + CHUNK);
        await client.query(
          `
          INSERT INTO listings (
            id, source_id, merchant_id, merchant_branch_id, product_id,
            external_id, raw_title, unit_price, currency,
            origen, verificacion, availability_status, is_active,
            source_url, observed_at, mapping_status, mapping_locked, raw_data
          )
          SELECT
            gen_random_uuid(), v.source_id, v.merchant_id, v.branch_id, v.product_id,
            v.external_id, v.raw_title, v.unit_price, 'ARS',
            'real', 'verificado', 'disponible', true,
            v.source_url, NOW(), 'auto', false, v.raw_data
          FROM UNNEST(
            $1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[],
            $5::text[], $6::text[], $7::numeric[], $8::text[], $9::jsonb[]
          ) AS v(source_id, merchant_id, branch_id, product_id, external_id, raw_title, unit_price, source_url, raw_data)
          `,
          [
            chunk.map((c) => c.item.sourceId),
            chunk.map((c) => c.item.merchantId),
            chunk.map((c) => c.item.branchId),
            chunk.map((c) => c.productId),
            chunk.map((c) => c.item.externalId),
            chunk.map((c) => c.item.rawTitle),
            chunk.map((c) => c.item.unitPrice),
            chunk.map((c) => c.item.sourceUrl),
            chunk.map((c) =>
              JSON.stringify({
                brand: c.item.brand,
                ean: c.item.gtin,
                imageUrl: c.item.imageUrl,
                categories: c.item.rawCategories,
              })
            ),
          ]
        );
      }

      // 3. Reclassify pure tomato sauces from fideos-secos -> tomate-y-pure
      if (salsaMovable.length > 0) {
        await client.query(
          `
          UPDATE products
          SET sector_slug = 'conservas-y-enlatados',
              subcategory_slug = 'tomate-y-pure',
              classification_source = 'rule',
              classified_at = NOW(),
              updated_at = NOW()
          WHERE id = ANY($1::uuid[]) AND catalog_status = 'borrador' AND locked_by_master = false
          `,
          [salsaMovable.map((r) => r.id)]
        );
      }

      // 4. Merge PRESTA PRONTA 730g -> Presto Pronta 730g if eligible
      if (canMergePresto && prestaRow && prestoCanonicalRow) {
        await client.query(
          `UPDATE listings SET product_id = $1::uuid, updated_at = NOW() WHERE product_id = $2::uuid`,
          [prestoCanonicalRow.id, prestaRow.id]
        );
        await client.query(
          `UPDATE products SET catalog_status = 'ignorado', updated_at = NOW() WHERE id = $1::uuid`,
          [prestaRow.id]
        );
        await client.query(
          `INSERT INTO product_merge_log (merged_product_id, canonical_product_id, reason, method, snapshot_jsonb)
           VALUES ($1::uuid, $2::uuid, 'typo_presta_pronta_730g', 'targeted_scan', '{}'::jsonb)`,
          [prestaRow.id, prestoCanonicalRow.id]
        );
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const after = apply ? await getSnapshot(flags) : null;

  console.log(
    JSON.stringify(
      {
        mode: apply ? "APPLY" : "DRY_RUN",
        treeNodesDiscovered: treeSummary,
        perChainStats,
        totals: {
          newListingsFound: allNewItems.length,
          newProductsToCreate: newProductsToInsert.length,
          matchedToExistingProducts: allNewItems.length - newProductsToInsert.length,
        },
        cleanups: {
          misplacedSalsasInFideosTotal: misplacedSalsasRes.rows.length,
          misplacedSalsasMovableBorrador: salsaMovable.length,
          misplacedSalsasSample: salsaMovable.slice(0, 10).map((r) => r.name),
          prestoProntaPair: {
            canMerge: canMergePresto,
            ratio: prestoRatio,
            rows: prestoPairRes.rows,
          },
        },
        before,
        after,
      },
      null,
      2
    )
  );
  await closePool();
}

main().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => {});
  process.exit(1);
});

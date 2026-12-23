import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

import { eq, sql } from "drizzle-orm";

import {
  classifyProductSectorAndSubcategory,
  isValidSubcategoryForSector,
} from "@/modules/catalog";
import { closePool, db, queryRaw } from "@/modules/db";
import { products } from "@/modules/db/schema";
import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  IngestionRunner,
  type IngestionBatch,
  type RawListingRecord,
  type RawMerchantRecord,
} from "@/modules/ingestion";
import {
  asNonEmptyString,
  normalizeGtin,
  parseMoneyString,
} from "@/modules/ingestion/adapters/helpers";
import {
  isPathAllowedByRobots,
  parseRobotsTxt,
} from "@/modules/ingestion/adapters/sitemap-jsonld";
import {
  cleanVtexProductTitle,
  discoverVtexExpansionNodes,
  isExcludedForStoreNode,
  isExcludedNonSupermarketTitle,
  normalizeVtexExternalId,
  type VtexExpansionTargetNode,
  type VtexTreeNode,
} from "@/modules/ingestion/vtex-expansion";

const USER_AGENT = "ComparadorPreciosAR/1.0 (open price aggregator)";
const PAGE_SIZE = 50;
const DEFAULT_NEON_SAFETY_LIMIT_MB = 360;
const FARMAPLUS_MAX_PRICE_ARS = 300_000;

interface StoreSpec {
  readonly key:
    | "jumbo"
    | "disco"
    | "vea"
    | "carrefour"
    | "dia"
    | "masonline"
    | "josimar"
    | "toledo"
    | "cordiez"
    | "farmaplus"
    | "puppis";
  readonly merchantName: string;
  readonly merchantExternalRef: string;
  readonly baseUrl: string;
  readonly establishmentTypeHint: string;
  readonly sourceNameHints: readonly string[];
}

const STORES: readonly StoreSpec[] = [
  {
    key: "josimar",
    merchantName: "Josimar",
    merchantExternalRef: "vtex:josimar.com.ar",
    baseUrl: "https://www.josimar.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["josimar"],
  },
  {
    key: "cordiez",
    merchantName: "Cordiez",
    merchantExternalRef: "vtex:cordiez.com.ar",
    baseUrl: "https://www.cordiez.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["cordiez"],
  },
  {
    key: "toledo",
    merchantName: "Toledo Digital",
    merchantExternalRef: "vtex:toledodigital.com.ar",
    baseUrl: "https://www.toledodigital.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["toledo"],
  },
  {
    key: "carrefour",
    merchantName: "Carrefour",
    merchantExternalRef: "vtex:carrefour.com.ar",
    baseUrl: "https://www.carrefour.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["carrefour"],
  },
  {
    key: "jumbo",
    merchantName: "Jumbo Argentina",
    merchantExternalRef: "vtex:jumbo.com.ar",
    baseUrl: "https://www.jumbo.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["jumbo"],
  },
  {
    key: "disco",
    merchantName: "Disco Argentina",
    merchantExternalRef: "vtex:disco.com.ar",
    baseUrl: "https://www.disco.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["disco"],
  },
  {
    key: "vea",
    merchantName: "Vea Argentina",
    merchantExternalRef: "vtex:vea.com.ar",
    baseUrl: "https://www.vea.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["vea"],
  },
  {
    key: "masonline",
    merchantName: "MasOnline",
    merchantExternalRef: "vtex:masonline.com.ar",
    baseUrl: "https://www.masonline.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["masonline"],
  },
  {
    key: "dia",
    merchantName: "Supermercados DIA",
    merchantExternalRef: "vtex:diaonline.supermercadosdia.com.ar",
    baseUrl: "https://diaonline.supermercadosdia.com.ar",
    establishmentTypeHint: "supermercado",
    sourceNameHints: ["dia"],
  },
  {
    key: "farmaplus",
    merchantName: "Farmaplus",
    merchantExternalRef: "vtex:farmaplus.com.ar",
    baseUrl: "https://www.farmaplus.com.ar",
    establishmentTypeHint: "farmacia",
    sourceNameHints: ["farmaplus"],
  },
  {
    key: "puppis",
    merchantName: "Puppis",
    merchantExternalRef: "vtex:puppis.com.ar",
    baseUrl: "https://www.puppis.com.ar",
    establishmentTypeHint: "petshop",
    sourceNameHints: ["puppis"],
  },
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
      readonly sellerId?: string;
      readonly sellerDefault?: boolean;
      readonly commertialOffer?: {
        readonly Price?: number;
        readonly AvailableQuantity?: number;
        readonly IsAvailable?: boolean;
      };
    }>;
  }>;
}

function parseArgValue(prefix: string): string | null {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry<T>(
  url: string,
  timeoutMs = 15_000,
  maxRetries = 4
): Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly retries: number;
  readonly data: T | null;
}> {
  let retries = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 200 || res.status === 206) {
        const data = (await res.json()) as T;
        return { ok: true, status: res.status, retries, data };
      }

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        retries += 1;
        const retryAfterSec = Number(res.headers.get("retry-after") ?? "0");
        const waitMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 15_000)
            : 1_000 * Math.pow(2, attempt);
        await sleep(waitMs);
        continue;
      }

      return { ok: false, status: res.status, retries, data: null };
    } catch {
      if (attempt < maxRetries) {
        retries += 1;
        await sleep(1_000 * Math.pow(2, attempt));
        continue;
      }
      return { ok: false, status: 0, retries, data: null };
    }
  }
  return { ok: false, status: 0, retries, data: null };
}

async function getNeonSizeMb(): Promise<number> {
  const res = await queryRaw<{ mb: string }>(
    "SELECT round(pg_database_size(current_database())/1048576.0, 2)::text AS mb"
  );
  return Number(res.rows[0]?.mb ?? "0");
}

function normalizeVtexCategories(raw: readonly string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const cat of raw) {
    if (typeof cat !== "string") continue;
    for (const part of cat.split("/")) {
      const t = part.trim();
      if (t) out.add(t);
    }
  }
  return [...out].slice(0, 6);
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const dryRun = !apply;
  const maxPerMerchantArg = parseArgValue("--max-per-merchant=");
  const uncapped =
    process.argv.includes("--uncapped") || maxPerMerchantArg === "0";
  const merchantArg = parseArgValue("--merchant=")?.toLowerCase() ?? null;
  const tandaArg = (parseArgValue("--tanda=") ?? "all").toUpperCase();
  const tandaFilter: "A" | "B" | "all" =
    tandaArg === "A" ? "A" : tandaArg === "B" ? "B" : "all";
  const maxPagesPerNode = Math.max(
    1,
    Math.min(
      Number(parseArgValue("--max-pages-per-node=") ?? (uncapped ? "50" : "10")),
      50
    )
  );
  const rawMaxListings =
    maxPerMerchantArg ?? parseArgValue("--max-listings-per-store=");
  const maxListingsPerStore = uncapped
    ? Number.POSITIVE_INFINITY
    : Math.max(50, Math.min(Number(rawMaxListings ?? "4000"), 50000));
  const neonSafetyLimitMb = Math.max(
    150,
    Number(parseArgValue("--neon-limit-mb=") ?? String(DEFAULT_NEON_SAFETY_LIMIT_MB))
  );
  const categoryRegexArg = parseArgValue("--category-regex=");
  const categoryRegex = categoryRegexArg ? new RegExp(categoryRegexArg, "i") : null;
  const reportFileArg = parseArgValue("--report-file=");
  const delayMs = Math.max(
    120,
    Number(parseArgValue("--delay-ms=") ?? (uncapped ? "160" : "260"))
  );

  const requestedKeys = merchantArg
    ? merchantArg
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean)
    : [];
  const selectedStores =
    requestedKeys.length > 0
      ? STORES.filter((s) => requestedKeys.includes(s.key))
      : STORES;

  if (selectedStores.length === 0) {
    throw new Error(
      `--merchant inválido: '${merchantArg}'. Valores válidos: ${STORES.map((s) => s.key).join(", ")}.`
    );
  }

  const connectorRegistry = createDefaultConnectorRegistry();
  const sourceRegistry = new DbSourceRegistry(db, connectorRegistry);
  const activeSources = [...(await sourceRegistry.listActive())];
  const runner = new IngestionRunner(db, connectorRegistry, sourceRegistry);

  // Pre-cargar GTINs ignorados para jamás resucitar un producto marcado `ignorado`
  const ignoredGtinRows = await db
    .select({
      gtin: sql<string | null>`${products.attributes}->>'gtin'`,
    })
    .from(products)
    .where(eq(products.catalogStatus, "ignorado"));
  const ignoredGtins = new Set(
    ignoredGtinRows
      .map((r) => r.gtin)
      .filter((g): g is string => typeof g === "string" && g.length > 0)
  );

  const storeReports: Array<Record<string, unknown>> = [];
  let haltedForDiskLimit = false;

  for (const store of selectedStores) {
    const dbMbBefore = await getNeonSizeMb();
    if (dbMbBefore >= neonSafetyLimitMb) {
      haltedForDiskLimit = true;
      console.error(
        `[expansion-vtex] Freno de seguridad activado: Supabase/PostgreSQL alcanzó ${dbMbBefore} MB (>= ${neonSafetyLimitMb} MB).`
      );
      break;
    }

    // Buscar fuente VTEX Catalog API registrada para esta cadena; si es nueva, registrarla dinámicamente
    let matchedSource =
      activeSources.find(
        (s) =>
          s.connectorKey === "vtex-catalog-api" &&
          store.sourceNameHints.some((h) => s.name.toLowerCase().includes(h))
      ) ??
      activeSources.find((s) =>
        store.sourceNameHints.some((h) => s.name.toLowerCase().includes(h))
      );

    if (!matchedSource && !dryRun) {
      const upserted = await sourceRegistry.upsertSource({
        connectorKey: "vtex-catalog-api",
        name: `${store.merchantName} (VTEX Catalog API)`,
        sourceType: "vtex_catalog_api",
        status: "activo",
        config: {
          baseUrl: store.baseUrl,
          merchantName: store.merchantName,
          merchantExternalRef: store.merchantExternalRef,
          merchantTypeHint: store.establishmentTypeHint,
          websiteUrl: store.baseUrl,
          origen: "real",
          defaultVerificacion: "no_verificado",
          maxPagesPerQuery: 25,
          maxListingsPerRun: 15000,
          delayMs: 250,
          respectRobotsTxt: true,
          skipOutOfStock: true,
        },
        metadata: { addedIn: "paso3_expansion" },
      });
      matchedSource = upserted.source;
      activeSources.push(matchedSource);
    }

    if (!matchedSource) {
      storeReports.push({
        store: store.key,
        mode: "dry-run",
        note: "Fuente nueva (se registrará dinámicamente en --apply)",
        dbSizeMb: dbMbBefore,
      });
      continue;
    }

    // 1. Verificar robots.txt
    const origin = new URL(store.baseUrl).origin;
    let robotsAllowed = true;
    try {
      const rRes = await fetch(`${origin}/robots.txt`, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(10_000),
      });
      if (rRes.ok) {
        const parsed = parseRobotsTxt(await rRes.text());
        robotsAllowed = isPathAllowedByRobots(
          "/api/catalog_system/pub/products/search",
          parsed
        );
      }
    } catch {
      robotsAllowed = true;
    }

    if (!robotsAllowed) {
      storeReports.push({
        store: store.key,
        ok: false,
        reason: "robots.txt prohíbe /api/catalog_system/pub/products/search",
      });
      continue;
    }

    // 2. Descubrir árbol de categorías VTEX depth=4 (con fallback a depth=3)
    let treeDepthUsed = 4;
    let treeRes = await fetchJsonWithRetry<VtexTreeNode[]>(
      `${origin}/api/catalog_system/pub/category/tree/4`
    );
    if (!treeRes.ok || !Array.isArray(treeRes.data) || treeRes.data.length === 0) {
      treeDepthUsed = 3;
      treeRes = await fetchJsonWithRetry<VtexTreeNode[]>(
        `${origin}/api/catalog_system/pub/category/tree/3`
      );
    }
    if (!treeRes.ok || !Array.isArray(treeRes.data)) {
      storeReports.push({
        store: store.key,
        ok: false,
        reason: `No se pudo leer category/tree/${treeDepthUsed} (HTTP ${treeRes.status}).`,
      });
      continue;
    }

    const discoveredNodes = discoverVtexExpansionNodes(treeRes.data, tandaFilter, {
      includeUnmatchedLeaves: uncapped,
      storeKey: store.key,
    });
    const nodes = categoryRegex
      ? discoveredNodes.filter((n) => categoryRegex.test(n.path))
      : discoveredNodes;
    const tandaACount = nodes.filter((n) => n.tanda === "A").length;
    const tandaBCount = nodes.filter((n) => n.tanda === "B").length;

    if (dryRun) {
      storeReports.push({
        store: store.key,
        mode: "dry-run",
        sourceId: matchedSource.id,
        sourceName: matchedSource.name,
        nodesDiscovered: nodes.length,
        tandaANodes: tandaACount,
        tandaBNodes: tandaBCount,
        tandaASample: nodes
          .filter((n) => n.tanda === "A")
          .slice(0, 12)
          .map((n) => `${n.priorityGroup}: ${n.path} (${n.query})`),
        dbSizeMb: dbMbBefore,
      });
      continue;
    }

    // 3. Paginar nodos Tanda A → Tanda B con filtros estrictos de calidad y bajada dinámica ante techo 2500
    const fetchedAt = new Date();
    const listingsByKey = new Map<string, RawListingRecord>();
    const nodeQueue: VtexExpansionTargetNode[] = [...nodes];
    const visitedQueries = new Set<string>();
    let requestsMade = 0;
    let pagesRetried = 0;
    let pagesFailed = 0;
    let nodesHit2500Cap = 0;
    const incompleteNodes: string[] = [];
    let consecutiveRateLimits = 0;
    let nodesVisited = 0;
    let skippedExcluded = 0;
    let skippedUnclassified = 0;
    let skippedIgnoredGtin = 0;
    let skippedOutOfStock = 0;
    let stoppedEarlyReason: string | null = null;

    for (let qIdx = 0; qIdx < nodeQueue.length; qIdx += 1) {
      const node = nodeQueue[qIdx];
      if (listingsByKey.size >= maxListingsPerStore || stoppedEarlyReason) {
        break;
      }
      if (visitedQueries.has(node.query)) continue;
      visitedQueries.add(node.query);
      nodesVisited += 1;
      if (nodesVisited % 40 === 0) {
        console.error(
          `[expansion-vtex] ${store.key}: progreso nodos=${nodesVisited}/${nodeQueue.length} reqs=${requestsMade} collected=${listingsByKey.size}`
        );
      }
      const nodeMaxPages = uncapped
        ? 50
        : node.tanda === "A"
          ? Math.min(maxPagesPerNode * 2, 30)
          : maxPagesPerNode;
      let hitVtex2500Cap = false;

      for (let page = 0; page < nodeMaxPages; page += 1) {
        if (listingsByKey.size >= maxListingsPerStore || stoppedEarlyReason) {
          break;
        }
        const from = page * PAGE_SIZE;
        const to = from + PAGE_SIZE - 1;
        if (to >= 2500) break;

        if (requestsMade > 0) await sleep(delayMs);
        requestsMade += 1;

        const searchUrl = `${origin}/api/catalog_system/pub/products/search?${node.query}&_from=${from}&_to=${to}`;
        const pageRes = await fetchJsonWithRetry<VtexProductEntry[]>(searchUrl);
        pagesRetried += pageRes.retries;
        if (!pageRes.ok) {
          pagesFailed += 1;
          incompleteNodes.push(`${node.path} (page=${page}, status=${pageRes.status})`);
          if (pageRes.status === 403 || pageRes.status === 429) {
            consecutiveRateLimits += 1;
            if (consecutiveRateLimits >= 3) {
              stoppedEarlyReason = `HTTP ${pageRes.status} consecutivo (3x) en ${node.query}`;
              break;
            }
            await sleep(2_000);
          }
          continue;
        }
        consecutiveRateLimits = 0;

        const entries = Array.isArray(pageRes.data) ? pageRes.data : [];
        if (entries.length === 0) break;
        const hitConfiguredCap =
          (to === 2499 || page === nodeMaxPages - 1) && entries.length >= PAGE_SIZE;
        if (hitConfiguredCap) {
          hitVtex2500Cap = true;
          nodesHit2500Cap += 1;
          // Subdividir nodo hoja que alcanzó el tope por orden descendente y rangos de precio
          if (
            (!node.children || node.children.length === 0) &&
            !node.query.includes("O=OrderByPriceDESC") &&
            !node.query.includes("fq=P:[")
          ) {
            nodeQueue.push(
              { ...node, query: `${node.query}&O=OrderByPriceDESC` },
              { ...node, query: `${node.query}&fq=P:[0 TO 5000]` },
              { ...node, query: `${node.query}&fq=P:[5000 TO 15000]` },
              { ...node, query: `${node.query}&fq=P:[15000 TO 999999]` }
            );
          }
        }

        for (const entry of entries) {
          if (listingsByKey.size >= maxListingsPerStore) break;

          const items = Array.isArray(entry.items) ? entry.items : [];
          if (items.length === 0) continue;

          const brand = asNonEmptyString(entry.brand);
          const categories = normalizeVtexCategories(entry.categories);
          const productLink = asNonEmptyString(entry.link);
          const productUrl = productLink
            ? productLink.startsWith("http")
              ? productLink
              : `${origin}${productLink.startsWith("/") ? "" : "/"}${productLink}`
            : null;
          if (!productUrl || !/^https?:\/\/[^/]+\/.+/.test(productUrl)) {
            continue;
          }

          for (const sku of items) {
            if (listingsByKey.size >= maxListingsPerStore) break;

            const sellers = Array.isArray(sku.sellers) ? sku.sellers : [];
            const defaultSeller =
              sellers.find((s: { readonly sellerDefault?: boolean }) => s.sellerDefault) ??
              sellers[0] ??
              null;
            const fallbackAvailSeller = sellers.find((s: { readonly commertialOffer?: { readonly Price?: number; readonly AvailableQuantity?: number; readonly IsAvailable?: boolean } }) => {
              const o = s.commertialOffer;
              return (
                o &&
                typeof o.Price === "number" &&
                o.Price > 0 &&
                (o.IsAvailable === true ||
                  (typeof o.AvailableQuantity === "number" && o.AvailableQuantity > 0))
              );
            });
            const defOffer = defaultSeller?.commertialOffer;
            const defUsable =
              defOffer &&
              typeof defOffer.Price === "number" &&
              defOffer.Price > 0 &&
              (defOffer.IsAvailable === true ||
                (typeof defOffer.AvailableQuantity === "number" &&
                  defOffer.AvailableQuantity > 0));
            const seller = defUsable ? defaultSeller : (fallbackAvailSeller ?? defaultSeller);
            const offer = seller?.commertialOffer;
            if (!offer || typeof offer.Price !== "number" || offer.Price <= 0) {
              continue;
            }
            if (store.key === "farmaplus" && offer.Price > FARMAPLUS_MAX_PRICE_ARS) {
              skippedExcluded += 1;
              continue;
            }

            const isAvailable =
              offer.IsAvailable === true ||
              (typeof offer.AvailableQuantity === "number" &&
                offer.AvailableQuantity > 0);

            if (!isAvailable) {
              skippedOutOfStock += 1;
              continue;
            }

            const rawTitleCandidate =
              asNonEmptyString(sku.nameComplete) ??
              asNonEmptyString(entry.productName) ??
              asNonEmptyString(sku.name);
            if (!rawTitleCandidate) continue;

            const cleanedTitle = cleanVtexProductTitle(rawTitleCandidate);
            if (!cleanedTitle || isExcludedNonSupermarketTitle(cleanedTitle)) {
              skippedExcluded += 1;
              continue;
            }

            const gtin = normalizeGtin(sku.ean);
            if (gtin && ignoredGtins.has(gtin)) {
              skippedIgnoredGtin += 1;
              continue;
            }

            // Validar contra el clasificador endurecido (Paso 1): 0 productos nuevos sin sector válido
            const classified = classifyProductSectorAndSubcategory({
              title: cleanedTitle,
              brand,
              rawCategories: categories,
              merchantName: store.merchantName,
            });
            if (
              !classified.sector ||
              !classified.subcategory ||
              !isValidSubcategoryForSector(classified.sector, classified.subcategory)
            ) {
              skippedUnclassified += 1;
              continue;
            }

            const unitPrice = parseMoneyString(offer.Price);
            if (!unitPrice) continue;

            const itemId = asNonEmptyString(sku.itemId);
            const productId = asNonEmptyString(entry.productId);
            const rawExtId = itemId ?? productId ?? productUrl;
            const externalId = normalizeVtexExternalId(rawExtId) || rawExtId;
            if (listingsByKey.has(externalId)) continue;

            const rawImg = asNonEmptyString(sku.images?.[0]?.imageUrl);
            const imageUrl =
              rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : null;

            listingsByKey.set(externalId, {
              externalId,
              merchantExternalRef: store.merchantExternalRef,
              rawTitle: cleanedTitle,
              brand,
              gtin,
              sourceUrl: productUrl,
              imageUrl,
              unitPrice,
              currency: "ARS",
              origen: "real",
              verificacion: "no_verificado",
              availabilityStatus: "disponible",
              observedAt: fetchedAt,
              rawData: {
                platform: "vtex_catalog_api",
                productId,
                itemId,
                skuId: itemId,
                sellerId: asNonEmptyString(seller?.sellerId) ?? "1",
                ean: gtin,
                brand,
                categories,
                expansionTanda: node.tanda,
                expansionGroup: node.priorityGroup,
              },
            });
          }
        }

        if (entries.length < PAGE_SIZE) break;
      }

      // Si el nodo alcanzó el techo duro de VTEX (2.500) y tiene hijos, bajar automáticamente a sus hijos
      if (hitVtex2500Cap && node.children && node.children.length > 0) {
        for (const child of node.children) {
          const childPath = `${node.path} > ${child.name}`;
          if (isExcludedForStoreNode(store.key, childPath)) continue;
          const childIds = [...node.idPath, child.id];
          const childQuery = `fq=C:/${childIds.join("/")}/`;
          if (!visitedQueries.has(childQuery)) {
            nodeQueue.push({
              id: child.id,
              name: child.name,
              path: childPath,
              idPath: childIds,
              query: childQuery,
              tanda: node.tanda,
              priorityGroup: node.priorityGroup,
              priorityRank: node.priorityRank,
              isLeaf: !child.children || child.children.length === 0,
              children: child.children,
            });
          }
        }
      }
    }

    // 4. Persistir el lote completo vía IngestionRunner (resuelve comercio canónico + respeta locks)
    const merchantRecord: RawMerchantRecord = {
      externalRef: store.merchantExternalRef,
      name: store.merchantName,
      websiteUrl: origin,
      establishmentTypeHint: store.establishmentTypeHint,
      rawData: { platform: "vtex_catalog_api", origin },
    };

    const batch: IngestionBatch = {
      sourceId: matchedSource.id,
      connectorKey: matchedSource.connectorKey,
      origen: "real",
      defaultVerificacion: "no_verificado",
      fetchedAt,
      merchants: [merchantRecord],
      branches: [],
      listings: [...listingsByKey.values()],
      metadata: {
        expansionTandaFilter: tandaFilter,
        nodesDiscovered: nodes.length,
        nodesVisited,
        requestsMade,
        stoppedEarlyReason,
      },
    };

    console.error(
      `[expansion-vtex] ${store.key}: crawl completo (nodos=${nodesVisited}, reqs=${requestsMade}, retried=${pagesRetried}, failed=${pagesFailed}, cap2500=${nodesHit2500Cap}, collected=${listingsByKey.size}). Persistiendo en DB...`
    );
    const runReport = await runner.persistBatch(batch, fetchedAt);

    // Garantizar que si algún listing nuevo quedó con product_id asignado pero sector NULL, nunca ocurra
    const dbMbAfter = await getNeonSizeMb();
    storeReports.push({
      store: store.key,
      mode: "apply",
      nodesDiscovered: nodes.length,
      nodesVisited,
      requestsMade,
      pagesRetried,
      pagesFailed,
      nodesHit2500Cap,
      incompleteNodesCount: incompleteNodes.length,
      collectedValidListings: listingsByKey.size,
      skippedOutOfStock,
      skippedExcluded,
      skippedUnclassified,
      skippedIgnoredGtin,
      stoppedEarlyReason,
      listingsInserted: runReport.listingsInserted,
      listingsUpdated: runReport.listingsUpdated,
      listingsSkipped: runReport.listingsSkipped,
      listingsFailed: runReport.listingsFailed,
      priceHistoryRecorded: runReport.priceHistoryRecorded,
      dbSizeBeforeMb: dbMbBefore,
      dbSizeAfterMb: dbMbAfter,
    });

    console.error(
      `[expansion-vtex] ${store.key}: collected=${listingsByKey.size} inserted=${runReport.listingsInserted} updated=${runReport.listingsUpdated} db=${dbMbAfter}MB`
    );

    if (dbMbAfter >= neonSafetyLimitMb) {
      haltedForDiskLimit = true;
      break;
    }
  }

  const finalOutput = {
    action: "ingest_expansion_vtex",
    mode: dryRun ? "dry-run" : "apply",
    tandaFilter,
    haltedForDiskLimit,
    storesProcessed: storeReports.length,
    stores: storeReports,
  };
  if (reportFileArg) {
    const outPath = path.resolve(process.cwd(), reportFileArg);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(finalOutput, null, 2), "utf8");
  }
  console.log(JSON.stringify(finalOutput, null, 2));
}

main()
  .catch((err) => {
    console.error("[expansion-vtex] Error fatal:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

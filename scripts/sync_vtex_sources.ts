import "dotenv/config";

import { closePool, db } from "@/modules/db";
import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  syncConnectorsToDb,
} from "@/modules/ingestion";
import {
  discoverVtexExpansionNodes,
  type VtexTreeNode,
} from "@/modules/ingestion/vtex-expansion";

const USER_AGENT = "ComparadorPreciosAR/1.0 (open price aggregator)";

export const VTEX_STORES = [
  { key: "carrefour", name: "Carrefour (VTEX Catalog API)", merchantName: "Carrefour", ref: "vtex:carrefour.com.ar", baseUrl: "https://www.carrefour.com.ar", hint: "supermercado", maxListings: 35000 },
  { key: "jumbo", name: "Jumbo Argentina (VTEX Catalog API)", merchantName: "Jumbo Argentina", ref: "vtex:jumbo.com.ar", baseUrl: "https://www.jumbo.com.ar", hint: "supermercado", maxListings: 30000 },
  { key: "disco", name: "Disco Argentina (VTEX Catalog API)", merchantName: "Disco Argentina", ref: "vtex:disco.com.ar", baseUrl: "https://www.disco.com.ar", hint: "supermercado", maxListings: 30000 },
  { key: "vea", name: "Vea Argentina (VTEX Catalog API)", merchantName: "Vea Argentina", ref: "vtex:vea.com.ar", baseUrl: "https://www.vea.com.ar", hint: "supermercado", maxListings: 30000 },
  { key: "masonline", name: "MasOnline (VTEX Catalog API)", merchantName: "MasOnline", ref: "vtex:masonline.com.ar", baseUrl: "https://www.masonline.com.ar", hint: "supermercado", maxListings: 30000 },
  { key: "dia", name: "Supermercados DIA (VTEX Catalog API)", merchantName: "Supermercados DIA", ref: "vtex:diaonline.supermercadosdia.com.ar", baseUrl: "https://diaonline.supermercadosdia.com.ar", hint: "supermercado", maxListings: 25000 },
  { key: "toledo", name: "Toledo Digital (VTEX Catalog API)", merchantName: "Toledo Digital", ref: "vtex:toledodigital.com.ar", baseUrl: "https://www.toledodigital.com.ar", hint: "supermercado", maxListings: 25000 },
  { key: "cordiez", name: "Cordiez (VTEX Catalog API)", merchantName: "Cordiez", ref: "vtex:cordiez.com.ar", baseUrl: "https://www.cordiez.com.ar", hint: "supermercado", maxListings: 25000 },
  { key: "josimar", name: "Josimar (VTEX Catalog API)", merchantName: "Josimar", ref: "vtex:josimar.com.ar", baseUrl: "https://www.josimar.com.ar", hint: "supermercado", maxListings: 25000 },
  { key: "farmaplus", name: "Farmaplus (VTEX Catalog API)", merchantName: "Farmaplus", ref: "vtex:farmaplus.com.ar", baseUrl: "https://www.farmaplus.com.ar", hint: "farmacia", maxListings: 25000 },
  { key: "puppis", name: "Puppis (VTEX Catalog API)", merchantName: "Puppis", ref: "vtex:puppis.com.ar", baseUrl: "https://www.puppis.com.ar", hint: "petshop", maxListings: 20000 },
  // 5 cadenas VTEX especializadas (alto overlap + carrito directo)
  { key: "farmacity", name: "Farmacity (VTEX Catalog API)", merchantName: "Farmacity", ref: "vtex:farmacity.com", baseUrl: "https://www.farmacity.com", hint: "farmacia", maxListings: 15000 },
  { key: "farmaonline", name: "Farmaonline (VTEX Catalog API)", merchantName: "Farmaonline", ref: "vtex:farmaonline.com", baseUrl: "https://www.farmaonline.com", hint: "farmacia", maxListings: 15000 },
  { key: "simplicity", name: "Simplicity (VTEX Catalog API)", merchantName: "Simplicity", ref: "vtex:simplicity.com.ar", baseUrl: "https://www.simplicity.com.ar", hint: "perfumeria", maxListings: 15000 },
  { key: "pigmento", name: "Perfumerías Pigmento (VTEX Catalog API)", merchantName: "Perfumerías Pigmento", ref: "vtex:perfumeriaspigmento.com.ar", baseUrl: "https://www.perfumeriaspigmento.com.ar", hint: "perfumeria", maxListings: 15000 },
  { key: "thefoodmarket", name: "The Food Market (VTEX Catalog API)", merchantName: "The Food Market", ref: "vtex:thefoodmarket.com.ar", baseUrl: "https://www.thefoodmarket.com.ar", hint: "especializado", maxListings: 15000 },
] as const;

const INCLUDE_UNMATCHED_LEAVES_KEYS = new Set([
  "farmaplus",
  "puppis",
  "farmacity",
  "farmaonline",
  "simplicity",
  "pigmento",
  "thefoodmarket",
]);

async function fetchCategoryTree(baseUrl: string): Promise<VtexTreeNode[]> {
  for (const depth of [4, 3]) {
    try {
      const res = await fetch(
        `${baseUrl}/api/catalog_system/pub/category/tree/${depth}`,
        {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as unknown;
        if (Array.isArray(json) && json.length > 0) {
          return json as VtexTreeNode[];
        }
      }
    } catch {
      // retry with lower depth
    }
  }
  return [];
}

async function main() {
  const registry = createDefaultConnectorRegistry();
  await syncConnectorsToDb(db, registry);
  const sourceRegistry = new DbSourceRegistry(db, registry);

  const summary: Array<{ store: string; queriesCount: number; maxListings: number }> = [];
  for (const st of VTEX_STORES) {
    const tree = await fetchCategoryTree(st.baseUrl);
    const nodes = discoverVtexExpansionNodes(tree, "all", {
      storeKey: st.key,
      includeUnmatchedLeaves: INCLUDE_UNMATCHED_LEAVES_KEYS.has(st.key),
    });
    const queries = [...new Set(nodes.map((n) => n.query))];

    await sourceRegistry.upsertSource({
      connectorKey: "vtex-catalog-api",
      name: st.name,
      sourceType: "vtex_catalog_api",
      status: "activo",
      config: {
        baseUrl: st.baseUrl,
        merchantName: st.merchantName,
        merchantExternalRef: st.ref,
        merchantTypeHint: st.hint,
        websiteUrl: st.baseUrl,
        origen: "real",
        defaultVerificacion: "no_verificado",
        ...(queries.length > 0 ? { queries } : {}),
        maxPagesPerQuery: 50,
        maxListingsPerRun: st.maxListings,
        delayMs: 200,
        respectRobotsTxt: true,
        skipOutOfStock: true,
      },
      metadata: {
        managedBy: "sync_vtex_sources",
        categoryQueriesCount: queries.length,
        syncedAt: new Date().toISOString(),
      },
    });
    summary.push({
      store: st.key,
      queriesCount: queries.length,
      maxListings: st.maxListings,
    });
  }
  console.log(JSON.stringify({ upsertedVtexSources: summary.length, summary }));
}

if (require.main === module) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closePool();
    });
}

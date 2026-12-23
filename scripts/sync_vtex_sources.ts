import "dotenv/config";

import { closePool, db } from "@/modules/db";
import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  syncConnectorsToDb,
} from "@/modules/ingestion";

const VTEX_STORES = [
  { name: "Carrefour (VTEX Catalog API)", merchantName: "Carrefour", ref: "vtex:carrefour.com.ar", baseUrl: "https://www.carrefour.com.ar", hint: "supermercado" },
  { name: "Jumbo Argentina (VTEX Catalog API)", merchantName: "Jumbo Argentina", ref: "vtex:jumbo.com.ar", baseUrl: "https://www.jumbo.com.ar", hint: "supermercado" },
  { name: "Disco Argentina (VTEX Catalog API)", merchantName: "Disco Argentina", ref: "vtex:disco.com.ar", baseUrl: "https://www.disco.com.ar", hint: "supermercado" },
  { name: "Vea Argentina (VTEX Catalog API)", merchantName: "Vea Argentina", ref: "vtex:vea.com.ar", baseUrl: "https://www.vea.com.ar", hint: "supermercado" },
  { name: "MasOnline (VTEX Catalog API)", merchantName: "MasOnline", ref: "vtex:masonline.com.ar", baseUrl: "https://www.masonline.com.ar", hint: "supermercado" },
  { name: "Supermercados DIA (VTEX Catalog API)", merchantName: "Supermercados DIA", ref: "vtex:diaonline.supermercadosdia.com.ar", baseUrl: "https://diaonline.supermercadosdia.com.ar", hint: "supermercado" },
  { name: "Toledo Digital (VTEX Catalog API)", merchantName: "Toledo Digital", ref: "vtex:toledodigital.com.ar", baseUrl: "https://www.toledodigital.com.ar", hint: "supermercado" },
  { name: "Cordiez (VTEX Catalog API)", merchantName: "Cordiez", ref: "vtex:cordiez.com.ar", baseUrl: "https://www.cordiez.com.ar", hint: "supermercado" },
  { name: "Josimar (VTEX Catalog API)", merchantName: "Josimar", ref: "vtex:josimar.com.ar", baseUrl: "https://www.josimar.com.ar", hint: "supermercado" },
  { name: "Farmaplus (VTEX Catalog API)", merchantName: "Farmaplus", ref: "vtex:farmaplus.com.ar", baseUrl: "https://www.farmaplus.com.ar", hint: "farmacia" },
  { name: "Puppis (VTEX Catalog API)", merchantName: "Puppis", ref: "vtex:puppis.com.ar", baseUrl: "https://www.puppis.com.ar", hint: "petshop" },
] as const;

async function main() {
  const registry = createDefaultConnectorRegistry();
  await syncConnectorsToDb(db, registry);
  const sourceRegistry = new DbSourceRegistry(db, registry);

  let upserted = 0;
  for (const st of VTEX_STORES) {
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
        maxPagesPerQuery: 25,
        maxListingsPerRun: 15000,
        delayMs: 250,
        respectRobotsTxt: true,
        skipOutOfStock: true,
      },
      metadata: { managedBy: "sync_vtex_sources" },
    });
    upserted += 1;
  }
  console.log(JSON.stringify({ upsertedVtexSources: upserted }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

import "dotenv/config";

import { closePool, db } from "@/modules/db";
import {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  syncConnectorsToDb,
} from "@/modules/ingestion";
import { sql } from "drizzle-orm";

/**
 * Da de alta las 8 fuentes reales no-VTEX (`woocommerce-store-api` y `web-jsonld-refresh`)
 * y migra sus ~716 `listings` desde `master-csv-restore` hacia su fuente real,
 * sin borrar `master-csv-restore` ni tocar `price_history`.
 *
 * Uso:
 *   npx tsx scripts/sync_non_vtex_sources.ts --dry-run
 *   npx tsx scripts/sync_non_vtex_sources.ts --apply
 */

const NON_VTEX_SOURCES = [
  {
    connectorKey: "woocommerce-store-api",
    sourceType: "woocommerce_store_api",
    name: "Kiosco.ar (WooCommerce Store API)",
    merchantName: "Kiosco.ar",
    merchantExternalRef: "kiosco-ar",
    baseUrl: "https://kiosco.ar",
    hint: "kiosco",
    config: {
      baseUrl: "https://kiosco.ar",
      merchantName: "Kiosco.ar",
      merchantExternalRef: "kiosco-ar",
      merchantTypeHint: "kiosco",
      websiteUrl: "https://kiosco.ar",
      origen: "real",
      defaultVerificacion: "no_verificado",
      perPage: 100,
      maxPages: 15,
      delayMs: 300,
      timeoutMs: 12000,
    },
  },
  {
    connectorKey: "woocommerce-store-api",
    sourceType: "woocommerce_store_api",
    name: "Dietética Mari (WooCommerce Store API)",
    merchantName: "Dietética Mari",
    merchantExternalRef: "dietetica-mari",
    baseUrl: "https://dieteticamari.com",
    hint: "dietetica",
    config: {
      baseUrl: "https://dieteticamari.com",
      merchantName: "Dietética Mari",
      merchantExternalRef: "dietetica-mari",
      merchantTypeHint: "dietetica",
      websiteUrl: "https://dieteticamari.com",
      origen: "real",
      defaultVerificacion: "no_verificado",
      perPage: 100,
      maxPages: 15,
      delayMs: 300,
      timeoutMs: 12000,
    },
  },
  {
    connectorKey: "woocommerce-store-api",
    sourceType: "woocommerce_store_api",
    name: "Compañía de Golosinas (WooCommerce Store API)",
    merchantName: "Compañía de Golosinas",
    merchantExternalRef: "compania-de-golosinas",
    baseUrl: "https://companiadegolosinas.com",
    hint: "kiosco",
    config: {
      baseUrl: "https://companiadegolosinas.com",
      merchantName: "Compañía de Golosinas",
      merchantExternalRef: "compania-de-golosinas",
      merchantTypeHint: "kiosco",
      websiteUrl: "https://companiadegolosinas.com",
      origen: "real",
      defaultVerificacion: "no_verificado",
      perPage: 100,
      maxPages: 2,
      delayMs: 300,
      timeoutMs: 12000,
    },
  },
  {
    connectorKey: "web-jsonld-refresh",
    sourceType: "web_jsonld_refresh",
    name: "Distribuidora Pop (Web JSON-LD)",
    merchantName: "Distribuidora Pop",
    merchantExternalRef: "distribuidora-pop",
    baseUrl: "https://www.distribuidorapop.com.ar",
    hint: "distribuidora",
    config: {
      baseUrl: "https://www.distribuidorapop.com.ar",
      merchantName: "Distribuidora Pop",
      merchantExternalRef: "distribuidora-pop",
      merchantTypeHint: "distribuidora",
      websiteUrl: "https://www.distribuidorapop.com.ar",
      origen: "real",
      defaultVerificacion: "no_verificado",
      delayMs: 350,
      timeoutMs: 12000,
      maxUrlsPerRun: 250,
      respectRobotsTxt: true,
    },
  },
  {
    connectorKey: "web-jsonld-refresh",
    sourceType: "web_jsonld_refresh",
    name: "Timoteo Pet Shop (TiendaNube JSON-LD)",
    merchantName: "Timoteo Pet Shop",
    merchantExternalRef: "timoteo-pet-shop",
    baseUrl: "https://www.timoteopetshop.com",
    hint: "petshop",
    config: {
      baseUrl: "https://www.timoteopetshop.com",
      merchantName: "Timoteo Pet Shop",
      merchantExternalRef: "timoteo-pet-shop",
      merchantTypeHint: "petshop",
      websiteUrl: "https://www.timoteopetshop.com",
      origen: "real",
      defaultVerificacion: "no_verificado",
      delayMs: 300,
      timeoutMs: 12000,
      maxUrlsPerRun: 200,
      respectRobotsTxt: true,
    },
  },
  {
    connectorKey: "web-jsonld-refresh",
    sourceType: "web_jsonld_refresh",
    name: "Dietética Callao (TiendaNube JSON-LD)",
    merchantName: "Dietética Callao",
    merchantExternalRef: "dietetica-callao",
    baseUrl: "https://www.dieteticacallao.com.ar",
    hint: "dietetica",
    config: {
      baseUrl: "https://www.dieteticacallao.com.ar",
      merchantName: "Dietética Callao",
      merchantExternalRef: "dietetica-callao",
      merchantTypeHint: "dietetica",
      websiteUrl: "https://www.dieteticacallao.com.ar",
      origen: "real",
      defaultVerificacion: "no_verificado",
      delayMs: 300,
      timeoutMs: 12000,
      maxUrlsPerRun: 200,
      respectRobotsTxt: true,
    },
  },
  {
    connectorKey: "web-jsonld-refresh",
    sourceType: "web_jsonld_refresh",
    name: "Dietética Lo de Pérez (TiendaNube JSON-LD)",
    merchantName: "Dietética Lo de Pérez",
    merchantExternalRef: "dietetica-lo-de-perez",
    baseUrl: "https://www.lodeperez.com",
    hint: "dietetica",
    config: {
      baseUrl: "https://www.lodeperez.com",
      merchantName: "Dietética Lo de Pérez",
      merchantExternalRef: "dietetica-lo-de-perez",
      merchantTypeHint: "dietetica",
      websiteUrl: "https://www.lodeperez.com",
      origen: "real",
      defaultVerificacion: "no_verificado",
      delayMs: 300,
      timeoutMs: 12000,
      maxUrlsPerRun: 200,
      respectRobotsTxt: true,
    },
  },
  {
    connectorKey: "web-jsonld-refresh",
    sourceType: "web_jsonld_refresh",
    name: "Nutrican (TiendaNube JSON-LD)",
    merchantName: "Nutrican",
    merchantExternalRef: "nutrican",
    baseUrl: "https://www.nutrican.com.ar",
    hint: "petshop",
    config: {
      baseUrl: "https://www.nutrican.com.ar",
      merchantName: "Nutrican",
      merchantExternalRef: "nutrican",
      merchantTypeHint: "petshop",
      websiteUrl: "https://www.nutrican.com.ar",
      origen: "real",
      defaultVerificacion: "no_verificado",
      delayMs: 300,
      timeoutMs: 12000,
      maxUrlsPerRun: 100,
      respectRobotsTxt: true,
    },
  },
] as const;

function normalizeHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return null;
  }
}

async function main() {
  const apply = process.argv.includes("--apply");

  const masterRes = await db.execute(sql`
    SELECT s.id
    FROM sources s
    JOIN connectors c ON c.id = s.connector_id
    WHERE c.key = 'master-csv-restore'
    LIMIT 1
  `);
  const masterSourceId = (masterRes.rows[0] as { id?: string } | undefined)?.id ?? null;

  const merchantRows = await db.execute(sql`
    SELECT m.id, m.name, m.website_url, COUNT(l.id)::int AS listings_count
    FROM merchants m
    JOIN listings l ON l.merchant_id = m.id
    WHERE (${masterSourceId}::uuid IS NULL OR l.source_id = ${masterSourceId}::uuid)
    GROUP BY m.id, m.name, m.website_url
  `);
  const merchantByHost = new Map<
    string,
    { id: string; name: string; listingsCount: number }
  >();
  for (const r of merchantRows.rows as Array<{
    id: string;
    name: string;
    website_url: string | null;
    listings_count: number;
  }>) {
    const h = normalizeHost(r.website_url);
    if (h) merchantByHost.set(h, { id: r.id, name: r.name, listingsCount: r.listings_count });
  }

  const registry = createDefaultConnectorRegistry();
  const sourceRegistry = new DbSourceRegistry(db, registry);
  if (apply) {
    await syncConnectorsToDb(db, registry);
  }

  const report: Array<{
    store: string;
    connector: string;
    plannedListings: number;
    migratedListings: number;
  }> = [];

  for (const st of NON_VTEX_SOURCES) {
    const host = normalizeHost(st.baseUrl)!;
    const m = merchantByHost.get(host);
    let migratedListings = 0;

    if (apply) {
      const upserted = await sourceRegistry.upsertSource({
        connectorKey: st.connectorKey,
        name: st.name,
        sourceType: st.sourceType,
        status: "activo",
        config: st.config,
        metadata: {
          managedBy: "sync_non_vtex_sources",
          syncedAt: new Date().toISOString(),
        },
      });
      if (masterSourceId && m) {
        const upd = await db.execute(sql`
          UPDATE listings
          SET source_id = ${upserted.source.id}::uuid
          WHERE source_id = ${masterSourceId}::uuid
            AND merchant_id = ${m.id}::uuid
        `);
        migratedListings = Number(upd.rowCount ?? m.listingsCount);
      }
    }

    report.push({
      store: st.merchantName,
      connector: st.connectorKey,
      plannedListings: m?.listingsCount ?? 0,
      migratedListings,
    });
  }

  console.log(
    JSON.stringify({
      mode: apply ? "apply" : "dry-run",
      sourcesCount: report.length,
      totalPlanned: report.reduce((a, b) => a + b.plannedListings, 0),
      totalMigrated: report.reduce((a, b) => a + b.migratedListings, 0),
      report,
    })
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import type { DataOrigin, VerificationStatus } from "@/modules/db/schema";

import type {
  ConfigValidationResult,
  ConnectorAdapter,
  ConnectorMetadata,
  IngestionBatch,
  IngestionContext,
  RawListingRecord,
  RawMerchantRecord,
  SourceConfig,
} from "../contracts";
import {
  asNonEmptyString,
  decodeHtmlEntities,
  type FetchLike,
  isPlainObject,
  isValidOrigin,
  isValidVerification,
  normalizeGtin,
  parseAvailabilityStatus,
  parseCsvRecords,
  parseMoneyString,
} from "./helpers";
import { validateOutboundUrl } from "./ssrf";

export interface CsvSnapshotConfig extends SourceConfig {
  readonly merchantName: string;
  readonly merchantExternalRef: string;
  readonly merchantTypeHint?: string;
  readonly websiteUrl?: string;
  readonly origen: DataOrigin;
  readonly defaultVerificacion: VerificationStatus;
  /** Ruta local relativa al repo o URL HTTP(S) de un snapshot CSV. */
  readonly csvPath?: string;
  readonly csvUrl?: string;
  /** Último SHA-256 procesado; si el contenido no cambió, omite escrituras y no infla `price_history`. */
  readonly lastChecksum?: string | null;
  readonly delimiter?: string;
  readonly timeoutMs?: number;
}

export function computeSnapshotChecksum(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Adaptador dedicado para tiendas no-VTEX (catálogo por snapshot CSV / carga manual o semanal).
 * Valida checksum SHA-256 del archivo para evitar re-escribir o inflar `price_history` cuando no hubo cambios.
 */
export class CsvSnapshotAdapter implements ConnectorAdapter<CsvSnapshotConfig> {
  public readonly metadata: ConnectorMetadata = {
    key: "csv-snapshot",
    name: "Adaptador Catálogo Snapshot CSV (No-VTEX)",
    version: "1.0.0",
    protocol: "csv_snapshot",
    description:
      "Importa snapshots CSV de tiendas no-VTEX con validación de checksum SHA-256 para no inflar price_history sin cambios.",
  };

  private readonly fetchFn: FetchLike;
  private readonly allowPrivateHostsForTest: boolean;

  constructor(deps?: {
    readonly fetchFn?: FetchLike;
    readonly allowPrivateHostsForTest?: boolean;
  }) {
    this.fetchFn = deps?.fetchFn ?? fetch;
    this.allowPrivateHostsForTest = deps?.allowPrivateHostsForTest ?? false;
  }

  public validateConfig(config: unknown): ConfigValidationResult {
    const errors: string[] = [];
    if (!isPlainObject(config)) {
      return { valid: false, errors: ["config debe ser un objeto JSON."] };
    }
    if (!asNonEmptyString(config.merchantName)) {
      errors.push("merchantName es obligatorio.");
    }
    if (!asNonEmptyString(config.merchantExternalRef)) {
      errors.push("merchantExternalRef es obligatorio.");
    }
    if (!isValidOrigin(config.origen)) {
      errors.push("origen debe ser 'real' o 'prueba'.");
    }
    if (!isValidVerification(config.defaultVerificacion)) {
      errors.push("defaultVerificacion es obligatorio.");
    }
    const csvPath = asNonEmptyString(config.csvPath);
    const csvUrl = asNonEmptyString(config.csvUrl);
    if (!csvPath && !csvUrl) {
      errors.push("Debe especificar csvPath o csvUrl.");
    }
    if (csvUrl) {
      const ssrf = validateOutboundUrl(csvUrl, {
        allowPrivateHostsForTest: this.allowPrivateHostsForTest,
      });
      if (!ssrf.valid) errors.push(ssrf.reason ?? "csvUrl inválida.");
    }
    return { valid: errors.length === 0, errors };
  }

  public async fetchBatch(
    context: IngestionContext<CsvSnapshotConfig>
  ): Promise<IngestionBatch> {
    const cfg = context.source.config;
    const validation = this.validateConfig(cfg);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida en csv-snapshot: ${validation.errors.join("; ")}`
      );
    }

    let csvText = "";
    if (cfg.csvUrl) {
      const res = await this.fetchFn(cfg.csvUrl, {
        method: "GET",
        headers: {
          "User-Agent": "ComparadorPreciosAR/1.0 (csv-snapshot)",
          Accept: "text/csv,text/plain,*/*",
        },
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 15_000),
      });
      if (!res.ok) {
        throw new Error(`csv-snapshot HTTP ${res.status} al leer ${cfg.csvUrl}`);
      }
      csvText = await res.text();
    } else if (cfg.csvPath) {
      const resolvedPath = path.isAbsolute(cfg.csvPath)
        ? cfg.csvPath
        : path.resolve(process.cwd(), cfg.csvPath);
      csvText = await fs.readFile(resolvedPath, "utf8");
    }

    const checksum = computeSnapshotChecksum(csvText);
    const fetchedAt = new Date();
    const merchant: RawMerchantRecord = {
      externalRef: cfg.merchantExternalRef.trim(),
      name: cfg.merchantName.trim(),
      websiteUrl: cfg.websiteUrl?.trim() || null,
      establishmentTypeHint: cfg.merchantTypeHint?.trim() || "especializado",
      rawData: {
        platform: "csv_snapshot",
        snapshotChecksum: checksum,
      },
    };

    if (cfg.lastChecksum && cfg.lastChecksum === checksum) {
      return {
        sourceId: context.source.id,
        connectorKey: this.metadata.key,
        origen: cfg.origen,
        defaultVerificacion: cfg.defaultVerificacion,
        fetchedAt,
        merchants: [merchant],
        branches: [],
        listings: [],
        metadata: {
          unchangedChecksum: true,
          checksum,
          rowsParsed: 0,
        },
      };
    }

    const records = parseCsvRecords(csvText, cfg.delimiter ?? ",");
    const listings: RawListingRecord[] = [];
    for (const row of records) {
      const rawTitle = decodeHtmlEntities(
        asNonEmptyString(row.raw_title ?? row.title ?? row.name) ?? ""
      ).trim();
      const unitPrice = parseMoneyString(row.unit_price ?? row.price);
      if (!rawTitle || !unitPrice || Number(unitPrice) <= 0) continue;

      const sourceUrl = asNonEmptyString(row.source_url ?? row.url);
      const externalId =
        asNonEmptyString(row.external_id ?? row.sku) ?? sourceUrl;
      const gtin = normalizeGtin(row.gtin ?? row.ean);
      const brand = asNonEmptyString(row.brand);
      const rawImg = asNonEmptyString(row.image_url);
      const imageUrl = rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : null;

      listings.push({
        externalId,
        merchantExternalRef: merchant.externalRef,
        gtin,
        brand,
        rawTitle,
        rawDescription: null,
        sourceUrl,
        imageUrl,
        unitPrice,
        currency: (asNonEmptyString(row.currency) ?? "ARS").toUpperCase(),
        origen: cfg.origen,
        verificacion: cfg.defaultVerificacion,
        availabilityStatus: parseAvailabilityStatus(
          row.availability_status ?? row.availability ?? "disponible"
        ),
        observedAt: fetchedAt,
        rawData: {
          platform: "csv_snapshot",
          snapshotMode: "csv_snapshot",
          snapshotChecksum: checksum,
          ...(gtin ? { gtin } : {}),
          ...(brand ? { brand } : {}),
        },
      });
    }

    return {
      sourceId: context.source.id,
      connectorKey: this.metadata.key,
      origen: cfg.origen,
      defaultVerificacion: cfg.defaultVerificacion,
      fetchedAt,
      merchants: [merchant],
      branches: [],
      listings,
      metadata: {
        unchangedChecksum: false,
        checksum,
        rowsParsed: records.length,
        listingsCollected: listings.length,
      },
    };
  }
}

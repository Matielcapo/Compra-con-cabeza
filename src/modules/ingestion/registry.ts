import { and, eq } from "drizzle-orm";

import type { Database } from "@/modules/db";
import {
  connectors,
  sources,
  type SourceStatus,
} from "@/modules/db/schema";

import {
  CsvSnapshotAdapter,
  type FetchLike,
  PublicApiAdapter,
  SchemaOrgJsonLdAdapter,
  SepaZipAdapter,
  SitemapJsonLdAdapter,
  StructuredFeedAdapter,
  VtexCatalogApiAdapter,
  WebJsonLdRefreshAdapter,
  WooCommerceStoreApiAdapter,
} from "./adapters";
import type {
  ConnectorAdapter,
  ConnectorMetadata,
  ConnectorRegistryContract,
  SourceConfig,
  SourceDescriptor,
  SourceRegistryContract,
} from "./contracts";

export type IngestionDbExecutor = Pick<
  Database,
  "select" | "insert" | "update" | "delete"
> &
  Partial<Pick<Database, "execute">>;

/**
 * Registro dinámico en memoria de adaptadores de protocolo (`ConnectorAdapter`).
 * Permite registrar o reemplazar conectores sin modificar los módulos centrales.
 */
export class InMemoryConnectorRegistry implements ConnectorRegistryContract {
  private readonly adapters = new Map<string, ConnectorAdapter>();

  public register<TConfig extends SourceConfig = SourceConfig>(
    adapter: ConnectorAdapter<TConfig>
  ): void {
    const key = adapter.metadata.key.trim();
    if (key.length === 0) {
      throw new Error("La clave del conector (`metadata.key`) no puede estar vacía.");
    }
    if (this.adapters.has(key)) {
      throw new Error(
        `Ya existe un adaptador registrado con la clave '${key}'. Desregistralo primero si querés reemplazarlo.`
      );
    }
    this.adapters.set(key, adapter as unknown as ConnectorAdapter);
  }

  public unregister(connectorKey: string): boolean {
    return this.adapters.delete(connectorKey);
  }

  public get(connectorKey: string): ConnectorAdapter | undefined {
    return this.adapters.get(connectorKey);
  }

  public has(connectorKey: string): boolean {
    return this.adapters.has(connectorKey);
  }

  public list(): readonly ConnectorMetadata[] {
    return [...this.adapters.values()].map((adapter) => adapter.metadata);
  }
}

/**
 * Crea un registro con los adaptadores enchufables estándar cargados,
 * abierto para sumar nuevos protocolos vía `registry.register(...)`.
 */
export function createDefaultConnectorRegistry(deps?: {
  readonly fetchFn?: FetchLike;
}): InMemoryConnectorRegistry {
  const registry = new InMemoryConnectorRegistry();
  registry.register(new SchemaOrgJsonLdAdapter(deps));
  registry.register(new StructuredFeedAdapter(deps));
  registry.register(new PublicApiAdapter(deps));
  registry.register(new SepaZipAdapter(deps));
  registry.register(new WooCommerceStoreApiAdapter(deps));
  registry.register(new SitemapJsonLdAdapter(deps));
  registry.register(new VtexCatalogApiAdapter(deps));
  registry.register(new CsvSnapshotAdapter(deps));
  registry.register(new WebJsonLdRefreshAdapter(deps));
  return registry;
}

/**
 * Sincroniza (upsert idempotente por `key`) un conector en la tabla `connectors`.
 */
export async function syncConnectorMetadataToDb(
  executor: IngestionDbExecutor,
  metadata: ConnectorMetadata
): Promise<{ id: string; key: string; protocol: string; version: string }> {
  const now = new Date();
  const [row] = await executor
    .insert(connectors)
    .values({
      key: metadata.key,
      name: metadata.name,
      version: metadata.version,
      protocol: metadata.protocol,
      isActive: true,
      metadata: metadata.description ? { description: metadata.description } : {},
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: connectors.key,
      set: {
        name: metadata.name,
        version: metadata.version,
        protocol: metadata.protocol,
        isActive: true,
        metadata: metadata.description
          ? { description: metadata.description }
          : {},
        updatedAt: now,
      },
    })
    .returning({
      id: connectors.id,
      key: connectors.key,
      protocol: connectors.protocol,
      version: connectors.version,
    });

  return row;
}

/**
 * Sincroniza todos los conectores actualmente cargados en el registro en memoria hacia PostgreSQL.
 */
export async function syncConnectorsToDb(
  executor: IngestionDbExecutor,
  registry: ConnectorRegistryContract
): Promise<Array<{ id: string; key: string; protocol: string; version: string }>> {
  const results: Array<{
    id: string;
    key: string;
    protocol: string;
    version: string;
  }> = [];
  for (const metadata of registry.list()) {
    results.push(await syncConnectorMetadataToDb(executor, metadata));
  }
  return results;
}

export interface RegisterDynamicSourceInput<
  TConfig extends SourceConfig = SourceConfig,
> {
  readonly connectorKey: string;
  readonly name: string;
  readonly sourceType: string;
  readonly config: TConfig;
  readonly status?: SourceStatus;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Implementación sobre PostgreSQL de `SourceRegistryContract`.
 * Permite dar de alta y consultar fuentes dinámicas vinculadas a conectores existentes
 * validando `source.config` con el adaptador antes de persistir.
 */
export class DbSourceRegistry implements SourceRegistryContract {
  constructor(
    private readonly executor: IngestionDbExecutor,
    private readonly connectorRegistry: ConnectorRegistryContract
  ) {}

  /**
   * Registra dinámicamente una nueva fuente vinculada a un conector existente
   * sin modificar ningún módulo central.
   */
  public async registerSource<TConfig extends SourceConfig = SourceConfig>(
    input: RegisterDynamicSourceInput<TConfig>
  ): Promise<SourceDescriptor<TConfig>> {
    const adapter = this.connectorRegistry.get(input.connectorKey);
    if (!adapter) {
      throw new Error(
        `No existe un adaptador registrado en memoria para connectorKey='${input.connectorKey}'.`
      );
    }

    const validation = adapter.validateConfig(input.config);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para la fuente '${input.name}' (${input.connectorKey}): ${validation.errors.join(" ")}`
      );
    }

    // Garantizar que el conector exista en tabla `connectors`
    const dbConnector = await syncConnectorMetadataToDb(
      this.executor,
      adapter.metadata
    );

    const [created] = await this.executor
      .insert(sources)
      .values({
        connectorId: dbConnector.id,
        name: input.name.trim(),
        sourceType: input.sourceType.trim(),
        config: input.config,
        status: input.status ?? "activo",
        metadata: input.metadata ?? {},
      })
      .returning();

    return {
      id: created.id,
      connectorKey: dbConnector.key,
      name: created.name,
      sourceType: created.sourceType,
      status: created.status,
      config: created.config as TConfig,
      metadata: created.metadata,
    };
  }

  /**
   * Registra o actualiza idempotente una fuente dinámica por `(connectorKey, name)`
   * validando `source.config` contra el adaptador registrado.
   */
  public async upsertSource<TConfig extends SourceConfig = SourceConfig>(
    input: RegisterDynamicSourceInput<TConfig>
  ): Promise<{ source: SourceDescriptor<TConfig>; action: "created" | "updated" }> {
    const adapter = this.connectorRegistry.get(input.connectorKey);
    if (!adapter) {
      throw new Error(
        `No existe un adaptador registrado en memoria para connectorKey='${input.connectorKey}'.`
      );
    }

    const validation = adapter.validateConfig(input.config);
    if (!validation.valid) {
      throw new Error(
        `Configuración inválida para la fuente '${input.name}' (${input.connectorKey}): ${validation.errors.join(" ")}`
      );
    }

    const dbConnector = await syncConnectorMetadataToDb(
      this.executor,
      adapter.metadata
    );
    const trimmedName = input.name.trim();

    const existingRows = await this.executor
      .select()
      .from(sources)
      .where(
        and(
          eq(sources.connectorId, dbConnector.id),
          eq(sources.name, trimmedName)
        )
      )
      .limit(1);

    const existing = existingRows[0];
    if (existing) {
      const [updated] = await this.executor
        .update(sources)
        .set({
          sourceType: input.sourceType.trim(),
          config: input.config,
          status: input.status ?? existing.status,
          metadata: input.metadata ?? existing.metadata,
          updatedAt: new Date(),
        })
        .where(eq(sources.id, existing.id))
        .returning();

      return {
        action: "updated",
        source: {
          id: updated.id,
          connectorKey: dbConnector.key,
          name: updated.name,
          sourceType: updated.sourceType,
          status: updated.status,
          config: updated.config as TConfig,
          metadata: updated.metadata,
        },
      };
    }

    const created = await this.registerSource(input);
    return { action: "created", source: created };
  }

  public async getById(sourceId: string): Promise<SourceDescriptor | null> {
    const rows = await this.executor
      .select({
        id: sources.id,
        connectorKey: connectors.key,
        name: sources.name,
        sourceType: sources.sourceType,
        status: sources.status,
        config: sources.config,
        metadata: sources.metadata,
      })
      .from(sources)
      .innerJoin(connectors, eq(sources.connectorId, connectors.id))
      .where(eq(sources.id, sourceId))
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    return {
      id: row.id,
      connectorKey: row.connectorKey,
      name: row.name,
      sourceType: row.sourceType,
      status: row.status,
      config: row.config,
      metadata: row.metadata,
    };
  }

  public async listByConnectorKey(
    connectorKey: string
  ): Promise<readonly SourceDescriptor[]> {
    const rows = await this.executor
      .select({
        id: sources.id,
        connectorKey: connectors.key,
        name: sources.name,
        sourceType: sources.sourceType,
        status: sources.status,
        config: sources.config,
        metadata: sources.metadata,
      })
      .from(sources)
      .innerJoin(connectors, eq(sources.connectorId, connectors.id))
      .where(eq(connectors.key, connectorKey));

    return rows.map((row) => ({
      id: row.id,
      connectorKey: row.connectorKey,
      name: row.name,
      sourceType: row.sourceType,
      status: row.status,
      config: row.config,
      metadata: row.metadata,
    }));
  }

  public async listActive(): Promise<readonly SourceDescriptor[]> {
    const rows = await this.executor
      .select({
        id: sources.id,
        connectorKey: connectors.key,
        name: sources.name,
        sourceType: sources.sourceType,
        status: sources.status,
        config: sources.config,
        metadata: sources.metadata,
      })
      .from(sources)
      .innerJoin(connectors, eq(sources.connectorId, connectors.id))
      .where(and(eq(sources.status, "activo"), eq(connectors.isActive, true)));

    return rows.map((row) => ({
      id: row.id,
      connectorKey: row.connectorKey,
      name: row.name,
      sourceType: row.sourceType,
      status: row.status,
      config: row.config,
      metadata: row.metadata,
    }));
  }
}

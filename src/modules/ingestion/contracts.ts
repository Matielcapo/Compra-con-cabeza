/**
 * Contratos base de extensibilidad para el módulo de ingesta (Fase 1).
 *
 * Restricción de Fase 1:
 * - Este archivo contiene ÚNICAMENTE contratos/interfaces TypeScript.
 * - NO contiene implementaciones de adaptadores, parsers, scrapers ni clientes externos.
 *
 * Objetivo para Fase 2+:
 * - Permitir registrar nuevos comercios y fuentes usando conectores existentes sin tocar el núcleo.
 * - Permitir enchufar nuevos adaptadores de protocolo implementando `ConnectorAdapter`.
 */

import type {
  AvailabilityStatus,
  DataOrigin,
  DeliveryModality,
  ShippingCostType,
  SourceStatus,
  VerificationStatus,
} from "@/modules/db/schema/enums";

/**
 * Identificador abierto de protocolo de conector (extensible sin enum cerrado).
 * Ejemplos futuros: "feed_estructurado", "schema_org", "api_publica", "archivo_tabular", etc.
 */
export type ConnectorProtocol = string;

/**
 * Metadatos declarativos de un adaptador/conector enchufable.
 */
export interface ConnectorMetadata {
  /** Clave única estable del conector (debe coincidir con `connectors.key`). */
  readonly key: string;
  /** Nombre legible del conector. */
  readonly name: string;
  /** Versión semántica del adaptador. */
  readonly version: string;
  /** Protocolo o mecanismo de extracción/recepción soportado. */
  readonly protocol: ConnectorProtocol;
  /** Descripción opcional de capacidades o requisitos del conector. */
  readonly description?: string;
}

/**
 * Configuración arbitraria y tipable de una fuente concreta vinculada a un conector.
 */
export type SourceConfig = Record<string, unknown>;

/**
 * Descriptor en tiempo de ejecución de una fuente registrada dinámicamente en BD.
 */
export interface SourceDescriptor<TConfig extends SourceConfig = SourceConfig> {
  readonly id: string;
  readonly connectorKey: string;
  readonly name: string;
  readonly sourceType: string;
  readonly status: SourceStatus;
  readonly config: TConfig;
  readonly metadata: Record<string, unknown>;
}

/**
 * Resultado de validación de configuración específica de un conector.
 */
export interface ConfigValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/**
 * Registro crudo de comercio provisto por una fuente externa.
 * Preserva `rawData` intacto y no asume listas fijas ni clasificación previa.
 */
export interface RawMerchantRecord {
  readonly externalRef?: string | null;
  readonly name: string;
  readonly legalName?: string | null;
  readonly taxId?: string | null;
  readonly websiteUrl?: string | null;
  readonly establishmentTypeHint?: string | null;
  readonly rawData: Record<string, unknown>;
}

/**
 * Registro crudo de sucursal o punto físico/zona de cobertura de un comercio.
 */
export interface RawBranchRecord {
  readonly merchantExternalRef?: string | null;
  readonly name?: string | null;
  readonly addressLine?: string | null;
  readonly locality?: string | null;
  readonly province?: string | null;
  readonly postalCode?: string | null;
  readonly countryCode?: string;
  readonly latitude?: number | null;
  readonly longitude?: number | null;
  readonly coverageRadiusMeters?: number | null;
  readonly rawData: Record<string, unknown>;
}

/**
 * Escala mayorista por volumen asociada a una publicación cruda.
 */
export interface RawVolumeTierRecord {
  readonly minQuantity: number;
  readonly maxQuantity?: number | null;
  readonly unitPrice: string;
}

/**
 * Opción de entrega cruda asociada a un comercio o publicación.
 */
export interface RawShippingOptionRecord {
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  /** Debe ser `null` o `undefined` cuando `costType === "no_informado"`. */
  readonly cost?: string | null;
  readonly currency?: string;
  /** Obligatorio cuando `costType === "estimacion_fundamentada"`. */
  readonly estimationMethod?: string | null;
  readonly minOrderAmount?: string | null;
  readonly notes?: string | null;
  readonly rawData?: Record<string, unknown>;
}

/**
 * Publicación / oferta cruda emitida por un adaptador de ingesta.
 * Mantiene separados `origen` (real/prueba) y `verificacion` (verificado/no_verificado/desactualizado).
 */
export interface RawListingRecord {
  readonly externalId?: string | null;
  readonly merchantExternalRef?: string | null;
  /** Código de barras EAN-8 / UPC-12 / EAN-13 / GTIN-14 válido si viene explícito en la fuente. */
  readonly gtin?: string | null;
  readonly brand?: string | null;
  readonly rawTitle: string;
  readonly rawDescription?: string | null;
  readonly sourceUrl?: string | null;
  readonly imageUrl?: string | null;
  readonly unitPrice: string;
  readonly currency?: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  /** Disponibilidad explícita; si no se informa queda `'desconocido'` (nunca se asume `'disponible'`). */
  readonly availabilityStatus?: AvailabilityStatus;
  readonly observedAt: Date;
  readonly volumeTiers?: readonly RawVolumeTierRecord[];
  readonly shippingOptions?: readonly RawShippingOptionRecord[];
  readonly rawData: Record<string, unknown>;
}

/**
 * Lote normalizado de salida producido por un adaptador de conector.
 */
export interface IngestionBatch {
  readonly sourceId: string;
  readonly connectorKey: string;
  readonly origen: DataOrigin;
  readonly defaultVerificacion: VerificationStatus;
  readonly fetchedAt: Date;
  readonly merchants: readonly RawMerchantRecord[];
  readonly branches: readonly RawBranchRecord[];
  readonly listings: readonly RawListingRecord[];
  readonly metadata?: Record<string, unknown>;
}

/**
 * Contexto de ejecución entregado al adaptador durante una corrida de ingesta.
 */
export interface IngestionContext<TConfig extends SourceConfig = SourceConfig> {
  readonly source: SourceDescriptor<TConfig>;
  readonly requestedAt: Date;
  readonly abortSignal?: AbortSignal;
  readonly cursor?: string | null;
}

/**
 * Contrato común para todo adaptador de conector enchufable (Fase 2+).
 * Permite incorporar nuevos protocolos sin modificar los módulos centrales.
 */
export interface ConnectorAdapter<TConfig extends SourceConfig = SourceConfig> {
  readonly metadata: ConnectorMetadata;

  /** Valida la configuración `jsonb` de una fuente antes de habilitarla o ejecutarla. */
  validateConfig(config: unknown): ConfigValidationResult;

  /** Obtiene un lote de registros crudos desde la fuente indicada. */
  fetchBatch(context: IngestionContext<TConfig>): Promise<IngestionBatch>;
}

/**
 * Contrato del registro dinámico de adaptadores en memoria / tiempo de ejecución.
 */
export interface ConnectorRegistryContract {
  register<TConfig extends SourceConfig = SourceConfig>(
    adapter: ConnectorAdapter<TConfig>
  ): void;
  unregister(connectorKey: string): boolean;
  get(connectorKey: string): ConnectorAdapter | undefined;
  has(connectorKey: string): boolean;
  list(): readonly ConnectorMetadata[];
}

/**
 * Contrato para consultar fuentes activas vinculadas dinámicamente a conectores.
 */
export interface SourceRegistryContract {
  getById(sourceId: string): Promise<SourceDescriptor | null>;
  listByConnectorKey(connectorKey: string): Promise<readonly SourceDescriptor[]>;
  listActive(): Promise<readonly SourceDescriptor[]>;
}

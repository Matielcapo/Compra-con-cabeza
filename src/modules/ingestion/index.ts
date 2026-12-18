export type {
  ConfigValidationResult,
  ConnectorAdapter,
  ConnectorMetadata,
  ConnectorProtocol,
  ConnectorRegistryContract,
  IngestionBatch,
  IngestionContext,
  RawBranchRecord,
  RawListingRecord,
  RawMerchantRecord,
  RawShippingOptionRecord,
  RawVolumeTierRecord,
  SourceConfig,
  SourceDescriptor,
  SourceRegistryContract,
} from "./contracts";

export {
  createDefaultConnectorRegistry,
  DbSourceRegistry,
  InMemoryConnectorRegistry,
  syncConnectorMetadataToDb,
  syncConnectorsToDb,
  type IngestionDbExecutor,
  type RegisterDynamicSourceInput,
} from "./registry";

export {
  IngestionRunner,
  type IngestionRecordError,
  type IngestionRunReport,
} from "./runner";

export {
  extractJsonLdBlocksFromHtml,
  parseCsvRecords,
  parseExplicitShippingOptions,
  parseMoneyString,
  parseVolumeTiers,
  PublicApiAdapter,
  SchemaOrgJsonLdAdapter,
  StructuredFeedAdapter,
  type FetchLike,
  type PublicApiConfig,
  type PublicApiFieldMapping,
  type SchemaOrgJsonLdConfig,
  type StructuredFeedConfig,
  type StructuredFeedFieldMapping,
  type StructuredFeedFormat,
} from "./adapters";

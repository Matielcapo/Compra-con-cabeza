# Módulo `ingestion` (Fase 2)

Implementa el registro dinámico de conectores y fuentes, el orquestador `IngestionRunner` y los 3 adaptadores iniciales bajo la interfaz común `ConnectorAdapter` definida en `contracts.ts`.

## Arquitectura de extensibilidad
1. **Agregar una fuente o comercio sobre un adaptador existente (sin tocar el núcleo):**
   - Invocar `sourceRegistry.registerSource({ connectorKey, name, sourceType, config })`.
   - El adaptador valida `config` y persiste la fuente en `sources` vinculada dinámicamente al conector en `connectors`.
   - Ejecutar `runner.runSource(source.id)`.
2. **Integrar un nuevo protocolo de conector (sin modificar los módulos centrales):**
   - Implementar `ConnectorAdapter<TConfig>` (`metadata`, `validateConfig`, `fetchBatch`).
   - Registrarlo dinámicamente vía `connectorRegistry.register(nuevoAdaptador)` y sincronizarlo con `syncConnectorMetadataToDb` (o automáticamente al registrar una fuente con su `connectorKey`).

## Adaptadores incluidos (`adapters/`)
- `schema-org-jsonld`: extrae `Product`, `Offer`, `AggregateOffer` y `Organization`/`LocalBusiness` desde HTML o JSON-LD preservando el bloque original en `raw_data`.
- `structured-feed`: parsea CSV, JSON y XML con mapeo configurable por fuente y soporte de `volume_price_tiers`.
- `public-api`: cliente HTTP genérico con timeout, headers no sensibles, manejo controlado de errores e inyección de `fetchFn` para pruebas con mocks (`origen = 'prueba'`).

# Módulo `classification` (Fase 2)

Implementa el clasificador determinístico inicial de comercios basado en señales observables (tipo declarado en fuente, `@type` específico de Schema.org, señales léxicas genéricas de rubro y presencia de escalas mayoristas por volumen), sin listas cerradas ni nombres propios de comercios.

## Reglas garantizadas
- Asigna `classification_status = 'clasificado'` únicamente cuando la confianza supera el umbral (`0.70`) sin conflicto ambiguo.
- Ante incertidumbre o falta de señales asigna `classification_status = 'pendiente_clasificacion'` con `establishment_type = null`, sin inventar categorías y sin ocultar publicaciones válidas.
- `applyManualMerchantClassification` registra correcciones en `manual_establishment_type`, `manual_override_at` y `manual_override_notes` sin pisar `raw_data` ni la clasificación original.

# Módulo `catalog` (Fase 2)

Provee helpers de normalización básica de productos, unidades argentinas (`g`, `kg`, `ml`, `l`, `u`, `pack`), vinculación conservadora con `products` y validación estricta de `shipping_options`.

## Archivos
- `normalize.ts`: limpieza de títulos/marcas y normalización de medidas argentinas (`1,5 L`, `500 grs`, `1000cc`, `pack x6`, `docena`).
- `dedup.ts`: búsqueda conservadora `findConfidentProductMatch` apoyada en PostgreSQL FTS en español. Si no hay certeza única devuelve `null` (manteniendo `listings.product_id = null` sin descartar la publicación).
- `shipping.ts`: mapeo estricto de `shipping_options` diferenciando `'envio'` vs `'retiro_en_local'` y respetando `'tarifa_publicada'`, `'envio_gratis_confirmado'`, `'no_informado'` (`cost = null`) y `'estimacion_fundamentada'` (`estimation_method` obligatorio). Nunca inventa tarifas.

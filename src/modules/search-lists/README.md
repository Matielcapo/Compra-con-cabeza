# Módulo `search-lists` (Fase 3)

Implementa el buscador abierto con PostgreSQL Full Text Search en español, filtros acumulativos independientes, diagnóstico de 0 resultados, sugerencias livianas, facetas dinámicas y la gestión local de listas/presupuesto en IndexedDB (con exportar/importar JSON versionado).

## Garantías de arquitectura
- Por defecto filtra estrictamente `listings.origen = 'real'` (nunca mezcla `'prueba'` con resultados comerciales).
- Incluye comercios `clasificado` y `pendiente_clasificacion` en la búsqueda abierta.
- Nunca relaja ni ignora filtros silenciosamente cuando el resultado es vacío: devuelve `emptyDiagnostics` detallando qué filtro(s) bloquearon la búsqueda.
- Las listas y el presupuesto persisten localmente en IndexedDB (`client/`) con UUIDs estables y `updatedAt`, totalmente desacoplados de los filtros de búsqueda.

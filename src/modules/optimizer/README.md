# Módulo `optimizer` (Fase 4)

Motor determinístico de optimización de compras en 1 establecimiento, cálculo estricto de costos/envíos/escalas mayoristas y flujo de sustituciones inteligentes con autorización explícita.

## Configuración inicial congelada
- **Unidad principal de cobertura:** líneas de productos solicitados (`requested_product_lines`), independiente de las unidades por línea.
- **Umbral mínimo por defecto:** `90%` (`minCoveragePct`, configurable).
- **Máximo de establecimientos:** `1` (`maxStores = 1`).
- **Productos faltantes:** permitidos y detallados explícitamente con su motivo (`sin_publicacion`, `no_disponible`, `fuera_de_filtro`).
- **Resultado dual obligatorio:** `bestCostOption` (menor costo total cumpliendo restricciones) + `highestCoverageOption` (alternativa de mayor cobertura por líneas).
- **Sustituciones:** generadas en `equivalentes` y `alternativas` estrictamente separados (respetando atributos imprescindibles sin flexibilizar `null`/ausentes) y aplicadas **únicamente** cuando figuran en `approvedSubstitutions`.

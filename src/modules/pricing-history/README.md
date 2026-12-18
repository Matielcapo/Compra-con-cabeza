# Módulo `pricing-history` (Fase 2)

Administra la serie temporal propia de precios observados (`price_history`).

## Garantías
- Cada alta o actualización de oferta desde la ingesta registra una entrada preservando `listing_id`, `product_id`, `source_id`, `price`, `currency`, `origen`, `verificacion` y `recorded_at`.
- `getPriceHistoryByListing` y `getPriceHistoryByProduct` filtran por defecto estrictamente `origen = 'real'`, impidiendo mezclar registros `'prueba'` con datos comerciales reales.

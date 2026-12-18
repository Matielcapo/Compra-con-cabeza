# Módulo `geo-shipping` (Fase 3)

Provee utilidades geoespaciales sobre PostGIS (SRID 4326) para el filtro opcional de cercanía presencial en CABA y AMBA (radio `5` a `50` km).

## Reglas estrictas
- El radio geoespacial (`ST_DWithin` sobre `merchant_branches.location`) se aplica **únicamente** a sucursales físicas / compra presencial.
- Nunca infiere cobertura de envío ni calcula tarifas de entrega a partir de la distancia.

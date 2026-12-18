# Comparador Abierto de Precios AR

Plataforma web argentina (enfoque inicial **CABA / AMBA**) de comparación y optimización de precios para un comparador abierto de comercios (supermercados, mayoristas, almacenes, kioscos, minimercados, autoservicios, distribuidoras, minoristas, especializados y otros vendedores), construida como **monolito modular** sobre **Next.js App Router, React, TypeScript, Node.js, Drizzle ORM + SQL directo y PostgreSQL + PostGIS**.

---

## Estado consolidado (Fases 0–5 completadas)

- **Fase 1 — Fundación y esquema:** monolito modular bajo `src/modules/`, `docker-compose.yml` (`postgis/postgis:16-3.4`), migraciones reproducibles Drizzle + PostGIS (`SRID 4326`), FTS en español (`tsvector` generado + `GIN`), separación estricta `data_origin` (`real` | `prueba`) y `verification_status` (`verificado` | `no_verificado` | `desactualizado`), y `GET /api/health`.
- **Fase 2 — Ingesta multi-fuente y clasificación:** registro dinámico de conectores (`connectors`) y fuentes (`sources`) sin listas cerradas ni cambios al núcleo; 3 adaptadores enchufables (`schema-org-jsonld`, `structured-feed` CSV/JSON/XML con `volume_price_tiers`, `public-api` genérico con protección SSRF); clasificador determinístico conservador (`pendiente_clasificacion` ante incertidumbre + corrección manual sin pisar `raw_data`); normalización de unidades argentinas (`g`, `kg`, `ml`, `l`, `u`, `pack`) y serie temporal propia `price_history`.
- **Fase 3 — Buscador abierto, filtros, listas y presupuesto:** `GET /api/search`, `GET /api/search/suggestions` (máx. 8 ítems), `GET /api/facets` y `GET /api/listings/[id]/history`; UI sin registro con debounce + `AbortController`, filtros acumulativos AND independientes de las listas, diagnóstico explícito ante 0 resultados sin relajar filtros, ubicación opcional CABA/AMBA con radio presencial `5–50 km` (PostGIS), listas locales en IndexedDB con exportar/importar JSON v1 y presupuesto (`minimizar_gasto` predeterminado).
- **Fase 4 — Motor determinístico de optimización y sustituciones:** disponibilidad explícita en 3 estados (`disponible` | `no_disponible` | `desconocido`, migración `0001_availability_status.sql`), `POST /api/optimize` con configuración congelada (**≥90% por líneas solicitadas**, **máx. 1 establecimiento**, faltantes permitidos, mínimo costo total + alternativa de mayor cobertura, escalas `volume_price_tiers`, envío `'no_informado'` nunca sumado como `$0`), sustituciones estrictamente separadas en `equivalentes` y `alternativas` con autorización explícita sin mutar IndexedDB, y `OptimizationPanel.tsx`.
- **Fase 5 — QA integral, seguridad y despliegue:** política de obsolescencia `markStaleListings` (`npm run pricing:mark-stale`), protección SSRF en adaptadores salientes, límites defensivos en API routes, cabeceras de seguridad en `next.config.ts`, verificación de índices `GIN`/`GIST` con `EXPLAIN`, empty state honesto sin precios falsos y guía de despliegue [DEPLOY.md](DEPLOY.md).

---

## Estructura del monolito modular

```text
src/
├── app/
│   ├── api/
│   │   ├── health/route.ts               # PostgreSQL + PostGIS health-check
│   │   ├── search/route.ts               # Búsqueda abierta FTS español + filtros AND + PostGIS
│   │   ├── search/suggestions/route.ts   # Sugerencias instantáneas (máx. 8)
│   │   ├── facets/route.ts               # Facetas dinámicas reales
│   │   ├── listings/[id]/history/route.ts# Historial propio por publicación
│   │   └── optimize/route.ts             # Motor determinístico + sustituciones autorizadas
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/                           # SearchWorkspace, FiltersPanel, OfferCard, LocationSelector, ListsAndBudgetPanel, OptimizationPanel, PriceHistoryModal
└── modules/
    ├── db/                               # Pool pg, Drizzle ORM, SQL directo, schema/, migrations/ (0000 + 0001)
    ├── ingestion/                        # Contratos, registro dinámico, runner, CLI y 3 adaptadores + SSRF
    ├── classification/                   # Clasificador determinístico + corrección manual
    ├── catalog/                          # Normalización AR, deduplicación conservadora y shipping_options
    ├── pricing-history/                  # Serie temporal price_history y política de obsolescencia markStaleListings
    ├── geo-shipping/                     # Zonas CABA/AMBA, radio presencial 5–50 km y helpers PostGIS
    ├── search-lists/                     # Queries FTS/PostGIS, tipos, IndexedDB local y export/import JSON v1
    └── optimizer/                        # Motor congelado (≥90% líneas, máx. 1 comercio) y sustituciones
```

---

## Puesta en marcha local (Docker Compose)

1. `npm install`
2. `Copy-Item .env.example .env` *(o `cp .env.example .env`)*
3. `docker compose up -d` y verificar `docker compose ps` en estado `healthy`
4. `npm run db:migrate`
5. `npm run db:verify`
6. `npm run dev` y abrir `http://localhost:3000` (y `http://localhost:3000/api/health`)

Para despliegue en producción (**Vercel + Neon Postgres**), seguir [DEPLOY.md](DEPLOY.md).

---

## Scripts disponibles

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Inicia el servidor Next.js de desarrollo |
| `npm run build` | Compila la aplicación Next.js en modo producción |
| `npm run typecheck` | Valida TypeScript estricto (`tsc --noEmit`) |
| `npm test` | Ejecuta toda la suite de tests unitarios y de seguridad (`tsx --test`) |
| `npm run db:generate` | Genera migraciones Drizzle a partir de `src/modules/db/schema/` |
| `npm run db:migrate` | Habilita extensiones (`postgis`, `pgcrypto`) y aplica migraciones (`0000` + `0001`) |
| `npm run db:verify` | Smoke test Fase 1 (PostGIS, FTS español, enums y constraints con `ROLLBACK`) |
| `npm run phase2:verify` | Verificación end-to-end Fase 2 (conectores, adaptadores, clasificación, historial) |
| `npm run phase3:verify` | Verificación end-to-end Fase 3 (búsqueda FTS, filtros AND, 0 resultados, PostGIS) |
| `npm run phase4:verify` | Verificación end-to-end Fase 4 (optimizador, escalas, disponibilidad, sustituciones) |
| `npm run phase5:verify` | Verificación QA Fase 5 (frontera 90%, obsolescencia y `EXPLAIN` sobre `GIN`/`GIST`) |
| `npm run pricing:mark-stale` | Marca publicaciones antiguas como `desactualizado` (soporta `--dry-run`, `--hours=72`) |
| `npm run sources:list` | Lista conectores registrados y fuentes activas en PostgreSQL |
| `npm run ingestion:run-source -- --source-id=<uuid>` | Ejecuta una corrida de ingesta para una fuente registrada |

---

## Decisiones clave de arquitectura
- **Procedencia y verificación separadas:** `origen` (`real` | `prueba`) y `verificacion` (`verificado` | `no_verificado` | `desactualizado`) se almacenan y consultan por separado; todos los endpoints públicos filtran `origen = 'real'` por defecto.
- **Comercios abiertos sin listas cerradas:** comercios en `pendiente_clasificacion` permanecen visibles en búsqueda y optimización, preservando `raw_data` y permitiendo corrección manual posterior.
- **Transparencia de envíos y stock:** `'no_informado'` nunca se suma como `$0`; la distancia PostGIS (`5–50 km`) aplica solo a sucursales físicas y no infiere cobertura ni tarifas de envío; `'desconocido'` en stock se muestra como estado propio.
- **Sustituciones no destructivas:** requieren autorización explícita del usuario y nunca alteran las listas guardadas en IndexedDB.

## Pendientes post-v1 (fuera del alcance inicial)
- Smoke test local de `docker compose up -d` cuando se habilite WSL2 + Docker Engine en Windows 10.
- Alta y monitoreo de fuentes reales de comercios en CABA / AMBA sobre los 3 adaptadores existentes.
- Geocodificador abierto opcional (ej. Nominatim/USIG CABA) para convertir direcciones de calle a coordenadas sin depender de zonas de referencia o entrada manual `lat, lng`.
- Búsqueda semántica (`pgvector`) y sincronización opcional de listas con cuentas de usuario en fases futuras.

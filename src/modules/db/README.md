# Módulo `db` (Fase 1)

Centraliza la conexión a PostgreSQL + PostGIS, el esquema Drizzle ORM, las migraciones reproducibles y la capa liviana de SQL directo.

## Archivos principales
- `client.ts`: pool `pg` e instancia singleton de Drizzle ORM.
- `raw-sql.ts`: utilidades parametrizadas para SQL directo, PostGIS (SRID 4326) y PostgreSQL Full Text Search en español (`spanish`).
- `schema/`: definición tipada de enums, tablas, claves foráneas, constraints `CHECK` e índices (`BTREE`, `GIST`, `GIN`).
- `migrations/`: migraciones SQL generadas por `drizzle-kit` + archivo de extensiones base.
- `migrate.ts`: ejecutor reproducible de extensiones + migraciones (`npm run db:migrate`).
- `verify.ts`: script automatizado de verificación técnica (`npm run db:verify`).

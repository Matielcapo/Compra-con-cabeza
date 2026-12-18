# Guía de Despliegue a Producción — Vercel + Neon Postgres

Esta guía documenta el proceso exacto para publicar **Comparador Abierto de Precios AR** en un link público real usando **GitHub + Neon Postgres (PostgreSQL + PostGIS) + Vercel (Next.js App Router)**.

> **Importante:** Nunca subas archivos `.env`, `.env.local`, `.neon` ni credenciales reales al repositorio. Verificá siempre con `git status` antes de hacer push.

---

## 1. Preparar y subir el repositorio a GitHub

Desde `C:\Users\Mati\.gemini\antigravity\scratch\comparador-precios-ar`:

```powershell
git status
git add .
git commit -m "feat: fases 1-5 comparador abierto de precios AR"
git branch -M main
git remote add origin https://github.com/<tu-usuario>/<tu-repo>.git
git push -u origin main
```

Antes de ejecutar `git push`, confirmá que `.gitignore` excluye `.env`, `.env.*` (excepto `.env.example`), `.neon`, `.vercel`, `node_modules/` y `.next/`.

---

## 2. Crear la base persistente en Neon Postgres (con PostGIS)

1. Ingresá a [console.neon.tech](https://console.neon.tech) y creá un proyecto nuevo (región recomendada: `aws-sa-east-1` São Paulo o `aws-us-east-2`).
2. Copiá el **Connection String** (con `?sslmode=require` o `?sslmode=verify-full`) de tu rama principal (`main`).
3. Aplicá las migraciones reproducibles (`0000_initial_schema.sql` + `0001_availability_status.sql`) y verificá la base desde tu terminal pasando `DATABASE_URL` solo en memoria de sesión:

```powershell
$env:DATABASE_URL="postgresql://<usuario>:<clave>@<host>.neon.tech/<db>?sslmode=verify-full"
npm run db:migrate
npm run db:verify
Remove-Item Env:\DATABASE_URL
```

- `npm run db:migrate` garantiza automáticamente `CREATE EXTENSION IF NOT EXISTS postgis;` y `CREATE EXTENSION IF NOT EXISTS pgcrypto;`, y aplica ambas migraciones incrementales sin drift.
- `npm run db:verify` confirma PostGIS (SRID `4326`), índices `GIST`/`GIN`, Full Text Search en español y separación de enums `data_origin` / `verification_status` dentro de una transacción con `ROLLBACK` limpio.

---

## 3. Desplegar en Vercel (Next.js App Router)

1. Ingresá a [vercel.com/new](https://vercel.com/new) e importá tu repositorio de GitHub.
2. Configuración del proyecto:
   - **Framework Preset:** `Next.js`
   - **Build Command:** `npm run build`
   - **Install Command:** `npm install`
   - **Node.js Version:** `20.x` o `22.x` (todas las rutas API declaran explícitamente `export const runtime = "nodejs"` y `export const dynamic = "force-dynamic"`).
3. En **Environment Variables** agregá:
   - `DATABASE_URL` = tu Connection String de Neon Postgres (entornos: Production y Preview si deseás).
   - Opcionales (ver `.env.example`): `DB_POOL_MAX=10`, `DB_IDLE_TIMEOUT_MS=30000`, `DB_CONNECTION_TIMEOUT_MS=5000`.
4. Hacé clic en **Deploy**.

---

## 4. Verificación post-despliegue en vivo

Reemplazá `https://<tu-app>.vercel.app` por tu URL pública:

1. **Salud de base y PostGIS:**
   ```bash
   curl -i https://<tu-app>.vercel.app/api/health
   ```
   Debe responder `200 OK` con `"connected": true`, `"postgis": { "available": true, "version": "..." }` y las cabeceras de seguridad (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`).
2. **Endpoints públicos (por defecto `origen = 'real'`):**
   ```bash
   curl https://<tu-app>.vercel.app/api/facets
   curl "https://<tu-app>.vercel.app/api/search?q=yerba"
   curl "https://<tu-app>.vercel.app/api/search/suggestions?q=yerba"
   ```
3. **Interfaz web (`/`):**
   - Abrí `https://<tu-app>.vercel.app/` en el navegador.
   - Si todavía no hay fuentes reales cargadas, la página mostrará el estado vacío honesto (sin precios simulados) con las listas en IndexedDB, presupuesto y ubicación opcional operativos.

---

## 5. Operación continua: alta de fuentes reales y obsolescencia

### Sincronizar conectores y listar fuentes activas
```powershell
$env:DATABASE_URL="postgresql://..."
npx tsx src/modules/ingestion/cli.ts sync-connectors
npm run sources:list
```

### Ejecutar una fuente real registrada por UUID
```powershell
npm run ingestion:run-source -- --source-id=<uuid-de-la-fuente>
```
*(Los adaptadores `schema-org-jsonld`, `structured-feed` y `public-api` están listos para registrar nuevas fuentes dinámicamente en la tabla `sources` sin modificar el núcleo del sistema. Recordá marcar únicamente fuentes verídicas con `origen = 'real'`.)*

### Política de obsolescencia de precios (`verificacion = 'desactualizado'`)
Ejecutá periódicamente (por ejemplo vía GitHub Actions cron diario o tarea programada) el script de obsolescencia para marcar publicaciones con `observed_at` más antiguo que 72 horas sin borrar precios ni alterar `origen` ni `raw_data`:

```powershell
# Simulación sin escritura (recomendado para auditar primero)
npm run pricing:mark-stale -- --dry-run --hours=72

# Ejecución real sobre publicaciones con origen='real'
npm run pricing:mark-stale -- --hours=72
```

### Marcación de desvíos de calidad (`quality:flag-outliers`)
Detecta y etiqueta (sin borrar ni alterar montos) desvíos extremos entre comercios (`cross_merchant_price_outlier`, `< 40%` o `> 250%` respecto de la mediana de los demás comercios del mismo `product_id`) y precios extremos de un solo comercio (`single_merchant_extreme_low_price`):

```powershell
npm run quality:flag-outliers -- --dry-run
npm run quality:flag-outliers
```

### Automatización diaria con GitHub Actions (`.github/workflows/sync-prices.yml`)
El repositorio ya incluye el workflow diario (`09:30 UTC` / `06:30 ART` + ejecución manual `workflow_dispatch`) que corre `npm run sync:daily` (ingesta de todas las fuentes activas con tolerancia a fallos por fuente → `quality:flag-outliers` → `pricing:mark-stale --hours=72`).

Para activarlo una vez que vincules un repositorio remoto en GitHub, solo hacen falta **2 pasos**:
1. Subir la rama `main` al remoto de GitHub (`git remote add origin <url>` y `git push -u origin main`).
2. En GitHub → **Settings → Secrets and variables → Actions → New repository secret**, crear `DATABASE_URL` con el Connection String de tu base persistente Neon Postgres.

*(También podés dispararlo manualmente desde la pestaña **Actions → Sincronización diaria de precios → Run workflow**.)*

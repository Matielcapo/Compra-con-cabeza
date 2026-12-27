# 🧺 Comprá con Cabeza

**Comparador y optimizador de compras de supermercado en Argentina.**

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5+-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL / Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-C5F74F?style=flat-square&logo=drizzle&logoColor=black)](https://orm.drizzle.team/)
[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)](https://vercel.com/)

👉 **Demo en vivo:** [comparador-precios-ar-seven.vercel.app](https://comparador-precios-ar-seven.vercel.app)

---

## Qué resuelve

- **Precios reales en `$ARS` actualizados a diario:** compara productos de supermercados y tiendas online de Argentina, con precio por unidad comparable (`$/kg`, `$/L`, `$/u`), historial de bajas de precio y navegación por sectores.
- **Lista de compras y presupuesto en tiempo real:** armá tu `Mi lista` sin registrarte (se guarda localmente en el navegador) y controlá si tu compra queda por debajo o por encima de tu presupuesto objetivo.
- **Total comparable a lista completa:** el optimizador compensa los ítems faltantes de cada comercio con una referencia de mercado para rankear parejo sin favorecer comercios con menos stock, e incluye selector de cobertura mínima (`70%`–`100%`, por defecto `80%`).
- **Reemplazos y edición instantánea:** sugerencia de equivalentes individual y en lote (`Sugerir equivalentes`) cuando un producto no tiene stock en un comercio, más eliminación optimista en `0 ms` con rollback automático si falla la red.
- **Un solo súper vs. compra dividida:** compará en un clic cuánto cuesta resolver toda la lista en un único comercio frente a dividir la compra para maximizar el ahorro.

---

## Stack técnico

| Capa | Tecnologías |
| --- | --- |
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, CSS personalizado (`globals.css`), almacenamiento local en IndexedDB |
| **Backend & DB** | Next.js Route Handlers, PostgreSQL (Supabase), Drizzle ORM + SQL parametrizado (`pg`) |
| **Testing** | Node Test Runner (`tsx --test`), validación estricta de tipos (`tsc --noEmit`) |
| **Deploy & Automatización** | Vercel (web + caché CDN) y GitHub Actions (refresco diario de precios y stock) |

---

## Cómo correrlo en local

### Requisitos previos

- Node.js 20+ y `npm`
- Una instancia de PostgreSQL (local o en Supabase)

### Instalación y ejecución

```bash
git clone https://github.com/Matielcapo/Compra-con-cabeza.git
cd Compra-con-cabeza
npm install
```

Creá un archivo `.env.local` en la raíz a partir de `.env.example` definiendo las variables necesarias (sin commitear credenciales):

- `DATABASE_URL` *(requerida)*: cadena de conexión a PostgreSQL / Supabase.
- `NEXT_PUBLIC_SITE_URL` *(opcional)*: URL pública base para metadata y OpenGraph.
- `DB_POOL_MAX`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS` *(opcionales)*: ajuste fino del pool `pg`.

Aplicá migraciones si levantás una base desde cero e iniciá el servidor de desarrollo:

```bash
npm run db:migrate
npm run dev
```

Abrí `http://localhost:3000` en tu navegador.

### Comandos de validación

```bash
npm test            # Ejecuta la suite completa de tests (tsx --test)
npm run typecheck   # Chequeo de tipos TypeScript (tsc --noEmit)
npm run build       # Build de producción de Next.js
```

---

## Reportar un precio o sugerir tienda

¿Encontraste un precio desactualizado, un producto mal agrupado o querés sugerir un nuevo comercio?

Abrí un ticket en [GitHub Issues](https://github.com/Matielcapo/Compra-con-cabeza/issues).

---

## Nota de referencia

Los precios mostrados son de referencia en `$ARS`, no incluyen costos de envío y provienen de los catálogos públicos de cada comercio. Los montos finales, promociones bancarias y disponibilidad se confirman siempre en el sitio de la tienda de destino.

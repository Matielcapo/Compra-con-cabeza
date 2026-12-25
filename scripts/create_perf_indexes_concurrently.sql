-- Índices de rendimiento (ejecutar fuera de transacción, con CONCURRENTLY, sin bloquear escrituras)
-- Aplicar con: npx tsx scripts/apply_perf_indexes.ts --apply
-- O directo en Supabase SQL Editor (statement por statement).

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_listings_online_visible_covering
  ON public.listings (product_id, merchant_id, unit_price, observed_at)
  WHERE origen = 'real'::data_origin
    AND is_active = true
    AND availability_status = 'disponible'::availability_status
    AND mapping_status <> 'ignorado';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_sector_sub_active
  ON public.products (sector_slug, subcategory_slug, id)
  WHERE catalog_status <> 'ignorado'
    AND sector_slug IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_listings_merchant_ext_ltrim
  ON public.listings (merchant_id, (LTRIM(external_id, '0')))
  WHERE external_id IS NOT NULL;

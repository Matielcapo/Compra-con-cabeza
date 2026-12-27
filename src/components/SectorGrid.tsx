"use client";

import {
  CATALOG_SECTORS,
  type CatalogSectorSlug,
} from "@/modules/catalog/sectors";
import type {
  CatalogSectorSummary,
  SectorsResponse,
} from "@/modules/search-lists/types";

interface SectorGridProps {
  readonly data: SectorsResponse | null;
  readonly loading: boolean;
  readonly onSelectSector: (slug: CatalogSectorSlug) => void;
  readonly onShowAllProducts: () => void;
}

export function SectorGrid({
  data,
  loading,
  onSelectSector,
  onShowAllProducts,
}: SectorGridProps) {
  const countsLoaded = !loading && data !== null;
  const bySlug = new Map<CatalogSectorSlug, CatalogSectorSummary>(
    (data?.sectors ?? []).map((s) => [s.slug, s])
  );
  const activeCount = data?.activeSectorsCount ?? CATALOG_SECTORS.length;
  const totalCatalogCount =
    data?.totalOnlineProducts ??
    (data?.sectors ?? []).reduce((acc, s) => acc + s.productCount, 0);

  return (
    <section className="sector-section" aria-label="Sectores de productos">
      <div className="sector-section-head">
        <div>
          <h2 className="sector-section-title">Sectores</h2>
          <p className="sector-section-sub">
            {countsLoaded
              ? `Seleccioná una categoría · ${activeCount} de ${CATALOG_SECTORS.length} con stock disponible`
              : "Seleccioná una categoría para comparar precios"}
          </p>
        </div>
      </div>

      <div className="sector-grid" aria-busy={!countsLoaded}>
        {CATALOG_SECTORS.map((def) => {
          const live = bySlug.get(def.slug);
          const disabled =
            countsLoaded && (!live || !live.enabled || live.productCount === 0);
          const countText = live
            ? `${live.productCount.toLocaleString("es-AR")} prod.`
            : "0 prod.";

          if (disabled) {
            return (
              <div
                key={def.slug}
                className="sector-card sector-card-disabled"
                aria-disabled="true"
              >
                <span className="sector-card-label" title={def.label}>
                  {def.label}
                </span>
                <div className="sector-card-art">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={def.iconPath}
                    alt=""
                    width={120}
                    height={84}
                    className="sector-card-img"
                    loading="lazy"
                  />
                </div>
                <span className="sector-card-count">{countText}</span>
              </div>
            );
          }

          return (
            <button
              key={def.slug}
              type="button"
              className="sector-card"
              onClick={() => onSelectSector(def.slug)}
            >
              <span className="sector-card-label" title={def.label}>
                {def.label}
              </span>
              <div className="sector-card-art">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={def.iconPath}
                  alt=""
                  width={120}
                  height={84}
                  className="sector-card-img"
                  loading="lazy"
                />
              </div>
              {countsLoaded ? (
                <span className="sector-card-count">{countText}</span>
              ) : (
                <span
                  className="sector-count-placeholder"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}

        {/* Casillero #20 para completar la grilla 5×4 sin hueco vacío */}
        <button
          type="button"
          className="sector-card sector-card-all"
          title="Todo el catálogo"
          onClick={onShowAllProducts}
        >
          <span className="sector-card-label">Ver todos</span>
          <div className="sector-card-art">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/sectors/ver-todos.svg"
              alt=""
              width={120}
              height={84}
              className="sector-card-img"
              loading="lazy"
            />
          </div>
          {countsLoaded ? (
            <span className="sector-card-count">
              {totalCatalogCount.toLocaleString("es-AR")} prod.
            </span>
          ) : (
            <span className="sector-count-placeholder" aria-hidden="true" />
          )}
        </button>
      </div>
    </section>
  );
}

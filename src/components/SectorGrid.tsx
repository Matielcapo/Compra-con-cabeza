"use client";

import type { CatalogSectorSlug } from "@/modules/catalog/sectors";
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
  const sectors: readonly CatalogSectorSummary[] = data?.sectors ?? [];
  const activeCount = data?.activeSectorsCount ?? 0;
  const totalCatalogCount =
    data?.totalOnlineProducts ??
    sectors.reduce((acc, s) => acc + s.productCount, 0);

  return (
    <section className="sector-section" aria-label="Sectores de productos">
      <div className="sector-section-head">
        <div>
          <h2 className="sector-section-title">Sectores</h2>
          <p className="sector-section-sub">
            {loading || !data
              ? "Cargando sectores..."
              : `Seleccioná una categoría · ${activeCount} de ${sectors.length} con stock disponible`}
          </p>
        </div>
      </div>

      {loading || !data ? (
        <div className="sector-grid" aria-busy="true">
          {Array.from({ length: 20 }).map((_, idx) => (
            <div key={idx} className="sector-card sector-card-skeleton">
              <span className="sector-skeleton-bar" />
              <span className="sector-skeleton-art" />
              <span className="sector-skeleton-pill" />
            </div>
          ))}
        </div>
      ) : (
        <div className="sector-grid">
          {sectors.map((sector) => {
            const disabled = !sector.enabled || sector.productCount === 0;
            const countText = `${sector.productCount.toLocaleString("es-AR")} prod.`;

            if (disabled) {
              return (
                <div
                  key={sector.slug}
                  className="sector-card sector-card-disabled"
                  aria-disabled="true"
                >
                  <span className="sector-card-label" title={sector.label}>
                    {sector.label}
                  </span>
                  <div className="sector-card-art">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={sector.iconPath}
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
                key={sector.slug}
                type="button"
                className="sector-card"
                onClick={() => onSelectSector(sector.slug)}
              >
                <span className="sector-card-label" title={sector.label}>
                  {sector.label}
                </span>
                <div className="sector-card-art">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={sector.iconPath}
                    alt=""
                    width={120}
                    height={84}
                    className="sector-card-img"
                    loading="lazy"
                  />
                </div>
                <span className="sector-card-count">{countText}</span>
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
            <span className="sector-card-count">
              {totalCatalogCount.toLocaleString("es-AR")} prod.
            </span>
          </button>
        </div>
      )}
    </section>
  );
}

"use client";

import type { CatalogSectorSummary } from "@/modules/search-lists/types";

interface SubcategoryGridProps {
  readonly sector: CatalogSectorSummary;
  readonly onSelectSubcategory: (subSlug: string) => void;
  readonly onViewAllInSector: () => void;
  readonly onBackToSectors: () => void;
}

export function SubcategoryGrid({
  sector,
  onSelectSubcategory,
  onViewAllInSector,
  onBackToSectors,
}: SubcategoryGridProps) {
  return (
    <section
      className="sector-section"
      aria-label={`Subcategorías de ${sector.label}`}
    >
      <nav
        className="sector-breadcrumb-bar"
        aria-label="Ruta de navegación"
        style={{ marginBottom: "0.75rem" }}
      >
        <div className="sector-breadcrumb-nav">
          <button
            type="button"
            className="btn-link sector-back-btn"
            onClick={onBackToSectors}
          >
            ← Sectores
          </button>
          <span aria-hidden="true" className="sector-breadcrumb-sep">
            ›
          </span>
          <strong className="sector-breadcrumb-current" aria-current="page">
            {sector.label}
          </strong>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onViewAllInSector}
        >
          Ver todos los {sector.productCount.toLocaleString("es-AR")} productos
        </button>
      </nav>

      <div className="sector-section-head">
        <div>
          <h2 className="sector-section-title">{sector.label}</h2>
          <p className="sector-section-sub">
            Elegí una subcategoría ·{" "}
            {sector.productCount.toLocaleString("es-AR")} productos disponibles
          </p>
        </div>
      </div>

      <div className="subcategory-grid">
        {sector.subcategories.map((sub) => (
          <button
            key={sub.slug}
            type="button"
            className="subcategory-card"
            onClick={() => onSelectSubcategory(sub.slug)}
          >
            <span className="subcategory-card-label">{sub.label}</span>
            <span className="sector-card-count">
              {sub.productCount.toLocaleString("es-AR")} prod.
            </span>
          </button>
        ))}

        <button
          type="button"
          className="subcategory-card subcategory-card-all"
          onClick={onViewAllInSector}
        >
          <span className="subcategory-card-label">
            Ver todos en {sector.label}
          </span>
          <span className="sector-card-count">
            {sector.productCount.toLocaleString("es-AR")} prod.
          </span>
        </button>
      </div>
    </section>
  );
}

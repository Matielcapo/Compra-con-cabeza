"use client";

import type { CatalogSectorSummary } from "@/modules/search-lists/types";

import { SubcategoryIcon } from "./SubcategoryIcon";

interface SubcategoryGridProps {
  readonly sector: CatalogSectorSummary;
  readonly onSelectSubcategory: (subSlug: string) => void;
  readonly onViewAllInSector: () => void;
  readonly onBackToSectors: () => void;
}

function getSubcategoryGridModifier(count: number): string {
  if (count === 3 || count === 6) return "subcategory-grid-3";
  if (count === 4) return "subcategory-grid-4";
  if (count === 5) return "subcategory-grid-5";
  return "subcategory-grid-auto";
}

export function SubcategoryGrid({
  sector,
  onSelectSubcategory,
  onViewAllInSector,
  onBackToSectors,
}: SubcategoryGridProps) {
  const gridModifier = getSubcategoryGridModifier(sector.subcategories.length);

  return (
    <section
      className="sector-section"
      aria-label={`Subcategorías de ${sector.label}`}
    >
      <nav
        className="sector-breadcrumb-bar subcategory-top-bar"
        aria-label="Ruta de navegación"
      >
        <div className="sector-breadcrumb-nav">
          <button
            type="button"
            className="sector-back-pill"
            onClick={onBackToSectors}
          >
            <span aria-hidden="true">←</span>
            <span className="sector-back-label-desktop">Volver a sectores</span>
            <span className="sector-back-label-mobile">Sectores</span>
          </button>
          <span aria-hidden="true" className="sector-breadcrumb-divider" />
          <strong className="sector-breadcrumb-current" aria-current="page">
            {sector.label}
          </strong>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onViewAllInSector}
        >
          Ver todos ({sector.productCount.toLocaleString("es-AR")})
        </button>
      </nav>

      <div className="sector-section-head subcategory-section-head">
        <div>
          <h2 className="sector-section-title">{sector.label}</h2>
          <p className="sector-section-sub">Elegí una subcategoría</p>
        </div>
      </div>

      <div className={`subcategory-grid ${gridModifier}`}>
        {sector.subcategories.map((sub) => (
          <button
            key={sub.slug}
            type="button"
            className="subcategory-card subcategory-card-visual"
            onClick={() => onSelectSubcategory(sub.slug)}
          >
            <span className="subcategory-card-label">{sub.label}</span>
            <div className="subcategory-card-art">
              <SubcategoryIcon
                slug={sub.slug}
                fallbackSectorIconPath={sector.iconPath}
              />
            </div>
            <span className="sector-card-count">
              {sub.productCount.toLocaleString("es-AR")} prod.
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

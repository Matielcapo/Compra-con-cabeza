"use client";

import {
  PENDING_CLASSIFICATION_FILTER_VALUE,
  type FacetsResponse,
} from "@/modules/search-lists/types";

import {
  formatBrandName,
  formatEstablishmentType,
  formatStoreName,
} from "./formatters";

export interface UiFiltersState {
  readonly merchantIds: readonly string[];
  readonly excludeMerchantIds: readonly string[];
  readonly establishmentTypes: readonly string[];
  readonly brands: readonly string[];
  readonly excludeBrands: readonly string[];
  readonly soloEnvioGratisConfirmado: boolean;
  readonly incluirEnvioPago: boolean;
  readonly soloRetiroEnLocal: boolean;
  readonly includeOutOfStock: boolean;
  readonly onlyOnlineInStock: boolean;
  readonly onlyWholesaleBulk: boolean;
  readonly maxPriceInput: string;
}

export const INITIAL_UI_FILTERS: UiFiltersState = {
  merchantIds: [],
  excludeMerchantIds: [],
  establishmentTypes: [],
  brands: [],
  excludeBrands: [],
  soloEnvioGratisConfirmado: false,
  incluirEnvioPago: true,
  soloRetiroEnLocal: false,
  includeOutOfStock: false,
  onlyOnlineInStock: false,
  onlyWholesaleBulk: false,
  maxPriceInput: "",
};

interface FiltersPanelProps {
  readonly filters: UiFiltersState;
  readonly facets: FacetsResponse | null;
  readonly loadingFacets?: boolean;
  readonly onChange: (next: UiFiltersState) => void;
  readonly onResetAll: () => void;
}

function toggleInList(list: readonly string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
}

export function FiltersPanel({
  filters,
  facets,
  loadingFacets = false,
  onChange,
  onResetAll,
}: FiltersPanelProps) {
  const toggleIncludeMerchant = (id: string) => {
    const nextIncluded = toggleInList(filters.merchantIds, id);
    const nextExcluded = filters.excludeMerchantIds.filter((x) => x !== id);
    onChange({
      ...filters,
      merchantIds: nextIncluded,
      excludeMerchantIds: nextExcluded,
    });
  };

  const toggleExcludeMerchant = (id: string) => {
    const nextExcluded = toggleInList(filters.excludeMerchantIds, id);
    const nextIncluded = filters.merchantIds.filter((x) => x !== id);
    onChange({
      ...filters,
      merchantIds: nextIncluded,
      excludeMerchantIds: nextExcluded,
    });
  };

  const toggleIncludeBrand = (brand: string) => {
    const nextIncluded = toggleInList(filters.brands, brand);
    const nextExcluded = filters.excludeBrands.filter((x) => x !== brand);
    onChange({
      ...filters,
      brands: nextIncluded,
      excludeBrands: nextExcluded,
    });
  };

  const toggleExcludeBrand = (brand: string) => {
    const nextExcluded = toggleInList(filters.excludeBrands, brand);
    const nextIncluded = filters.brands.filter((x) => x !== brand);
    onChange({
      ...filters,
      brands: nextIncluded,
      excludeBrands: nextExcluded,
    });
  };

  const visibleEstablishmentTypes = (facets?.establishmentTypes ?? []).filter(
    (opt) => opt.value !== PENDING_CLASSIFICATION_FILTER_VALUE
  );

  const hasAnyFilter =
    filters.merchantIds.length > 0 ||
    filters.excludeMerchantIds.length > 0 ||
    filters.establishmentTypes.length > 0 ||
    filters.brands.length > 0 ||
    filters.excludeBrands.length > 0 ||
    filters.soloEnvioGratisConfirmado ||
    !filters.incluirEnvioPago ||
    filters.soloRetiroEnLocal ||
    filters.includeOutOfStock ||
    filters.maxPriceInput.trim() !== "";

  return (
    <aside className="card" aria-label="Filtros de búsqueda">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "0.75rem",
        }}
      >
        <h2 className="section-title" style={{ margin: 0 }}>
          Filtros
        </h2>
        {hasAnyFilter && (
          <button type="button" className="btn-link" onClick={onResetAll}>
            Limpiar filtros
          </button>
        )}
      </div>

      {/* Entrega */}
      <div className="filter-group">
        <span className="field-label">Entrega</span>
        <label className="checkbox-row checkbox-row-highlight">
          <input
            type="checkbox"
            checked={filters.onlyOnlineInStock}
            onChange={(e) =>
              onChange({
                ...filters,
                onlyOnlineInStock: e.target.checked,
                onlyWholesaleBulk: e.target.checked
                  ? false
                  : filters.onlyWholesaleBulk,
                includeOutOfStock: e.target.checked
                  ? false
                  : filters.includeOutOfStock,
              })
            }
          />
          <span>
            <strong>Solo con stock y compra online</strong>
          </span>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={filters.soloEnvioGratisConfirmado}
            onChange={(e) =>
              onChange({
                ...filters,
                soloEnvioGratisConfirmado: e.target.checked,
              })
            }
          />
          Envío gratis
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={filters.incluirEnvioPago}
            onChange={(e) =>
              onChange({ ...filters, incluirEnvioPago: e.target.checked })
            }
          />
          Incluir envío pago
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={filters.soloRetiroEnLocal}
            onChange={(e) =>
              onChange({ ...filters, soloRetiroEnLocal: e.target.checked })
            }
          />
          Retiro en local
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={filters.includeOutOfStock}
            onChange={(e) =>
              onChange({ ...filters, includeOutOfStock: e.target.checked })
            }
          />
          Incluir sin stock
        </label>
      </div>

      {/* Precio máximo */}
      <div className="filter-group">
        <label className="field-label" htmlFor="filter-max-price">
          Precio máximo
        </label>
        <input
          id="filter-max-price"
          type="number"
          min={0}
          step="100"
          className="input"
          placeholder="Sin tope"
          value={filters.maxPriceInput}
          onChange={(e) =>
            onChange({ ...filters, maxPriceInput: e.target.value })
          }
        />
      </div>

      {/* Rubro */}
      {visibleEstablishmentTypes.length > 0 && (
        <div className="filter-group">
          <span className="field-label">Rubro</span>
          {visibleEstablishmentTypes.map((opt) => {
            const label = formatEstablishmentType(opt.value) ?? opt.label;
            return (
              <label key={opt.value} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={filters.establishmentTypes.includes(opt.value)}
                  onChange={() =>
                    onChange({
                      ...filters,
                      establishmentTypes: toggleInList(
                        filters.establishmentTypes,
                        opt.value
                      ),
                    })
                  }
                />
                <span>
                  {label} <span className="muted-note">({opt.count})</span>
                </span>
              </label>
            );
          })}
        </div>
      )}

      {/* Comercios */}
      <div className="filter-group">
        <span className="field-label">Comercios</span>
        {loadingFacets || !facets ? (
          <p className="muted-note" style={{ margin: 0 }}>
            Cargando comercios...
          </p>
        ) : facets.merchants.length === 0 ? (
          <p className="muted-note" style={{ margin: 0 }}>
            Sin comercios disponibles.
          </p>
        ) : (
          <div style={{ maxHeight: 230, overflowY: "auto" }}>
            {facets.merchants.map((merchant) => {
              const inc = filters.merchantIds.includes(merchant.id);
              const exc = filters.excludeMerchantIds.includes(merchant.id);
              const displayName = formatStoreName(merchant.name);
              const rubro = formatEstablishmentType(
                merchant.effectiveEstablishmentType
              );
              return (
                <div key={merchant.id} className="merchant-filter-row">
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 500,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={displayName}
                    >
                      {displayName}
                    </div>
                    <div className="muted-note" style={{ fontSize: "0.72rem" }}>
                      {rubro ? `${rubro} · ` : ""}
                      {merchant.listingCount}
                    </div>
                  </div>
                  <div className="pill-toggle-group">
                    <button
                      type="button"
                      className={`pill-btn ${inc ? "active-inc" : ""}`}
                      onClick={() => toggleIncludeMerchant(merchant.id)}
                      title="Incluir comercio"
                      aria-label={`Incluir ${displayName}`}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className={`pill-btn ${exc ? "active-exc" : ""}`}
                      onClick={() => toggleExcludeMerchant(merchant.id)}
                      title="Excluir comercio"
                      aria-label={`Excluir ${displayName}`}
                    >
                      −
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Marca */}
      {facets && facets.brands.length > 0 && (
        <div className="filter-group">
          <span className="field-label">Marca</span>
          <div style={{ maxHeight: 175, overflowY: "auto" }}>
            {facets.brands.map((b) => {
              const inc = filters.brands.includes(b.value);
              const exc = filters.excludeBrands.includes(b.value);
              const displayBrand = formatBrandName(b.label) ?? b.label;
              return (
                <div key={b.value} className="merchant-filter-row">
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={displayBrand}
                  >
                    {displayBrand}{" "}
                    <span className="muted-note">({b.count})</span>
                  </span>
                  <div className="pill-toggle-group">
                    <button
                      type="button"
                      className={`pill-btn ${inc ? "active-inc" : ""}`}
                      onClick={() => toggleIncludeBrand(b.value)}
                      title="Preferir marca"
                      aria-label={`Preferir ${displayBrand}`}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className={`pill-btn ${exc ? "active-exc" : ""}`}
                      onClick={() => toggleExcludeBrand(b.value)}
                      title="Excluir marca"
                      aria-label={`Excluir ${displayBrand}`}
                    >
                      −
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}

"use client";

import type { FacetsResponse } from "@/modules/search-lists";

import { formatEstablishmentLabel } from "./formatters";

export interface UiFiltersState {
  readonly merchantIds: readonly string[];
  readonly excludeMerchantIds: readonly string[];
  readonly establishmentTypes: readonly string[];
  readonly brands: readonly string[];
  readonly excludeBrands: readonly string[];
  readonly soloEnvioGratisConfirmado: boolean;
  readonly incluirEnvioPago: boolean;
  readonly soloRetiroEnLocal: boolean;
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
  maxPriceInput: "",
};

interface FiltersPanelProps {
  readonly filters: UiFiltersState;
  readonly facets: FacetsResponse | null;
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

  return (
    <aside className="card" aria-label="Filtros acumulativos">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "0.5rem",
        }}
      >
        <h2 className="section-title" style={{ margin: 0 }}>
          Filtros (AND)
        </h2>
        <button type="button" className="btn btn-sm" onClick={onResetAll}>
          Limpiar
        </button>
      </div>
      <p className="muted-note" style={{ marginTop: 0, marginBottom: "0.6rem" }}>
        Los filtros son acumulativos e independientes de tus listas guardadas.
      </p>

      {/* Modalidad y envío */}
      <div className="filter-group">
        <span className="field-label">Modalidad y envío</span>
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
          Solo envío gratis confirmado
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
          Solo retiro en local
        </label>
      </div>

      {/* Tope de precio por publicación */}
      <div className="filter-group">
        <label className="field-label" htmlFor="filter-max-price">
          Precio máximo por unidad (ARS)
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

      {/* Tipo de establecimiento (dinámico, incluye Pendiente de clasificación) */}
      <div className="filter-group">
        <span className="field-label">Tipo de establecimiento</span>
        {!facets || facets.establishmentTypes.length === 0 ? (
          <p className="muted-note" style={{ margin: 0 }}>
            Sin tipos registrados para el origen activo.
          </p>
        ) : (
          facets.establishmentTypes.map((opt) => (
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
                {opt.label}{" "}
                <span className="muted-note">({opt.count})</span>
              </span>
            </label>
          ))
        )}
      </div>

      {/* Comercios dinámicos (Incluir / Excluir) */}
      <div className="filter-group">
        <span className="field-label">Comercios (Incluir / Excluir)</span>
        {!facets || facets.merchants.length === 0 ? (
          <p className="muted-note" style={{ margin: 0 }}>
            Sin comercios activos registrados.
          </p>
        ) : (
          <div style={{ maxHeight: 210, overflowY: "auto" }}>
            {facets.merchants.map((merchant) => {
              const inc = filters.merchantIds.includes(merchant.id);
              const exc = filters.excludeMerchantIds.includes(merchant.id);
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
                      title={merchant.name}
                    >
                      {merchant.name}
                    </div>
                    <div className="muted-note" style={{ fontSize: "0.72rem" }}>
                      {formatEstablishmentLabel(
                        merchant.effectiveEstablishmentType,
                        merchant.classificationStatus
                      )}{" "}
                      · {merchant.listingCount}
                    </div>
                  </div>
                  <div className="pill-toggle-group">
                    <button
                      type="button"
                      className={`pill-btn ${inc ? "active-inc" : ""}`}
                      onClick={() => toggleIncludeMerchant(merchant.id)}
                      title="Incluir comercio"
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className={`pill-btn ${exc ? "active-exc" : ""}`}
                      onClick={() => toggleExcludeMerchant(merchant.id)}
                      title="Excluir comercio"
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

      {/* Marcas dinámicas (Preferir / Excluir) */}
      <div className="filter-group">
        <span className="field-label">Marcas (Preferir / Excluir)</span>
        {!facets || facets.brands.length === 0 ? (
          <p className="muted-note" style={{ margin: 0 }}>
            Sin marcas informadas.
          </p>
        ) : (
          <div style={{ maxHeight: 170, overflowY: "auto" }}>
            {facets.brands.map((b) => {
              const inc = filters.brands.includes(b.value);
              const exc = filters.excludeBrands.includes(b.value);
              return (
                <div key={b.value} className="merchant-filter-row">
                  <span>
                    {b.label} <span className="muted-note">({b.count})</span>
                  </span>
                  <div className="pill-toggle-group">
                    <button
                      type="button"
                      className={`pill-btn ${inc ? "active-inc" : ""}`}
                      onClick={() => toggleIncludeBrand(b.value)}
                      title="Preferir marca"
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className={`pill-btn ${exc ? "active-exc" : ""}`}
                      onClick={() => toggleExcludeBrand(b.value)}
                      title="Excluir marca"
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
    </aside>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { DeliveryModality } from "@/modules/db/schema/enums";
import {
  OPTIMIZER_PRIMARY_COVERAGE_RULE,
  type ApprovedSubstitution,
  type OptimizeResponse,
  type SubstitutionCandidate,
} from "@/modules/optimizer/types";
import type {
  BudgetConfig,
  EmptySearchDiagnostic,
  FacetsResponse,
  LocationFilter,
  SearchResponse,
  SearchResultItem,
  SearchSortOption,
  ShoppingList,
  SuggestionItem,
} from "@/modules/search-lists";
import {
  addOrIncrementListItem,
  createDefaultBudgetConfig,
  createShoppingList,
  deleteShoppingList,
  loadBudgetConfigFromIndexedDb,
  loadShoppingListsFromIndexedDb,
  mergeImportedLists,
  removeListItem,
  renameShoppingList,
  saveBudgetConfigToIndexedDb,
  saveShoppingListsToIndexedDb,
  updateListItemQuantity,
} from "@/modules/search-lists/client";

import {
  FiltersPanel,
  INITIAL_UI_FILTERS,
  type UiFiltersState,
} from "./FiltersPanel";
import { ListsAndBudgetPanel } from "./ListsAndBudgetPanel";
import { LocationSelector } from "./LocationSelector";
import { OfferCard } from "./OfferCard";
import { OptimizationPanel } from "./OptimizationPanel";
import { PriceHistoryModal } from "./PriceHistoryModal";

const SEARCH_DEBOUNCE_MS = 320;
const SUGGESTIONS_DEBOUNCE_MS = 160;

export function SearchWorkspace() {
  // Búsqueda, sugerencias y ordenamiento (independientes de las listas)
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [suggestions, setSuggestions] = useState<readonly SuggestionItem[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [filters, setFilters] = useState<UiFiltersState>(INITIAL_UI_FILTERS);
  const [sort, setSort] = useState<SearchSortOption>("precio_asc");
  const [location, setLocation] = useState<LocationFilter | null>(null);

  const [facets, setFacets] = useState<FacetsResponse | null>(null);
  const [searchResponse, setSearchResponse] = useState<SearchResponse | null>(
    null
  );
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [historyItem, setHistoryItem] = useState<SearchResultItem | null>(null);

  // Listas y presupuesto en IndexedDB (desacoplados de filtros)
  const [lists, setLists] = useState<ShoppingList[]>([]);
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [budget, setBudget] = useState<BudgetConfig>(() =>
    createDefaultBudgetConfig()
  );
  const [hydratedLocal, setHydratedLocal] = useState(false);

  // Secuencia monotónica para descartar respuestas tardías fuera de orden
  const searchSeqRef = useRef(0);
  const suggestionsSeqRef = useRef(0);

  // Estado efímero de optimización (Fase 4 — nunca muta la lista guardada en IndexedDB)
  const [optOpen, setOptOpen] = useState(false);
  const [optLoading, setOptLoading] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);
  const [optResult, setOptResult] = useState<OptimizeResponse | null>(null);
  const [optDeliveryMode, setOptDeliveryMode] =
    useState<DeliveryModality>("envio");
  const [optMinCoveragePct, setOptMinCoveragePct] = useState<number>(
    OPTIMIZER_PRIMARY_COVERAGE_RULE.defaultMinCoveragePct
  );
  const [approvedSubstitutions, setApprovedSubstitutions] = useState<
    ApprovedSubstitution[]
  >([]);
  const optControllerRef = useRef<AbortController | null>(null);

  // 1. Hidratación inicial de IndexedDB (listas + presupuesto)
  useEffect(() => {
    let active = true;
    Promise.all([
      loadShoppingListsFromIndexedDb(),
      loadBudgetConfigFromIndexedDb(),
    ])
      .then(([loadedLists, loadedBudget]) => {
        if (!active) return;
        if (loadedLists.length === 0) {
          const initial = createShoppingList("Mi lista principal");
          setLists([initial]);
          setActiveListId(initial.id);
          void saveShoppingListsToIndexedDb([initial]);
        } else {
          setLists(loadedLists);
          setActiveListId(loadedLists[0].id);
        }
        setBudget(loadedBudget);
        setHydratedLocal(true);
      })
      .catch(() => {
        if (!active) return;
        const fallback = createShoppingList("Mi lista principal");
        setLists([fallback]);
        setActiveListId(fallback.id);
        setHydratedLocal(true);
      });

    return () => {
      active = false;
    };
  }, []);

  // Persistir listas en IndexedDB ante cambios
  const commitLists = useCallback((nextLists: ShoppingList[]) => {
    setLists(nextLists);
    void saveShoppingListsToIndexedDb(nextLists);
  }, []);

  const commitBudget = useCallback((nextBudget: BudgetConfig) => {
    setBudget(nextBudget);
    void saveBudgetConfigToIndexedDb(nextBudget);
  }, []);

  // 2. Cargar facetas dinámicas iniciales (origen = 'real' por defecto)
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/facets", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: FacetsResponse | null) => {
        if (data) setFacets(data);
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, []);

  // 3. Debounce del texto para la búsqueda comercial principal
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [queryInput]);

  // 4. Sugerencias instantáneas livianas con AbortController y debounce corto
  useEffect(() => {
    const trimmed = queryInput.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const seq = ++suggestionsSeqRef.current;

    const timer = setTimeout(() => {
      fetch(`/api/search/suggestions?q=${encodeURIComponent(trimmed)}&limit=8`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { items?: SuggestionItem[] } | null) => {
          if (seq !== suggestionsSeqRef.current) return;
          setSuggestions(data?.items ?? []);
        })
        .catch((err: unknown) => {
          if (err instanceof Error && err.name === "AbortError") return;
        });
    }, SUGGESTIONS_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [queryInput]);

  // 5. Consulta principal `/api/search` con AbortController + descarte de respuestas tardías
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++searchSeqRef.current;

    const params = new URLSearchParams();
    if (debouncedQuery.length > 0) params.set("q", debouncedQuery);
    if (filters.merchantIds.length > 0) {
      params.set("merchantIds", filters.merchantIds.join(","));
    }
    if (filters.excludeMerchantIds.length > 0) {
      params.set("excludeMerchantIds", filters.excludeMerchantIds.join(","));
    }
    if (filters.establishmentTypes.length > 0) {
      params.set("establishmentTypes", filters.establishmentTypes.join(","));
    }
    if (filters.brands.length > 0) {
      params.set("brands", filters.brands.join(","));
    }
    if (filters.excludeBrands.length > 0) {
      params.set("excludeBrands", filters.excludeBrands.join(","));
    }
    if (filters.soloEnvioGratisConfirmado) {
      params.set("soloEnvioGratisConfirmado", "true");
    }
    if (!filters.incluirEnvioPago) {
      params.set("incluirEnvioPago", "false");
    }
    if (filters.soloRetiroEnLocal) {
      params.set("soloRetiroEnLocal", "true");
    }
    if (filters.maxPriceInput.trim() !== "") {
      const parsedMax = Number(filters.maxPriceInput);
      if (Number.isFinite(parsedMax) && parsedMax >= 0) {
        params.set("maxPrice", String(parsedMax));
      }
    }
    if (location) {
      params.set("lat", String(location.lat));
      params.set("lng", String(location.lng));
      params.set("radiusKm", String(location.radiusKm));
    }
    params.set("sort", sort);

    setLoadingSearch(true);
    setSearchError(null);

    fetch(`/api/search?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error ?? `Error HTTP ${res.status}`);
        }
        return json as SearchResponse;
      })
      .then((data) => {
        if (seq !== searchSeqRef.current) return;
        setSearchResponse(data);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        if (seq !== searchSeqRef.current) return;
        setSearchError(
          err instanceof Error
            ? err.message
            : "Error al ejecutar la búsqueda."
        );
      })
      .finally(() => {
        if (seq === searchSeqRef.current) {
          setLoadingSearch(false);
        }
      });

    return () => controller.abort();
  }, [debouncedQuery, filters, sort, location]);

  // Quitar un filtro específico manualmente desde el diagnóstico de 0 resultados
  const handleClearDiagnosticFilter = (
    filterKey: EmptySearchDiagnostic["filterKey"]
  ) => {
    switch (filterKey) {
      case "q":
        setQueryInput("");
        setDebouncedQuery("");
        break;
      case "merchantIds":
        setFilters((prev) => ({ ...prev, merchantIds: [] }));
        break;
      case "excludeMerchantIds":
        setFilters((prev) => ({ ...prev, excludeMerchantIds: [] }));
        break;
      case "establishmentTypes":
        setFilters((prev) => ({ ...prev, establishmentTypes: [] }));
        break;
      case "brands":
        setFilters((prev) => ({ ...prev, brands: [] }));
        break;
      case "excludeBrands":
        setFilters((prev) => ({ ...prev, excludeBrands: [] }));
        break;
      case "soloEnvioGratisConfirmado":
        setFilters((prev) => ({ ...prev, soloEnvioGratisConfirmado: false }));
        break;
      case "incluirEnvioPago":
        setFilters((prev) => ({ ...prev, incluirEnvioPago: true }));
        break;
      case "soloRetiroEnLocal":
        setFilters((prev) => ({ ...prev, soloRetiroEnLocal: false }));
        break;
      case "maxPrice":
        setFilters((prev) => ({ ...prev, maxPriceInput: "" }));
        break;
      case "location":
        setLocation(null);
        break;
    }
  };

  const activeList =
    lists.find((l) => l.id === activeListId) ?? lists[0] ?? null;

  const runOptimize = useCallback(
    async (overrides?: {
      readonly deliveryMode?: DeliveryModality;
      readonly minCoveragePct?: number;
      readonly approvedSubstitutions?: readonly ApprovedSubstitution[];
    }) => {
      if (!activeList || activeList.items.length === 0) return;

      optControllerRef.current?.abort();
      const controller = new AbortController();
      optControllerRef.current = controller;

      const modeToUse =
        overrides?.deliveryMode ??
        (filters.soloRetiroEnLocal ? "retiro_en_local" : optDeliveryMode);
      const minCovToUse = overrides?.minCoveragePct ?? optMinCoveragePct;
      const subsToUse =
        overrides?.approvedSubstitutions ?? approvedSubstitutions;

      setOptOpen(true);
      setOptLoading(true);
      setOptError(null);

      try {
        const res = await fetch("/api/optimize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            items: activeList.items.map((item) => ({
              lineId: item.id,
              query: item.query,
              quantity: item.quantity,
              listingId: item.listingId ?? null,
              productId: item.productId ?? null,
              preferredBrand: item.preferredBrand ?? null,
            })),
            deliveryMode: modeToUse,
            minCoveragePct: minCovToUse,
            maxStores: 1,
            budget: {
              mode: budget.mode,
              amountArs: budget.amountArs,
            },
            filters: {
              merchantIds: filters.merchantIds,
              excludeMerchantIds: filters.excludeMerchantIds,
              establishmentTypes: filters.establishmentTypes,
              brands: filters.brands,
              excludeBrands: filters.excludeBrands,
              soloEnvioGratisConfirmado: filters.soloEnvioGratisConfirmado,
              incluirEnvioPago: filters.incluirEnvioPago,
              soloRetiroEnLocal: filters.soloRetiroEnLocal,
              location,
            },
            approvedSubstitutions: subsToUse,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error ?? `Error HTTP ${res.status}`);
        }
        setOptResult(data as OptimizeResponse);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return;
        setOptError(
          err instanceof Error
            ? err.message
            : "Error al ejecutar la optimización."
        );
      } finally {
        if (!controller.signal.aborted) {
          setOptLoading(false);
        }
      }
    },
    [
      activeList,
      approvedSubstitutions,
      budget,
      filters,
      location,
      optDeliveryMode,
      optMinCoveragePct,
    ]
  );

  const handleToggleApproveSubstitution = useCallback(
    (cand: SubstitutionCandidate) => {
      const exists = approvedSubstitutions.some(
        (a) =>
          a.lineId === cand.lineId &&
          a.listingId === cand.candidateListingId &&
          a.matchKind === cand.matchKind
      );
      const next: ApprovedSubstitution[] = exists
        ? approvedSubstitutions.filter(
            (a) =>
              !(
                a.lineId === cand.lineId &&
                a.listingId === cand.candidateListingId &&
                a.matchKind === cand.matchKind
              )
          )
        : [
            ...approvedSubstitutions.filter((a) => a.lineId !== cand.lineId),
            {
              lineId: cand.lineId,
              listingId: cand.candidateListingId,
              productId: cand.candidateProductId,
              matchKind: cand.matchKind,
            },
          ];
      setApprovedSubstitutions(next);
      void runOptimize({ approvedSubstitutions: next });
    },
    [approvedSubstitutions, runOptimize]
  );

  const handleAddOfferToActiveList = (offer: SearchResultItem) => {
    let targetId = activeListId;
    let baseLists = lists;
    if (!targetId || !lists.some((l) => l.id === targetId)) {
      const created = createShoppingList("Mi lista principal");
      baseLists = [created, ...lists];
      targetId = created.id;
      setActiveListId(created.id);
    }
    const next = addOrIncrementListItem(baseLists, targetId, {
      query: offer.rawTitle,
      quantity: 1,
      listingId: offer.id,
      productId: offer.product?.id ?? null,
      preferredBrand: offer.brand,
      unitHint: offer.product?.presentationUnit ?? null,
    });
    commitLists(next);
  };

  return (
    <div className="app-shell">
      <header className="top-header">
        <div>
          <h1 className="brand-title">Comparador Abierto de Precios AR</h1>
          <p className="brand-subtitle">
            Búsqueda multi-fuente en español · Sin cuenta obligatoria · Solo
            datos reales por defecto
          </p>
        </div>
        <LocationSelector location={location} onChange={setLocation} />
      </header>

      {/* Barra de búsqueda inteligente con sugerencias y debounce */}
      <section className="search-bar-container" aria-label="Buscador abierto">
        <div className="search-bar-row">
          <div className="search-input-wrap">
            <input
              type="search"
              className="search-input"
              placeholder="Buscá productos, marcas o categorías (ej. yerba mate 1kg, arroz, aceite)..."
              value={queryInput}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setShowSuggestions(false);
                if (e.key === "Enter") {
                  setShowSuggestions(false);
                  setDebouncedQuery(queryInput.trim());
                }
              }}
              onChange={(e) => {
                setQueryInput(e.target.value);
                setShowSuggestions(true);
              }}
              aria-label="Buscar productos"
            />

            {showSuggestions && suggestions.length > 0 && (
              <ul className="suggestions-dropdown" role="listbox">
                {suggestions.map((sug, idx) => (
                  <li key={`${sug.type}-${sug.text}-${idx}`}>
                    <button
                      type="button"
                      className="suggestion-btn"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setQueryInput(sug.text);
                        setDebouncedQuery(sug.text);
                        setShowSuggestions(false);
                      }}
                    >
                      <span>{sug.text}</span>
                      <span className="badge">{sug.subtitle ?? sug.type}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setShowSuggestions(false);
              setDebouncedQuery(queryInput.trim());
            }}
          >
            Buscar
          </button>
        </div>
      </section>

      {/* Panel de optimización (Fase 4) */}
      {optOpen && activeList && (
        <OptimizationPanel
          listName={activeList.name}
          loading={optLoading}
          error={optError}
          result={optResult}
          deliveryMode={optDeliveryMode}
          minCoveragePct={optMinCoveragePct}
          approvedSubstitutions={approvedSubstitutions}
          onChangeDeliveryMode={(mode) => {
            setOptDeliveryMode(mode);
            void runOptimize({ deliveryMode: mode });
          }}
          onChangeMinCoveragePct={(pct) => {
            setOptMinCoveragePct(pct);
          }}
          onToggleApproveSubstitution={handleToggleApproveSubstitution}
          onClearApprovedSubstitutions={() => {
            setApprovedSubstitutions([]);
            void runOptimize({ approvedSubstitutions: [] });
          }}
          onReoptimize={() => {
            void runOptimize();
          }}
          onClose={() => setOptOpen(false)}
        />
      )}

      <div className="workspace-grid">
        {/* Columna izquierda: Filtros acumulativos independientes */}
        <FiltersPanel
          filters={filters}
          facets={facets}
          onChange={setFilters}
          onResetAll={() => {
            setFilters(INITIAL_UI_FILTERS);
            setLocation(null);
          }}
        />

        {/* Columna central: Ordenamiento independiente y resultados transparentes */}
        <main aria-label="Resultados de búsqueda">
          <div className="results-toolbar">
            <div>
              <strong>
                {loadingSearch
                  ? "Buscando publicaciones..."
                  : `${searchResponse?.total ?? 0} resultado(s)`}
              </strong>{" "}
              <span className="muted-note">
                · origen: <code>{searchResponse?.appliedOrigin ?? "real"}</code>
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
              <label
                htmlFor="sort-select"
                className="muted-note"
                style={{ fontWeight: 600 }}
              >
                Ordenar por:
              </label>
              <select
                id="sort-select"
                className="select"
                style={{ width: "auto" }}
                value={sort}
                onChange={(e) => setSort(e.target.value as SearchSortOption)}
              >
                <option value="precio_asc">Menor precio</option>
                <option value="precio_unitario_asc">
                  Menor precio por unidad / kg / l
                </option>
                <option value="reciente">Más reciente</option>
                <option value="relevancia">Relevancia</option>
              </select>
            </div>
          </div>

          {searchError && <div className="error-box">{searchError}</div>}

          {/* Estado vacío honesto (sin ofertas reales cargadas aún) vs. diagnóstico de filtros activos */}
          {!loadingSearch &&
            !searchError &&
            searchResponse &&
            searchResponse.total === 0 &&
            (searchResponse.emptyDiagnostics.length === 0 ? (
              <div className="card" role="status">
                <h2 className="section-title" style={{ marginBottom: "0.35rem" }}>
                  Todavía no hay publicaciones reales sincronizadas
                </h2>
                <p className="muted-note" style={{ margin: "0 0 0.5rem" }}>
                  Esta instancia está operativa y configurada para mostrar
                  exclusivamente datos reales (
                  <code>origen = &apos;{searchResponse.appliedOrigin}&apos;</code>
                  ). Nunca mostramos precios simulados ni inventados.
                </p>
                <p className="muted-note" style={{ margin: 0 }}>
                  Mientras se incorporan fuentes reales de comercios en CABA /
                  AMBA, ya podés crear, editar, exportar o importar tus listas
                  locales en IndexedDB, definir tu presupuesto y configurar tu
                  ubicación opcional.
                </p>
              </div>
            ) : (
              <div className="diagnostic-box" role="status">
                <strong>No se encontraron resultados con los filtros activos.</strong>
                <p style={{ margin: "0.35rem 0 0.65rem", fontSize: "0.86rem" }}>
                  Los filtros nunca se relajan automáticamente. Revisá qué
                  restricciones están bloqueando la búsqueda:
                </p>

                {searchResponse.emptyDiagnostics.map((diag) => (
                  <div key={diag.filterKey} className="diagnostic-item">
                    <div>
                      <div>
                        <strong>{diag.label}</strong>
                        {diag.matchingWithoutThisFilter > 0 && (
                          <span>
                            {" "}
                            — sin este filtro habría{" "}
                            <strong>{diag.matchingWithoutThisFilter}</strong>{" "}
                            resultado(s)
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "0.8rem" }}>{diag.reason}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        handleClearDiagnosticFilter(diag.filterKey)
                      }
                    >
                      Quitar filtro
                    </button>
                  </div>
                ))}
              </div>
            ))}

          {!searchError && searchResponse && searchResponse.items.length > 0 && (
            <div className="offer-list">
              {searchResponse.items.map((item) => (
                <OfferCard
                  key={item.id}
                  item={item}
                  onOpenHistory={setHistoryItem}
                  onAddToList={handleAddOfferToActiveList}
                />
              ))}
            </div>
          )}
        </main>

        {/* Columna derecha: Presupuesto + Listas locales en IndexedDB */}
        {hydratedLocal && (
          <ListsAndBudgetPanel
            lists={lists}
            activeListId={activeListId}
            budget={budget}
            onSelectList={setActiveListId}
            onCreateList={(name) => {
              const created = createShoppingList(name);
              commitLists([created, ...lists]);
              setActiveListId(created.id);
            }}
            onRenameList={(id, name) =>
              commitLists(renameShoppingList(lists, id, name))
            }
            onDeleteList={(id) => {
              const next = deleteShoppingList(lists, id);
              commitLists(next);
              if (activeListId === id) {
                setActiveListId(next[0]?.id ?? null);
              }
            }}
            onAddManualItem={(listId, query, quantity) =>
              commitLists(
                addOrIncrementListItem(lists, listId, { query, quantity })
              )
            }
            onUpdateItemQty={(listId, itemId, qty) =>
              commitLists(updateListItemQuantity(lists, listId, itemId, qty))
            }
            onRemoveItem={(listId, itemId) =>
              commitLists(removeListItem(lists, listId, itemId))
            }
            onImportLists={(imported) => {
              const merged = mergeImportedLists(lists, imported);
              commitLists(merged);
              if (!activeListId && merged[0]) setActiveListId(merged[0].id);
            }}
            onChangeBudget={commitBudget}
            onOptimizeActiveList={() => {
              void runOptimize();
            }}
            optimizing={optLoading}
          />
        )}
      </div>

      <PriceHistoryModal
        item={historyItem}
        demoMode={false}
        onClose={() => setHistoryItem(null)}
      />
    </div>
  );
}

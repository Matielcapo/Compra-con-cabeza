"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  getSectorBySlug,
  getSubcategoryBySlug,
  isValidSectorSlug,
  isValidSubcategoryForSector,
  type CatalogSectorSlug,
} from "@/modules/catalog/sectors";
import type { DeliveryModality } from "@/modules/db/schema/enums";
import {
  OPTIMIZER_PRIMARY_COVERAGE_RULE,
  type ApprovedSubstitution,
  type OptimizeResponse,
  type SubstitutionCandidate,
} from "@/modules/optimizer/types";
import { removeLineFromOptimizeResponse } from "@/modules/optimizer/store-replacements";
import type {
  BudgetConfig,
  EmptySearchDiagnostic,
  FacetsResponse,
  SearchGroupByOption,
  SearchProductGroup,
  SearchResponse,
  SearchResultItem,
  SearchSortOption,
  SectorsResponse,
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

import { BrandLogo } from "./BrandLogo";
import { ThemeToggle } from "./ThemeToggle";
import { BudgetCard } from "./BudgetCard";
import {
  FiltersPanel,
  hasActiveUiFilters,
  INITIAL_UI_FILTERS,
  type UiFiltersState,
} from "./FiltersPanel";
import { formatFilterKeyLabel, formatProductTitle } from "./formatters";
import { ListsAndBudgetPanel } from "./ListsAndBudgetPanel";
import { OfferCard } from "./OfferCard";
import { OptimizationPanel } from "./OptimizationPanel";
import { PriceHistoryModal } from "./PriceHistoryModal";
import { ProductCard } from "./ProductCard";
import { SectorGrid } from "./SectorGrid";
import { SubcategoryGrid } from "./SubcategoryGrid";

const SEARCH_DEBOUNCE_MS = 320;
const SUGGESTIONS_DEBOUNCE_MS = 250;
const QUICK_SEARCH_CHIPS = ["Yerba", "Aceite", "Leche", "Arroz", "Café"] as const;

function ResultSkeletonList({ count = 6 }: { readonly count?: number }) {
  return (
    <div
      className="offer-list"
      aria-busy="true"
      aria-label="Cargando productos"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="offer-card skeleton-card" aria-hidden="true">
          <div className="offer-header">
            <div className="product-card-lead" style={{ flex: "1 1 auto" }}>
              <div className="skeleton-box skeleton-thumb" />
              <div style={{ flex: "1 1 auto", minWidth: 0 }}>
                <div className="skeleton-box skeleton-line-lg" />
                <div className="skeleton-box skeleton-line-sm" />
              </div>
            </div>
            <div className="product-card-right">
              <div className="skeleton-box skeleton-price" />
              <div className="skeleton-box skeleton-btn" />
            </div>
          </div>
          <div className="skeleton-box skeleton-footer" />
        </div>
      ))}
    </div>
  );
}

function formatSuggestionType(type: SuggestionItem["type"]): string {
  switch (type) {
    case "marca":
      return "Marca";
    case "categoria":
      return "Categoría";
    default:
      return "Producto";
  }
}

export function SearchWorkspace() {
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [suggestions, setSuggestions] = useState<readonly SuggestionItem[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [filters, setFilters] = useState<UiFiltersState>(INITIAL_UI_FILTERS);
  const [sort, setSort] = useState<SearchSortOption>("relevancia");
  const [viewMode, setViewMode] = useState<SearchGroupByOption>("product");

  const [facets, setFacets] = useState<FacetsResponse | null>(null);
  const [loadingFacets, setLoadingFacets] = useState(true);
  const [sectorsData, setSectorsData] = useState<SectorsResponse | null>(null);
  const [loadingSectors, setLoadingSectors] = useState(true);
  const [activeSector, setActiveSector] = useState<CatalogSectorSlug | null>(
    null
  );
  const [activeSubcategory, setActiveSubcategory] = useState<string | null>(
    null
  );
  const [sectorShowAll, setSectorShowAll] = useState(false);
  const [browseAllMode, setBrowseAllMode] = useState(false);
  const [searchResponse, setSearchResponse] = useState<SearchResponse | null>(
    null
  );
  const [loadingSearch, setLoadingSearch] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchRetryTick, setSearchRetryTick] = useState(0);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [historyItem, setHistoryItem] = useState<SearchResultItem | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [lists, setLists] = useState<ShoppingList[]>([]);
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [budget, setBudget] = useState<BudgetConfig>(() =>
    createDefaultBudgetConfig()
  );
  const [hydratedLocal, setHydratedLocal] = useState(false);

  const searchSeqRef = useRef(0);
  const suggestionsSeqRef = useRef(0);

  const [optOpen, setOptOpen] = useState(false);
  const [optLoading, setOptLoading] = useState(false);
  const [optError, setOptError] = useState<string | null>(null);
  const [optResult, setOptResult] = useState<OptimizeResponse | null>(null);
  const [optDeliveryMode, setOptDeliveryMode] =
    useState<DeliveryModality>("retiro_en_local");
  const [optMinCoveragePct, setOptMinCoveragePct] = useState<number>(
    OPTIMIZER_PRIMARY_COVERAGE_RULE.defaultMinCoveragePct
  );
  const [approvedSubstitutions, setApprovedSubstitutions] = useState<
    ApprovedSubstitution[]
  >([]);
  const optControllerRef = useRef<AbortController | null>(null);
  const optPanelRef = useRef<HTMLDivElement | null>(null);

  // Cerrar modal de comparador con tecla Esc y bloquear scroll de fondo
  useEffect(() => {
    if (!optOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOptOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [optOpen]);

  // 1. Carga inicial de listas y presupuesto locales
  useEffect(() => {
    let active = true;
    Promise.all([
      loadShoppingListsFromIndexedDb(),
      loadBudgetConfigFromIndexedDb(),
    ])
      .then(([loadedLists, loadedBudget]) => {
        if (!active) return;
        if (loadedLists.length === 0) {
          const initial = createShoppingList("Mi lista");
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
        const fallback = createShoppingList("Mi lista");
        setLists([fallback]);
        setActiveListId(fallback.id);
        setHydratedLocal(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const commitLists = useCallback((nextLists: ShoppingList[]) => {
    setLists(nextLists);
    void saveShoppingListsToIndexedDb(nextLists);
  }, []);

  const commitBudget = useCallback((nextBudget: BudgetConfig) => {
    setBudget(nextBudget);
    void saveBudgetConfigToIndexedDb(nextBudget);
  }, []);

  // 2. Sincronizar ?sector=<slug>&sub=<subSlug>&all=1 con la URL y el botón Atrás/Adelante
  useEffect(() => {
    const readNavFromUrl = () => {
      const sp = new URLSearchParams(window.location.search);
      const sectorParam = sp.get("sector");
      const subParam = sp.get("sub");
      const allParam = sp.get("all");
      if (isValidSectorSlug(sectorParam)) {
        setActiveSector(sectorParam);
        setBrowseAllMode(false);
        if (isValidSubcategoryForSector(sectorParam, subParam)) {
          setActiveSubcategory(subParam!.trim().toLowerCase());
          setSectorShowAll(false);
        } else {
          setActiveSubcategory(null);
          setSectorShowAll(allParam === "1");
        }
      } else {
        setActiveSector(null);
        setActiveSubcategory(null);
        setSectorShowAll(false);
      }
    };

    readNavFromUrl();
    window.addEventListener("popstate", readNavFromUrl);
    return () => window.removeEventListener("popstate", readNavFromUrl);
  }, []);

  const navigateSectorState = useCallback(
    (
      slug: CatalogSectorSlug | null,
      subSlug: string | null = null,
      showAll = false
    ) => {
      setActiveSector(slug);
      setActiveSubcategory(slug ? subSlug : null);
      setSectorShowAll(Boolean(slug && !subSlug && showAll));
      if (slug) {
        setBrowseAllMode(false);
      }
      const url = new URL(window.location.href);
      if (slug) {
        url.searchParams.set("sector", slug);
        if (subSlug) {
          url.searchParams.set("sub", subSlug);
          url.searchParams.delete("all");
        } else if (showAll) {
          url.searchParams.delete("sub");
          url.searchParams.set("all", "1");
        } else {
          url.searchParams.delete("sub");
          url.searchParams.delete("all");
        }
      } else {
        url.searchParams.delete("sector");
        url.searchParams.delete("sub");
        url.searchParams.delete("all");
      }
      window.history.pushState({}, "", url.toString());
    },
    []
  );

  // 2b. Cargar comercios, rubros, marcas y sectores disponibles
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/facets", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: FacetsResponse | null) => {
        if (data) setFacets(data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setLoadingFacets(false);
      });

    fetch("/api/sectors", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SectorsResponse | null) => {
        if (data) setSectorsData(data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSectors(false);
      });

    return () => controller.abort();
  }, []);

  // 3. Debounce del texto buscado
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [queryInput]);

  // 4. Sugerencias instantáneas con AbortController
  useEffect(() => {
    const trimmed = queryInput.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const seq = ++suggestionsSeqRef.current;

    const timer = setTimeout(() => {
      fetch(`/api/search/suggestions?q=${encodeURIComponent(trimmed)}&limit=5`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { items?: SuggestionItem[] } | null) => {
          if (seq !== suggestionsSeqRef.current) return;
          setSuggestions((data?.items ?? []).slice(0, 5));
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

  const showingSectorGrid =
    !activeSector && !browseAllMode && debouncedQuery.length === 0;
  const activeSectorDef = activeSector ? getSectorBySlug(activeSector) : null;
  const activeSectorSummary = activeSector
    ? sectorsData?.sectors.find((s) => s.slug === activeSector) ?? null
    : null;
  const activeSubcategoryDef =
    activeSector && activeSubcategory
      ? getSubcategoryBySlug(activeSector, activeSubcategory)
      : null;

  const hasSubcategoryStep = Boolean(
    activeSectorSummary &&
      activeSectorSummary.productCount > 12 &&
      activeSectorSummary.subcategories.length >= 2
  );
  const showingSubcategoryGrid = Boolean(
    activeSector &&
      !activeSubcategory &&
      !sectorShowAll &&
      debouncedQuery.length === 0 &&
      hasSubcategoryStep
  );
  const hidingFiltersColumn = showingSectorGrid || showingSubcategoryGrid;

  // 5. Consulta principal `/api/search` con AbortController
  useEffect(() => {
    if (showingSectorGrid || showingSubcategoryGrid) {
      return;
    }
    if (activeSector && loadingSectors && !activeSubcategory && !sectorShowAll) {
      return;
    }
    const controller = new AbortController();
    const seq = ++searchSeqRef.current;

    const params = new URLSearchParams();
    if (debouncedQuery.length > 0) params.set("q", debouncedQuery);
    if (activeSector) params.set("sector", activeSector);
    if (activeSector && activeSubcategory) params.set("sub", activeSubcategory);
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
    if (filters.onlyOnSale) {
      params.set("onlyOnSale", "true");
    }
    if (filters.onlyComparable) {
      params.set("onlyComparable", "true");
    }
    params.set("onlyOnlineInStock", "true");
    if (filters.maxPriceInput.trim() !== "") {
      const parsedMax = Number(filters.maxPriceInput);
      if (Number.isFinite(parsedMax) && parsedMax >= 0) {
        params.set("maxPrice", String(parsedMax));
      }
    }
    params.set("sort", sort);
    params.set("groupBy", viewMode);

    setLoadingSearch(true);
    setSearchError(null);

    fetch(`/api/search?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) {
          throw new Error("No pudimos completar la búsqueda.");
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
        setSearchError("Hubo un problema al buscar. Intentá nuevamente.");
      })
      .finally(() => {
        if (seq === searchSeqRef.current) {
          setLoadingSearch(false);
        }
      });

    return () => controller.abort();
  }, [
    debouncedQuery,
    filters,
    sort,
    viewMode,
    activeSector,
    activeSubcategory,
    sectorShowAll,
    loadingSectors,
    showingSectorGrid,
    showingSubcategoryGrid,
    searchRetryTick,
  ]);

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
      case "onlyOnSale":
        setFilters((prev) => ({ ...prev, onlyOnSale: false }));
        break;
      case "onlyComparable":
        setFilters((prev) => ({ ...prev, onlyComparable: false }));
        break;
      case "maxPrice":
        setFilters((prev) => ({ ...prev, maxPriceInput: "" }));
        break;
      case "location":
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
      readonly itemsOverride?: ShoppingList["items"];
      readonly silentRefresh?: boolean;
      readonly onErrorRollback?: () => void;
    }) => {
      const itemsToOptimize = overrides?.itemsOverride ?? activeList?.items ?? [];
      if (!activeList || itemsToOptimize.length === 0) return;

      optControllerRef.current?.abort();
      const controller = new AbortController();
      optControllerRef.current = controller;

      const modeToUse = overrides?.deliveryMode ?? optDeliveryMode;
      const minCovToUse = overrides?.minCoveragePct ?? optMinCoveragePct;
      const subsToUse =
        overrides?.approvedSubstitutions ?? approvedSubstitutions;

      setOptOpen(true);
      if (!overrides?.silentRefresh) {
        setOptLoading(true);
      }
      setOptError(null);

      try {
        const res = await fetch("/api/optimize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            items: itemsToOptimize.map((item) => ({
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
              onlyOnlineInStock: true,
            },
            approvedSubstitutions: subsToUse,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error("No pudimos calcular la comparación.");
        }
        setOptResult(data as OptimizeResponse);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return;
        overrides?.onErrorRollback?.();
        setOptError("No pudimos actualizar la comparación. Restauramos el estado anterior.");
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

  const handleAddProductGroupToActiveList = (group: SearchProductGroup) => {
    let targetId = activeListId;
    let baseLists = lists;
    if (!targetId || !lists.some((l) => l.id === targetId)) {
      const created = createShoppingList("Mi lista");
      baseLists = [created, ...lists];
      targetId = created.id;
      setActiveListId(created.id);
    }
    // Guardar productId (sin atar a un comercio específico) para que el optimizador elija el mejor súper
    const next = addOrIncrementListItem(baseLists, targetId, {
      query: group.title,
      quantity: 1,
      listingId: null,
      productId: group.productId,
      preferredBrand: group.brand,
      unitHint: group.presentationUnit,
    });
    commitLists(next);
  };

  const handleAddOfferToActiveList = (offer: SearchResultItem) => {
    let targetId = activeListId;
    let baseLists = lists;
    if (!targetId || !lists.some((l) => l.id === targetId)) {
      const created = createShoppingList("Mi lista");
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
    setLiveAnnouncement(`Agregado a Mi lista: ${formatProductTitle(offer.rawTitle)}`);
  };

  const totalResults = searchResponse?.total ?? 0;
  const hasAnyActiveFilter = hasActiveUiFilters(filters);
  const activeSidebarFilterCount =
    filters.merchantIds.length +
    filters.excludeMerchantIds.length +
    filters.establishmentTypes.length +
    filters.brands.length +
    filters.excludeBrands.length +
    (filters.maxPriceInput.trim() !== "" ? 1 : 0);
  const handleResetAllFilters = useCallback(() => {
    setFilters(INITIAL_UI_FILTERS);
  }, []);

  const handleReturnToSectors = useCallback(() => {
    setQueryInput("");
    setDebouncedQuery("");
    setShowSuggestions(false);
    setBrowseAllMode(false);
    navigateSectorState(null);
  }, [navigateSectorState]);

  const isSectorsTabActive = showingSectorGrid || Boolean(activeSector);
  const isBrowseAllTabActive = !isSectorsTabActive;

  return (
    <div className="app-shell">
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <header className="top-header hero-header">
        <button
          type="button"
          className="hero-brand-row hero-brand-btn"
          onClick={handleReturnToSectors}
          aria-label="Volver a sectores"
        >
          <BrandLogo size={48} className="hero-brand-logo" />
          <div className="hero-copy">
            <h1 className="brand-title">Comprá con Cabeza</h1>
            <p className="brand-subtitle">
              Armá tu lista del súper, compará precios reales en Argentina y descubrí al toque dónde te sale más barato.
            </p>
          </div>
        </button>
        <ThemeToggle />
      </header>

      {/* Buscador principal */}
      <section className="search-bar-container" aria-label="Buscador de productos">
        <div className="search-bar-row">
          <div className="search-input-wrap">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              width="17"
              height="17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="search-input-icon"
              aria-hidden="true"
            >
              <circle cx="9" cy="9" r="5.75" />
              <path d="M13.5 13.5L17 17" />
            </svg>

            <input
              type="search"
              className="search-input search-input-with-icons"
              placeholder="Buscá un producto o marca (ej. arroz, yerba, fideos, aceite)..."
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

            {queryInput.length > 0 && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Limpiar búsqueda"
                onClick={() => {
                  setQueryInput("");
                  setDebouncedQuery("");
                  setSuggestions([]);
                  setShowSuggestions(false);
                }}
              >
                ×
              </button>
            )}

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
                      <span>{formatProductTitle(sug.text)}</span>
                      <span className="badge">
                        {formatSuggestionType(sug.type)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary search-submit-btn"
            onClick={() => {
              setShowSuggestions(false);
              setDebouncedQuery(queryInput.trim());
            }}
          >
            Buscar
          </button>
        </div>

        <div className="search-subbar-row">
          <div className="browse-tabs-row" role="tablist" aria-label="Modo de navegación">
            <button
              type="button"
              role="tab"
              aria-selected={isSectorsTabActive}
              className={`browse-tab-btn ${isSectorsTabActive ? "active" : ""}`}
              onClick={handleReturnToSectors}
            >
              Sectores
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isBrowseAllTabActive}
              className={`browse-tab-btn ${isBrowseAllTabActive ? "active" : ""}`}
              onClick={() => {
                navigateSectorState(null);
                setBrowseAllMode(true);
              }}
            >
              Ver todos
            </button>
          </div>

          <div className="quick-search-chips" aria-label="Búsquedas rápidas">
            {QUICK_SEARCH_CHIPS.map((term) => (
              <button
                key={term}
                type="button"
                className="quick-search-chip"
                onClick={() => {
                  setQueryInput(term);
                  setDebouncedQuery(term);
                  setShowSuggestions(false);
                  navigateSectorState(null);
                  setBrowseAllMode(true);
                }}
              >
                {term}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Comparativa de la lista activa en modal enfocado */}
      {optOpen && activeList && (
        <div
          className="opt-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Comparador de precios para tu lista"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setOptOpen(false);
            }
          }}
        >
          <div className="opt-modal-dialog" ref={optPanelRef}>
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
                void runOptimize({ minCoveragePct: pct });
              }}
              onToggleApproveSubstitution={handleToggleApproveSubstitution}
              onClearApprovedSubstitutions={() => {
                setApprovedSubstitutions([]);
                void runOptimize({ approvedSubstitutions: [] });
              }}
              onReoptimize={() => {
                void runOptimize();
              }}
              onRemoveLineFromList={(lineId) => {
                const prevLists = lists;
                const prevSubs = approvedSubstitutions;
                const prevResult = optResult;

                const nextLists = removeListItem(lists, activeList.id, lineId);
                commitLists(nextLists);
                const nextSubs = approvedSubstitutions.filter(
                  (s) => s.lineId !== lineId
                );
                if (nextSubs.length !== approvedSubstitutions.length) {
                  setApprovedSubstitutions(nextSubs);
                }

                const updated = nextLists.find((l) => l.id === activeList.id);
                if (!updated || updated.items.length === 0) {
                  setOptOpen(false);
                  return;
                }

                // Actualización optimista inmediata (0 ms) en el modal antes de esperar la red
                if (prevResult) {
                  setOptResult(
                    removeLineFromOptimizeResponse(prevResult, lineId)
                  );
                }

                void runOptimize({
                  itemsOverride: updated.items,
                  approvedSubstitutions: nextSubs,
                  silentRefresh: Boolean(prevResult),
                  onErrorRollback: () => {
                    commitLists(prevLists);
                    setApprovedSubstitutions(prevSubs);
                    if (prevResult) {
                      setOptResult(prevResult);
                    }
                  },
                });
              }}
              onClose={() => setOptOpen(false)}
            />
          </div>
        </div>
      )}

      <div
        className={
          hidingFiltersColumn
            ? "workspace-grid workspace-grid-sectors"
            : "workspace-grid"
        }
      >
        {!hidingFiltersColumn && (
          <div
            className={`filters-sidebar-wrap ${
              mobileFiltersOpen ? "filters-sidebar-open" : ""
            }`}
          >
            <FiltersPanel
              filters={filters}
              facets={facets}
              loadingFacets={loadingFacets}
              onChange={setFilters}
              onResetAll={handleResetAllFilters}
            />
            {hydratedLocal && (
              <BudgetCard budget={budget} onChangeBudget={commitBudget} />
            )}
          </div>
        )}

        <main
          id="contenido-principal"
          tabIndex={-1}
          aria-label={
            showingSectorGrid
              ? "Sectores"
              : showingSubcategoryGrid
                ? "Subcategorías"
                : "Resultados"
          }
        >
          {showingSectorGrid ? (
            <SectorGrid
              data={sectorsData}
              loading={loadingSectors}
              onSelectSector={(slug) => navigateSectorState(slug)}
              onShowAllProducts={() => {
                navigateSectorState(null);
                setBrowseAllMode(true);
              }}
            />
          ) : showingSubcategoryGrid && activeSectorSummary ? (
            <SubcategoryGrid
              sector={activeSectorSummary}
              onSelectSubcategory={(subSlug) =>
                navigateSectorState(activeSectorSummary.slug, subSlug, false)
              }
              onViewAllInSector={() =>
                navigateSectorState(activeSectorSummary.slug, null, true)
              }
              onBackToSectors={() => {
                setBrowseAllMode(false);
                navigateSectorState(null);
              }}
            />
          ) : (
            <>
              {activeSectorDef && (
                <nav
                  className="sector-breadcrumb-bar"
                  aria-label="Ruta de navegación"
                >
                  <div className="sector-breadcrumb-nav">
                    <button
                      type="button"
                      className="sector-back-pill"
                      onClick={handleReturnToSectors}
                    >
                      <span aria-hidden="true">←</span>
                      <span className="sector-back-label-desktop">
                        Volver a sectores
                      </span>
                      <span className="sector-back-label-mobile">Sectores</span>
                    </button>
                    <span
                      aria-hidden="true"
                      className="sector-breadcrumb-divider"
                    />
                    {activeSubcategoryDef || hasSubcategoryStep ? (
                      <button
                        type="button"
                        className="btn-link sector-back-btn"
                        onClick={() =>
                          navigateSectorState(activeSectorDef.slug, null, false)
                        }
                      >
                        {activeSectorDef.label}
                      </button>
                    ) : (
                      <strong
                        className="sector-breadcrumb-current"
                        aria-current="page"
                      >
                        {activeSectorDef.label}
                      </strong>
                    )}
                    {activeSubcategoryDef && (
                      <>
                        <span
                          aria-hidden="true"
                          className="sector-breadcrumb-sep"
                        >
                          ›
                        </span>
                        <strong
                          className="sector-breadcrumb-current"
                          aria-current="page"
                        >
                          {activeSubcategoryDef.label}
                        </strong>
                      </>
                    )}
                  </div>

                  {debouncedQuery.length > 0 && (
                    <button
                      type="button"
                      className="filter-remove-chip"
                      onClick={() => {
                        navigateSectorState(null);
                        setBrowseAllMode(true);
                      }}
                    >
                      <span>
                        Buscando en {activeSectorDef.label} · Buscar en todos
                      </span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                </nav>
              )}

              {activeSectorSummary &&
                activeSectorSummary.subcategories.length >= 2 && (
                  <div
                    className="subcategory-chips-strip"
                    role="navigation"
                    aria-label={`Subcategorías de ${activeSectorSummary.label}`}
                  >
                    <button
                      type="button"
                      className={`subcategory-chip ${!activeSubcategory ? "active" : ""}`}
                      onClick={() =>
                        navigateSectorState(activeSectorSummary.slug, null, true)
                      }
                    >
                      <span>Todas</span>
                      <span className="subcategory-chip-count">
                        {activeSectorSummary.productCount.toLocaleString("es-AR")}
                      </span>
                    </button>
                    {activeSectorSummary.subcategories.map((sub) => (
                      <button
                        key={sub.slug}
                        type="button"
                        className={`subcategory-chip ${activeSubcategory === sub.slug ? "active" : ""}`}
                        onClick={() =>
                          navigateSectorState(
                            activeSectorSummary.slug,
                            sub.slug,
                            false
                          )
                        }
                      >
                        <span>{sub.label}</span>
                        <span className="subcategory-chip-count">
                          {sub.productCount.toLocaleString("es-AR")}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

              <div className="results-toolbar">
            <div
              style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}
              role="status"
              aria-live="polite"
            >
              <strong>
                {loadingSearch && !searchResponse
                  ? "Cargando productos..."
                  : `${totalResults.toLocaleString("es-AR")} ${
                      totalResults === 1 ? "producto" : "productos"
                    }`}
              </strong>
              {loadingSearch && searchResponse && (
                <span className="refreshing-pill">Actualizando...</span>
              )}
              {searchResponse?.appliedOrigin === "prueba" && (
                <span className="badge badge-warn">Demo</span>
              )}
            </div>

            <div className="results-toolbar-controls">
              <div className="view-toggle" role="group" aria-label="Vista de resultados">
                <button
                  type="button"
                  className={`view-toggle-btn ${viewMode === "product" ? "active" : ""}`}
                  onClick={() => setViewMode("product")}
                >
                  Por producto
                </button>
                <button
                  type="button"
                  className={`view-toggle-btn ${viewMode === "offer" ? "active" : ""}`}
                  onClick={() => setViewMode("offer")}
                >
                  Por comercio
                </button>
              </div>

              <div className="results-sort-wrap">
                <label
                  htmlFor="sort-select"
                  className="muted-note"
                  style={{ fontWeight: 500, whiteSpace: "nowrap" }}
                >
                  Ordenar:
                </label>
                <select
                  id="sort-select"
                  className="select results-sort-select"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SearchSortOption)}
                >
                  <option value="relevancia">Relevancia</option>
                  <option value="precio_asc">Menor precio</option>
                  <option value="precio_unitario_asc">
                    Menor precio por kg / L
                  </option>
                  <option value="mayor_descuento">Mayor descuento</option>
                  <option value="mas_tiendas">Más tiendas</option>
                  <option value="reciente">Más reciente</option>
                </select>
              </div>
            </div>
          </div>

          <div
            className="quick-filters-bar"
            role="region"
            aria-label="Filtros rápidos"
          >
            <div className="quick-filters-scroll">
              <button
                type="button"
                className={`filter-chip mobile-filters-toggle ${
                  mobileFiltersOpen || activeSidebarFilterCount > 0 ? "active" : ""
                }`}
                aria-expanded={mobileFiltersOpen}
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
              >
                {mobileFiltersOpen ? "Ocultar filtros" : "Filtros"}
                {activeSidebarFilterCount > 0
                  ? ` (${activeSidebarFilterCount})`
                  : ""}
              </button>
              <button
                type="button"
                className={`filter-chip ${filters.onlyOnSale ? "active" : ""}`}
                aria-pressed={filters.onlyOnSale}
                title="Productos con baja real registrada en los últimos 30 días"
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    onlyOnSale: !prev.onlyOnSale,
                  }))
                }
              >
                Bajaron de precio
              </button>
              <button
                type="button"
                className={`filter-chip ${filters.onlyComparable ? "active" : ""}`}
                aria-pressed={filters.onlyComparable}
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    onlyComparable: !prev.onlyComparable,
                  }))
                }
              >
                En 2+ tiendas
              </button>

              {filters.maxPriceInput.trim() !== "" && (
                <button
                  type="button"
                  className="filter-chip filter-chip-dismiss"
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, maxPriceInput: "" }))
                  }
                >
                  <span>Hasta $ {Number(filters.maxPriceInput).toLocaleString("es-AR")}</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
              {filters.merchantIds.length > 0 && (
                <button
                  type="button"
                  className="filter-chip filter-chip-dismiss"
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, merchantIds: [] }))
                  }
                >
                  <span>
                    {filters.merchantIds.length}{" "}
                    {filters.merchantIds.length === 1 ? "comercio" : "comercios"}
                  </span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
              {filters.excludeMerchantIds.length > 0 && (
                <button
                  type="button"
                  className="filter-chip filter-chip-dismiss"
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, excludeMerchantIds: [] }))
                  }
                >
                  <span>
                    Sin {filters.excludeMerchantIds.length}{" "}
                    {filters.excludeMerchantIds.length === 1
                      ? "comercio"
                      : "comercios"}
                  </span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
              {filters.brands.length > 0 && (
                <button
                  type="button"
                  className="filter-chip filter-chip-dismiss"
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, brands: [] }))
                  }
                >
                  <span>
                    {filters.brands.length}{" "}
                    {filters.brands.length === 1 ? "marca" : "marcas"}
                  </span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
              {filters.establishmentTypes.length > 0 && (
                <button
                  type="button"
                  className="filter-chip filter-chip-dismiss"
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, establishmentTypes: [] }))
                  }
                >
                  <span>Rubro ({filters.establishmentTypes.length})</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}

              {hasAnyActiveFilter && (
                <button
                  type="button"
                  className="filter-chip-clear"
                  onClick={handleResetAllFilters}
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          </div>

          {searchError && (
            <div className="error-box" role="alert">
              <span>{searchError}</span>{" "}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSearchRetryTick((n) => n + 1)}
              >
                Reintentar
              </button>
            </div>
          )}

          {/* Estado vacío / sin coincidencias */}
          {!loadingSearch &&
            !searchError &&
            searchResponse &&
            searchResponse.total === 0 &&
            (searchResponse.emptyDiagnostics.length === 0 &&
            !hasAnyActiveFilter &&
            debouncedQuery.length === 0 &&
            !activeSector ? (
              <div className="card empty-state-card" role="status">
                <p style={{ margin: 0, fontWeight: 600 }}>
                  Todavía no hay precios cargados.
                </p>
                <p className="muted-note" style={{ margin: "0.35rem 0 0" }}>
                  Precios online de supermercados en Argentina. Mientras tanto podés armar tu lista de compras.
                </p>
              </div>
            ) : (
              <div className="card empty-state-card" role="status">
                <p style={{ margin: "0 0 0.65rem", fontWeight: 600 }}>
                  Sin resultados con estos filtros.
                </p>
                <div className="empty-chips-row">
                  {searchResponse.emptyDiagnostics.map((diag) => (
                    <button
                      key={diag.filterKey}
                      type="button"
                      className="filter-remove-chip"
                      onClick={() => handleClearDiagnosticFilter(diag.filterKey)}
                    >
                      <span>{formatFilterKeyLabel(diag.filterKey)}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      setQueryInput("");
                      setDebouncedQuery("");
                      handleResetAllFilters();
                      navigateSectorState(null);
                      setBrowseAllMode(true);
                    }}
                  >
                    Limpiar filtros
                  </button>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setQueryInput("");
                      setDebouncedQuery("");
                      handleResetAllFilters();
                      setBrowseAllMode(false);
                      navigateSectorState(null);
                    }}
                  >
                    Volver a Sectores
                  </button>
                </div>
              </div>
            ))}

          {loadingSearch && !searchResponse && !searchError && (
            <ResultSkeletonList count={6} />
          )}

          {!searchError &&
            searchResponse &&
            viewMode === "product" &&
            (searchResponse.groups?.length ?? 0) > 0 && (
              <div
                className={`offer-list ${loadingSearch ? "offer-list-refreshing" : ""}`}
                aria-busy={loadingSearch}
              >
                {searchResponse.groups!.map((group) => (
                  <ProductCard
                    key={group.groupId}
                    group={group}
                    onAddProductToList={handleAddProductGroupToActiveList}
                    onOpenHistory={setHistoryItem}
                  />
                ))}
              </div>
            )}

          {!searchError &&
            searchResponse &&
            viewMode === "offer" &&
            searchResponse.items.length > 0 && (
              <div
                className={`offer-list ${loadingSearch ? "offer-list-refreshing" : ""}`}
                aria-busy={loadingSearch}
              >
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
            </>
          )}
        </main>

        {hydratedLocal && (
          <ListsAndBudgetPanel
            lists={lists}
            activeListId={activeListId}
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
            onClearListItems={(listId) =>
              commitLists(
                lists.map((l) =>
                  l.id === listId
                    ? { ...l, items: [], updatedAt: new Date().toISOString() }
                    : l
                )
              )
            }
            onRestoreListItems={(listId, restoredItems) =>
              commitLists(
                lists.map((l) =>
                  l.id === listId
                    ? {
                        ...l,
                        items: [...restoredItems],
                        updatedAt: new Date().toISOString(),
                      }
                    : l
                )
              )
            }
            onImportLists={(imported) => {
              const merged = mergeImportedLists(lists, imported);
              commitLists(merged);
              if (!activeListId && merged[0]) setActiveListId(merged[0].id);
            }}
            onOptimizeActiveList={() => {
              void runOptimize();
            }}
            optimizing={optLoading}
          />
        )}
      </div>

      {hydratedLocal && activeList && activeList.items.length > 0 && (
        <div
          className="mobile-list-fab-bar"
          role="region"
          aria-label="Acceso rápido a Mi lista"
        >
          <button
            type="button"
            className="btn mobile-list-fab-secondary"
            onClick={() => {
              document
                .getElementById("mi-lista-panel")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          >
            Mi lista ({activeList.items.length})
          </button>
          <button
            type="button"
            className="btn btn-primary mobile-list-fab-btn"
            onClick={() => {
              void runOptimize();
            }}
            disabled={optLoading}
          >
            {optLoading ? "Comparando..." : "Comparar precios"}
          </button>
        </div>
      )}

      <PriceHistoryModal
        item={historyItem}
        demoMode={false}
        onClose={() => setHistoryItem(null)}
      />
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";

import type { DeliveryModality } from "@/modules/db/schema/enums";
import {
  computeAdjustedStoreTotals,
  computeSplitPurchaseSummary,
  partitionStep1Stores,
} from "@/modules/optimizer/store-replacements";
import type {
  ApprovedSubstitution,
  EvaluatedStoreOption,
  MissingLineAlternativesResponse,
  MissingLineEvaluation,
  NearbyAlternativeSuggestion,
  OptimizeResponse,
  OtherMerchantAvailability,
  SubstitutionCandidate,
} from "@/modules/optimizer/types";
import {
  buildCopyShoppingListText,
  buildVtexMultiSkuCart,
  getVtexCartHostConfig,
  sanitizeExternalUrl,
} from "@/modules/search-lists/external-links";

import {
  formatArs,
  formatBlockingDiagnostic,
  formatBrandName,
  formatDistanceKm,
  formatEstablishmentType,
  formatFreshness,
  formatLocalityName,
  formatProductTitle,
  formatShippingBadge,
  formatStoreName,
  hasPossibleDiscontinuedSuffix,
} from "./formatters";

interface OptimizationPanelProps {
  readonly listName: string;
  readonly loading: boolean;
  readonly error: string | null;
  readonly result: OptimizeResponse | null;
  readonly deliveryMode: DeliveryModality;
  readonly minCoveragePct: number;
  readonly approvedSubstitutions: readonly ApprovedSubstitution[];
  readonly onChangeDeliveryMode: (mode: DeliveryModality) => void;
  readonly onChangeMinCoveragePct: (pct: number) => void;
  readonly onToggleApproveSubstitution: (candidate: SubstitutionCandidate) => void;
  readonly onClearApprovedSubstitutions: () => void;
  readonly onReoptimize: () => void;
  readonly onRemoveLineFromList?: (lineId: string) => void;
  readonly onClose: () => void;
}

interface LineAlternativesCacheEntry {
  readonly loading: boolean;
  readonly error: string | null;
  readonly loaded: boolean;
  readonly alternatives: readonly NearbyAlternativeSuggestion[];
  readonly otherMerchants: readonly OtherMerchantAvailability[];
}

function formatBudgetDifferenceCopy(
  budgetDifferenceArs: number,
  budgetAmountArs: number | null,
  coveredLinesCount: number,
  totalLinesCount: number
): string {
  const absFormatted = formatArs(Math.abs(budgetDifferenceArs), "ARS");
  const refSuffix =
    budgetAmountArs !== null && budgetAmountArs > 0
      ? ` de ${formatArs(budgetAmountArs, "ARS")}`
      : "";
  const isPartial = coveredLinesCount < totalLinesCount;
  const partialSuffix = isPartial
    ? ` (sobre ${coveredLinesCount} de ${totalLinesCount} productos)`
    : "";

  if (budgetDifferenceArs < -0.005) {
    return `${absFormatted} por debajo de tu presupuesto${refSuffix}${partialSuffix}`;
  }
  if (budgetDifferenceArs > 0.005) {
    return `${absFormatted} por encima de tu presupuesto${refSuffix}${partialSuffix}`;
  }
  return `Exacto según tu presupuesto${refSuffix}${partialSuffix}`;
}

function getOtherMerchantsFromEvaluatedStores(
  stores: readonly EvaluatedStoreOption[],
  currentMerchantId: string,
  lineId: string
): OtherMerchantAvailability[] {
  const out: OtherMerchantAvailability[] = [];
  for (const st of stores) {
    if (st.merchantId === currentMerchantId) continue;
    const found = st.coveredLines.find((c) => c.lineId === lineId);
    if (!found) continue;
    out.push({
      merchantId: st.merchantId,
      merchantName: st.merchantName,
      listingId: found.listingId,
      unitPrice: found.appliedUnitPrice,
      currency: found.currency,
      productUrl: found.productUrl ?? null,
      cartAddUrl: found.cartAddUrl ?? null,
    });
  }
  out.sort((a, b) => a.unitPrice - b.unitPrice);
  return out;
}

function mergeOtherMerchants(
  fromServer: readonly OtherMerchantAvailability[],
  fromEvaluated: readonly OtherMerchantAvailability[]
): OtherMerchantAvailability[] {
  const byMerchant = new Map<string, OtherMerchantAvailability>();
  for (const m of [...fromServer, ...fromEvaluated]) {
    const existing = byMerchant.get(m.merchantId);
    if (!existing || m.unitPrice < existing.unitPrice) {
      byMerchant.set(m.merchantId, m);
    }
  }
  return [...byMerchant.values()].sort((a, b) => a.unitPrice - b.unitPrice);
}

function getObservedAgeDays(isoString: string | null | undefined): number | null {
  if (!isoString) return null;
  const ts = new Date(isoString).getTime();
  if (Number.isNaN(ts)) return null;
  return Math.floor(Math.max(0, Date.now() - ts) / (1000 * 60 * 60 * 24));
}

function getLatestObservedAtForStore(store: EvaluatedStoreOption): string | null {
  let latest: string | null = null;
  let latestTs = -1;
  for (const line of store.coveredLines) {
    const ts = new Date(line.observedAt).getTime();
    if (!Number.isNaN(ts) && ts > latestTs) {
      latestTs = ts;
      latest = line.observedAt;
    }
  }
  return latest;
}

function ProductThumb({
  imageUrl,
  alt,
}: {
  readonly imageUrl?: string | null;
  readonly alt: string;
}) {
  const safeSrc = sanitizeExternalUrl(imageUrl);
  if (!safeSrc) return null;
  return (
    <img
      src={safeSrc}
      alt={alt}
      className="opt-line-thumb"
      loading="lazy"
      decoding="async"
      width={44}
      height={44}
    />
  );
}

export function OptimizationPanel({
  listName,
  loading,
  error,
  result,
  deliveryMode,
  minCoveragePct,
  approvedSubstitutions,
  onChangeDeliveryMode,
  onChangeMinCoveragePct,
  onClearApprovedSubstitutions,
  onRemoveLineFromList,
  onClose,
}: OptimizationPanelProps) {
  const defaultMerchantId = useMemo(() => {
    if (!result || result.evaluatedStores.length === 0) return null;
    return (
      result.bestCostOption?.merchantId ??
      result.highestCoverageOption?.merchantId ??
      result.evaluatedStores[0].merchantId
    );
  }, [result]);

  const [selectedMerchantId, setSelectedMerchantId] = useState<string | null>(
    defaultMerchantId
  );
  const [copied, setCopied] = useState(false);
  const [showAllPrimaryStores, setShowAllPrimaryStores] = useState(false);
  const [showLowCoverageStores, setShowLowCoverageStores] = useState(false);
  const [availableExpanded, setAvailableExpanded] = useState(false);
  const [missingExpanded, setMissingExpanded] = useState(false);
  const [removingLineId, setRemovingLineId] = useState<string | null>(null);
  const [suggestingAll, setSuggestingAll] = useState(false);

  useEffect(() => {
    if (!loading) {
      setRemovingLineId(null);
    }
  }, [loading, result]);

  // Reemplazos elegidos por el usuario por comercio: merchantId -> lineId -> alternativa elegida
  const [replacementsByStore, setReplacementsByStore] = useState<
    Record<string, Record<string, NearbyAlternativeSuggestion>>
  >({});

  // Estado de paneles abiertos por tarjeta faltante: `${merchantId}::${lineId}` -> 'alts' | 'others' | null
  const [openMissingAction, setOpenMissingAction] = useState<
    Record<string, "alts" | "others" | null>
  >({});

  // Caché en memoria de alternativas consultadas on-demand: `${merchantId}::${lineId}` -> estado
  const [altsCache, setAltsCache] = useState<
    Record<string, LineAlternativesCacheEntry>
  >({});

  useEffect(() => {
    if (!result || result.evaluatedStores.length === 0) {
      setSelectedMerchantId(null);
      return;
    }
    const stillExists =
      selectedMerchantId &&
      result.evaluatedStores.some((s) => s.merchantId === selectedMerchantId);
    if (!stillExists) {
      setSelectedMerchantId(defaultMerchantId);
    }
  }, [result, defaultMerchantId, selectedMerchantId]);

  const selectedStore = useMemo(() => {
    if (!result || result.evaluatedStores.length === 0) return null;
    return (
      result.evaluatedStores.find((s) => s.merchantId === selectedMerchantId) ??
      result.evaluatedStores[0]
    );
  }, [result, selectedMerchantId]);

  const storeReplacements = selectedStore
    ? (replacementsByStore[selectedStore.merchantId] ?? {})
    : {};

  const adjusted = useMemo(() => {
    if (!selectedStore) return null;
    return computeAdjustedStoreTotals(
      selectedStore,
      storeReplacements,
      result
        ? {
            mode: result.config.budgetMode,
            amountArs: result.config.budgetAmountArs,
          }
        : null
    );
  }, [selectedStore, storeReplacements, result]);

  // Colapsar "Disponibles" por defecto cuando hay > 6 ítems; abrir en listas cortas (<= 6)
  useEffect(() => {
    if (!adjusted) return;
    setAvailableExpanded(adjusted.coveredCount <= 6);
    setMissingExpanded(adjusted.activeMissingLines.length <= 6);
  }, [selectedStore?.merchantId, result]);

  const bestSingleStore = useMemo(() => {
    if (!result || result.evaluatedStores.length === 0) return null;
    return (
      result.bestCostOption ??
      result.highestCoverageOption ??
      result.evaluatedStores[0]
    );
  }, [result]);

  const splitSummary = useMemo(() => {
    if (!result || result.evaluatedStores.length === 0) return null;
    return computeSplitPurchaseSummary(result.evaluatedStores, bestSingleStore);
  }, [result, bestSingleStore]);

  // Ahorro estimado vs promedio de otros comercios con cobertura igual o mayor
  const savingsVsAverage = useMemo(() => {
    if (!result || !selectedStore || !adjusted) return null;
    const peers = result.evaluatedStores.filter(
      (s) =>
        s.merchantId !== selectedStore.merchantId &&
        s.coveredLinesCount >= selectedStore.coveredLinesCount &&
        s.coveredLinesCount > 0
    );
    if (peers.length === 0) return null;
    const avgPeerTotal =
      peers.reduce(
        (sum, s) =>
          sum +
          (s.hasUnknownShippingCost
            ? s.productsSubtotal
            : (s.confirmedTotalCost ?? s.knownTotalCost)),
        0
      ) / peers.length;
    const diff = Math.round((avgPeerTotal - adjusted.displayTotal) * 100) / 100;
    return diff > 10 ? diff : null;
  }, [result, selectedStore, adjusted]);

  const fetchAlternativesForLine = async (
    merchantId: string,
    line: MissingLineEvaluation
  ) => {
    const cacheKey = `${merchantId}::${line.lineId}`;
    const existing = altsCache[cacheKey];
    if (existing?.loaded || existing?.loading) return;

    setAltsCache((prev) => ({
      ...prev,
      [cacheKey]: {
        loading: true,
        error: null,
        loaded: false,
        alternatives: [],
        otherMerchants: [],
      },
    }));

    try {
      const res = await fetch("/api/optimize/alternatives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          items: [
            {
              lineId: line.lineId,
              productId: line.productId ?? null,
              query: line.requestedQuery,
              brand: line.preferredBrand ?? null,
              quantity: line.quantity,
            },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error("No pudimos consultar alternativas en este momento.");
      }
      const data = (await res.json()) as MissingLineAlternativesResponse;
      const entry = data.byLineId[line.lineId];
      setAltsCache((prev) => ({
        ...prev,
        [cacheKey]: {
          loading: false,
          error: null,
          loaded: true,
          alternatives: entry?.alternatives ?? [],
          otherMerchants: entry?.otherMerchants ?? [],
        },
      }));
    } catch {
      setAltsCache((prev) => ({
        ...prev,
        [cacheKey]: {
          loading: false,
          error: "No pudimos cargar alternativas. Intentá de nuevo.",
          loaded: false,
          alternatives: [],
          otherMerchants: [],
        },
      }));
    }
  };

  const handleSuggestAllEquivalents = async (
    merchantId: string,
    missingLines: readonly MissingLineEvaluation[]
  ) => {
    const toFetch = missingLines.filter((m) => {
      const entry = altsCache[`${merchantId}::${m.lineId}`];
      return !entry?.loaded && !entry?.loading;
    });
    if (toFetch.length === 0) return;

    setSuggestingAll(true);
    setAltsCache((prev) => {
      const next = { ...prev };
      for (const m of toFetch) {
        next[`${merchantId}::${m.lineId}`] = {
          loading: true,
          error: null,
          loaded: false,
          alternatives: [],
          otherMerchants: [],
        };
      }
      return next;
    });

    try {
      const res = await fetch("/api/optimize/alternatives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          items: toFetch.map((line) => ({
            lineId: line.lineId,
            productId: line.productId ?? null,
            query: line.requestedQuery,
            brand: line.preferredBrand ?? null,
            quantity: line.quantity,
          })),
        }),
      });
      if (!res.ok) {
        throw new Error("No pudimos consultar equivalentes.");
      }
      const data = (await res.json()) as MissingLineAlternativesResponse;
      setAltsCache((prev) => {
        const next = { ...prev };
        for (const m of toFetch) {
          const entry = data.byLineId[m.lineId];
          next[`${merchantId}::${m.lineId}`] = {
            loading: false,
            error: null,
            loaded: true,
            alternatives: entry?.alternatives ?? [],
            otherMerchants: entry?.otherMerchants ?? [],
          };
        }
        return next;
      });
    } catch {
      setAltsCache((prev) => {
        const next = { ...prev };
        for (const m of toFetch) {
          next[`${merchantId}::${m.lineId}`] = {
            loading: false,
            error: "No pudimos cargar equivalentes. Intentá de nuevo.",
            loaded: false,
            alternatives: [],
            otherMerchants: [],
          };
        }
        return next;
      });
    } finally {
      setSuggestingAll(false);
    }
  };

  const handleToggleMissingAction = (
    merchantId: string,
    line: MissingLineEvaluation,
    action: "alts" | "others"
  ) => {
    const cacheKey = `${merchantId}::${line.lineId}`;
    const current = openMissingAction[cacheKey] ?? null;
    const next = current === action ? null : action;
    setOpenMissingAction((prev) => ({ ...prev, [cacheKey]: next }));
    if (next !== null) {
      void fetchAlternativesForLine(merchantId, line);
    }
  };

  const handleApplyReplacement = (
    merchantId: string,
    lineId: string,
    alt: NearbyAlternativeSuggestion
  ) => {
    setReplacementsByStore((prev) => ({
      ...prev,
      [merchantId]: {
        ...(prev[merchantId] ?? {}),
        [lineId]: alt,
      },
    }));
    const cacheKey = `${merchantId}::${lineId}`;
    setOpenMissingAction((prev) => ({ ...prev, [cacheKey]: null }));
  };

  const handleUndoReplacement = (merchantId: string, lineId: string) => {
    setReplacementsByStore((prev) => {
      const storeMap = { ...(prev[merchantId] ?? {}) };
      delete storeMap[lineId];
      return { ...prev, [merchantId]: storeMap };
    });
  };

  const handleClearStoreReplacements = (merchantId: string) => {
    setReplacementsByStore((prev) => {
      const next = { ...prev };
      delete next[merchantId];
      return next;
    });
  };

  const handleCopySelectedList = async () => {
    if (!selectedStore || !adjusted) return;
    const displayStore = formatStoreName(selectedStore.merchantName);
    const shippingBadge = formatShippingBadge({
      modality: selectedStore.shipping.modality,
      costType: selectedStore.shipping.costType,
      cost: selectedStore.shipping.shippingCostKnown,
      estimationMethod: selectedStore.shipping.estimationMethod,
    });
    const displayTotal = formatArs(adjusted.displayTotal, "ARS");
    const allLinesForCopy = [
      ...selectedStore.coveredLines.map((line) => ({
        title: formatProductTitle(line.matchedTitle),
        quantity: line.quantity,
        lineSubtotalFormatted: formatArs(line.lineSubtotal, line.currency),
      })),
      ...adjusted.activeReplacements.map((rep) => ({
        title: formatProductTitle(rep.alternative.title),
        quantity: rep.quantity,
        lineSubtotalFormatted: formatArs(
          rep.alternative.unitPrice * rep.quantity,
          rep.alternative.currency
        ),
      })),
    ];

    const text = buildCopyShoppingListText({
      storeName: displayStore,
      lines: allLinesForCopy,
      totalFormatted: displayTotal,
      shippingNote: selectedStore.hasUnknownShippingCost
        ? selectedStore.shipping.modality === "retiro_en_local"
          ? "solo productos"
          : "sin envío"
        : shippingBadge.label.toLowerCase(),
      missingCount: adjusted.missingCount,
    });

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const selectedShippingBadge = selectedStore
    ? formatShippingBadge({
        modality: selectedStore.shipping.modality,
        costType: selectedStore.shipping.costType,
        cost: selectedStore.shipping.shippingCostKnown,
        estimationMethod: selectedStore.shipping.estimationMethod,
      })
    : null;

  const selectedSafeMerchantUrl = selectedStore
    ? sanitizeExternalUrl(selectedStore.merchantUrl)
    : null;

  const selectedStoreCart = useMemo(() => {
    if (!selectedStore || !adjusted) return null;
    if (adjusted.activeReplacements.length > 0) {
      return buildVtexMultiSkuCart(selectedStore.merchantUrl, [
        ...selectedStore.coveredLines.map((cl) => ({
          sku: cl.vtexCartItem?.sku ?? null,
          seller: cl.vtexCartItem?.seller ?? null,
          sc: cl.vtexCartItem?.sc ?? null,
          quantity: cl.quantity,
        })),
        ...adjusted.activeReplacements.map((rep) => ({
          sku: rep.alternative.vtexCartItem?.sku ?? null,
          seller: rep.alternative.vtexCartItem?.seller ?? null,
          sc: rep.alternative.vtexCartItem?.sc ?? null,
          quantity: rep.quantity,
        })),
      ]);
    }
    const serverUrls = (selectedStore.cartUrls ?? [])
      .map((u) => sanitizeExternalUrl(u))
      .filter((u): u is string => u !== null);
    const serverPrimary =
      sanitizeExternalUrl(selectedStore.cartUrl) ?? serverUrls[0] ?? null;
    if (!serverPrimary) return null;
    return {
      supported: true,
      mode: selectedStore.cartMode ?? null,
      requiresLogin: Boolean(selectedStore.requiresLogin),
      cartUrl: serverPrimary,
      cartUrls: serverUrls.length > 0 ? serverUrls : [serverPrimary],
      includedCount: selectedStore.cartIncludedCount ?? selectedStore.coveredLinesCount,
      omittedCount: selectedStore.missingCartItems ?? 0,
    };
  }, [selectedStore, adjusted]);

  const safePrimaryCartUrl = selectedStoreCart
    ? sanitizeExternalUrl(selectedStoreCart.cartUrl)
    : null;
  const safeCartBatchUrls = selectedStoreCart
    ? selectedStoreCart.cartUrls
        .map((u) => sanitizeExternalUrl(u))
        .filter((u): u is string => u !== null)
    : [];

  const selectedLatestObservedLine = selectedStore
    ? selectedStore.coveredLines.reduce<
        (typeof selectedStore.coveredLines)[number] | null
      >((latest, cur) => {
        if (!latest) return cur;
        return new Date(cur.observedAt).getTime() >
          new Date(latest.observedAt).getTime()
          ? cur
          : latest;
      }, null)
    : null;

  const selectedStockFreshness = selectedLatestObservedLine
    ? formatFreshness(
        selectedLatestObservedLine.observedAt,
        selectedLatestObservedLine.sourceName,
        selectedLatestObservedLine.verificacion
      )
    : null;

  const selectedStockAgeDays = getObservedAgeDays(
    selectedLatestObservedLine?.observedAt
  );
  const selectedStockIsOld =
    selectedStockAgeDays !== null && selectedStockAgeDays >= 3;
  const selectedStockIsVeryOld =
    selectedStockAgeDays !== null && selectedStockAgeDays >= 7;

  return (
    <section
      className="card opt-panel"
      aria-label="Comparativa de compra para tu lista"
    >
      <div className="opt-header-bar">
        <div>
          <h2 className="section-title" style={{ marginBottom: "0.15rem" }}>
            Dónde te conviene comprar
          </h2>
          <span className="muted-note">Lista: {listName}</span>
        </div>

        <div className="opt-controls">
          <label className="opt-cov-control">
            <span>Cobertura mín.</span>
            <select
              className="select"
              style={{ width: "auto" }}
              value={minCoveragePct}
              disabled={loading}
              onChange={(e) => {
                const next = Number(e.target.value);
                onChangeMinCoveragePct(next);
              }}
            >
              <option value={100}>100%</option>
              <option value={90}>90%</option>
              <option value={80}>80%</option>
              <option value={70}>70%</option>
            </select>
          </label>

          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>

      {approvedSubstitutions.length > 0 && (
        <div className="opt-subs-banner">
          <span>
            Usando {approvedSubstitutions.length}{" "}
            {approvedSubstitutions.length === 1 ? "reemplazo" : "reemplazos"} en
            esta comparación.
          </span>
          <button
            type="button"
            className="btn-link"
            onClick={onClearApprovedSubstitutions}
          >
            Restablecer
          </button>
        </div>
      )}

      {error && <div className="error-box">{error}</div>}
      {loading && (
        <p className="muted-note" style={{ marginTop: "0.75rem" }}>
          Comparando comercios para tu lista...
        </p>
      )}

      {!loading && result && (
        <>
          {result.blockingDiagnostics.length > 0 && (
            <div className="diagnostic-box" style={{ marginTop: "0.75rem" }}>
              {result.blockingDiagnostics
                .filter(
                  (diag) =>
                    !(
                      diag.code === "min_coverage_not_met" &&
                      !result.bestCostOption &&
                      result.highestCoverageOption
                    )
                )
                .map((diag, idx) => (
                  <div
                    key={`${diag.code}-${idx}`}
                    style={{ fontSize: "0.86rem", fontWeight: 500 }}
                  >
                    {formatBlockingDiagnostic(
                      diag,
                      result.config.minCoveragePct,
                      result.config.budgetAmountArs
                    )}
                  </div>
                ))}
              {!result.bestCostOption && result.highestCoverageOption && (
                <div style={{ fontSize: "0.86rem", fontWeight: 500 }}>
                  Ningún comercio cubre el {result.config.minCoveragePct}% de tu
                  lista; mostramos el más completo.
                </div>
              )}
            </div>
          )}

          {result.evaluatedStores.length === 0 && (
            <p className="muted-note" style={{ marginTop: "0.85rem" }}>
              No encontramos comercios con productos disponibles para esta lista.
            </p>
          )}

          {result.evaluatedStores.length > 0 && selectedStore && adjusted && (() => {
            const storeEntries = result.evaluatedStores.map((st) => {
              const stAdjusted = computeAdjustedStoreTotals(
                st,
                replacementsByStore[st.merchantId] ?? {}
              );
              const covPct =
                stAdjusted.totalLinesCount > 0
                  ? Math.round(
                      (stAdjusted.coveredCount / stAdjusted.totalLinesCount) * 100
                    )
                  : 0;
              const meetsCoverage = covPct >= result.config.minCoveragePct;
              return { st, stAdjusted, covPct, meetsCoverage };
            });

            const partitioned = partitionStep1Stores(
              storeEntries.map((e) => ({
                item: e,
                covPct: e.covPct,
                displayTotal:
                  e.stAdjusted.replacementsCount === 0 &&
                  typeof e.st.comparableFullListTotalArs === "number" &&
                  Number.isFinite(e.st.comparableFullListTotalArs)
                    ? e.st.comparableFullListTotalArs
                    : e.stAdjusted.displayTotal,
                meetsCoverage: e.meetsCoverage,
              })),
              4,
              50
            );
            const eligibleEntries = partitioned.eligible.map((p) => p.item);
            const visiblePrimaryEntries = partitioned.visiblePrimary.map(
              (p) => p.item
            );
            const collapsedEntries = partitioned.collapsed.map((p) => p.item);
            const singleEligibleOnly = eligibleEntries.length === 1;

            const PRIMARY_COMPACT_LIMIT = 5;
            const hasMorePrimary = visiblePrimaryEntries.length > PRIMARY_COMPACT_LIMIT;
            const displayedPrimaryEntries =
              showAllPrimaryStores || !hasMorePrimary
                ? visiblePrimaryEntries
                : (() => {
                    const top = visiblePrimaryEntries.slice(0, PRIMARY_COMPACT_LIMIT);
                    const selectedInTop = top.some(
                      (e) => e.st.merchantId === selectedStore.merchantId
                    );
                    if (!selectedInTop) {
                      const selEntry = visiblePrimaryEntries.find(
                        (e) => e.st.merchantId === selectedStore.merchantId
                      );
                      if (selEntry) {
                        return [...top.slice(0, PRIMARY_COMPACT_LIMIT - 1), selEntry];
                      }
                    }
                    return top;
                  })();

            const renderStoreTabCard = (
              entry: (typeof storeEntries)[number],
              isSecondary: boolean
            ) => {
              const { st, stAdjusted, covPct } = entry;
              const isSelected = st.merchantId === selectedStore.merchantId;
              const isBestPrice =
                eligibleEntries.length >= 2 &&
                bestSingleStore?.merchantId === st.merchantId;
              const isHighestCoverageBadge =
                (singleEligibleOnly &&
                  eligibleEntries[0]?.st.merchantId === st.merchantId) ||
                (!isBestPrice &&
                  !singleEligibleOnly &&
                  result.highestCoverageOption?.merchantId === st.merchantId &&
                  (eligibleEntries.length === 0 ||
                    (result.highestCoverageOption?.coveredLinesCount ?? 0) >
                      (bestSingleStore?.coveredLinesCount ?? 0)));
              const cartCfg = getVtexCartHostConfig(st.merchantUrl);
              const cartMode = st.cartMode ?? cartCfg?.mode ?? null;
              const storeAgeDays = getObservedAgeDays(
                getLatestObservedAtForStore(st)
              );
              const storeStockOld = storeAgeDays !== null && storeAgeDays >= 3;

              return (
                <button
                  key={st.merchantId}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-selected={isSelected ? "true" : "false"}
                  className={`opt-store-tab ${isSelected ? "opt-store-tab-active" : ""} ${
                    isSecondary && !isSelected ? "opt-store-tab-low-cov" : ""
                  }`}
                  onClick={() => {
                    setSelectedMerchantId(st.merchantId);
                    setCopied(false);
                  }}
                >
                  <div className="opt-store-tab-top">
                    <span className="opt-store-tab-name" title={formatStoreName(st.merchantName)}>
                      {formatStoreName(st.merchantName)}
                    </span>
                    <div className="opt-store-tab-badges">
                      {isSelected && (
                        <span className="opt-selected-badge">✓ Seleccionado</span>
                      )}
                      {isBestPrice && (
                        <span className="badge badge-ok">Más barato</span>
                      )}
                      {isHighestCoverageBadge && (
                        <span className="badge badge-info">Mayor cobertura</span>
                      )}
                    </div>
                  </div>

                  <div className="opt-store-tab-price">
                    {formatArs(stAdjusted.displayTotal, "ARS")}
                  </div>
                  {stAdjusted.missingCount > 0 &&
                    stAdjusted.replacementsCount === 0 &&
                    typeof st.missingReferenceEstimateArs === "number" &&
                    st.missingReferenceEstimateArs > 0 &&
                    typeof st.comparableFullListTotalArs === "number" && (
                      <div
                        className="opt-store-tab-comparable"
                        title={`Incluye precio promedio de los ${st.missingReferenceCount ?? stAdjusted.missingCount} faltantes en otros comercios para comparar parejo`}
                      >
                        ~{formatArs(st.comparableFullListTotalArs, "ARS")} est.
                        lista completa
                      </div>
                    )}

                  <div className="opt-store-tab-cart-row">
                    {cartMode === "vtex_direct" ? (
                      <span
                        className="opt-cart-tag opt-cart-tag-direct"
                        title="Soporta carga automática de carrito"
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <circle cx="9" cy="21" r="1" />
                          <circle cx="20" cy="21" r="1" />
                          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                        </svg>
                        Carrito directo
                      </span>
                    ) : cartMode === "vtex_requires_login" ? (
                      <span
                        className="opt-cart-tag opt-cart-tag-login"
                        title="Carrito automático (puede pedir inicio de sesión)"
                      >
                        Carrito (con acceso)
                      </span>
                    ) : (
                      <span
                        className="opt-cart-tag opt-cart-tag-manual"
                        title="Compra manual abriendo cada producto"
                      >
                        Compra manual
                      </span>
                    )}
                    {storeStockOld && (
                      <span
                        className="opt-tab-age-warn"
                        title={`Stock verificado hace ${storeAgeDays} días; conviene confirmarlo antes de comprar`}
                      >
                        Hace {storeAgeDays}d
                      </span>
                    )}
                  </div>

                  <div className="opt-store-tab-footer">
                    <div className="opt-store-tab-cov">
                      <span className="opt-store-tab-cov-text">
                        {stAdjusted.coveredCount} de {stAdjusted.totalLinesCount}{" "}
                        disp.
                      </span>
                      {stAdjusted.missingCount > 0 && (
                        <span className="opt-missing-chip">
                          Faltan {stAdjusted.missingCount}
                        </span>
                      )}
                    </div>

                    <div className="opt-cov-bar" aria-hidden="true">
                      <div
                        className="opt-cov-bar-fill"
                        style={{ width: `${covPct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            };

            return (
            <div className="opt-two-step">
              {/* Resumen comparativo: 1 solo comercio vs Compra dividida */}
              {bestSingleStore && splitSummary && (
                <div
                  className="opt-compare-grid"
                  role="region"
                  aria-label="Resumen: un solo comercio versus compra dividida"
                >
                  <div className="opt-compare-card opt-compare-card-single">
                    <div className="opt-compare-card-head">
                      <span className="opt-compare-eyebrow">
                        En 1 solo comercio
                      </span>
                      <span className="badge badge-ok">Más práctico</span>
                    </div>
                    <div className="opt-compare-store-title">
                      {formatStoreName(bestSingleStore.merchantName)}
                    </div>
                    <div className="opt-compare-price">
                      {formatArs(
                        bestSingleStore.hasUnknownShippingCost
                          ? bestSingleStore.productsSubtotal
                          : (bestSingleStore.confirmedTotalCost ??
                              bestSingleStore.knownTotalCost),
                        "ARS"
                      )}
                    </div>
                    <div className="opt-compare-meta">
                      <span>
                        {bestSingleStore.coveredLinesCount} de{" "}
                        {bestSingleStore.totalLinesCount} productos
                      </span>
                      {bestSingleStore.missingLines.length > 0 && (
                        <span className="opt-missing-chip">
                          Faltan {bestSingleStore.missingLines.length}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="opt-compare-card opt-compare-card-split">
                    <div className="opt-compare-card-head">
                      <span className="opt-compare-eyebrow">
                        Compra dividida (mejor precio)
                      </span>
                      {splitSummary.savingsVsSingleArs >= 10 &&
                      splitSummary.savingsVsSinglePct >= 1 ? (
                        <span className="badge badge-discount">
                          Ahorrás {formatArs(splitSummary.savingsVsSingleArs, "ARS")} (
                          {splitSummary.savingsVsSinglePct}%)
                        </span>
                      ) : (
                        <span className="badge badge-info">
                          {splitSummary.storesUsedCount}{" "}
                          {splitSummary.storesUsedCount === 1
                            ? "comercio"
                            : "comercios"}
                        </span>
                      )}
                    </div>
                    <div className="opt-compare-store-title">
                      {splitSummary.storesUsedCount}{" "}
                      {splitSummary.storesUsedCount === 1
                        ? "comercio"
                        : "comercios"}
                    </div>
                    <div className="opt-compare-price">
                      {formatArs(splitSummary.totalCost, "ARS")}
                    </div>
                    <div className="opt-compare-meta">
                      <span>
                        {splitSummary.coveredCount} de{" "}
                        {splitSummary.totalLinesCount} productos
                      </span>
                      {splitSummary.missingCount > 0 && (
                        <span className="opt-missing-chip">
                          Faltan {splitSummary.missingCount}
                        </span>
                      )}
                    </div>
                    {splitSummary.storesBreakdown.length > 1 && (
                      <div className="opt-split-breakdown">
                        {splitSummary.storesBreakdown.slice(0, 4).map((sb) => (
                          <span
                            key={sb.merchantId}
                            className="opt-split-store-pill"
                          >
                            {formatStoreName(sb.merchantName)} ({sb.itemsCount}) ·{" "}
                            {formatArs(sb.subtotal, "ARS")}
                          </span>
                        ))}
                        {splitSummary.storesBreakdown.length > 4 && (
                          <span className="muted-note" style={{ fontSize: "0.74rem" }}>
                            +{splitSummary.storesBreakdown.length - 4} más
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* PASO 1: Elegí el supermercado */}
              <div className="opt-step-block">
                <div className="opt-step-heading-row">
                  <div className="opt-step-heading">
                    <span className="opt-step-pill">Paso 1</span>
                    <h3 className="opt-step-title">Elegí el supermercado</h3>
                  </div>

                  <div className="opt-cart-legend" aria-label="Tipos de carga de compra">
                    <span
                      className="opt-cart-legend-item"
                      title="Carga todos los productos disponibles al carrito del súper en 1 clic."
                    >
                      <span className="opt-cart-legend-dot opt-cart-legend-dot-direct" aria-hidden="true" />
                      <strong>Carrito directo:</strong> 1 clic
                    </span>
                    <span
                      className="opt-cart-legend-item"
                      title="Abrís cada producto manualmente en la tienda online."
                    >
                      <span className="opt-cart-legend-dot opt-cart-legend-dot-manual" aria-hidden="true" />
                      <strong>Compra manual:</strong> por producto
                    </span>
                  </div>
                </div>

                <div
                  className="opt-store-tabs"
                  role="tablist"
                  aria-label="Supermercados recomendados"
                >
                  {displayedPrimaryEntries.map((entry) =>
                    renderStoreTabCard(entry, false)
                  )}
                </div>

                <div className="opt-step1-toggles">
                  {hasMorePrimary && (
                    <button
                      type="button"
                      className="btn btn-sm opt-low-cov-toggle"
                      aria-expanded={showAllPrimaryStores}
                      onClick={() => setShowAllPrimaryStores((prev) => !prev)}
                    >
                      {showAllPrimaryStores
                        ? "Mostrar menos"
                        : `Ver los ${visiblePrimaryEntries.length} comercios`}
                    </button>
                  )}

                  {collapsedEntries.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm opt-low-cov-toggle"
                      aria-expanded={showLowCoverageStores}
                      onClick={() => setShowLowCoverageStores((prev) => !prev)}
                    >
                      {showLowCoverageStores
                        ? `Ocultar comercios con menor cobertura (${collapsedEntries.length})`
                        : `Ver ${collapsedEntries.length} ${
                            collapsedEntries.length === 1
                              ? "comercio con menor cobertura"
                              : "comercios con menor cobertura"
                          }`}
                    </button>
                  )}
                </div>

                {collapsedEntries.length > 0 && showLowCoverageStores && (
                  <div
                    className="opt-store-tabs opt-store-tabs-secondary"
                    role="tablist"
                    aria-label="Supermercados con menor cobertura"
                  >
                    {collapsedEntries.map((entry) =>
                      renderStoreTabCard(entry, true)
                    )}
                  </div>
                )}
              </div>

              {/* PASO 2: Vista del súper elegido + faltantes accionables */}
              <div
                className="opt-step-block opt-selected-panel"
                role="tabpanel"
                aria-label={`Detalle de compra en ${formatStoreName(selectedStore.merchantName)}`}
              >
                <div className="opt-step-heading">
                  <span className="opt-step-pill">Paso 2</span>
                  <h3 className="opt-step-title">
                    Tu compra en {formatStoreName(selectedStore.merchantName)}
                  </h3>
                </div>

                {/* Resumen compacto superior */}
                <div className="opt-summary-bar">
                  <div className="opt-summary-main">
                    <div className="opt-summary-store-row">
                      <strong className="opt-summary-store-name">
                        {formatStoreName(selectedStore.merchantName)}
                      </strong>
                      {formatEstablishmentType(
                        selectedStore.effectiveEstablishmentType
                      ) && (
                        <span className="muted-note">
                          ·{" "}
                          {formatEstablishmentType(
                            selectedStore.effectiveEstablishmentType
                          )}
                        </span>
                      )}
                      {formatLocalityName(
                        selectedStore.branch?.locality,
                        selectedStore.branch?.province
                      ) && (
                        <span className="muted-note">
                          ·{" "}
                          {formatLocalityName(
                            selectedStore.branch?.locality,
                            selectedStore.branch?.province
                          )}
                        </span>
                      )}
                      {formatDistanceKm(selectedStore.branch?.distanceMeters) && (
                        <span className="muted-note">
                          · A{" "}
                          {formatDistanceKm(selectedStore.branch?.distanceMeters)}
                        </span>
                      )}
                    </div>

                    <div className="opt-summary-stats">
                      <span className="badge badge-ok">
                        {adjusted.coveredCount} de {adjusted.totalLinesCount}{" "}
                        disponibles
                      </span>
                      {adjusted.missingCount > 0 && (
                        <span className="opt-missing-chip">
                          {adjusted.missingCount}{" "}
                          {adjusted.missingCount === 1
                            ? "no disponible"
                            : "no disponibles"}
                        </span>
                      )}
                      {savingsVsAverage !== null && (
                        <span className="badge badge-info">
                          Ahorrás {formatArs(savingsVsAverage)} vs. promedio
                        </span>
                      )}
                      {selectedShippingBadge &&
                        !selectedStore.hasUnknownShippingCost && (
                          <span
                            className={`shipping-chip ${
                              selectedShippingBadge.tone === "ok"
                                ? "shipping-chip-ok"
                                : selectedShippingBadge.tone === "warn"
                                  ? "shipping-chip-warn"
                                  : ""
                            }`}
                            title={selectedShippingBadge.tooltip}
                          >
                            {selectedShippingBadge.label}
                          </span>
                        )}
                    </div>

                    {adjusted.budgetDifferenceArs !== null && (
                      <p
                        className={`opt-budget-alert ${
                          adjusted.budgetDifferenceArs > 0.005
                            ? "opt-budget-alert-over"
                            : "opt-budget-alert-under"
                        }`}
                      >
                        <strong>
                          {formatBudgetDifferenceCopy(
                            adjusted.budgetDifferenceArs,
                            result.config.budgetAmountArs,
                            adjusted.coveredCount,
                            adjusted.totalLinesCount
                          )}
                        </strong>
                      </p>
                    )}

                    {selectedStockFreshness && (
                      <p
                        className={
                          selectedStockIsOld
                            ? `opt-freshness-warn ${
                                selectedStockIsVeryOld
                                  ? "opt-freshness-stale"
                                  : ""
                              }`
                            : "muted-note"
                        }
                        style={
                          selectedStockIsOld
                            ? undefined
                            : { margin: "0.35rem 0 0", fontSize: "0.78rem" }
                        }
                        title={selectedStockFreshness.fullDateTitle}
                      >
                        {(selectedStockIsOld || selectedStockFreshness.isStale) && (
                          <span className="stale-dot" aria-hidden="true" />
                        )}
                        Stock verificado:{" "}
                        <strong>{selectedStockFreshness.ageOnly}</strong>
                        {selectedStockIsOld && " · conviene confirmar"}
                      </p>
                    )}
                  </div>

                  <div className="opt-summary-right">
                    <div className="opt-total-price">
                      {formatArs(adjusted.displayTotal, "ARS")}
                    </div>
                    <div className="opt-actions-row" style={{ marginTop: "0.45rem", justifyContent: "flex-end" }}>
                      {safePrimaryCartUrl && selectedStoreCart ? (
                        <a
                          href={safePrimaryCartUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm btn-primary opt-buy-link"
                        >
                          {safeCartBatchUrls.length > 1
                            ? `Cargar carrito en ${formatStoreName(selectedStore.merchantName)} (tanda 1/${safeCartBatchUrls.length})`
                            : selectedStoreCart.includedCount < adjusted.totalLinesCount
                              ? `Cargar carrito en ${formatStoreName(selectedStore.merchantName)} (${selectedStoreCart.includedCount} de ${adjusted.totalLinesCount})`
                              : `Cargar carrito en ${formatStoreName(selectedStore.merchantName)}`}{" "}
                          ↗
                        </a>
                      ) : (
                        selectedSafeMerchantUrl && (
                          <a
                            href={selectedSafeMerchantUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-sm btn-primary opt-buy-link"
                          >
                            Ir a {formatStoreName(selectedStore.merchantName)} ↗
                          </a>
                        )
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleCopySelectedList()}
                      >
                        {copied ? "Lista copiada" : "Copiar lista"}
                      </button>
                    </div>
                    {safePrimaryCartUrl && selectedStoreCart && (
                      <div style={{ textAlign: "right", marginTop: "0.3rem" }}>
                        {safeCartBatchUrls.length > 1 && (
                          <div className="opt-actions-row" style={{ justifyContent: "flex-end", gap: "0.35rem", marginBottom: "0.2rem" }}>
                            {safeCartBatchUrls.slice(1).map((batchUrl, bIdx) => (
                              <a
                                key={batchUrl}
                                href={batchUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-link"
                                style={{ fontSize: "0.78rem" }}
                              >
                                Tanda {bIdx + 2}/{safeCartBatchUrls.length} ↗
                              </a>
                            ))}
                          </div>
                        )}
                        {selectedStoreCart.requiresLogin && (
                          <p className="muted-note" style={{ margin: 0, fontSize: "0.75rem" }}>
                            Puede pedirte tu mail o iniciar sesión
                          </p>
                        )}
                        {selectedStoreCart.omittedCount > 0 && (
                          <p className="muted-note" style={{ margin: "0.15rem 0 0", fontSize: "0.74rem" }}>
                            {selectedStoreCart.omittedCount === 1
                              ? "1 producto sin carga directa (podés abrirlo abajo)."
                              : `${selectedStoreCart.omittedCount} productos sin carga directa (podés abrirlos abajo).`}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {selectedStore.hasUnknownShippingCost && (
                    <p className="opt-shipping-note opt-shipping-note-full">
                      El total no incluye envío (a consultar con el comercio).
                    </p>
                  )}
                </div>

                {/* Aviso discreto cuando hay reemplazos elegidos */}
                {adjusted.replacementsCount > 0 && (
                  <div className="opt-replacements-notice">
                    <span>
                      Incluye {adjusted.replacementsCount}{" "}
                      {adjusted.replacementsCount === 1
                        ? "producto reemplazado"
                        : "productos reemplazados"}{" "}
                      por vos en este supermercado.
                    </span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() =>
                        handleClearStoreReplacements(selectedStore.merchantId)
                      }
                    >
                      Deshacer reemplazos
                    </button>
                  </div>
                )}

                {/* SECCIÓN: No disponibles en este supermercado (diseño cálido y compacto) */}
                {adjusted.activeMissingLines.length > 0 && (
                  <div className="opt-section-group opt-missing-section">
                    <div className="opt-missing-section-head">
                      <h4 className="opt-section-subtitle" style={{ margin: 0 }}>
                        No disponibles en {formatStoreName(selectedStore.merchantName)} (
                        {adjusted.activeMissingLines.length})
                      </h4>
                      <div className="opt-missing-head-actions">
                        <button
                          type="button"
                          className="btn btn-sm opt-suggest-all-btn"
                          disabled={suggestingAll || loading}
                          onClick={() =>
                            void handleSuggestAllEquivalents(
                              selectedStore.merchantId,
                              adjusted.activeMissingLines
                            )
                          }
                        >
                          {suggestingAll
                            ? "Buscando equivalentes..."
                            : "Sugerir equivalentes"}
                        </button>
                        {adjusted.activeMissingLines.length > 6 && (
                          <button
                            type="button"
                            className="btn-link"
                            aria-expanded={missingExpanded}
                            onClick={() => setMissingExpanded((prev) => !prev)}
                          >
                            {missingExpanded
                              ? "Mostrar menos"
                              : `Ver los ${adjusted.activeMissingLines.length}`}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="opt-missing-list-compact">
                      {(missingExpanded
                        ? adjusted.activeMissingLines
                        : adjusted.activeMissingLines.slice(0, 6)
                      ).map((m) => {
                        const cacheKey = `${selectedStore.merchantId}::${m.lineId}`;
                        const activeAction = openMissingAction[cacheKey] ?? null;
                        const cacheEntry = altsCache[cacheKey];
                        const evaluatedOthers =
                          getOtherMerchantsFromEvaluatedStores(
                            result.evaluatedStores,
                            selectedStore.merchantId,
                            m.lineId
                          );
                        const cheapestOther = evaluatedOthers[0] ?? null;
                        const safeThumb = sanitizeExternalUrl(m.imageUrl);

                        return (
                          <div key={m.lineId} className="opt-missing-row-wrap">
                            <div className="opt-missing-row-compact">
                              <div className="opt-missing-row-left">
                                {safeThumb && (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={safeThumb}
                                    alt={formatProductTitle(m.requestedQuery)}
                                    className="opt-missing-thumb-sm"
                                    loading="lazy"
                                    decoding="async"
                                    width={36}
                                    height={36}
                                  />
                                )}
                                <div style={{ minWidth: 0 }}>
                                  <div
                                    className="opt-missing-row-title"
                                    title={formatProductTitle(m.requestedQuery)}
                                  >
                                    {formatProductTitle(m.requestedQuery)}
                                    {m.quantity > 1 && (
                                      <span className="muted-note">
                                        {" "}
                                        × {m.quantity}
                                      </span>
                                    )}
                                  </div>
                                  {cheapestOther ? (
                                    <div className="opt-missing-avail-other">
                                      Sí está en{" "}
                                      {formatStoreName(
                                        cheapestOther.merchantName
                                      )}{" "}
                                      ·{" "}
                                      {formatArs(
                                        cheapestOther.unitPrice,
                                        cheapestOther.currency
                                      )}
                                    </div>
                                  ) : (
                                    <div className="opt-missing-avail-none">
                                      Sin stock online
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="opt-missing-row-actions">
                                <button
                                  type="button"
                                  className={`btn btn-sm ${
                                    activeAction === "alts" ? "btn-primary" : ""
                                  }`}
                                  onClick={() =>
                                    handleToggleMissingAction(
                                      selectedStore.merchantId,
                                      m,
                                      "alts"
                                    )
                                  }
                                >
                                  Buscar reemplazo
                                </button>
                                {onRemoveLineFromList && (
                                  <button
                                    type="button"
                                    className="btn-link opt-missing-remove-btn"
                                    title="Quitar de Mi lista"
                                    disabled={loading || removingLineId === m.lineId}
                                    onClick={() => {
                                      setRemovingLineId(m.lineId);
                                      setReplacementsByStore((prev) => {
                                        const next: typeof prev = {};
                                        for (const [mid, map] of Object.entries(prev)) {
                                          const copy = { ...map };
                                          delete copy[m.lineId];
                                          next[mid] = copy;
                                        }
                                        return next;
                                      });
                                      onRemoveLineFromList(m.lineId);
                                    }}
                                  >
                                    {removingLineId === m.lineId
                                      ? "Quitando..."
                                      : "Quitar"}
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Pre-sugerencia en 1 clic cuando se consultaron equivalentes en bloque */}
                            {activeAction !== "alts" &&
                              cacheEntry?.loaded &&
                              cacheEntry.alternatives.length > 0 && (
                                <div className="opt-quick-suggestion-strip">
                                  <span className="opt-quick-suggestion-text">
                                    Sugerido:{" "}
                                    <strong>
                                      {formatProductTitle(
                                        cacheEntry.alternatives[0].title
                                      )}
                                    </strong>{" "}
                                    (
                                    {formatArs(
                                      cacheEntry.alternatives[0].unitPrice *
                                        m.quantity,
                                      cacheEntry.alternatives[0].currency
                                    )}
                                    )
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    onClick={() =>
                                      handleApplyReplacement(
                                        selectedStore.merchantId,
                                        m.lineId,
                                        cacheEntry.alternatives[0]
                                      )
                                    }
                                  >
                                    Usar
                                  </button>
                                </div>
                              )}

                            {/* Panel inline: Buscar reemplazo */}
                            {activeAction === "alts" && (
                              <div className="opt-inline-drawer">
                                {cacheEntry?.loading && (
                                  <div className="opt-skeleton-list" aria-busy="true">
                                    <div className="opt-skeleton-row" />
                                    <div className="opt-skeleton-row" />
                                  </div>
                                )}

                                {!cacheEntry?.loading && cacheEntry?.error && (
                                  <p className="muted-note" style={{ margin: 0 }}>
                                    {cacheEntry.error}
                                  </p>
                                )}

                                {!cacheEntry?.loading &&
                                  !cacheEntry?.error &&
                                  cacheEntry?.loaded &&
                                  cacheEntry.alternatives.length === 0 && (
                                    <p className="muted-note" style={{ margin: 0 }}>
                                      No encontramos un equivalente directo en
                                      este supermercado.
                                    </p>
                                  )}

                                {!cacheEntry?.loading &&
                                  cacheEntry &&
                                  cacheEntry.alternatives.length > 0 && (
                                    <div className="opt-alt-list">
                                      {cacheEntry.alternatives.map((alt) => {
                                        const brandLabel = formatBrandName(
                                          alt.brand
                                        );
                                        return (
                                          <div
                                            key={alt.listingId}
                                            className="opt-alt-row"
                                          >
                                            <div className="opt-alt-left">
                                              <ProductThumb
                                                imageUrl={alt.imageUrl}
                                                alt={formatProductTitle(alt.title)}
                                              />
                                              <div style={{ minWidth: 0 }}>
                                                <div
                                                  className="opt-alt-title"
                                                  title={formatProductTitle(alt.title)}
                                                >
                                                  {formatProductTitle(alt.title)}
                                                </div>
                                                <div className="opt-alt-meta">
                                                  {brandLabel && (
                                                    <span>{brandLabel}</span>
                                                  )}
                                                  <span className="badge badge-info">
                                                    {alt.differenceLabel}
                                                  </span>
                                                  {alt.comparableUnitPrice && (
                                                    <span className="muted-note">
                                                      {
                                                        alt.comparableUnitPrice
                                                          .formatted
                                                      }
                                                    </span>
                                                  )}
                                                </div>
                                              </div>
                                            </div>

                                            <div className="opt-alt-right">
                                              <div style={{ textAlign: "right" }}>
                                                <strong>
                                                  {formatArs(
                                                    alt.unitPrice * m.quantity,
                                                    alt.currency
                                                  )}
                                                </strong>
                                                {m.quantity > 1 && (
                                                  <div
                                                    className="muted-note"
                                                    style={{ fontSize: "0.73rem" }}
                                                  >
                                                    {formatArs(
                                                      alt.unitPrice,
                                                      alt.currency
                                                    )}{" "}
                                                    c/u
                                                  </div>
                                                )}
                                              </div>
                                              <button
                                                type="button"
                                                className="btn btn-sm btn-primary"
                                                onClick={() =>
                                                  handleApplyReplacement(
                                                    selectedStore.merchantId,
                                                    m.lineId,
                                                    alt
                                                  )
                                                }
                                              >
                                                Usar este
                                              </button>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* SECCIÓN: Disponibles (acordeón colapsable por defecto cuando N > 6) */}
                <div className="opt-section-group">
                  <button
                    type="button"
                    className="opt-available-accordion-btn"
                    aria-expanded={availableExpanded}
                    onClick={() => setAvailableExpanded((prev) => !prev)}
                  >
                    <span>
                      {availableExpanded ? "▾" : "▸"} Disponibles (
                      {adjusted.coveredCount}) —{" "}
                      {availableExpanded ? "Ocultar" : "Ver listado"}
                    </span>
                  </button>

                  {availableExpanded && (
                  <div className="opt-lines-list">
                    {adjusted.activeReplacements.map((rep) => {
                      const safeAltUrl = sanitizeExternalUrl(
                        rep.alternative.productUrl
                      );
                      const safeAltCart = sanitizeExternalUrl(
                        rep.alternative.cartAddUrl
                      );
                      return (
                        <div
                          key={`rep-${selectedStore.merchantId}-${rep.lineId}`}
                          className="opt-line-item opt-line-replaced"
                        >
                          <div className="opt-line-left">
                            <ProductThumb
                              imageUrl={rep.alternative.imageUrl}
                              alt={formatProductTitle(rep.alternative.title)}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div
                                className="opt-line-title"
                                title={formatProductTitle(rep.alternative.title)}
                              >
                                {formatProductTitle(rep.alternative.title)}{" "}
                                <span className="muted-note">
                                  × {rep.quantity}
                                </span>
                              </div>
                              <div className="opt-line-meta">
                                <span className="badge badge-info">
                                  Reemplazo de{" "}
                                  {formatProductTitle(rep.originalQuery)}
                                </span>
                                <button
                                  type="button"
                                  className="btn-link"
                                  onClick={() =>
                                    handleUndoReplacement(
                                      selectedStore.merchantId,
                                      rep.lineId
                                    )
                                  }
                                >
                                  Deshacer
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="opt-line-right">
                            <div className="opt-line-actions">
                              {safeAltCart && (
                                <a
                                  href={safeAltCart}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn-buy-inline btn-buy-cart"
                                >
                                  Agregar al carrito ↗
                                </a>
                              )}
                              {safeAltUrl && (
                                <a
                                  href={safeAltUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn-buy-inline"
                                >
                                  Ver producto ↗
                                </a>
                              )}
                            </div>
                            <div className="opt-line-price">
                              <strong>
                                {formatArs(
                                  rep.alternative.unitPrice * rep.quantity,
                                  rep.alternative.currency
                                )}
                              </strong>
                              {rep.quantity > 1 && (
                                <div
                                  className="muted-note"
                                  style={{ fontSize: "0.73rem" }}
                                >
                                  {formatArs(
                                    rep.alternative.unitPrice,
                                    rep.alternative.currency
                                  )}{" "}
                                  c/u
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {selectedStore.coveredLines.map((line) => {
                      const freshness = formatFreshness(
                        line.observedAt,
                        line.sourceName,
                        line.verificacion
                      );
                      const safeLineProductUrl = sanitizeExternalUrl(
                        line.productUrl
                      );
                      const safeLineCartAddUrl = sanitizeExternalUrl(
                        line.cartAddUrl
                      );

                      return (
                        <div
                          key={`${selectedStore.merchantId}-${line.lineId}`}
                          className="opt-line-item"
                        >
                          <div className="opt-line-left">
                            <ProductThumb
                              imageUrl={line.imageUrl}
                              alt={formatProductTitle(line.matchedTitle)}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div
                                className="opt-line-title"
                                title={formatProductTitle(line.matchedTitle)}
                              >
                                {formatProductTitle(line.matchedTitle)}{" "}
                                <span className="muted-note">
                                  × {line.quantity}
                                </span>
                              </div>
                              <div className="opt-line-meta">
                                {line.matchKind === "equivalente" && (
                                  <span className="badge badge-info">
                                    Similar
                                  </span>
                                )}
                                {line.matchKind === "alternativa" && (
                                  <span className="badge badge-warn">
                                    Alternativa
                                  </span>
                                )}
                                {hasPossibleDiscontinuedSuffix(
                                  line.matchedTitle
                                ) && (
                                  <span className="badge badge-warn">
                                    Posible discontinuado
                                  </span>
                                )}
                                <span title={freshness.fullDateTitle}>
                                  {freshness.isStale && (
                                    <span className="stale-dot" />
                                  )}
                                  {freshness.ageOnly}
                                </span>
                              </div>
                              {line.appliedVolumeTier &&
                                line.appliedVolumeTier.savingsTotalArs >
                                  0.005 && (
                                  <div className="opt-tier-savings">
                                    Precio por bulto (
                                    {line.appliedVolumeTier.minQuantity}+ u.):
                                    ahorrás{" "}
                                    {formatArs(
                                      line.appliedVolumeTier.savingsTotalArs,
                                      line.currency
                                    )}
                                  </div>
                                )}
                            </div>
                          </div>

                          <div className="opt-line-right">
                            <div className="opt-line-actions">
                              {safeLineCartAddUrl && (
                                <a
                                  href={safeLineCartAddUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn-buy-inline btn-buy-cart"
                                >
                                  Agregar al carrito ↗
                                </a>
                              )}
                              {safeLineProductUrl && (
                                <a
                                  href={safeLineProductUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn-buy-inline"
                                >
                                  Ver producto ↗
                                </a>
                              )}
                            </div>
                            <div className="opt-line-price">
                              <strong>
                                {formatArs(line.lineSubtotal, line.currency)}
                              </strong>
                              {line.quantity > 1 && (
                                <div
                                  className="muted-note"
                                  style={{ fontSize: "0.73rem" }}
                                >
                                  {formatArs(line.appliedUnitPrice, line.currency)}{" "}
                                  c/u
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>
              </div>

              <p className="opt-gondola-footnote">
                Los totales comparan precios de góndola online sin incluir costo
                de envío ni promociones bancarias.
              </p>
            </div>
            );
          })()}
        </>
      )}
    </section>
  );
}

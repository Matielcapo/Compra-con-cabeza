"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  decodeCartFromQueryParam,
  encodeCartToQueryParam,
  type CartCompareResponse,
  type SplitComparisonPlan,
} from "@/modules/cart/compare";
import type { SubstituteCandidate } from "@/modules/cart/substitutes";
import { sanitizeExternalUrl } from "@/modules/search-lists/external-links";

import { useCart } from "./CartProvider";
import {
  formatArs,
  formatBrandName,
  formatProductTitle,
  formatStoreName,
} from "./formatters";

type CompareTab = "single" | "split";
type SplitMode = "max2" | "optimal";

export function CartCompareView() {
  const searchParams = useSearchParams();
  const {
    items,
    totalItems,
    totalUnits,
    hydrated,
    setQty,
    removeItem,
    clearCart,
    replaceCart,
  } = useCart();

  const [tab, setTab] = useState<CompareTab>("single");
  const [splitMode, setSplitMode] = useState<SplitMode>("max2");
  const [includeSubstitutes, setIncludeSubstitutes] = useState(false);
  const [selectedSubs, setSelectedSubs] = useState<Record<string, string>>({});
  const [data, setData] = useState<CartCompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sharedBanner, setSharedBanner] = useState(false);
  const importedFromQueryRef = useRef(false);

  // Cargar changuito compartido desde ?items=uuid:qty,...
  useEffect(() => {
    if (!hydrated || importedFromQueryRef.current) return;
    const rawParam = searchParams.get("items");
    if (!rawParam) return;
    importedFromQueryRef.current = true;
    const decoded = decodeCartFromQueryParam(rawParam);
    if (decoded.length > 0) {
      replaceCart(decoded);
      setSharedBanner(true);
    }
  }, [hydrated, searchParams, replaceCart]);

  // Recalcular comparación contra POST /api/cart/compare
  useEffect(() => {
    if (!hydrated) return;
    if (items.length === 0) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch("/api/cart/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, includeSubstitutes }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(
            body?.error ?? "No se pudo comparar el changuito en este momento."
          );
        }
        return (await res.json()) as CartCompareResponse;
      })
      .then((json) => {
        setData(json);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Error inesperado al comparar precios."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [hydrated, items, includeSubstitutes]);

  const handleCopyShareLink = async () => {
    if (items.length === 0) return;
    const encoded = encodeCartToQueryParam(items);
    const url = `${window.location.origin}/changuito?items=${encoded}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      window.prompt("Copiá este link para compartir tu changuito:", url);
    }
  };

  const activeSplitPlan: SplitComparisonPlan | null = useMemo(() => {
    if (!data) return null;
    return splitMode === "max2" ? data.splitMax2Stores : data.splitOptimal;
  }, [data, splitMode]);

  const bestSingle = data?.singleStoreRanking[0] ?? null;

  const hasAnyMissingInSingle = useMemo(
    () =>
      Boolean(
        data?.singleStoreRanking.some((s) => s.missingProductIds.length > 0)
      ),
    [data]
  );

  const qtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      map.set(item.productId.toLowerCase(), item.qty);
    }
    return map;
  }, [items]);

  const formatSubSize = (cand: SubstituteCandidate): string | null => {
    if (!cand.quantity || !cand.presentationUnit) return null;
    const qtyLabel = Number.isInteger(cand.quantity)
      ? String(cand.quantity)
      : cand.quantity.toString().replace(".", ",");
    return `${qtyLabel} ${cand.presentationUnit}`;
  };

  const formatSubDelta = (delta: number): { text: string; tone: "up" | "down" | "flat" } => {
    if (Math.abs(delta) < 1) return { text: "Igual precio", tone: "flat" };
    if (delta > 0) return { text: `+${formatArs(delta)}`, tone: "up" };
    return { text: `-${formatArs(Math.abs(delta))}`, tone: "down" };
  };

  return (
    <main id="contenido-principal" className="app-shell">
      <header className="cart-page-header">
        <div>
          <Link href="/" className="btn-link cart-back-link">
            ← Volver al buscador
          </Link>
          <h1 className="cart-page-title">Changuito comparador</h1>
          <p className="muted-note" style={{ margin: "0.2rem 0 0" }}>
            Compará tu lista completa en un solo súper o dividida para ahorrar
            más.
          </p>
        </div>

        {items.length > 0 && (
          <div className="cart-header-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleCopyShareLink}
            >
              {copiedLink ? "✓ Link copiado" : "Copiar link"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger-ghost"
              onClick={() => {
                clearCart();
                setSharedBanner(false);
              }}
            >
              Vaciar
            </button>
          </div>
        )}
      </header>

      {sharedBanner && (
        <div className="success-box" role="status" aria-live="polite">
          Cargamos el changuito compartido desde el link. Podés editar
          cantidades o quitar productos libremente.
        </div>
      )}

      {!hydrated ? (
        <section className="panel cart-empty-state" aria-live="polite">
          <p className="muted-note">Cargando tu changuito...</p>
        </section>
      ) : items.length === 0 ? (
        <section className="panel cart-empty-state">
          <h2 style={{ margin: "0 0 0.4rem", fontSize: "1.1rem" }}>
            Tu changuito está vacío
          </h2>
          <p className="muted-note" style={{ margin: "0 0 1rem" }}>
            Buscá productos en el catálogo y tocá <strong>+ Changuito</strong>{" "}
            para comparar cuánto sale tu compra completa en cada comercio.
          </p>
          <Link href="/" className="btn btn-primary">
            Explorar productos
          </Link>
        </section>
      ) : (
        <div className="cart-page-grid">
          {/* Columna izquierda: lista de productos del changuito */}
          <section className="panel cart-list-panel" aria-label="Productos en tu changuito">
            <div className="cart-panel-head">
              <h2 className="cart-panel-title">
                Tu lista ({totalItems}{" "}
                {totalItems === 1 ? "producto" : "productos"} · {totalUnits}{" "}
                {totalUnits === 1 ? "unidad" : "unidades"})
              </h2>
            </div>

            <ul className="cart-items-ul">
              {(data?.items ??
                items.map((i) => ({
                  productId: i.productId,
                  name: "Cargando producto...",
                  brand: null,
                  imageUrl: null,
                  qty: i.qty,
                  minUnitPrice: null,
                  storesCount: 0,
                }))
              ).map((item) => {
                const safeImg = sanitizeExternalUrl(item.imageUrl);
                const title = formatProductTitle(item.name);
                const brand = formatBrandName(item.brand);
                return (
                  <li key={item.productId} className="cart-item-row">
                    {safeImg && (
                      <div className="cart-item-thumb" aria-hidden="true">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={safeImg}
                          alt=""
                          width={44}
                          height={44}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="cart-item-thumb-img"
                        />
                      </div>
                    )}

                    <div className="cart-item-info">
                      <div className="cart-item-title">{title}</div>
                      <div className="cart-item-meta">
                        {brand && <span>{brand} · </span>}
                        {item.minUnitPrice !== null ? (
                          <span>
                            Desde {formatArs(item.minUnitPrice)} ·{" "}
                            {item.storesCount}{" "}
                            {item.storesCount === 1 ? "comercio" : "comercios"}
                          </span>
                        ) : (
                          <span>Sin stock activo</span>
                        )}
                      </div>
                    </div>

                    <div className="cart-item-controls">
                      <div className="cart-stepper" aria-label={`Cantidad de ${title}`}>
                        <button
                          type="button"
                          className="cart-stepper-btn"
                          aria-label={`Restar 1 unidad de ${title}`}
                          onClick={() => setQty(item.productId, item.qty - 1)}
                        >
                          −
                        </button>
                        <span className="cart-stepper-val">{item.qty}</span>
                        <button
                          type="button"
                          className="cart-stepper-btn"
                          aria-label={`Sumar 1 unidad de ${title}`}
                          onClick={() => setQty(item.productId, item.qty + 1)}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        className="cart-remove-btn"
                        aria-label={`Quitar ${title} del changuito`}
                        onClick={() => removeItem(item.productId)}
                      >
                        ×
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Columna derecha: comparación Un solo súper vs Compra dividida */}
          <section className="panel cart-compare-panel" aria-label="Comparación de precios">
            <div className="cart-tabs-row" role="tablist" aria-label="Modo de comparación">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "single"}
                className={`cart-tab-btn ${tab === "single" ? "active" : ""}`}
                onClick={() => setTab("single")}
              >
                Un solo súper
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "split"}
                className={`cart-tab-btn ${tab === "split" ? "active" : ""}`}
                onClick={() => setTab("split")}
              >
                Compra dividida
              </button>
            </div>

            {error && (
              <div className="error-box" role="alert">
                {error}
              </div>
            )}

            {loading && !data && (
              <p className="muted-note" aria-live="polite">
                Calculando mejores precios en comercios...
              </p>
            )}

            {data && tab === "single" && (
              <div className="cart-rank-list">
                {hasAnyMissingInSingle && (
                  <div className="cart-subs-toolbar">
                    <label className="cart-subs-toggle">
                      <input
                        type="checkbox"
                        checked={includeSubstitutes}
                        onChange={(e) => setIncludeSubstitutes(e.target.checked)}
                      />
                      <span>Incluir sustitutos equivalentes</span>
                    </label>
                    {loading && includeSubstitutes && (
                      <span className="muted-note" style={{ fontSize: "0.78rem" }}>
                        Buscando equivalentes...
                      </span>
                    )}
                  </div>
                )}

                {data.singleStoreRanking.length === 0 ? (
                  <p className="muted-note">
                    Ningún comercio tiene stock activo en este momento para los
                    productos elegidos.
                  </p>
                ) : (
                  data.singleStoreRanking.map((store, idx) => {
                    const isComplete = store.matchedCount === store.totalItems;
                    const missingCount = store.totalItems - store.matchedCount;
                    const subsByMissing = store.substitutesByMissingProduct;

                    let coveredBySubCount = 0;
                    let addedSubTotal = 0;
                    if (includeSubstitutes && subsByMissing) {
                      for (const missingId of store.missingProductIds) {
                        const candidates = subsByMissing[missingId];
                        if (!candidates || candidates.length === 0) continue;
                        const selKey = `${store.merchantId}::${missingId}`;
                        const chosenId = selectedSubs[selKey];
                        const chosen =
                          candidates.find((c) => c.productId === chosenId) ??
                          candidates[0];
                        const qty = qtyByProductId.get(missingId.toLowerCase()) ?? 1;
                        coveredBySubCount += 1;
                        addedSubTotal =
                          Math.round((addedSubTotal + chosen.price * qty) * 100) /
                          100;
                      }
                    }

                    const estimatedWithSubs =
                      coveredBySubCount > 0
                        ? Math.round((store.totalPrice + addedSubTotal) * 100) / 100
                        : null;

                    return (
                      <article
                        key={store.merchantId}
                        className={`cart-rank-card ${
                          idx === 0 ? "cart-rank-card-best" : ""
                        }`}
                      >
                        <div className="cart-rank-top">
                          <div style={{ minWidth: 0 }}>
                            <div className="cart-rank-store-line">
                              <span className="cart-rank-pos">#{idx + 1}</span>
                              <strong>{formatStoreName(store.merchantName)}</strong>
                              {idx === 0 && (
                                <span className="badge badge-ok">
                                  Mejor opción
                                </span>
                              )}
                            </div>
                            <div className="cart-rank-meta">
                              <span
                                className={`badge ${
                                  isComplete ? "badge-ok" : "badge-warn"
                                }`}
                              >
                                {isComplete
                                  ? `${store.matchedCount}/${store.totalItems} disponibles`
                                  : `${store.matchedCount}/${store.totalItems} — ${
                                      missingCount === 1
                                        ? "falta 1"
                                        : `faltan ${missingCount}`
                                    }`}
                              </span>
                              {store.diffVsBestComplete !== null &&
                                store.diffVsBestComplete > 0 && (
                                  <span className="muted-note">
                                    +{formatArs(store.diffVsBestComplete)} vs. el
                                    mejor
                                  </span>
                                )}
                            </div>
                          </div>

                          <div className="cart-rank-price">
                            <strong>{formatArs(store.totalPrice)}</strong>
                            {estimatedWithSubs !== null && (
                              <div className="cart-rank-sub-total">
                                Con{" "}
                                {coveredBySubCount === 1
                                  ? "1 equivalente"
                                  : `${coveredBySubCount} equivalentes`}
                                : <strong>{formatArs(estimatedWithSubs)}</strong>
                              </div>
                            )}
                          </div>
                        </div>

                        {store.missingProductNames.length > 0 && (
                          <div className="cart-missing-box">
                            <strong>Sin stock en este comercio:</strong>{" "}
                            {store.missingProductNames
                              .map((n) => formatProductTitle(n))
                              .join(" · ")}
                          </div>
                        )}

                        {includeSubstitutes &&
                          subsByMissing &&
                          store.missingProductIds.some(
                            (mid) => (subsByMissing[mid]?.length ?? 0) > 0
                          ) && (
                            <div className="cart-subs-panel">
                              {store.missingProductIds.map((missingId, mIdx) => {
                                const candidates = subsByMissing[missingId];
                                if (!candidates || candidates.length === 0) {
                                  return null;
                                }
                                const missingName =
                                  store.missingProductNames[mIdx] ?? "Producto";
                                const selKey = `${store.merchantId}::${missingId}`;
                                const chosenId =
                                  selectedSubs[selKey] ?? candidates[0].productId;
                                return (
                                  <details
                                    key={missingId}
                                    className="cart-sub-details"
                                  >
                                    <summary className="cart-sub-summary">
                                      <span className="badge badge-sub">
                                        Equivalente
                                      </span>{" "}
                                      <span>
                                        Para{" "}
                                        <strong>
                                          {formatProductTitle(missingName)}
                                        </strong>{" "}
                                        ({candidates.length}{" "}
                                        {candidates.length === 1
                                          ? "opción"
                                          : "opciones"}
                                        )
                                      </span>
                                    </summary>

                                    <ul className="cart-sub-list">
                                      {candidates.map((cand) => {
                                        const isSelected =
                                          cand.productId === chosenId;
                                        const candBrand = formatBrandName(
                                          cand.brand
                                        );
                                        const sizeLabel = formatSubSize(cand);
                                        const delta = formatSubDelta(
                                          cand.priceDelta
                                        );
                                        const safeUrl = sanitizeExternalUrl(
                                          cand.sourceUrl
                                        );
                                        return (
                                          <li
                                            key={cand.productId}
                                            className={`cart-sub-option ${
                                              isSelected
                                                ? "cart-sub-option-selected"
                                                : ""
                                            }`}
                                          >
                                            <label className="cart-sub-radio-label">
                                              <input
                                                type="radio"
                                                name={`sub-${store.merchantId}-${missingId}`}
                                                checked={isSelected}
                                                onChange={() =>
                                                  setSelectedSubs((prev) => ({
                                                    ...prev,
                                                    [selKey]: cand.productId,
                                                  }))
                                                }
                                              />
                                              <div className="cart-sub-info">
                                                <div className="cart-sub-title">
                                                  {candBrand && (
                                                    <span className="cart-sub-brand">
                                                      {candBrand} ·{" "}
                                                    </span>
                                                  )}
                                                  {formatProductTitle(cand.name)}
                                                </div>
                                                <div className="cart-sub-meta">
                                                  {sizeLabel && (
                                                    <span>{sizeLabel} · </span>
                                                  )}
                                                  <span>{cand.reason}</span>
                                                </div>
                                              </div>
                                            </label>

                                            <div className="cart-sub-right">
                                              <div className="cart-sub-price-col">
                                                <strong>
                                                  {formatArs(cand.price)}
                                                </strong>
                                                <span
                                                  className={`cart-sub-delta cart-sub-delta-${delta.tone}`}
                                                >
                                                  {delta.text}
                                                </span>
                                              </div>
                                              {safeUrl && (
                                                <a
                                                  href={safeUrl}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  className="ext-product-link"
                                                >
                                                  Comprar ↗
                                                </a>
                                              )}
                                            </div>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  </details>
                                );
                              })}
                            </div>
                          )}

                        <details className="cart-store-details">
                          <summary>
                            Ver detalle de {store.items.length}{" "}
                            {store.items.length === 1 ? "producto" : "productos"}
                          </summary>
                          <ul className="cart-detail-ul">
                            {store.items.map((line) => {
                              const safeUrl = sanitizeExternalUrl(line.sourceUrl);
                              return (
                                <li key={line.productId} className="cart-detail-row">
                                  <div style={{ minWidth: 0 }}>
                                    <span className="cart-detail-qty">
                                      {line.qty}×
                                    </span>{" "}
                                    <span>{formatProductTitle(line.name)}</span>
                                    {line.qty > 1 && (
                                      <span className="muted-note">
                                        {" "}
                                        ({formatArs(line.unitPrice)} c/u)
                                      </span>
                                    )}
                                  </div>
                                  <div className="cart-detail-right">
                                    <strong>{formatArs(line.subtotal)}</strong>
                                    {safeUrl && (
                                      <a
                                        href={safeUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="ext-product-link"
                                      >
                                        Comprar ↗
                                      </a>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </details>
                      </article>
                    );
                  })
                )}
              </div>
            )}

            {data && tab === "split" && activeSplitPlan && (
              <div className="cart-split-section">
                <div className="cart-split-toggle" role="group" aria-label="Cantidad de tiendas">
                  <button
                    type="button"
                    className={`mode-chip ${splitMode === "max2" ? "active" : ""}`}
                    onClick={() => setSplitMode("max2")}
                  >
                    Máximo 2 tiendas
                  </button>
                  <button
                    type="button"
                    className={`mode-chip ${splitMode === "optimal" ? "active" : ""}`}
                    onClick={() => setSplitMode("optimal")}
                  >
                    Ahorro máximo
                  </button>
                </div>

                <div className="cart-savings-banner">
                  <div>
                    <div className="cart-savings-total">
                      Total: <strong>{formatArs(activeSplitPlan.totalPrice)}</strong>
                    </div>
                    <div className="muted-note">
                      {activeSplitPlan.matchedCount}/{activeSplitPlan.totalItems}{" "}
                      disponibles en {activeSplitPlan.storesCount}{" "}
                      {activeSplitPlan.storesCount === 1 ? "comercio" : "comercios"}
                    </div>
                  </div>
                  {activeSplitPlan.savingsVsBestSingle > 0 ? (
                    <div className="cart-savings-pill">
                      Ahorrás {formatArs(activeSplitPlan.savingsVsBestSingle)} (
                      {activeSplitPlan.savingsPctVsBestSingle
                        .toFixed(1)
                        .replace(".", ",")}
                      %)
                      {bestSingle
                        ? ` vs. ${formatStoreName(bestSingle.merchantName)}`
                        : ""}
                    </div>
                  ) : (
                    <div className="muted-note" style={{ fontSize: "0.8rem" }}>
                      Un solo súper ya te da el mejor precio para esta lista.
                    </div>
                  )}
                </div>

                {activeSplitPlan.missingProductNames.length > 0 && (
                  <div className="cart-missing-box">
                    <strong>Sin stock en ningún comercio:</strong>{" "}
                    {activeSplitPlan.missingProductNames
                      .map((n) => formatProductTitle(n))
                      .join(" · ")}
                  </div>
                )}

                <div className="cart-split-stores">
                  {activeSplitPlan.stores.map((group) => (
                    <article key={group.merchantId} className="cart-rank-card">
                      <div className="cart-rank-top">
                        <div>
                          <strong>{formatStoreName(group.merchantName)}</strong>
                          <div className="muted-note">
                            {group.itemCount}{" "}
                            {group.itemCount === 1 ? "producto" : "productos"}
                          </div>
                        </div>
                        <div className="cart-rank-price">
                          <strong>{formatArs(group.subtotal)}</strong>
                        </div>
                      </div>

                      <ul className="cart-detail-ul" style={{ marginTop: "0.65rem" }}>
                        {group.items.map((line) => {
                          const safeUrl = sanitizeExternalUrl(line.sourceUrl);
                          return (
                            <li key={line.productId} className="cart-detail-row">
                              <div style={{ minWidth: 0 }}>
                                <span className="cart-detail-qty">
                                  {line.qty}×
                                </span>{" "}
                                <span>{formatProductTitle(line.name)}</span>
                                {line.qty > 1 && (
                                  <span className="muted-note">
                                    {" "}
                                    ({formatArs(line.unitPrice)} c/u)
                                  </span>
                                )}
                              </div>
                              <div className="cart-detail-right">
                                <strong>{formatArs(line.subtotal)}</strong>
                                {safeUrl && (
                                  <a
                                    href={safeUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="ext-product-link"
                                  >
                                    Comprar ↗
                                  </a>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

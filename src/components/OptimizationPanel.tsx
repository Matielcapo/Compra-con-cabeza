"use client";

import { useState } from "react";

import type { DeliveryModality } from "@/modules/db/schema/enums";
import type {
  ApprovedSubstitution,
  EvaluatedStoreOption,
  OptimizeResponse,
  SubstitutionCandidate,
} from "@/modules/optimizer/types";
import {
  buildCopyShoppingListText,
  sanitizeExternalUrl,
} from "@/modules/search-lists/external-links";

import {
  formatArs,
  formatAvailabilityLabel,
  formatBlockingDiagnostic,
  formatBrandName,
  formatDistanceKm,
  formatEstablishmentType,
  formatFreshness,
  formatLocalityName,
  formatMissingReason,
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
  readonly onClose: () => void;
}

function formatBudgetDifferenceCopy(
  budgetDifferenceArs: number,
  coveredLinesCount: number,
  totalLinesCount: number
): string {
  const absFormatted = formatArs(Math.abs(budgetDifferenceArs), "ARS", {
    alwaysShowCents: true,
  });
  const isPartial = coveredLinesCount < totalLinesCount;
  const partialSuffix = isPartial
    ? ` (solo por ${coveredLinesCount} de ${totalLinesCount} productos)`
    : "";

  if (budgetDifferenceArs < -0.005) {
    return `${absFormatted} por debajo del presupuesto${partialSuffix}`;
  }
  if (budgetDifferenceArs > 0.005) {
    return `${absFormatted} por encima del presupuesto${partialSuffix}`;
  }
  return `Exacto según tu presupuesto${partialSuffix}`;
}

function StoreWinnerCard({
  badgeTitle,
  extraNote,
  option,
}: {
  readonly badgeTitle: string;
  readonly extraNote?: string;
  readonly option: EvaluatedStoreOption;
}) {
  const [copied, setCopied] = useState(false);

  const displayStore = formatStoreName(option.merchantName);
  const rubro = formatEstablishmentType(option.effectiveEstablishmentType);
  const localityLabel = formatLocalityName(
    option.branch?.locality,
    option.branch?.province
  );
  const distLabel = formatDistanceKm(option.branch?.distanceMeters);
  const shippingBadge = formatShippingBadge({
    modality: option.shipping.modality,
    costType: option.shipping.costType,
    cost: option.shipping.shippingCostKnown,
    estimationMethod: option.shipping.estimationMethod,
  });

  const displayTotal = option.hasUnknownShippingCost
    ? formatArs(option.productsSubtotal, "ARS", { alwaysShowCents: true })
    : formatArs(option.confirmedTotalCost, "ARS", { alwaysShowCents: true });

  const safeMerchantUrl = sanitizeExternalUrl(option.merchantUrl);

  // Antigüedad real de la verificación de stock en este comercio
  const latestObservedLine = option.coveredLines.reduce<
    (typeof option.coveredLines)[number] | null
  >((latest, cur) => {
    if (!latest) return cur;
    return new Date(cur.observedAt).getTime() >
      new Date(latest.observedAt).getTime()
      ? cur
      : latest;
  }, null);
  const storeStockFreshness = latestObservedLine
    ? formatFreshness(
        latestObservedLine.observedAt,
        latestObservedLine.sourceName,
        latestObservedLine.verificacion
      )
    : null;

  const handleCopyList = async () => {
    const text = buildCopyShoppingListText({
      storeName: displayStore,
      lines: option.coveredLines.map((line) => ({
        title: formatProductTitle(line.matchedTitle),
        quantity: line.quantity,
        lineSubtotalFormatted: formatArs(line.lineSubtotal, line.currency),
      })),
      totalFormatted: displayTotal,
      shippingNote: option.hasUnknownShippingCost
        ? option.shipping.modality === "retiro_en_local"
          ? "solo productos"
          : "sin envío"
        : shippingBadge.label.toLowerCase(),
      missingCount: option.missingLines.length,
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

  const hasDiscontinuedLine = option.coveredLines.some((l) =>
    hasPossibleDiscontinuedSuffix(l.matchedTitle)
  );
  const allLinesUnknownStock =
    option.coveredLines.length > 0 &&
    option.coveredLines.every((l) => l.availabilityStatus === "desconocido");

  return (
    <div className="opt-store-card">
      <div className="opt-card-top">
        <div>
          <div className="badge-row" style={{ margin: 0 }}>
            <span className="badge badge-ok">{badgeTitle}</span>
            {extraNote && <span className="badge badge-info">{extraNote}</span>}
          </div>
          <h3 className="opt-store-name">{displayStore}</h3>
          <div className="opt-store-sub">
            <span>
              <strong>
                {option.coveredLinesCount} de {option.totalLinesCount}
              </strong>{" "}
              productos
            </span>
            {rubro && <span>· {rubro}</span>}
            {localityLabel && <span>· {localityLabel}</span>}
            {distLabel && <span>· A {distLabel}</span>}
          </div>
        </div>

        <div style={{ textAlign: "right" }}>
          <div className="opt-total-price">{displayTotal}</div>
          <div style={{ marginTop: "0.2rem" }}>
            <span
              className={`shipping-chip ${
                shippingBadge.tone === "ok"
                  ? "shipping-chip-ok"
                  : shippingBadge.tone === "warn"
                    ? "shipping-chip-warn"
                    : ""
              }`}
              title={shippingBadge.tooltip}
            >
              {shippingBadge.label}
            </span>
          </div>
        </div>
      </div>

      {option.hasUnknownShippingCost && (
        <p className="opt-shipping-note">
          El total no incluye envío (a consultar con el comercio).
        </p>
      )}

      {hasDiscontinuedLine && (
        <p className="opt-shipping-note">
          Incluye artículos que podrían estar discontinuados; confirmá precio y
          stock vigente en el comercio.
        </p>
      )}

      {option.budgetDifferenceArs !== null && (
        <p className="muted-note" style={{ margin: "0.45rem 0 0" }}>
          <strong>
            {formatBudgetDifferenceCopy(
              option.budgetDifferenceArs,
              option.coveredLinesCount,
              option.totalLinesCount
            )}
          </strong>
        </p>
      )}

      {storeStockFreshness && (
        <p
          className="muted-note"
          style={{ margin: "0.45rem 0 0", fontSize: "0.78rem" }}
          title={storeStockFreshness.fullDateTitle}
        >
          {storeStockFreshness.isStale && <span className="stale-dot" />}
          Stock verificado: <strong>{storeStockFreshness.ageOnly}</strong>
        </p>
      )}

      {/* Acciones directas para comprar */}
      <div className="opt-actions-row">
        {safeMerchantUrl && (
          <a
            href={safeMerchantUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm btn-primary opt-buy-link"
          >
            Ir a {displayStore} ↗
          </a>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void handleCopyList()}
        >
          {copied ? "Lista copiada" : "Copiar lista"}
        </button>
      </div>

      {/* Desglose plegable por producto (abierto por defecto si son <= 8 ítems) */}
      <details
        className="opt-details"
        open={
          option.coveredLines.length > 0 && option.coveredLines.length <= 8
        }
      >
        <summary>
          Ver detalle ({option.coveredLines.length} incluidos
          {option.missingLines.length > 0
            ? `, ${option.missingLines.length} faltantes`
            : ""}
          )
        </summary>

        {allLinesUnknownStock && (
          <p className="muted-note" style={{ margin: "0.5rem 0 0.25rem", fontSize: "0.78rem" }}>
            Stock a consultar en el comercio para los productos incluidos.
          </p>
        )}

        <div className="opt-lines-list">
          {option.coveredLines.map((line) => {
            const freshness = formatFreshness(
              line.observedAt,
              line.sourceName,
              line.verificacion
            );
            const stock = allLinesUnknownStock
              ? null
              : formatAvailabilityLabel(line.availabilityStatus, "optimizer");
            const safeLineProductUrl = sanitizeExternalUrl(line.productUrl);
            const safeLineCartAddUrl = sanitizeExternalUrl(line.cartAddUrl);

            return (
              <div
                key={`${option.merchantId}-${line.lineId}`}
                className="opt-line-item"
              >
                <div style={{ minWidth: 0 }}>
                  <div className="opt-line-title">
                    {formatProductTitle(line.matchedTitle)}{" "}
                    <span className="muted-note">× {line.quantity}</span>
                  </div>
                  <div className="opt-line-meta">
                    {line.matchKind === "equivalente" && (
                      <span className="badge badge-info">Similar</span>
                    )}
                    {line.matchKind === "alternativa" && (
                      <span className="badge badge-warn">Alternativa</span>
                    )}
                    {hasPossibleDiscontinuedSuffix(line.matchedTitle) && (
                      <span className="badge badge-warn">
                        Posible discontinuado
                      </span>
                    )}
                    {stock && stock.tone === "muted" && (
                      <span>{stock.label} ·</span>
                    )}
                    <span title={freshness.fullDateTitle}>
                      {freshness.isStale && <span className="stale-dot" />}
                      {freshness.label}
                    </span>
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
                        Comprar ↗
                      </a>
                    )}
                  </div>
                  {line.packQuantity &&
                    line.packQuantity > 1 &&
                    line.packTotalPrice &&
                    line.quantity < line.packQuantity && (
                      <div
                        className="muted-note"
                        style={{ marginTop: "0.2rem", fontSize: "0.74rem" }}
                      >
                        Bulto mínimo ({line.packQuantity} u.):{" "}
                        <strong>
                          {formatArs(line.packTotalPrice, line.currency)}
                        </strong>
                      </div>
                    )}
                  {line.appliedVolumeTier &&
                    line.appliedVolumeTier.savingsTotalArs > 0.005 && (
                      <div className="opt-tier-savings">
                        Precio por bulto ({line.appliedVolumeTier.minQuantity}+ u.):
                        ahorrás{" "}
                        {formatArs(
                          line.appliedVolumeTier.savingsTotalArs,
                          line.currency
                        )}
                      </div>
                    )}
                </div>

                <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <strong>{formatArs(line.lineSubtotal, line.currency)}</strong>
                  <div className="muted-note" style={{ fontSize: "0.73rem" }}>
                    {formatArs(line.appliedUnitPrice, line.currency)} c/u
                  </div>
                </div>
              </div>
            );
          })}

          {option.missingLines.map((m) => (
            <div key={m.lineId} className="opt-line-item opt-line-missing" style={{ flexDirection: "column", alignItems: "stretch", gap: "0.4rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                <div className="opt-line-title">
                  {formatProductTitle(m.requestedQuery)}{" "}
                  <span className="muted-note">× {m.quantity}</span>
                </div>
                <span className="badge badge-danger">
                  {formatMissingReason(m.reason)}
                </span>
              </div>

              {m.nearbyAlternatives && m.nearbyAlternatives.length > 0 ? (
                <details className="opt-nearby-details">
                  <summary className="opt-nearby-summary">
                    Ver alternativa cercana ({m.nearbyAlternatives.length})
                  </summary>
                  <div className="opt-nearby-list">
                    {m.nearbyAlternatives.map((alt) => {
                      const safeAltUrl = sanitizeExternalUrl(alt.productUrl);
                      const safeAltCart = sanitizeExternalUrl(alt.cartAddUrl);
                      return (
                        <div key={alt.listingId} className="opt-nearby-chip">
                          <div style={{ minWidth: 0 }}>
                            <div className="opt-nearby-title">
                              {formatProductTitle(alt.title)}
                            </div>
                            <div className="opt-nearby-meta">
                              <span className="badge badge-info">
                                {alt.differenceLabel}
                              </span>
                              {alt.comparableUnitPrice && (
                                <span className="muted-note">
                                  {alt.comparableUnitPrice.formatted}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="opt-nearby-right">
                            <strong>{formatArs(alt.unitPrice, alt.currency)}</strong>
                            <div className="opt-nearby-links">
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
                                  Comprar ↗
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              ) : m.nearbyAlternatives ? (
                <div className="muted-note" style={{ fontSize: "0.78rem" }}>
                  Sin alternativa equivalente en este comercio
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function SubstitutionGroupSection({
  title,
  candidates,
  approvedSubstitutions,
  onToggleApprove,
}: {
  readonly title: string;
  readonly candidates: readonly SubstitutionCandidate[];
  readonly approvedSubstitutions: readonly ApprovedSubstitution[];
  readonly onToggleApprove: (candidate: SubstitutionCandidate) => void;
}) {
  if (candidates.length === 0) return null;

  return (
    <div style={{ marginTop: "0.75rem" }}>
      <h4 className="opt-sub-group-title">{title}</h4>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        {candidates.map((cand) => {
          const isApproved = approvedSubstitutions.some(
            (a) =>
              a.lineId === cand.lineId &&
              a.listingId === cand.candidateListingId &&
              a.matchKind === cand.matchKind
          );
          const origBrand = formatBrandName(cand.original.brand);
          const propBrand = formatBrandName(cand.proposed.brand);
          const origSize =
            cand.original.unitQuantity && cand.original.presentationUnit
              ? `${cand.original.unitQuantity} ${cand.original.presentationUnit}`
              : null;
          const propSize =
            cand.proposed.unitQuantity && cand.proposed.presentationUnit
              ? `${cand.proposed.unitQuantity} ${cand.proposed.presentationUnit}`
              : null;

          return (
            <div
              key={`${cand.lineId}-${cand.candidateListingId}-${cand.matchKind}`}
              className={`opt-sub-card ${isApproved ? "opt-sub-card-active" : ""}`}
            >
              <div style={{ minWidth: 0 }}>
                <div className="muted-note" style={{ fontSize: "0.76rem" }}>
                  En lugar de {formatProductTitle(cand.original.query)} ·{" "}
                  {formatStoreName(cand.merchantName)}
                </div>
                <div style={{ fontWeight: 600, marginTop: "0.15rem" }}>
                  {formatProductTitle(cand.proposed.title)}
                </div>
                {(origBrand || propBrand || origSize || propSize) && (
                  <div className="muted-note" style={{ fontSize: "0.76rem", marginTop: "0.15rem" }}>
                    {propBrand && propBrand !== origBrand
                      ? `Marca: ${propBrand}`
                      : ""}
                    {propBrand && propBrand !== origBrand && propSize ? " · " : ""}
                    {propSize && propSize !== origSize
                      ? `Tamaño: ${propSize}`
                      : ""}
                  </div>
                )}
              </div>

              <div className="opt-sub-right">
                <div style={{ textAlign: "right" }}>
                  <strong>{formatArs(cand.proposed.lineTotal)}</strong>
                  {cand.priceDelta.lineTotalDiffArs !== null && (
                    <div
                      style={{
                        fontSize: "0.75rem",
                        fontWeight: 600,
                        color:
                          cand.priceDelta.lineTotalDiffArs <= 0
                            ? "var(--ok-text)"
                            : "var(--text-muted)",
                      }}
                    >
                      {cand.priceDelta.lineTotalDiffArs > 0
                        ? `+${formatArs(cand.priceDelta.lineTotalDiffArs)}`
                        : cand.priceDelta.lineTotalDiffArs < 0
                          ? `-${formatArs(Math.abs(cand.priceDelta.lineTotalDiffArs))}`
                          : formatArs(0)}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${isApproved ? "" : "btn-primary"}`}
                  onClick={() => onToggleApprove(cand)}
                >
                  {isApproved ? "Quitar" : "Usar"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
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
  onToggleApproveSubstitution,
  onClearApprovedSubstitutions,
  onReoptimize,
  onClose,
}: OptimizationPanelProps) {
  const bestAndHighestSame =
    result?.bestCostOption &&
    result?.highestCoverageOption &&
    result.bestCostOption.merchantId === result.highestCoverageOption.merchantId;

  const hasSubstitutions =
    result &&
    (result.substitutionCandidates.equivalentes.length > 0 ||
      result.substitutionCandidates.alternativas.length > 0);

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
          <select
            aria-label="Forma de entrega"
            className="select"
            style={{ width: "auto" }}
            value={deliveryMode}
            onChange={(e) =>
              onChangeDeliveryMode(e.target.value as DeliveryModality)
            }
          >
            <option value="envio">Con envío</option>
            <option value="retiro_en_local">Compra online (solo productos)</option>
          </select>

          <label className="opt-cov-control">
            <span>Cobertura mín.</span>
            <select
              className="select"
              style={{ width: "auto" }}
              value={minCoveragePct}
              onChange={(e) => {
                const next = Number(e.target.value);
                onChangeMinCoveragePct(next);
              }}
            >
              <option value={100}>100%</option>
              <option value={90}>90%</option>
              <option value={75}>75%</option>
              <option value={50}>50%</option>
            </select>
          </label>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={onReoptimize}
            disabled={loading}
          >
            {loading ? "Comparando..." : "Actualizar"}
          </button>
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
          {/* Mensajes cuando ningún comercio cumple todo */}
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

          {/* Tarjeta(s) destacadas */}
          {(result.bestCostOption || result.highestCoverageOption) && (
            <div className="opt-dual-grid">
              {result.bestCostOption && (
                <StoreWinnerCard
                  badgeTitle="Mejor precio"
                  extraNote={
                    bestAndHighestSame
                      ? "También es la que cubre más productos"
                      : undefined
                  }
                  option={result.bestCostOption}
                />
              )}

              {result.highestCoverageOption && !bestAndHighestSame && (
                <StoreWinnerCard
                  badgeTitle="Más completo"
                  option={result.highestCoverageOption}
                />
              )}
            </div>
          )}

          {/* Tabla comparativa de todos los comercios evaluados */}
          {result.evaluatedStores.length > 1 && (
            <div style={{ marginTop: "0.95rem" }}>
              <h3 className="opt-sub-group-title">
                Todos los comercios comparados
              </h3>
              <div className="opt-compare-wrap">
                <table className="opt-compare-table">
                  <thead>
                    <tr>
                      <th>Comercio</th>
                      <th>Productos</th>
                      <th>Entrega</th>
                      <th style={{ textAlign: "right" }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.evaluatedStores.map((st) => {
                      const ship = formatShippingBadge({
                        modality: st.shipping.modality,
                        costType: st.shipping.costType,
                        cost: st.shipping.shippingCostKnown,
                        estimationMethod: st.shipping.estimationMethod,
                      });
                      const isWinner =
                        result.bestCostOption?.merchantId === st.merchantId;
                      return (
                        <tr
                          key={st.merchantId}
                          className={isWinner ? "opt-row-winner" : undefined}
                        >
                          <td>
                            <strong>{formatStoreName(st.merchantName)}</strong>
                          </td>
                          <td>
                            {st.coveredLinesCount} de {st.totalLinesCount}
                          </td>
                          <td>
                            <span className="muted-note">{ship.label}</span>
                          </td>
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            <strong>
                              {st.hasUnknownShippingCost
                                ? formatArs(st.productsSubtotal, "ARS", {
                                    alwaysShowCents: true,
                                  })
                                : formatArs(st.confirmedTotalCost, "ARS", {
                                    alwaysShowCents: true,
                                  })}
                            </strong>
                            {st.hasUnknownShippingCost && (
                              <span
                                className="muted-note"
                                style={{ display: "block", fontSize: "0.7rem" }}
                              >
                                {st.shipping.modality === "retiro_en_local"
                                  ? "Solo productos"
                                  : "Sin envío"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Reemplazos para los productos faltantes */}
          {hasSubstitutions && (
            <div className="opt-subs-section">
              <h3 className="section-title" style={{ marginBottom: "0.2rem" }}>
                Reemplazos para los que faltan
              </h3>
              <p className="muted-note" style={{ marginTop: 0 }}>
                Elegí cuáles querés probar para completar tu compra sin cambiar
                tu lista.
              </p>

              <SubstitutionGroupSection
                title="Muy similares"
                candidates={result.substitutionCandidates.equivalentes}
                approvedSubstitutions={approvedSubstitutions}
                onToggleApprove={onToggleApproveSubstitution}
              />

              <SubstitutionGroupSection
                title="Alternativas"
                candidates={result.substitutionCandidates.alternativas}
                approvedSubstitutions={approvedSubstitutions}
                onToggleApprove={onToggleApproveSubstitution}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}

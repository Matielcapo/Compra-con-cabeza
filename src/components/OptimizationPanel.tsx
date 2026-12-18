"use client";

import type { DeliveryModality } from "@/modules/db/schema/enums";
import type {
  ApprovedSubstitution,
  EvaluatedStoreOption,
  OptimizeResponse,
  SubstitutionCandidate,
} from "@/modules/optimizer/types";

import {
  formatArs,
  formatDateTimeAr,
  formatDistanceKm,
  formatEstablishmentLabel,
  formatRelativeAge,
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

function renderMatchKindBadge(kind: "exacto" | "equivalente" | "alternativa") {
  if (kind === "exacto") {
    return <span className="badge badge-ok">exacto</span>;
  }
  if (kind === "equivalente") {
    return <span className="badge badge-info">equivalente autorizado</span>;
  }
  return <span className="badge badge-warn">alternativa autorizada</span>;
}

function renderAvailabilityBadge(status: "disponible" | "no_disponible" | "desconocido") {
  if (status === "disponible") {
    return <span className="badge badge-ok">stock: disponible</span>;
  }
  if (status === "no_disponible") {
    return <span className="badge badge-danger">stock: no disponible</span>;
  }
  return <span className="badge">stock: desconocido</span>;
}

function StoreOptionCard({
  title,
  accentLabel,
  option,
}: {
  readonly title: string;
  readonly accentLabel?: string;
  readonly option: EvaluatedStoreOption;
}) {
  const distLabel = formatDistanceKm(option.branch?.distanceMeters);
  const estLabel = formatEstablishmentLabel(
    option.effectiveEstablishmentType,
    option.classificationStatus
  );

  return (
    <div className="opt-store-card">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: "0.75rem",
        }}
      >
        <div>
          <div className="badge-row" style={{ marginTop: 0 }}>
            <span className="badge badge-info">{title}</span>
            {accentLabel && <span className="badge badge-ok">{accentLabel}</span>}
          </div>
          <h3 style={{ margin: "0.25rem 0 0.15rem", fontSize: "1.05rem" }}>
            {option.merchantName}
          </h3>
          <div className="badge-row" style={{ marginTop: "0.2rem" }}>
            <span
              className={
                option.classificationStatus === "pendiente_clasificacion" &&
                !option.effectiveEstablishmentType
                  ? "badge badge-warn"
                  : "badge"
              }
            >
              {estLabel}
            </span>
            {distLabel && (
              <span className="badge">Sucursal a {distLabel} (presencial)</span>
            )}
          </div>
        </div>

        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: "1.2rem", fontWeight: 800 }}>
            {option.hasUnknownShippingCost
              ? formatArs(option.productsSubtotal)
              : formatArs(option.confirmedTotalCost)}
          </div>
          <div className="muted-note" style={{ fontSize: "0.75rem" }}>
            {option.hasUnknownShippingCost
              ? "Subtotal sin envío confirmado"
              : option.shipping.isEstimated
                ? "Total con envío estimado"
                : "Costo total confirmado"}
          </div>
        </div>
      </div>

      {/* Cobertura principal por líneas + complementaria económica */}
      <div className="opt-metrics-row">
        <div>
          <div className="muted-note">Cobertura principal (líneas)</div>
          <strong>
            {option.coveredLinesCount}/{option.totalLinesCount} líneas (
            {option.lineCoveragePct.toLocaleString("es-AR", {
              maximumFractionDigits: 2,
            })}
            %)
          </strong>
        </div>
        {option.economicCoveragePct !== null && (
          <div>
            <div className="muted-note">
              Cobertura económica (complementaria)
            </div>
            <strong>
              {option.economicCoveragePct.toLocaleString("es-AR", {
                maximumFractionDigits: 2,
              })}
              %
            </strong>
          </div>
        )}
        <div>
          <div className="muted-note">Subtotal productos</div>
          <strong>{formatArs(option.productsSubtotal)}</strong>
        </div>
        <div>
          <div className="muted-note">
            {option.shipping.modality === "retiro_en_local"
              ? "Retiro en local"
              : "Envío"}
          </div>
          <strong>
            {option.shipping.costType === "no_informado"
              ? "No informado"
              : option.shipping.costType === "envio_gratis_confirmado"
                ? "Envío gratis confirmado ($ 0,00)"
                : option.shipping.costType === "estimacion_fundamentada"
                  ? `Estimación: ${formatArs(option.shipping.shippingCostKnown)}`
                  : formatArs(option.shipping.shippingCostKnown)}
          </strong>
          {option.shipping.estimationMethod && (
            <div className="muted-note" style={{ fontSize: "0.72rem" }}>
              Método: {option.shipping.estimationMethod}
            </div>
          )}
        </div>
      </div>

      {option.budgetDifferenceArs !== null && (
        <div className="muted-note" style={{ marginTop: "0.45rem" }}>
          Diferencia vs. presupuesto:{" "}
          <strong>
            {option.budgetDifferenceArs >= 0 ? "+" : ""}
            {formatArs(option.budgetDifferenceArs)}
          </strong>
        </div>
      )}

      {option.comparisonWarning && (
        <div className="diagnostic-box" style={{ marginTop: "0.6rem", padding: "0.6rem 0.75rem", fontSize: "0.8rem" }}>
          {option.comparisonWarning}
        </div>
      )}

      {/* Líneas cubiertas */}
      <div style={{ marginTop: "0.75rem" }}>
        <strong style={{ fontSize: "0.84rem" }}>
          Líneas cubiertas ({option.coveredLines.length})
        </strong>
        {option.coveredLines.length === 0 ? (
          <p className="muted-note" style={{ margin: "0.25rem 0" }}>
            Sin líneas cubiertas en este establecimiento.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", marginTop: "0.35rem" }}>
            {option.coveredLines.map((line) => (
              <div
                key={`${option.merchantId}-${line.lineId}`}
                style={{
                  padding: "0.5rem 0.65rem",
                  borderRadius: 8,
                  background: "var(--surface-muted)",
                  fontSize: "0.8rem",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                  }}
                >
                  <div>
                    <strong>{line.matchedTitle}</strong> × {line.quantity}
                    {line.brand ? ` (${line.brand})` : ""}
                  </div>
                  <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <strong>{formatArs(line.lineSubtotal, line.currency)}</strong>
                    <div className="muted-note" style={{ fontSize: "0.72rem" }}>
                      {formatArs(line.appliedUnitPrice, line.currency)} c/u
                      {line.comparableUnitPrice
                        ? ` · ${line.comparableUnitPrice.formatted}`
                        : ""}
                    </div>
                  </div>
                </div>

                {line.appliedVolumeTier && (
                  <div style={{ color: "var(--ok-text)", fontSize: "0.75rem", marginTop: "0.2rem" }}>
                    Escala mayorista aplicada (desde{" "}
                    {line.appliedVolumeTier.minQuantity} u:{" "}
                    {formatArs(line.appliedVolumeTier.tierUnitPrice, line.currency)}{" "}
                    c/u · ahorro{" "}
                    {formatArs(line.appliedVolumeTier.savingsTotalArs, line.currency)})
                  </div>
                )}

                <div className="badge-row" style={{ marginBottom: 0 }}>
                  {renderMatchKindBadge(line.matchKind)}
                  {renderAvailabilityBadge(line.availabilityStatus)}
                  <span className="badge badge-info">origen: {line.origen}</span>
                  <span className="badge">verificación: {line.verificacion}</span>
                  <span className="muted-note" style={{ fontSize: "0.72rem" }}>
                    Fuente: {line.sourceName} · {formatDateTimeAr(line.observedAt)} (
                    {formatRelativeAge(line.observedAt)})
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Líneas faltantes */}
      {option.missingLines.length > 0 && (
        <div style={{ marginTop: "0.7rem" }}>
          <strong style={{ fontSize: "0.84rem", color: "var(--danger-text)" }}>
            Líneas faltantes ({option.missingLines.length})
          </strong>
          <ul style={{ margin: "0.3rem 0 0", paddingLeft: "1.1rem", fontSize: "0.8rem" }}>
            {option.missingLines.map((m) => (
              <li key={m.lineId}>
                <strong>{m.requestedQuery}</strong> (×{m.quantity}) —{" "}
                <span className="badge badge-danger">{m.reason}</span>{" "}
                <span className="muted-note">{m.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SubstitutionGroupSection({
  title,
  subtitle,
  candidates,
  approvedSubstitutions,
  onToggleApprove,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly candidates: readonly SubstitutionCandidate[];
  readonly approvedSubstitutions: readonly ApprovedSubstitution[];
  readonly onToggleApprove: (candidate: SubstitutionCandidate) => void;
}) {
  return (
    <div style={{ marginTop: "0.85rem" }}>
      <h4 style={{ margin: "0 0 0.2rem", fontSize: "0.9rem" }}>{title}</h4>
      <p className="muted-note" style={{ margin: "0 0 0.5rem" }}>
        {subtitle}
      </p>

      {candidates.length === 0 ? (
        <p className="muted-note" style={{ margin: 0 }}>
          Sin sugerencias disponibles en este grupo.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {candidates.map((cand) => {
            const isApproved = approvedSubstitutions.some(
              (a) =>
                a.lineId === cand.lineId &&
                a.listingId === cand.candidateListingId &&
                a.matchKind === cand.matchKind
            );
            return (
              <div
                key={`${cand.lineId}-${cand.candidateListingId}-${cand.matchKind}`}
                style={{
                  border: "1px solid var(--border-strong)",
                  borderRadius: 8,
                  padding: "0.65rem 0.75rem",
                  background: isApproved ? "var(--accent-soft)" : "var(--surface)",
                  fontSize: "0.82rem",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "0.75rem",
                  }}
                >
                  <div>
                    <div className="muted-note">
                      Para línea: <strong>{cand.original.query}</strong> (×
                      {cand.original.quantity}) en <strong>{cand.merchantName}</strong>
                    </div>
                    <div style={{ fontWeight: 700, marginTop: "0.15rem" }}>
                      Propuesta: {cand.proposed.title}
                    </div>
                    <div className="muted-note" style={{ marginTop: "0.2rem" }}>
                      Marca: {cand.original.brand ?? "sin dato"} →{" "}
                      <strong>{cand.proposed.brand ?? "sin dato"}</strong> ·
                      Presentación:{" "}
                      {cand.original.unitQuantity && cand.original.presentationUnit
                        ? `${cand.original.unitQuantity} ${cand.original.presentationUnit}`
                        : "sin dato"}{" "}
                      →{" "}
                      <strong>
                        {cand.proposed.unitQuantity && cand.proposed.presentationUnit
                          ? `${cand.proposed.unitQuantity} ${cand.proposed.presentationUnit}`
                          : "sin dato"}
                      </strong>
                    </div>
                    <div className="muted-note" style={{ marginTop: "0.15rem" }}>
                      Motivo: {cand.reason} ({cand.relationSource})
                    </div>
                  </div>

                  <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <strong>{formatArs(cand.proposed.lineTotal)}</strong>
                    {cand.priceDelta.lineTotalDiffArs !== null && (
                      <div className="muted-note" style={{ fontSize: "0.75rem" }}>
                        Dif. línea:{" "}
                        <strong>
                          {cand.priceDelta.lineTotalDiffArs >= 0 ? "+" : ""}
                          {formatArs(cand.priceDelta.lineTotalDiffArs)}
                        </strong>
                      </div>
                    )}
                    {cand.priceDelta.comparableUnitDiffArs !== null &&
                      cand.priceDelta.comparableBaseUnit && (
                        <div className="muted-note" style={{ fontSize: "0.74rem" }}>
                          Dif. unitaria:{" "}
                          {cand.priceDelta.comparableUnitDiffArs >= 0 ? "+" : ""}
                          {formatArs(cand.priceDelta.comparableUnitDiffArs)} /{" "}
                          {cand.priceDelta.comparableBaseUnit}
                        </div>
                      )}
                  </div>
                </div>

                <div className="transparency-footer" style={{ marginTop: "0.5rem", paddingTop: "0.45rem" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", alignItems: "center" }}>
                    {renderAvailabilityBadge(cand.proposed.availabilityStatus)}
                    <span className="badge badge-info">
                      origen: {cand.proposed.origen}
                    </span>
                    <span className="badge">
                      verificación: {cand.proposed.verificacion}
                    </span>
                    <span className="muted-note">
                      {cand.proposed.sourceName} ·{" "}
                      {formatRelativeAge(cand.proposed.observedAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${isApproved ? "btn-danger" : "btn-primary"}`}
                    onClick={() => onToggleApprove(cand)}
                  >
                    {isApproved ? "Quitar autorización" : "Autorizar sustitución"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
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

  return (
    <section
      className="card opt-panel"
      aria-label="Resultados de optimización de compras"
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: "0.75rem",
        }}
      >
        <div>
          <h2 className="section-title" style={{ marginBottom: "0.2rem" }}>
            Optimización de lista: {listName}
          </h2>
          <div className="badge-row" style={{ marginTop: "0.25rem" }}>
            <span className="badge badge-info">
              Cobertura mín.: {minCoveragePct}% por líneas
            </span>
            <span className="badge badge-info">Máx. 1 establecimiento</span>
            <span className="badge">
              Modalidad:{" "}
              {deliveryMode === "retiro_en_local" ? "Retiro en local" : "Envío"}
            </span>
            {result && (
              <span className="badge">
                Presupuesto: {result.config.budgetMode}
                {result.config.budgetAmountArs !== null
                  ? ` (${formatArs(result.config.budgetAmountArs)})`
                  : ""}
              </span>
            )}
            <span className="badge badge-info">
              origen: {result?.appliedOrigin ?? "real"}
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", alignItems: "center" }}>
          <select
            aria-label="Modalidad de entrega para optimizar"
            className="select"
            style={{ width: "auto" }}
            value={deliveryMode}
            onChange={(e) =>
              onChangeDeliveryMode(e.target.value as DeliveryModality)
            }
          >
            <option value="envio">Evaluar con envío</option>
            <option value="retiro_en_local">Evaluar retiro en local</option>
          </select>

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              fontSize: "0.8rem",
            }}
          >
            <span>Cob. mín.%</span>
            <input
              type="number"
              min={0}
              max={100}
              step={5}
              className="input"
              style={{ width: 66 }}
              value={minCoveragePct}
              onChange={(e) =>
                onChangeMinCoveragePct(
                  Math.max(0, Math.min(100, Number(e.target.value) || 0))
                )
              }
            />
          </label>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={onReoptimize}
            disabled={loading}
          >
            {loading ? "Optimizando..." : "Recalcular"}
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>

      {approvedSubstitutions.length > 0 && (
        <div
          className="success-box"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.5rem",
          }}
        >
          <span>
            Hay <strong>{approvedSubstitutions.length}</strong> sustitución(es)
            autorizada(s) solo para esta simulación (tu lista original en
            IndexedDB permanece intacta).
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClearApprovedSubstitutions}
          >
            Quitar todas
          </button>
        </div>
      )}

      {error && <div className="error-box">{error}</div>}
      {loading && (
        <p className="muted-note" style={{ marginTop: "0.75rem" }}>
          Evaluando establecimientos, escalas por volumen, envíos y
          sustituciones...
        </p>
      )}

      {!loading && result && (
        <>
          {result.comparisonWarning && (
            <div className="diagnostic-box" style={{ marginTop: "0.75rem" }}>
              <strong>Aviso de comparación de envíos:</strong>{" "}
              {result.comparisonWarning}
            </div>
          )}

          {/* Diagnósticos bloqueantes cuando no hay bestCostOption */}
          {result.blockingDiagnostics.length > 0 && (
            <div className="diagnostic-box" style={{ marginTop: "0.75rem" }}>
              <strong>
                Ningún establecimiento cumplió todas las restricciones activas.
              </strong>
              <p style={{ margin: "0.25rem 0 0.5rem", fontSize: "0.84rem" }}>
                El motor nunca relaja filtros, umbral de cobertura ni el tope de
                1 establecimiento en silencio:
              </p>
              {result.blockingDiagnostics.map((diag, idx) => (
                <div key={`${diag.code}-${idx}`} className="diagnostic-item">
                  <div>
                    <strong>{diag.label}</strong>
                    <div style={{ fontSize: "0.82rem" }}>{diag.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Comparación dual obligatoria: Menor costo total vs Mayor cobertura */}
          {(result.bestCostOption || result.highestCoverageOption) && (
            <div className="opt-dual-grid">
              {result.bestCostOption && (
                <StoreOptionCard
                  title="Opción de menor costo total"
                  accentLabel={
                    bestAndHighestSame
                      ? "Coincide con la de mayor cobertura"
                      : undefined
                  }
                  option={result.bestCostOption}
                />
              )}

              {result.highestCoverageOption && !bestAndHighestSame && (
                <StoreOptionCard
                  title="Alternativa de mayor cobertura"
                  option={result.highestCoverageOption}
                />
              )}
            </div>
          )}

          {/* Sustituciones sugeridas (estrictamente separadas y no aplicadas sin autorización) */}
          {(result.substitutionCandidates.equivalentes.length > 0 ||
            result.substitutionCandidates.alternativas.length > 0) && (
            <div
              style={{
                marginTop: "1rem",
                paddingTop: "0.85rem",
                borderTop: "1px solid var(--border)",
              }}
            >
              <h3 className="section-title" style={{ marginBottom: "0.2rem" }}>
                Sustituciones sugeridas (requieren tu autorización explícita)
              </h3>
              <p className="muted-note" style={{ marginTop: 0 }}>
                Ninguna sugerencia se suma a la cobertura ni al costo total
                hasta que la autorices. Autorizar sustituciones no modifica tu
                lista guardada en IndexedDB.
              </p>

              <SubstitutionGroupSection
                title="Equivalentes"
                subtitle="Mismos atributos imprescindibles y presentación equivalente."
                candidates={result.substitutionCandidates.equivalentes}
                approvedSubstitutions={approvedSubstitutions}
                onToggleApprove={onToggleApproveSubstitution}
              />

              <SubstitutionGroupSection
                title="Alternativas"
                subtitle="Opciones compatibles con diferencia de marca o tamaño/presentación."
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

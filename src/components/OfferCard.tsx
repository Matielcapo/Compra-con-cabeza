"use client";

import type {
  SearchResultItem,
  SearchResultShippingOption,
} from "@/modules/search-lists";

import {
  formatArs,
  formatDateTimeAr,
  formatDistanceKm,
  formatEstablishmentLabel,
  formatRelativeAge,
} from "./formatters";

interface OfferCardProps {
  readonly item: SearchResultItem;
  readonly onOpenHistory: (item: SearchResultItem) => void;
  readonly onAddToList: (item: SearchResultItem) => void;
}

function renderShippingChip(opt: SearchResultShippingOption) {
  const modalityLabel =
    opt.modality === "retiro_en_local" ? "Retiro en local" : "Envío";

  let costLabel: string;
  switch (opt.costType) {
    case "tarifa_publicada":
      costLabel = formatArs(opt.cost, opt.currency);
      break;
    case "envio_gratis_confirmado":
      costLabel = "Envío gratis confirmado";
      break;
    case "no_informado":
      costLabel = "No informado";
      break;
    case "estimacion_fundamentada":
      costLabel = `Estimación (${opt.cost !== null ? formatArs(opt.cost, opt.currency) : "sin monto"} · método: ${opt.estimationMethod ?? "declarado"})`;
      break;
  }

  return (
    <span key={opt.id} className="shipping-chip">
      <strong>{modalityLabel}:</strong> {costLabel}
    </span>
  );
}

export function OfferCard({
  item,
  onOpenHistory,
  onAddToList,
}: OfferCardProps) {
  const isPendingClassification =
    item.merchant.classificationStatus === "pendiente_clasificacion" &&
    !item.merchant.manualEstablishmentType;

  const establishmentLabel = formatEstablishmentLabel(
    item.merchant.effectiveEstablishmentType,
    item.merchant.classificationStatus
  );

  const verificationBadgeClass =
    item.verificacion === "verificado"
      ? "badge badge-ok"
      : item.verificacion === "desactualizado"
        ? "badge badge-danger"
        : "badge badge-warn";

  const originBadgeClass =
    item.origen === "real" ? "badge badge-info" : "badge badge-warn";

  const distanceLabel = formatDistanceKm(item.branch?.distanceMeters);

  return (
    <article className="offer-card">
      <div className="offer-header">
        <div style={{ minWidth: 0 }}>
          <h3 className="offer-title">
            {item.sourceUrl ? (
              <a
                href={item.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "inherit", textDecoration: "underline" }}
              >
                {item.rawTitle}
              </a>
            ) : (
              item.rawTitle
            )}
          </h3>
          {item.brand && (
            <div className="muted-note" style={{ marginTop: "0.15rem" }}>
              Marca: <strong>{item.brand}</strong>
            </div>
          )}
        </div>

        <div className="offer-price-block">
          <div className="offer-price">
            {formatArs(item.unitPrice, item.currency)}
          </div>
          {item.comparableUnitPrice && (
            <div className="offer-unit-price">
              {item.comparableUnitPrice.formatted}
            </div>
          )}
        </div>
      </div>

      {/* Comercio y clasificación (sin inventar categorías) */}
      <div className="badge-row">
        <span className="badge" style={{ color: "var(--text)" }}>
          Comercio: {item.merchant.name}
        </span>
        <span className={isPendingClassification ? "badge badge-warn" : "badge"}>
          {establishmentLabel}
        </span>
        {item.branch?.locality && (
          <span className="badge">
            Sucursal: {item.branch.locality}
            {item.branch.province ? `, ${item.branch.province}` : ""}
          </span>
        )}
        {distanceLabel && (
          <span className="badge badge-info">
            Sucursal a {distanceLabel} (presencial)
          </span>
        )}
      </div>

      {/* Escalas mayoristas por volumen */}
      {item.volumeTiers.length > 0 && (
        <div className="tiers-box">
          <strong>Escalas mayoristas por volumen:</strong>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.65rem",
              marginTop: "0.25rem",
            }}
          >
            {item.volumeTiers.map((tier) => (
              <span key={tier.id}>
                {tier.maxQuantity
                  ? `${tier.minQuantity}–${tier.maxQuantity} u:`
                  : `Desde ${tier.minQuantity} u:`}{" "}
                <strong>{formatArs(tier.unitPrice, item.currency)}</strong>
                {tier.comparableUnitPrice
                  ? ` (${tier.comparableUnitPrice.formatted})`
                  : ""}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Opciones de envío y retiro en local (sin tarifas inventadas) */}
      <div className="shipping-list">
        {item.shippingOptions.length > 0 ? (
          item.shippingOptions.map(renderShippingChip)
        ) : (
          <span className="shipping-chip">
            <strong>Envío / Retiro:</strong> No informado
          </span>
        )}
      </div>

      {/* Transparencia obligatoria: fuente, antigüedad, origen y verificación */}
      <div className="transparency-footer">
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", alignItems: "center" }}>
          <span>
            Fuente: <strong>{item.source.name}</strong>
          </span>
          <span>·</span>
          <span title={item.observedAt}>
            Observado: {formatDateTimeAr(item.observedAt)} (
            <strong>{formatRelativeAge(item.observedAt)}</strong>)
          </span>
          <span className={originBadgeClass}>origen: {item.origen}</span>
          <span className={verificationBadgeClass}>
            verificación: {item.verificacion}
          </span>
          <span
            className={
              item.availabilityStatus === "disponible"
                ? "badge badge-ok"
                : item.availabilityStatus === "no_disponible"
                  ? "badge badge-danger"
                  : "badge"
            }
          >
            stock: {item.availabilityStatus}
          </span>
        </div>

        <div style={{ display: "flex", gap: "0.4rem" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onOpenHistory(item)}
          >
            Historial de precios
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onAddToList(item)}
          >
            + Agregar a lista
          </button>
        </div>
      </div>
    </article>
  );
}

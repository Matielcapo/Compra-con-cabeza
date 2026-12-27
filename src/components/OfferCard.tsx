"use client";

import type { SearchResultItem } from "@/modules/search-lists";
import {
  extractProductUrl,
  sanitizeExternalUrl,
} from "@/modules/search-lists/external-links";

import {
  formatArs,
  formatAvailabilityLabel,
  formatBrandName,
  formatDistanceKm,
  formatEstablishmentType,
  formatFreshness,
  formatLocalityName,
  formatProductTitle,
  formatShippingBadge,
  formatStoreName,
  formatVolumeTierBadge,
  formatVolumeTierTotalLabel,
  hasPossibleDiscontinuedSuffix,
  isUnitPriceInsidePackTitle,
} from "./formatters";

interface OfferCardProps {
  readonly item: SearchResultItem;
  readonly onOpenHistory: (item: SearchResultItem) => void;
  readonly onAddToList: (item: SearchResultItem) => void;
}

export function OfferCard({
  item,
  onOpenHistory,
  onAddToList,
}: OfferCardProps) {
  const displayTitle = formatProductTitle(item.rawTitle);
  const possibleDiscontinued = hasPossibleDiscontinuedSuffix(item.rawTitle);
  const showPerUnitSuffix = isUnitPriceInsidePackTitle(item.rawTitle);
  const itemFlags = item.qualityFlags ?? [];
  const hasLowPriceAnomaly = itemFlags.some((f) =>
    [
      "precio_atipico_bajo",
      "single_merchant_extreme_low_price",
      "cross_merchant_price_outlier",
      "outlier_relativo_bajo",
      "outlier_relativo_alto",
      "par_discrepante",
      "salto_historico",
      "posible_placeholder",
    ].includes(f)
  );
  const displayStore = formatStoreName(item.merchant.name);
  const displayBrand = formatBrandName(item.brand);
  const establishmentType = formatEstablishmentType(
    item.merchant.effectiveEstablishmentType
  );
  const availability = formatAvailabilityLabel(item.availabilityStatus, "card");
  const localityLabel = formatLocalityName(
    item.branch?.locality,
    item.branch?.province
  );
  const distanceLabel = formatDistanceKm(item.branch?.distanceMeters);
  const freshness = formatFreshness(
    item.observedAt,
    item.source.name,
    item.verificacion
  );

  const shippingBadges = item.shippingOptions
    .filter((opt) => opt.costType !== "no_informado")
    .map((opt) => ({
      key: opt.id,
      ...formatShippingBadge(opt),
    }));
  const realDiscountPct =
    typeof item.discountPct === "number" && item.discountPct >= 3
      ? item.discountPct
      : null;

  const isBulkPack = Boolean(
    item.packQuantity &&
      item.packQuantity > 1 &&
      item.packTotalPrice &&
      item.packTotalPrice > 0
  );
  const safeProductUrl = sanitizeExternalUrl(
    item.productUrl ?? extractProductUrl(item.sourceUrl)
  );
  const safeCartAddUrl = sanitizeExternalUrl(item.cartAddUrl);
  const safeTitleUrl =
    safeProductUrl ?? sanitizeExternalUrl(item.merchantUrl ?? item.sourceUrl);

  return (
    <article className="offer-card">
      <div className="offer-header">
        <div style={{ minWidth: 0 }}>
          <h3 className="offer-title">
            {safeTitleUrl ? (
              <a
                href={safeTitleUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="offer-title-link"
              >
                {displayTitle}
              </a>
            ) : (
              displayTitle
            )}
          </h3>

          <div className="offer-meta-row">
            <span className="offer-store-name">{displayStore}</span>
            {establishmentType && (
              <span className="badge">{establishmentType}</span>
            )}
            {isBulkPack && <span className="badge badge-info">Por bulto</span>}
            {displayBrand &&
              !displayTitle.toLowerCase().includes(displayBrand.toLowerCase()) && (
                <span className="muted-note">· {displayBrand}</span>
              )}
            {localityLabel && (
              <span className="muted-note">· {localityLabel}</span>
            )}
            {distanceLabel && (
              <span className="badge badge-info">A {distanceLabel}</span>
            )}
            {availability && item.availabilityStatus !== "disponible" && (
              <span
                className={
                  availability.tone === "ok" ? "badge badge-ok" : "badge"
                }
              >
                {availability.label}
              </span>
            )}
            {realDiscountPct !== null && (
              <span
                className="badge badge-discount"
                title="Baja real de precio registrada en los últimos 30 días"
              >
                -{realDiscountPct}% en 30d
              </span>
            )}
            {possibleDiscontinued && (
              <span
                className="badge badge-warn"
                title="Artículo marcado con (z) en el listado del comercio; confirmá precio y stock vigente."
              >
                Posible discontinuado
              </span>
            )}
            {hasLowPriceAnomaly && (
              <span
                className="badge badge-warn"
                title="El precio publicado es inusualmente bajo; conviene confirmarlo antes de comprar."
              >
                Precio a confirmar
              </span>
            )}
            {item.origen === "prueba" && (
              <span className="badge badge-warn">Demo</span>
            )}
          </div>
        </div>

        <div className="offer-price-block">
          {isBulkPack && item.packTotalPrice && item.packQuantity ? (
            <>
              <div className="offer-price">
                {formatArs(item.packTotalPrice, item.currency)}
                <span className="price-unit-suffix">
                  {" "}
                  · Bulto × {item.packQuantity} u.
                </span>
              </div>
              <div className="offer-unit-price">
                Ref. {formatArs(item.unitPrice, item.currency)} c/u
                {item.comparableUnitPrice
                  ? ` · ${item.comparableUnitPrice.formatted}`
                  : ""}{" "}
                (venta por bulto)
              </div>
            </>
          ) : (
            <>
              <div className="offer-price">
                {formatArs(item.unitPrice, item.currency)}
                {showPerUnitSuffix && (
                  <span
                    className="price-unit-suffix"
                    title="Precio por unidad individual"
                  >
                    {" "}
                    c/u
                  </span>
                )}
              </div>
              {item.previousPrice && realDiscountPct !== null && (
                <div className="offer-prev-price">
                  Antes {formatArs(item.previousPrice, item.currency)}
                </div>
              )}
              {item.comparableUnitPrice && (
                <div className="offer-unit-price-pill">
                  {item.comparableUnitPrice.formatted}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Bultos / descuentos por volumen */}
      {item.volumeTiers.length > 0 && (
        <div className="tiers-line">
          {item.volumeTiers.map((tier) => {
            const formatted = formatVolumeTierBadge(
              tier,
              item.unitPrice,
              item.currency
            );
            const bultoTotalLabel = formatVolumeTierTotalLabel(
              tier,
              item.currency
            );
            return (
              <span
                key={tier.id}
                className={
                  formatted.hasDiscount
                    ? "tier-pill"
                    : "tier-pill tier-pill-neutral"
                }
                title="Precio por unidad en bulto; unidad suelta en caja puede variar."
              >
                {bultoTotalLabel ?? formatted.label}
              </span>
            );
          })}
          {item.volumeTiers.some((t) => t.minQuantity > 1) && (
            <span className="muted-note" style={{ fontSize: "0.72rem" }}>
              Precio c/u en bulto; unidad suelta puede variar.
            </span>
          )}
        </div>
      )}

      {/* Entrega, frescura y acciones */}
      <div className="offer-footer">
        <div className="offer-footer-left">
          {shippingBadges.map((chip) => (
            <span
              key={chip.key}
              className={`shipping-chip ${
                chip.tone === "ok"
                  ? "shipping-chip-ok"
                  : chip.tone === "warn"
                    ? "shipping-chip-warn"
                    : ""
              }`}
              title={chip.tooltip}
            >
              {chip.label}
            </span>
          ))}

          <span className="freshness-label" title={freshness.fullDateTitle}>
            {item.availabilityStatus === "no_disponible" ? (
              "Último precio registrado"
            ) : (
              <>
                {freshness.isStale && (
                  <span className="stale-dot" aria-label="Precio antiguo" />
                )}
                {freshness.ageOnly}
                {freshness.isSnapshot && (
                  <span className="badge" style={{ marginLeft: "0.35rem" }}>
                    Sin sync diario
                  </span>
                )}
              </>
            )}
          </span>
        </div>

        <div className="offer-footer-actions">
          {safeCartAddUrl && (
            <a
              href={safeCartAddUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm offer-store-action-btn"
            >
              Agregar al carrito ↗
            </a>
          )}
          {safeProductUrl && (
            <a
              href={safeProductUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm offer-store-action-btn"
            >
              Ir a tienda ↗
            </a>
          )}
          <button
            type="button"
            className="btn-link"
            onClick={() => onOpenHistory(item)}
          >
            Ver historial
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onAddToList(item)}
          >
            + Lista
          </button>
        </div>
      </div>
    </article>
  );
}

"use client";

import { useState } from "react";

import type {
  SearchProductGroup,
  SearchResultItem,
} from "@/modules/search-lists/types";
import {
  extractProductUrl,
  sanitizeExternalUrl,
} from "@/modules/search-lists/external-links";

import { useCart } from "./CartProvider";
import {
  formatArs,
  formatAvailabilityLabel,
  formatBrandName,
  formatDistanceKm,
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

interface ProductCardProps {
  readonly group: SearchProductGroup;
  readonly onAddProductToList: (group: SearchProductGroup) => void;
  readonly onOpenHistory: (item: SearchResultItem) => void;
}

export function ProductCard({
  group,
  onAddProductToList,
  onOpenHistory,
}: ProductCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const { getQty, addItem, setQty } = useCart();
  const cartQty = getQty(group.productId);
  const safeImageUrl = !imageFailed ? sanitizeExternalUrl(group.imageUrl) : null;
  const displayTitle = formatProductTitle(group.title);
  const displayBrand = formatBrandName(group.brand);
  const minNum = Number(group.minPrice);
  const maxNum = Number(group.maxPrice);
  const hasRange =
    group.merchantCount > 1 &&
    Number.isFinite(minNum) &&
    Number.isFinite(maxNum) &&
    maxNum - minNum > 0.005;

  const storeCountLabel =
    group.merchantCount === 1
      ? "1 comercio"
      : `en ${group.merchantCount} comercios`;

  const hasDemoOffer = group.offers.some((o) => o.origen === "prueba");
  const showPerUnitSuffix = isUnitPriceInsidePackTitle(group.title);
  const cheapestOffer = group.offers[0];
  const cheapestIsBulk = Boolean(
    cheapestOffer?.packQuantity &&
      cheapestOffer.packQuantity > 1 &&
      cheapestOffer.packTotalPrice &&
      cheapestOffer.packTotalPrice > 0
  );
  const firstOfferFlags = cheapestOffer?.qualityFlags ?? [];
  const hasLowPriceAnomaly = firstOfferFlags.some((f) =>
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

  return (
    <article className="offer-card product-card">
      <div className="offer-header">
        <div style={{ minWidth: 0 }}>
          <h3 className="offer-title">{displayTitle}</h3>
          <div className="offer-meta-row">
            {displayBrand &&
              !displayTitle
                .toLowerCase()
                .includes(displayBrand.toLowerCase()) && (
                <span className="muted-note">{displayBrand}</span>
              )}
            {displayBrand &&
              !displayTitle
                .toLowerCase()
                .includes(displayBrand.toLowerCase()) && (
                <span className="muted-note">·</span>
              )}
            <span className="product-store-count">{storeCountLabel}</span>
            {cheapestIsBulk && (
              <span className="badge badge-info">Por bulto</span>
            )}
            {hasLowPriceAnomaly && (
              <span
                className="badge badge-warn"
                title="El precio publicado es inusualmente bajo; conviene confirmarlo antes de comprar."
              >
                Precio a confirmar
              </span>
            )}
            {hasDemoOffer && <span className="badge badge-warn">Demo</span>}
          </div>
        </div>

        <div className="product-card-right">
          <div className="offer-price-block">
            {cheapestIsBulk && cheapestOffer?.packTotalPrice && cheapestOffer?.packQuantity ? (
              <>
                <div className="offer-price">
                  {hasRange && <span className="price-from-prefix">Bulto desde </span>}
                  {formatArs(cheapestOffer.packTotalPrice, group.currency)}
                  <span className="price-unit-suffix">
                    {" "}
                    · Bulto × {cheapestOffer.packQuantity} u.
                  </span>
                </div>
                <div className="offer-unit-price">
                  Ref. {formatArs(group.minPrice, group.currency)} c/u
                  {group.minUnitPrice ? ` · ${group.minUnitPrice.formatted}` : ""} (venta por bulto)
                </div>
              </>
            ) : (
              <>
                <div className="offer-price">
                  {hasRange ? (
                    <>
                      <span className="price-from-prefix">Desde </span>
                      {formatArs(group.minPrice, group.currency)}
                    </>
                  ) : (
                    formatArs(group.minPrice, group.currency)
                  )}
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
                {group.minUnitPrice && (
                  <div className="offer-unit-price">
                    ({group.minUnitPrice.formatted})
                  </div>
                )}
              </>
            )}
          </div>

          <div className="product-card-actions">
            {group.productId &&
              (cartQty > 0 ? (
                <div
                  className="cart-stepper cart-stepper-compact"
                  aria-label={`Cantidad de ${displayTitle} en el changuito`}
                >
                  <button
                    type="button"
                    className="cart-stepper-btn"
                    aria-label={`Restar 1 unidad de ${displayTitle} del changuito`}
                    onClick={() => setQty(group.productId!, cartQty - 1)}
                  >
                    −
                  </button>
                  <span className="cart-stepper-val">{cartQty}</span>
                  <button
                    type="button"
                    className="cart-stepper-btn"
                    aria-label={`Sumar 1 unidad de ${displayTitle} al changuito`}
                    onClick={() => setQty(group.productId!, cartQty + 1)}
                  >
                    +
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-changuito"
                  onClick={() => addItem(group.productId!, 1)}
                >
                  + Changuito
                </button>
              ))}
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onAddProductToList(group)}
            >
              + Agregar
            </button>
          </div>
        </div>
      </div>

      {/* Pie de tarjeta: desplegable de precios por comercio + mini preview discreta a la derecha */}
      <div className="product-card-footer-row">
        <details className="product-offers-details">
          <summary>
            Ver precios por comercio
            {hasRange
              ? ` (${formatArs(group.minPrice, group.currency)} a ${formatArs(group.maxPrice, group.currency)})`
              : ""}
          </summary>

        <div className="product-offers-list">
          {group.offers.map((offer) => {
            const storeName = formatStoreName(offer.merchant.name);
            const locality = formatLocalityName(
              offer.branch?.locality,
              offer.branch?.province
            );
            const dist = formatDistanceKm(offer.branch?.distanceMeters);
            const avail = formatAvailabilityLabel(
              offer.availabilityStatus,
              "card"
            );
            const freshness = formatFreshness(
              offer.observedAt,
              offer.source.name,
              offer.verificacion
            );
            const shippingChips =
              offer.shippingOptions.length > 0
                ? offer.shippingOptions.map((opt) => ({
                    key: opt.id,
                    ...formatShippingBadge(opt),
                  }))
                : [
                    {
                      key: "default",
                      label: "Envío a consultar",
                      tone: "neutral" as const,
                      tooltip: undefined,
                    },
                  ];
            const possibleDiscontinued = hasPossibleDiscontinuedSuffix(
              offer.rawTitle
            );
            const offerPerUnit = isUnitPriceInsidePackTitle(offer.rawTitle);
            const offerFlags = offer.qualityFlags ?? [];
            const offerLowPriceAnomaly = offerFlags.some((f) =>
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

            const safeOfferProductUrl = sanitizeExternalUrl(
              offer.productUrl ?? extractProductUrl(offer.sourceUrl)
            );
            const safeOfferCartAddUrl = sanitizeExternalUrl(offer.cartAddUrl);
            const safeOfferStoreUrl = sanitizeExternalUrl(
              offer.merchantUrl ?? offer.sourceUrl
            );
            const hasBulkPackTier = offer.volumeTiers.some(
              (t) => t.minQuantity > 1
            );

            return (
              <div key={offer.id} className="product-offer-row">
                <div style={{ minWidth: 0 }}>
                  <div className="product-offer-store-line">
                    <strong>
                      {safeOfferStoreUrl ? (
                        <a
                          href={safeOfferStoreUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="offer-title-link"
                        >
                          {storeName}
                        </a>
                      ) : (
                        storeName
                      )}
                    </strong>
                    {locality && <span className="muted-note">· {locality}</span>}
                    {dist && <span className="badge badge-info">A {dist}</span>}
                    {avail && (
                      <span
                        className={
                          avail.tone === "ok" ? "badge badge-ok" : "badge"
                        }
                      >
                        {avail.label}
                      </span>
                    )}
                    {possibleDiscontinued && (
                      <span className="badge badge-warn">
                        Posible discontinuado
                      </span>
                    )}
                    {offerLowPriceAnomaly && (
                      <span
                        className="badge badge-warn"
                        title="El precio publicado es inusualmente bajo; conviene confirmarlo antes de comprar."
                      >
                        Precio a confirmar
                      </span>
                    )}
                  </div>

                  <div className="product-offer-meta-line">
                    {offer.volumeTiers.map((tier) => {
                      const bulto = formatVolumeTierBadge(
                        tier,
                        offer.unitPrice,
                        offer.currency
                      );
                      const bultoTotalLabel = formatVolumeTierTotalLabel(
                        tier,
                        offer.currency
                      );
                      return (
                        <span
                          key={tier.id}
                          className={
                            bulto.hasDiscount
                              ? "tier-pill"
                              : "tier-pill tier-pill-neutral"
                          }
                          title="Precio por unidad en bulto; unidad suelta en caja puede variar."
                        >
                          {bultoTotalLabel ?? bulto.label}
                        </span>
                      );
                    })}
                    {shippingChips.map((chip) => (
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
                    <span
                      className="freshness-label"
                      title={freshness.fullDateTitle}
                    >
                      {offer.availabilityStatus === "no_disponible" ? (
                        "Último precio registrado"
                      ) : (
                        <>
                          {freshness.isStale && <span className="stale-dot" />}
                          {freshness.label}
                        </>
                      )}
                    </span>
                  </div>
                </div>

                <div className="product-offer-price-col">
                  {offer.packQuantity &&
                  offer.packQuantity > 1 &&
                  offer.packTotalPrice &&
                  offer.packTotalPrice > 0 ? (
                    <>
                      <strong>
                        {formatArs(offer.packTotalPrice, offer.currency)} · Bulto ×{" "}
                        {offer.packQuantity} u.
                      </strong>
                      <span className="muted-note" style={{ fontSize: "0.72rem" }}>
                        Ref. {formatArs(offer.unitPrice, offer.currency)} c/u
                        {offer.comparableUnitPrice
                          ? ` · ${offer.comparableUnitPrice.formatted}`
                          : ""}{" "}
                        (venta por bulto)
                      </span>
                    </>
                  ) : (
                    <>
                      <strong>
                        {formatArs(offer.unitPrice, offer.currency)}
                        {offerPerUnit && (
                          <span
                            className="price-unit-suffix"
                            title="Precio por unidad individual"
                          >
                            {" "}
                            c/u
                          </span>
                        )}
                      </strong>
                      {offer.comparableUnitPrice && (
                        <span
                          className="muted-note"
                          style={{ fontSize: "0.72rem" }}
                        >
                          {offer.comparableUnitPrice.formatted}
                        </span>
                      )}
                    </>
                  )}
                  <div className="product-offer-links">
                    {safeOfferCartAddUrl && (
                      <a
                        href={safeOfferCartAddUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-buy-inline btn-buy-cart"
                        title={`Agrega directo al carrito de ${storeName}`}
                      >
                        Agregar al carrito ↗
                        <span className="sr-only">
                          {" "}
                          en {storeName} (se abre en una pestaña nueva)
                        </span>
                      </a>
                    )}
                    {safeOfferProductUrl && (
                      <a
                        href={safeOfferProductUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-buy-inline"
                        title={`Abre la página del producto en ${storeName}`}
                      >
                        Comprar ↗
                        <span className="sr-only">
                          {" "}
                          en {storeName} (se abre en una pestaña nueva)
                        </span>
                      </a>
                    )}
                    <button
                      type="button"
                      className="btn-link"
                      style={{ fontSize: "0.74rem", padding: 0 }}
                      onClick={() => onOpenHistory(offer)}
                    >
                      Ver historial
                    </button>
                  </div>
                  {hasBulkPackTier && (
                    <span className="muted-note" style={{ fontSize: "0.68rem" }}>
                      Precio c/u en bulto; suelta puede variar.
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        </details>

        {safeImageUrl && (
          <div className="product-thumb-wrap" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={safeImageUrl}
              alt=""
              width={56}
              height={56}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="product-thumb-img"
              onError={() => setImageFailed(true)}
            />
          </div>
        )}
      </div>
    </article>
  );
}

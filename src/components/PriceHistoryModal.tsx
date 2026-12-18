"use client";

import { useEffect, useState } from "react";

import type { SearchResultItem } from "@/modules/search-lists";

import {
  formatArs,
  formatDateShortAr,
  formatDateTimeAr,
  formatProductTitle,
  formatStoreName,
} from "./formatters";

interface HistoryPointDto {
  readonly id?: string;
  readonly price: string;
  readonly currency: string;
  readonly recordedAt: string;
}

interface PriceHistoryModalProps {
  readonly item: SearchResultItem | null;
  readonly demoMode: boolean;
  readonly onClose: () => void;
}

function PriceTrendChart({
  points,
}: {
  readonly points: readonly HistoryPointDto[];
}) {
  const ordered = [...points].sort(
    (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
  );
  const values = ordered
    .map((p) => Number(p.price))
    .filter((v) => Number.isFinite(v));
  if (values.length < 2) return null;

  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = Math.max(maxVal - minVal, 1);
  const width = 520;
  const height = 130;
  const padX = 24;
  const padY = 18;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = ordered.map((pt, idx) => {
    const x =
      padX + (ordered.length === 1 ? 0 : (idx / (ordered.length - 1)) * innerW);
    const val = Number(pt.price);
    const y = padY + innerH - ((val - minVal) / range) * innerH;
    return { x, y, pt };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

  return (
    <div className="history-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="history-chart-svg"
        role="img"
        aria-label="Evolución de precios"
      >
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polyline}
        />
        {coords.map((c, idx) => (
          <circle
            key={c.pt.id ?? idx}
            cx={c.x}
            cy={c.y}
            r="4"
            fill="var(--surface)"
            stroke="var(--accent)"
            strokeWidth="2"
          />
        ))}
      </svg>
      <div className="history-chart-bounds">
        <span>{formatDateShortAr(ordered[0].recordedAt)}</span>
        <span>
          Mín. {formatArs(minVal)} · Máx. {formatArs(maxVal)}
        </span>
        <span>{formatDateShortAr(ordered[ordered.length - 1].recordedAt)}</span>
      </div>
    </div>
  );
}

export function PriceHistoryModal({
  item,
  demoMode,
  onClose,
}: PriceHistoryModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [points, setPoints] = useState<HistoryPointDto[]>([]);

  useEffect(() => {
    if (!item) return;

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const qs = demoMode ? "?demo=true" : "";
    fetch(`/api/listings/${encodeURIComponent(item.id)}/history${qs}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("No pudimos cargar el historial.");
        }
        return (await res.json()) as { history: HistoryPointDto[] };
      })
      .then((data) => {
        setPoints(data.history ?? []);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError("No pudimos cargar el historial de precios.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [item, demoMode]);

  if (!item) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Historial de precios"
      onClick={onClose}
    >
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "0.75rem",
          }}
        >
          <div>
            <h2 className="section-title" style={{ marginBottom: "0.2rem" }}>
              Historial de precios
            </h2>
            <div className="muted-note">
              {formatProductTitle(item.rawTitle)} ·{" "}
              {formatStoreName(item.merchant.name)}
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>

        {loading && (
          <p className="muted-note" style={{ marginTop: "0.75rem" }}>
            Cargando historial...
          </p>
        )}
        {error && <div className="error-box">{error}</div>}

        {!loading && !error && points.length === 0 && (
          <p className="muted-note" style={{ marginTop: "0.75rem" }}>
            Todavía no hay registros previos para este producto.
          </p>
        )}

        {!loading && !error && points.length === 1 && (
          <div style={{ marginTop: "0.85rem" }}>
            <p className="muted-note" style={{ marginTop: 0 }}>
              Todavía tenemos un solo registro para este producto.
            </p>
            <div className="single-history-row">
              <span>{formatDateTimeAr(points[0].recordedAt)}</span>
              <strong>{formatArs(points[0].price, points[0].currency)}</strong>
            </div>
          </div>
        )}

        {!loading && !error && points.length >= 2 && (
          <>
            <PriceTrendChart points={points} />
            <table className="history-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th style={{ textAlign: "right" }}>Precio</th>
                </tr>
              </thead>
              <tbody>
                {points.map((pt, idx) => (
                  <tr key={pt.id ?? `${pt.recordedAt}-${idx}`}>
                    <td>{formatDateTimeAr(pt.recordedAt)}</td>
                    <td style={{ textAlign: "right" }}>
                      <strong>{formatArs(pt.price, pt.currency)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}

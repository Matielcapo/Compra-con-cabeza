"use client";

import { useEffect, useState } from "react";

import type { SearchResultItem } from "@/modules/search-lists";

import { formatArs, formatDateTimeAr, formatRelativeAge } from "./formatters";

interface HistoryPointDto {
  readonly id?: string;
  readonly price: string;
  readonly currency: string;
  readonly origen: string;
  readonly verificacion: string;
  readonly recordedAt: string;
}

interface PriceHistoryModalProps {
  readonly item: SearchResultItem | null;
  readonly demoMode: boolean;
  readonly onClose: () => void;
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

    const qs = demoMode ? "?origen=prueba&demo=true" : "";
    fetch(`/api/listings/${encodeURIComponent(item.id)}/history${qs}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return (await res.json()) as { history: HistoryPointDto[] };
      })
      .then((data) => {
        setPoints(data.history ?? []);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Error al cargar el historial de precios."
        );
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
              Historial de precios propio
            </h2>
            <div className="muted-note">
              {item.rawTitle} · {item.merchant.name}
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>

        {loading && <p className="muted-note">Cargando historial...</p>}
        {error && <div className="error-box">{error}</div>}

        {!loading && !error && points.length === 0 && (
          <p className="muted-note" style={{ marginTop: "0.75rem" }}>
            No hay registros históricos para esta publicación en el origen{" "}
            <code>{demoMode ? "prueba" : "real"}</code>.
          </p>
        )}

        {!loading && !error && points.length > 0 && (
          <table className="history-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Precio</th>
                <th>Origen</th>
                <th>Verificación</th>
              </tr>
            </thead>
            <tbody>
              {points.map((pt, idx) => (
                <tr key={pt.id ?? `${pt.recordedAt}-${idx}`}>
                  <td>
                    <div>{formatDateTimeAr(pt.recordedAt)}</div>
                    <div className="muted-note" style={{ fontSize: "0.72rem" }}>
                      {formatRelativeAge(pt.recordedAt)}
                    </div>
                  </td>
                  <td>
                    <strong>{formatArs(pt.price, pt.currency)}</strong>
                  </td>
                  <td>
                    <span className="badge badge-info">{pt.origen}</span>
                  </td>
                  <td>
                    <span className="badge">{pt.verificacion}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

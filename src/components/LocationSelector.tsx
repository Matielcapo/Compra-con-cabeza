"use client";

import { useState } from "react";

import {
  CABA_AMBA_REFERENCE_ZONES,
  clampRadiusKm,
  DEFAULT_RADIUS_KM,
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
  parseCoordinatesInput,
} from "@/modules/geo-shipping";
import type { LocationFilter } from "@/modules/search-lists";

interface LocationSelectorProps {
  readonly location: LocationFilter | null;
  readonly onChange: (next: LocationFilter | null) => void;
}

export function LocationSelector({
  location,
  onChange,
}: LocationSelectorProps) {
  const [open, setOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [coordsInput, setCoordsInput] = useState(
    location ? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}` : ""
  );
  const [radiusKm, setRadiusKm] = useState<number>(
    location?.radiusKm ?? DEFAULT_RADIUS_KM
  );
  const [geoError, setGeoError] = useState<string | null>(null);
  const [loadingGps, setLoadingGps] = useState(false);

  const handleUseGps = () => {
    setGeoError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("Tu navegador no permite detectar tu ubicación.");
      return;
    }
    setLoadingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLoadingGps(false);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setCoordsInput(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
        onChange({
          lat,
          lng,
          radiusKm: clampRadiusKm(radiusKm),
          label: "Mi ubicación",
        });
      },
      () => {
        setLoadingGps(false);
        setGeoError("No pudimos acceder a tu ubicación. Elegí una zona del listado.");
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const handleZoneChange = (zoneId: string) => {
    setGeoError(null);
    if (!zoneId) {
      onChange(null);
      setCoordsInput("");
      return;
    }
    const zone = CABA_AMBA_REFERENCE_ZONES.find((z) => z.id === zoneId);
    if (!zone) return;
    setCoordsInput(`${zone.lat.toFixed(4)}, ${zone.lng.toFixed(4)}`);
    onChange({
      lat: zone.lat,
      lng: zone.lng,
      radiusKm: clampRadiusKm(radiusKm),
      label: zone.label,
    });
  };

  const handleApplyCoords = () => {
    setGeoError(null);
    const parsed = parseCoordinatesInput(coordsInput);
    if (!parsed) {
      setGeoError("Ingresá un punto válido (ej. -34.6037, -58.3816).");
      return;
    }
    onChange({
      lat: parsed.lat,
      lng: parsed.lng,
      radiusKm: clampRadiusKm(radiusKm),
      label: "Punto elegido",
    });
  };

  const handleRadiusChange = (nextVal: number) => {
    const clamped = clampRadiusKm(nextVal);
    setRadiusKm(clamped);
    if (location) {
      onChange({
        ...location,
        radiusKm: clamped,
      });
    }
  };

  const summaryText = location
    ? `${location.label ?? "Mi zona"} · ${location.radiusKm} km`
    : "CABA y AMBA";

  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        className="location-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="location-pin-icon"
          aria-hidden="true"
        >
          <path d="M10 17.5s5.5-5.1 5.5-9.5a5.5 5.5 0 1 0-11 0c0 4.4 5.5 9.5 5.5 9.5Z" />
          <circle cx="10" cy="8" r="2" />
        </svg>
        <strong>{summaryText}</strong>
        <span className="muted-note" style={{ fontSize: "0.7rem" }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div className="location-panel location-popover" role="region" aria-label="Elegir zona">
          <div className="location-popover-head">
            <div>
              <strong>Elegí tu zona</strong>
              <p className="muted-note" style={{ margin: "0.15rem 0 0" }}>
                Para retirar en sucursal
              </p>
            </div>
            {location && (
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  onChange(null);
                  setCoordsInput("");
                  setGeoError(null);
                }}
              >
                Todo CABA y AMBA
              </button>
            )}
          </div>

          <div className="location-stack">
            <div>
              <label className="field-label" htmlFor="zone-select">
                Barrio o zona
              </label>
              <select
                id="zone-select"
                className="select"
                value={
                  CABA_AMBA_REFERENCE_ZONES.find(
                    (z) =>
                      location &&
                      Math.abs(z.lat - location.lat) < 0.001 &&
                      Math.abs(z.lng - location.lng) < 0.001
                  )?.id ?? ""
                }
                onChange={(e) => handleZoneChange(e.target.value)}
              >
                <option value="">Todo CABA y AMBA</option>
                {CABA_AMBA_REFERENCE_ZONES.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="btn btn-sm"
              style={{ width: "100%" }}
              onClick={handleUseGps}
              disabled={loadingGps}
            >
              {loadingGps ? "Buscando tu ubicación..." : "Usar mi ubicación"}
            </button>

            <div>
              <label className="field-label" htmlFor="radius-range">
                Radio de búsqueda: <strong>{radiusKm} km</strong> ({MIN_RADIUS_KM} a{" "}
                {MAX_RADIUS_KM} km)
              </label>
              <input
                id="radius-range"
                type="range"
                min={MIN_RADIUS_KM}
                max={MAX_RADIUS_KM}
                step={1}
                value={radiusKm}
                onChange={(e) => handleRadiusChange(Number(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>

            <div>
              <button
                type="button"
                className="btn-link"
                onClick={() => setShowAdvanced((prev) => !prev)}
                aria-expanded={showAdvanced}
              >
                {showAdvanced ? "Ocultar opciones avanzadas" : "Avanzado"}
              </button>

              {showAdvanced && (
                <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.45rem" }}>
                  <input
                    id="coords-manual"
                    className="input"
                    aria-label="Punto geográfico manual"
                    placeholder="-34.6037, -58.3816"
                    value={coordsInput}
                    onChange={(e) => setCoordsInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleApplyCoords}
                  >
                    Aplicar
                  </button>
                </div>
              )}
            </div>
          </div>

          {geoError && <div className="error-box">{geoError}</div>}
        </div>
      )}
    </div>
  );
}

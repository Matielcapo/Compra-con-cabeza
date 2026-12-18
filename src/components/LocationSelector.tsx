"use client";

import { useState } from "react";

import {
  CABA_AMBA_REFERENCE_ZONES,
  clampRadiusKm,
  DEFAULT_AREA_LABEL,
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
      setGeoError("Tu navegador no soporta geolocalización.");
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
          label: "Mi ubicación (GPS)",
        });
      },
      () => {
        setLoadingGps(false);
        setGeoError(
          "No se obtuvo permiso de GPS. Podés elegir una zona o ingresar coordenadas manualmente."
        );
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
      setGeoError(
        'Ingresá coordenadas válidas en formato "lat, lng" (ej. -34.6037, -58.3816).'
      );
      return;
    }
    onChange({
      lat: parsed.lat,
      lng: parsed.lng,
      radiusKm: clampRadiusKm(radiusKm),
      label: `Manual (${parsed.lat.toFixed(3)}, ${parsed.lng.toFixed(3)})`,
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
    ? `${location.label ?? "Ubicación activa"} · Radio presencial ${location.radiusKm} km`
    : `${DEFAULT_AREA_LABEL} (sin filtro de radio)`;

  return (
    <div>
      <button
        type="button"
        className="location-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <span>Ubicación:</span>
        <strong>{summaryText}</strong>
        <span>{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="location-panel" role="region" aria-label="Ubicación opcional">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: "0.5rem",
              alignItems: "center",
            }}
          >
            <div>
              <strong>Ubicación opcional (enfoque CABA / AMBA)</strong>
              <p className="muted-note" style={{ margin: "0.2rem 0 0" }}>
                El radio ({MIN_RADIUS_KM}–{MAX_RADIUS_KM} km) filtra únicamente{" "}
                <strong>sucursales físicas / compra presencial</strong>. Nunca
                infiere cobertura ni tarifas de envío.
              </p>
            </div>
            {location && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onChange(null);
                  setCoordsInput("");
                  setGeoError(null);
                }}
              >
                Volver a CABA / AMBA general
              </button>
            )}
          </div>

          <div className="location-grid">
            <div>
              <label className="field-label" htmlFor="zone-select">
                Zona de referencia (CABA / AMBA)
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
                <option value="">Sin radio específico (todo CABA / AMBA)</option>
                {CABA_AMBA_REFERENCE_ZONES.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label" htmlFor="coords-manual">
                Coordenadas manuales (lat, lng) o GPS
              </label>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <input
                  id="coords-manual"
                  className="input"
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
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleUseGps}
                  disabled={loadingGps}
                >
                  {loadingGps ? "..." : "GPS"}
                </button>
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="radius-range">
                Radio presencial: <strong>{radiusKm} km</strong> ({MIN_RADIUS_KM}–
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
          </div>

          {geoError && <div className="error-box">{geoError}</div>}
        </div>
      )}
    </div>
  );
}

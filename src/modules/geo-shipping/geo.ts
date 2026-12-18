import { type SQL, sql } from "drizzle-orm";

export const GEO_SRID_WGS84 = 4326 as const;
export const DEFAULT_AREA_LABEL = "CABA / AMBA";
export const MIN_RADIUS_KM = 5;
export const MAX_RADIUS_KM = 50;
export const DEFAULT_RADIUS_KM = 15;

export interface GeoReferenceZone {
  readonly id: string;
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
}

/**
 * Zonas de referencia opcionales en CABA y AMBA para selección manual discreta
 * sin exigir permisos de GPS ni servicios pagos de geocodificación.
 */
export const CABA_AMBA_REFERENCE_ZONES: readonly GeoReferenceZone[] = [
  { id: "caba-centro", label: "CABA — Centro / Obelisco", lat: -34.6037, lng: -58.3816 },
  { id: "caba-palermo", label: "CABA — Palermo", lat: -34.5889, lng: -58.4305 },
  { id: "caba-belgrano", label: "CABA — Belgrano", lat: -34.5627, lng: -58.4583 },
  { id: "caba-caballito", label: "CABA — Caballito", lat: -34.6186, lng: -58.4362 },
  { id: "caba-flores", label: "CABA — Flores", lat: -34.6285, lng: -58.4628 },
  { id: "amba-vicente-lopez", label: "AMBA Norte — Vicente López", lat: -34.5256, lng: -58.4789 },
  { id: "amba-san-isidro", label: "AMBA Norte — San Isidro", lat: -34.4708, lng: -58.5286 },
  { id: "amba-avellaneda", label: "AMBA Sur — Avellaneda", lat: -34.6617, lng: -58.3647 },
  { id: "amba-quilmes", label: "AMBA Sur — Quilmes", lat: -34.7206, lng: -58.2546 },
  { id: "amba-lomas", label: "AMBA Sur — Lomas de Zamora", lat: -34.7609, lng: -58.4063 },
  { id: "amba-moron", label: "AMBA Oeste — Morón", lat: -34.6534, lng: -58.6198 },
  { id: "amba-ramos-mejia", label: "AMBA Oeste — Ramos Mejía", lat: -34.6406, lng: -58.5647 },
] as const;

export interface ValidatedGeoRadius {
  readonly lat: number;
  readonly lng: number;
  readonly radiusKm: number;
  readonly radiusMeters: number;
}

/**
 * Acota el radio de búsqueda presencial estrictamente al rango [5, 50] km.
 */
export function clampRadiusKm(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RADIUS_KM;
  return Math.max(MIN_RADIUS_KM, Math.min(MAX_RADIUS_KM, Math.round(value)));
}

/**
 * Valida coordenadas WGS 84 (SRID 4326) y radio entre 5 y 50 km.
 */
export function validateGeoRadius(input: {
  readonly lat: number;
  readonly lng: number;
  readonly radiusKm?: number;
}): ValidatedGeoRadius | null {
  if (
    !Number.isFinite(input.lat) ||
    !Number.isFinite(input.lng) ||
    input.lat < -90 ||
    input.lat > 90 ||
    input.lng < -180 ||
    input.lng > 180
  ) {
    return null;
  }
  const radiusKm = clampRadiusKm(input.radiusKm ?? DEFAULT_RADIUS_KM);
  return {
    lat: input.lat,
    lng: input.lng,
    radiusKm,
    radiusMeters: radiusKm * 1000,
  };
}

/**
 * Parsea texto de coordenadas manuales en formato "lat, lng" (ej. "-34.6037, -58.3816").
 */
export function parseCoordinatesInput(
  raw: string
): { readonly lat: number; readonly lng: number } | null {
  const parts = raw
    .split(/[;,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  const validated = validateGeoRadius({ lat, lng });
  return validated ? { lat: validated.lat, lng: validated.lng } : null;
}

/**
 * Predicado PostGIS `ST_DWithin` sobre `merchant_branches.location` (SRID 4326).
 * Uso exclusivo para cercanía de sucursales físicas / compra presencial.
 * Nunca infiere cobertura de envío ni tarifa a partir de la distancia.
 */
export function buildBranchWithinRadiusSql(
  locationColumn: SQL,
  geo: ValidatedGeoRadius
): SQL<boolean> {
  return sql<boolean>`${locationColumn} IS NOT NULL AND ST_DWithin(${locationColumn}::geography, ST_SetSRID(ST_MakePoint(${geo.lng}, ${geo.lat}), ${GEO_SRID_WGS84})::geography, ${geo.radiusMeters})`;
}

/**
 * Calcula distancia esférica en metros entre una sucursal física y el punto indicado.
 */
export function buildBranchDistanceMetersSql(
  locationColumn: SQL,
  geo: ValidatedGeoRadius
): SQL<number | null> {
  return sql<number | null>`CASE WHEN ${locationColumn} IS NOT NULL THEN ST_Distance(${locationColumn}::geography, ST_SetSRID(ST_MakePoint(${geo.lng}, ${geo.lat}), ${GEO_SRID_WGS84})::geography) ELSE NULL END`;
}

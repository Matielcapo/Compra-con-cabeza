/**
 * Módulo geoespacial y de envíos (Fase 3).
 * Enfoque inicial: CABA y AMBA sobre PostGIS (SRID 4326).
 * El radio 5–50 km aplica exclusivamente a sucursales físicas / compra presencial
 * y nunca infiere cobertura ni tarifas de envío.
 */

import type { DeliveryModality, ShippingCostType } from "@/modules/db/schema/enums";

export interface GeoPointWgs84 {
  /** Longitud (X) en grados decimales WGS 84 (SRID 4326). */
  readonly lng: number;
  /** Latitud (Y) en grados decimales WGS 84 (SRID 4326). */
  readonly lat: number;
}

export interface ShippingOptionSummary {
  readonly modality: DeliveryModality;
  readonly costType: ShippingCostType;
  readonly cost: string | null;
  readonly estimationMethod: string | null;
}

export {
  buildBranchDistanceMetersSql,
  buildBranchWithinRadiusSql,
  CABA_AMBA_REFERENCE_ZONES,
  clampRadiusKm,
  DEFAULT_AREA_LABEL,
  DEFAULT_RADIUS_KM,
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
  parseCoordinatesInput,
  validateGeoRadius,
  type GeoReferenceZone,
  type ValidatedGeoRadius,
} from "./geo";

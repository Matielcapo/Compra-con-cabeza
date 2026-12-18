import { pgEnum } from "drizzle-orm/pg-core";

/**
 * Separación obligatoria entre procedencia del dato (`data_origin`)
 * y estado de verificación (`verification_status`).
 * Un dato `real` puede ser `no_verificado` o `desactualizado`.
 */
export const DATA_ORIGIN_VALUES = ["real", "prueba"] as const;
export type DataOrigin = (typeof DATA_ORIGIN_VALUES)[number];
export const dataOriginEnum = pgEnum("data_origin", DATA_ORIGIN_VALUES);

export const VERIFICATION_STATUS_VALUES = [
  "verificado",
  "no_verificado",
  "desactualizado",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUS_VALUES)[number];
export const verificationStatusEnum = pgEnum(
  "verification_status",
  VERIFICATION_STATUS_VALUES
);

export const SOURCE_STATUS_VALUES = [
  "activo",
  "pausado",
  "inactivo",
  "error",
] as const;
export type SourceStatus = (typeof SOURCE_STATUS_VALUES)[number];
export const sourceStatusEnum = pgEnum("source_status", SOURCE_STATUS_VALUES);

export const CLASSIFICATION_STATUS_VALUES = [
  "clasificado",
  "pendiente_clasificacion",
] as const;
export type ClassificationStatus =
  (typeof CLASSIFICATION_STATUS_VALUES)[number];
export const classificationStatusEnum = pgEnum(
  "classification_status",
  CLASSIFICATION_STATUS_VALUES
);

export const PRODUCT_RELATION_TYPE_VALUES = [
  "equivalente",
  "alternativa",
] as const;
export type ProductRelationType =
  (typeof PRODUCT_RELATION_TYPE_VALUES)[number];
export const productRelationTypeEnum = pgEnum(
  "product_relation_type",
  PRODUCT_RELATION_TYPE_VALUES
);

export const DELIVERY_MODALITY_VALUES = ["envio", "retiro_en_local"] as const;
export type DeliveryModality = (typeof DELIVERY_MODALITY_VALUES)[number];
export const deliveryModalityEnum = pgEnum(
  "delivery_modality",
  DELIVERY_MODALITY_VALUES
);

export const SHIPPING_COST_TYPE_VALUES = [
  "tarifa_publicada",
  "envio_gratis_confirmado",
  "no_informado",
  "estimacion_fundamentada",
] as const;
export type ShippingCostType = (typeof SHIPPING_COST_TYPE_VALUES)[number];
export const shippingCostTypeEnum = pgEnum(
  "shipping_cost_type",
  SHIPPING_COST_TYPE_VALUES
);

/**
 * Disponibilidad explícita en 3 estados.
 * `'desconocido'` es un estado propio: NO equivale a disponible ni a no disponible.
 */
export const AVAILABILITY_STATUS_VALUES = [
  "disponible",
  "no_disponible",
  "desconocido",
] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUS_VALUES)[number];
export const availabilityStatusEnum = pgEnum(
  "availability_status",
  AVAILABILITY_STATUS_VALUES
);

import { normalizeArgentineMeasure, toComparableKey } from "@/modules/catalog";
import type {
  AvailabilityStatus,
  DataOrigin,
  ProductRelationType,
  VerificationStatus,
} from "@/modules/db/schema/enums";
import { computeComparableUnitPrice } from "@/modules/search-lists/unit-price";

import {
  selectVolumeTierForQuantity,
  type RawTierForPricing,
} from "./pricing";
import type {
  OptimizerRequestedLine,
  SubstitutionCandidate,
  SubstitutionGroups,
} from "./types";

export interface ProductSnapshotForSubstitution {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  readonly productType: string | null;
  readonly brand: string | null;
  readonly presentationUnit: string | null;
  readonly quantity: string | null;
  readonly attributes: Record<string, unknown>;
}

export interface ProductRelationEdge {
  readonly productId: string;
  readonly relatedProductId: string;
  readonly relationType: ProductRelationType;
  readonly notes: string | null;
}

export interface StoreListingForSubstitution {
  readonly listingId: string;
  readonly merchantId: string;
  readonly merchantName: string;
  readonly productId: string | null;
  readonly rawTitle: string;
  readonly brand: string | null;
  readonly unitPrice: string;
  readonly currency: string;
  readonly availabilityStatus: AvailabilityStatus;
  readonly sourceName: string;
  readonly observedAt: string;
  readonly origen: DataOrigin;
  readonly verificacion: VerificationStatus;
  readonly product: ProductSnapshotForSubstitution | null;
  readonly volumeTiers: readonly RawTierForPricing[];
}

/**
 * Claves de atributos considerados imprescindibles si están declarados en el producto original.
 * Además, cualquier atributo booleano/string explícito en `original.attributes` (salvo metadatos técnicos)
 * se trata como imprescindible.
 */
const IGNORED_META_ATTRIBUTE_KEYS = new Set(["smoke", "packCount", "notes"]);

function normalizeAttrVal(val: unknown): string | boolean | number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "boolean" || typeof val === "number") return val;
  if (typeof val === "string") {
    const cleaned = toComparableKey(val);
    return cleaned.length > 0 ? cleaned : null;
  }
  return null;
}

/**
 * Regla estricta de atributos imprescindibles:
 * - Si el producto original declara un atributo imprescindible (ej. `sin_tacc: true`, `sin_azucar: true`,
 *   `tipo_leche: "descremada"`), el candidato DEBE declararlo con el mismo valor.
 * - Un atributo desconocido (`null` / ausente) en el candidato NUNCA cuenta como coincidencia.
 */
export function areEssentialAttributesCompatible(
  originalAttributes: Record<string, unknown>,
  candidateAttributes: Record<string, unknown>
): boolean {
  for (const [key, rawOriginalVal] of Object.entries(originalAttributes)) {
    if (IGNORED_META_ATTRIBUTE_KEYS.has(key)) continue;
    const origVal = normalizeAttrVal(rawOriginalVal);
    if (origVal === null) continue;

    // El atributo es imprescindible: si falta o es null en el candidato -> RECHAZAR
    if (!(key in candidateAttributes)) return false;
    const candVal = normalizeAttrVal(candidateAttributes[key]);
    if (candVal === null) return false;
    if (candVal !== origVal) return false;
  }
  return true;
}

function sameComparableMeasure(
  unitA: string | null,
  qtyA: string | null,
  unitB: string | null,
  qtyB: string | null
): boolean {
  if (!unitA || !qtyA || !unitB || !qtyB) return false;
  const nA = Number(qtyA);
  const nB = Number(qtyB);
  if (!Number.isFinite(nA) || !Number.isFinite(nB) || nA <= 0 || nB <= 0) {
    return false;
  }
  const toBase = (u: string, q: number): { dim: string; val: number } => {
    const k = u.toLowerCase();
    if (k === "kg") return { dim: "mass", val: q * 1000 };
    if (k === "g") return { dim: "mass", val: q };
    if (k === "l") return { dim: "vol", val: q * 1000 };
    if (k === "ml") return { dim: "vol", val: q };
    return { dim: k, val: q };
  };
  const bA = toBase(unitA, nA);
  const bB = toBase(unitB, nB);
  if (bA.dim !== bB.dim) return false;
  return Math.abs(bA.val - bB.val) / Math.max(bA.val, bB.val) <= 0.1;
}

function roundMoney(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Genera candidatos de sustitución estrictamente separados en `equivalentes` y `alternativas`.
 * - Solo consulta `product_relations` y coincidencias conservadoras por atributos normalizados.
 * - Nunca flexibiliza atributos imprescindibles ni cuenta atributos desconocidos como match.
 * - Nunca incluye publicaciones con `availabilityStatus === 'no_disponible'`.
 * - Nunca aplica sustituciones automáticamente (solo las sugiere para autorización explícita).
 */
export function buildSubstitutionCandidates(input: {
  readonly targetLines: readonly {
    readonly line: OptimizerRequestedLine;
    readonly originalProduct: ProductSnapshotForSubstitution | null;
    readonly referenceUnitPrice: number | null;
    readonly referenceComparableUnitPrice: ReturnType<typeof computeComparableUnitPrice>;
    readonly excludedListingIds: ReadonlySet<string>;
  }[];
  readonly storeListings: readonly StoreListingForSubstitution[];
  readonly productRelations: readonly ProductRelationEdge[];
}): SubstitutionGroups {
  const equivalentes: SubstitutionCandidate[] = [];
  const alternativas: SubstitutionCandidate[] = [];
  const seenKeys = new Set<string>();

  for (const target of input.targetLines) {
    const { line, originalProduct, referenceUnitPrice, referenceComparableUnitPrice } =
      target;

    const origMeasure = originalProduct
      ? {
          unit: originalProduct.presentationUnit,
          qty: originalProduct.quantity,
        }
      : (() => {
          const parsed = normalizeArgentineMeasure({ title: line.query });
          return {
            unit: parsed?.presentationUnit ?? null,
            qty: parsed?.quantity ?? null,
          };
        })();

    const origBrand = originalProduct?.brand ?? line.preferredBrand ?? null;
    const referenceLineTotal =
      referenceUnitPrice !== null
        ? roundMoney(referenceUnitPrice * Math.max(1, line.quantity))
        : null;

    // Relaciones explícitas en `product_relations` para el producto original (ambas direcciones para equivalentes)
    const explicitRelationByProductId = new Map<
      string,
      { readonly relationType: ProductRelationType; readonly notes: string | null }
    >();

    if (originalProduct) {
      for (const rel of input.productRelations) {
        if (rel.productId === originalProduct.id) {
          explicitRelationByProductId.set(rel.relatedProductId, {
            relationType: rel.relationType,
            notes: rel.notes,
          });
        } else if (
          rel.relatedProductId === originalProduct.id &&
          rel.relationType === "equivalente"
        ) {
          explicitRelationByProductId.set(rel.productId, {
            relationType: "equivalente",
            notes: rel.notes,
          });
        }
      }
    }

    for (const candidate of input.storeListings) {
      if (candidate.availabilityStatus === "no_disponible") continue;
      if (target.excludedListingIds.has(candidate.listingId)) continue;
      if (originalProduct && candidate.productId === originalProduct.id) continue;

      let matchKind: "equivalente" | "alternativa" | null = null;
      let relationSource: "product_relations" | "atributos_normalizados" | null =
        null;
      let reason = "";

      // 1. Relación explícita en `product_relations`
      if (candidate.productId && explicitRelationByProductId.has(candidate.productId)) {
        const rel = explicitRelationByProductId.get(candidate.productId)!;
        // Si ambos tienen atributos, igual respetamos atributos imprescindibles si difieren
        if (
          originalProduct &&
          candidate.product &&
          !areEssentialAttributesCompatible(
            originalProduct.attributes,
            candidate.product.attributes
          )
        ) {
          continue;
        }
        matchKind = rel.relationType;
        relationSource = "product_relations";
        reason =
          rel.notes?.trim() ||
          `Relación explícita '${rel.relationType}' en catálogo`;
      } else if (originalProduct && candidate.product) {
        // 2. Coincidencia conservadora por categoría + tipo de producto + atributos imprescindibles
        const sameCategory =
          Boolean(originalProduct.category && candidate.product.category) &&
          toComparableKey(originalProduct.category!) ===
            toComparableKey(candidate.product.category!);
        const sameType =
          Boolean(originalProduct.productType && candidate.product.productType) &&
          toComparableKey(originalProduct.productType!) ===
            toComparableKey(candidate.product.productType!);

        if (!sameCategory || !sameType) continue;

        if (
          !areEssentialAttributesCompatible(
            originalProduct.attributes,
            candidate.product.attributes
          )
        ) {
          continue;
        }

        const sameSize = sameComparableMeasure(
          originalProduct.presentationUnit,
          originalProduct.quantity,
          candidate.product.presentationUnit,
          candidate.product.quantity
        );
        const sameBrand =
          Boolean(origBrand && candidate.product.brand) &&
          toComparableKey(origBrand!) === toComparableKey(candidate.product.brand!);

        if (sameSize) {
          matchKind = "equivalente";
          relationSource = "atributos_normalizados";
          reason = sameBrand
            ? "Misma categoría, tipo, atributos imprescindibles y presentación"
            : "Misma categoría, tipo, atributos imprescindibles y tamaño (otra marca)";
        } else {
          matchKind = "alternativa";
          relationSource = "atributos_normalizados";
          reason =
            "Misma categoría, tipo y atributos imprescindibles con presentación/tamaño diferente";
        }
      }

      if (!matchKind || !relationSource) continue;

      const dedupeKey = `${line.lineId}::${candidate.listingId}::${matchKind}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const priced = selectVolumeTierForQuantity(
        candidate.unitPrice,
        line.quantity,
        candidate.volumeTiers
      );

      const candMeasure = candidate.product
        ? {
            unit: candidate.product.presentationUnit,
            qty: candidate.product.quantity,
          }
        : (() => {
            const parsed = normalizeArgentineMeasure({
              title: candidate.rawTitle,
            });
            return {
              unit: parsed?.presentationUnit ?? null,
              qty: parsed?.quantity ?? null,
            };
          })();

      const proposedComparable = computeComparableUnitPrice({
        price: priced.appliedUnitPrice,
        presentationUnit: candMeasure.unit,
        quantity: candMeasure.qty,
        rawTitle: candidate.rawTitle,
      });

      const lineTotalDiffArs =
        referenceLineTotal !== null
          ? roundMoney(priced.lineSubtotal - referenceLineTotal)
          : null;

      const sameBaseUnit =
        referenceComparableUnitPrice &&
        proposedComparable &&
        referenceComparableUnitPrice.baseUnit === proposedComparable.baseUnit;

      const comparableUnitDiffArs = sameBaseUnit
        ? roundMoney(proposedComparable.price - referenceComparableUnitPrice.price)
        : null;

      const entry: SubstitutionCandidate = {
        lineId: line.lineId,
        merchantId: candidate.merchantId,
        merchantName: candidate.merchantName,
        candidateListingId: candidate.listingId,
        candidateProductId: candidate.productId,
        matchKind,
        relationSource,
        reason,
        original: {
          query: line.query,
          quantity: line.quantity,
          brand: origBrand,
          presentationUnit: origMeasure.unit,
          unitQuantity: origMeasure.qty,
          referenceUnitPrice,
          referenceLineTotal,
          referenceComparableUnitPrice,
        },
        proposed: {
          title: candidate.rawTitle,
          brand: candidate.brand ?? candidate.product?.brand ?? null,
          presentationUnit: candMeasure.unit,
          unitQuantity: candMeasure.qty,
          appliedUnitPrice: priced.appliedUnitPrice,
          lineTotal: priced.lineSubtotal,
          comparableUnitPrice: proposedComparable,
          availabilityStatus: candidate.availabilityStatus,
          sourceName: candidate.sourceName,
          observedAt: candidate.observedAt,
          origen: candidate.origen,
          verificacion: candidate.verificacion,
        },
        priceDelta: {
          lineTotalDiffArs,
          comparableUnitDiffArs,
          comparableBaseUnit: sameBaseUnit ? proposedComparable.baseUnit : null,
        },
      };

      if (matchKind === "equivalente") {
        equivalentes.push(entry);
      } else {
        alternativas.push(entry);
      }
    }
  }

  // Orden determinístico: menor total de línea primero
  equivalentes.sort((a, b) => a.proposed.lineTotal - b.proposed.lineTotal);
  alternativas.sort((a, b) => a.proposed.lineTotal - b.proposed.lineTotal);

  return { equivalentes, alternativas };
}

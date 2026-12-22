import {
  findEquivalentSubstitutes,
  type SubstituteCandidate,
  type SubstituteMerchantCandidate,
  type SubstituteProductInfo,
} from "./substitutes";

export const CART_MAX_ITEMS = 60;
export const CART_MIN_QTY = 1;
export const CART_MAX_QTY = 99;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CartRequestItem {
  readonly productId: string;
  readonly qty: number;
}

export interface CartProductMeta {
  readonly productId: string;
  readonly name: string;
  readonly brand: string | null;
  readonly imageUrl: string | null;
  readonly sectorSlug?: string | null;
  readonly subcategorySlug?: string | null;
  readonly presentationUnit?: string | null;
  readonly quantity?: number | null;
}

export interface CartListingOffer {
  readonly productId: string;
  readonly merchantId: string;
  readonly merchantName: string;
  readonly merchantType: string | null;
  readonly unitPrice: number;
  readonly sourceUrl: string | null;
}

export interface HydratedCartItem {
  readonly productId: string;
  readonly name: string;
  readonly brand: string | null;
  readonly imageUrl: string | null;
  readonly qty: number;
  readonly minUnitPrice: number | null;
  readonly storesCount: number;
}

export interface StoreLineDetail {
  readonly productId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly sourceUrl: string | null;
}

export interface SingleStoreRankEntry {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly merchantType: string | null;
  readonly matchedCount: number;
  readonly totalItems: number;
  readonly coveragePct: number;
  readonly missingProductIds: readonly string[];
  readonly missingProductNames: readonly string[];
  readonly totalPrice: number;
  readonly diffVsBestComplete: number | null;
  readonly items: readonly StoreLineDetail[];
  readonly substitutesByMissingProduct?: Readonly<
    Record<string, readonly SubstituteCandidate[]>
  >;
  readonly totalWithSubstitutes?: number;
}

export interface SplitStoreGroup {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly merchantType: string | null;
  readonly itemCount: number;
  readonly subtotal: number;
  readonly items: readonly StoreLineDetail[];
}

export interface SplitComparisonPlan {
  readonly matchedCount: number;
  readonly totalItems: number;
  readonly missingProductIds: readonly string[];
  readonly missingProductNames: readonly string[];
  readonly totalPrice: number;
  readonly storesCount: number;
  readonly savingsVsBestSingle: number;
  readonly savingsPctVsBestSingle: number;
  readonly stores: readonly SplitStoreGroup[];
}

export interface CartCompareResponse {
  readonly totalItems: number;
  readonly totalUnits: number;
  readonly items: readonly HydratedCartItem[];
  readonly singleStoreRanking: readonly SingleStoreRankEntry[];
  readonly splitOptimal: SplitComparisonPlan;
  readonly splitMax2Stores: SplitComparisonPlan;
}

export type CartValidationResult =
  | { readonly ok: true; readonly items: readonly CartRequestItem[] }
  | { readonly ok: false; readonly error: string };

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function validateCartCompareInput(raw: unknown): CartValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "El cuerpo debe ser un objeto JSON con 'items'." };
  }
  const rawItems = (raw as { items?: unknown }).items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { ok: false, error: "El changuito debe contener al menos 1 producto." };
  }

  const merged = new Map<string, number>();
  for (let i = 0; i < rawItems.length; i += 1) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, error: `El ítem #${i + 1} no es un objeto válido.` };
    }
    const { productId, qty } = entry as { productId?: unknown; qty?: unknown };
    if (typeof productId !== "string" || !UUID_REGEX.test(productId.trim())) {
      return {
        ok: false,
        error: `El productId del ítem #${i + 1} no es un UUID válido.`,
      };
    }
    if (
      typeof qty !== "number" ||
      !Number.isInteger(qty) ||
      qty < CART_MIN_QTY ||
      qty > CART_MAX_QTY
    ) {
      return {
        ok: false,
        error: `La cantidad del ítem #${i + 1} debe ser un entero entre ${CART_MIN_QTY} y ${CART_MAX_QTY}.`,
      };
    }
    const id = productId.trim().toLowerCase();
    const prev = merged.get(id) ?? 0;
    merged.set(id, Math.min(CART_MAX_QTY, prev + qty));
    if (merged.size > CART_MAX_ITEMS) {
      return {
        ok: false,
        error: `El changuito admite un máximo de ${CART_MAX_ITEMS} productos distintos.`,
      };
    }
  }

  return {
    ok: true,
    items: [...merged.entries()].map(([productId, qty]) => ({ productId, qty })),
  };
}

export function encodeCartToQueryParam(
  items: readonly CartRequestItem[]
): string {
  return items
    .filter(
      (i) =>
        UUID_REGEX.test(i.productId) &&
        Number.isInteger(i.qty) &&
        i.qty >= CART_MIN_QTY &&
        i.qty <= CART_MAX_QTY
    )
    .slice(0, CART_MAX_ITEMS)
    .map((i) => `${i.productId.toLowerCase()}:${i.qty}`)
    .join(",");
}

export function decodeCartFromQueryParam(raw: string | null | undefined): CartRequestItem[] {
  if (!raw || typeof raw !== "string") return [];
  const merged = new Map<string, number>();
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const [idPart, qtyPart] = trimmed.split(":");
    if (!idPart || !UUID_REGEX.test(idPart.trim())) continue;
    const parsedQty = qtyPart ? Number.parseInt(qtyPart, 10) : 1;
    if (!Number.isInteger(parsedQty) || parsedQty < CART_MIN_QTY) continue;
    const id = idPart.trim().toLowerCase();
    merged.set(id, Math.min(CART_MAX_QTY, (merged.get(id) ?? 0) + parsedQty));
    if (merged.size >= CART_MAX_ITEMS) break;
  }
  return [...merged.entries()].map(([productId, qty]) => ({ productId, qty }));
}

function buildSplitPlan(
  requestedItems: readonly CartRequestItem[],
  productMetaById: ReadonlyMap<string, CartProductMeta>,
  chosenOfferByProductId: ReadonlyMap<string, CartListingOffer>,
  bestSingle: SingleStoreRankEntry | null
): SplitComparisonPlan {
  const byMerchant = new Map<
    string,
    {
      merchantId: string;
      merchantName: string;
      merchantType: string | null;
      subtotal: number;
      items: StoreLineDetail[];
    }
  >();
  const missingProductIds: string[] = [];
  const missingProductNames: string[] = [];
  let matchedCount = 0;
  let totalPrice = 0;

  for (const req of requestedItems) {
    const meta = productMetaById.get(req.productId);
    const name = meta?.name ?? "Producto";
    const offer = chosenOfferByProductId.get(req.productId);
    if (!offer) {
      missingProductIds.push(req.productId);
      missingProductNames.push(name);
      continue;
    }
    matchedCount += 1;
    const subtotal = round2(offer.unitPrice * req.qty);
    totalPrice = round2(totalPrice + subtotal);

    const existing = byMerchant.get(offer.merchantId) ?? {
      merchantId: offer.merchantId,
      merchantName: offer.merchantName,
      merchantType: offer.merchantType,
      subtotal: 0,
      items: [],
    };
    existing.subtotal = round2(existing.subtotal + subtotal);
    existing.items.push({
      productId: req.productId,
      name,
      qty: req.qty,
      unitPrice: round2(offer.unitPrice),
      subtotal,
      sourceUrl: offer.sourceUrl,
    });
    byMerchant.set(offer.merchantId, existing);
  }

  const stores: SplitStoreGroup[] = [...byMerchant.values()]
    .map((g) => ({
      merchantId: g.merchantId,
      merchantName: g.merchantName,
      merchantType: g.merchantType,
      itemCount: g.items.length,
      subtotal: g.subtotal,
      items: g.items,
    }))
    .sort((a, b) => b.subtotal - a.subtotal || a.merchantName.localeCompare(b.merchantName, "es-AR"));

  let savingsVsBestSingle = 0;
  let savingsPctVsBestSingle = 0;
  if (
    bestSingle &&
    bestSingle.totalPrice > 0 &&
    matchedCount >= bestSingle.matchedCount &&
    totalPrice < bestSingle.totalPrice
  ) {
    savingsVsBestSingle = round2(bestSingle.totalPrice - totalPrice);
    savingsPctVsBestSingle = round2((savingsVsBestSingle / bestSingle.totalPrice) * 100);
  }

  return {
    matchedCount,
    totalItems: requestedItems.length,
    missingProductIds,
    missingProductNames,
    totalPrice,
    storesCount: stores.length,
    savingsVsBestSingle,
    savingsPctVsBestSingle,
    stores,
  };
}

/**
 * Motor puro de comparación del Changuito:
 * 1) Deduplica múltiples listings activos por `(merchantId, productId)` tomando el menor precio válido.
 * 2) Calcula `singleStoreRanking` ordenado estrictamente por cobertura DESC y precio total ASC.
 * 3) Calcula `splitOptimal` (ahorro máximo entre todas las tiendas) y `splitMax2Stores` (mejor par de hasta 2 tiendas).
 */
export function computeCartComparison(
  requestedItems: readonly CartRequestItem[],
  productsMeta: readonly CartProductMeta[],
  activeOffers: readonly CartListingOffer[]
): CartCompareResponse {
  const productMetaById = new Map<string, CartProductMeta>(
    productsMeta.map((p) => [p.productId.toLowerCase(), p])
  );

  // 1. Deduplicar ofertas por (merchantId, productId) quedándonos con el menor precio válido > 0
  const bestOfferByMerchantProduct = new Map<string, CartListingOffer>();
  const merchantInfoById = new Map<
    string,
    { readonly merchantId: string; readonly merchantName: string; readonly merchantType: string | null }
  >();

  for (const offer of activeOffers) {
    if (!Number.isFinite(offer.unitPrice) || offer.unitPrice <= 0) continue;
    const pid = offer.productId.toLowerCase();
    const key = `${offer.merchantId}::${pid}`;
    const prev = bestOfferByMerchantProduct.get(key);
    if (!prev || offer.unitPrice < prev.unitPrice) {
      bestOfferByMerchantProduct.set(key, { ...offer, productId: pid });
    }
    if (!merchantInfoById.has(offer.merchantId)) {
      merchantInfoById.set(offer.merchantId, {
        merchantId: offer.merchantId,
        merchantName: offer.merchantName,
        merchantType: offer.merchantType,
      });
    }
  }

  // Indexar ofertas deduplicadas por producto y por comercio
  const offersByProduct = new Map<string, CartListingOffer[]>();
  const offersByMerchant = new Map<string, Map<string, CartListingOffer>>();
  for (const offer of bestOfferByMerchantProduct.values()) {
    const pList = offersByProduct.get(offer.productId) ?? [];
    pList.push(offer);
    offersByProduct.set(offer.productId, pList);

    let mMap = offersByMerchant.get(offer.merchantId);
    if (!mMap) {
      mMap = new Map<string, CartListingOffer>();
      offersByMerchant.set(offer.merchantId, mMap);
    }
    mMap.set(offer.productId, offer);
  }

  // 2. Hidratar ítems del changuito
  const hydratedItems: HydratedCartItem[] = requestedItems.map((req) => {
    const pid = req.productId.toLowerCase();
    const meta = productMetaById.get(pid);
    const pOffers = offersByProduct.get(pid) ?? [];
    let minUnitPrice: number | null = null;
    for (const o of pOffers) {
      if (minUnitPrice === null || o.unitPrice < minUnitPrice) {
        minUnitPrice = round2(o.unitPrice);
      }
    }
    return {
      productId: pid,
      name: meta?.name ?? "Producto no disponible",
      brand: meta?.brand ?? null,
      imageUrl: meta?.imageUrl ?? null,
      qty: req.qty,
      minUnitPrice,
      storesCount: pOffers.length,
    };
  });

  // 3. Ranking de "Un solo súper" (cobertura DESC, precio total ASC)
  const rawRanking: Array<Omit<SingleStoreRankEntry, "diffVsBestComplete">> = [];
  for (const [merchantId, mOffers] of offersByMerchant.entries()) {
    const info = merchantInfoById.get(merchantId)!;
    const lineDetails: StoreLineDetail[] = [];
    const missingProductIds: string[] = [];
    const missingProductNames: string[] = [];
    let totalPrice = 0;

    for (const req of requestedItems) {
      const pid = req.productId.toLowerCase();
      const meta = productMetaById.get(pid);
      const name = meta?.name ?? "Producto";
      const offer = mOffers.get(pid);
      if (!offer) {
        missingProductIds.push(pid);
        missingProductNames.push(name);
        continue;
      }
      const subtotal = round2(offer.unitPrice * req.qty);
      totalPrice = round2(totalPrice + subtotal);
      lineDetails.push({
        productId: pid,
        name,
        qty: req.qty,
        unitPrice: round2(offer.unitPrice),
        subtotal,
        sourceUrl: offer.sourceUrl,
      });
    }

    if (lineDetails.length === 0) continue;

    rawRanking.push({
      merchantId: info.merchantId,
      merchantName: info.merchantName,
      merchantType: info.merchantType,
      matchedCount: lineDetails.length,
      totalItems: requestedItems.length,
      coveragePct: round2((lineDetails.length / requestedItems.length) * 100),
      missingProductIds,
      missingProductNames,
      totalPrice,
      items: lineDetails,
    });
  }

  rawRanking.sort((a, b) => {
    if (b.matchedCount !== a.matchedCount) return b.matchedCount - a.matchedCount;
    if (a.totalPrice !== b.totalPrice) return a.totalPrice - b.totalPrice;
    return a.merchantName.localeCompare(b.merchantName, "es-AR");
  });

  const bestSingleRaw = rawRanking[0] ?? null;
  const singleStoreRanking: SingleStoreRankEntry[] = rawRanking.map((r) => ({
    ...r,
    diffVsBestComplete:
      bestSingleRaw && r.matchedCount === bestSingleRaw.matchedCount
        ? round2(r.totalPrice - bestSingleRaw.totalPrice)
        : null,
  }));
  const bestSingle = singleStoreRanking[0] ?? null;

  // 4. Compra dividida — Ahorro máximo (`splitOptimal`)
  const optimalChoices = new Map<string, CartListingOffer>();
  for (const req of requestedItems) {
    const pid = req.productId.toLowerCase();
    const pOffers = offersByProduct.get(pid);
    if (!pOffers || pOffers.length === 0) continue;
    let cheapest = pOffers[0];
    for (let i = 1; i < pOffers.length; i += 1) {
      if (pOffers[i].unitPrice < cheapest.unitPrice) {
        cheapest = pOffers[i];
      }
    }
    optimalChoices.set(pid, cheapest);
  }
  const splitOptimal = buildSplitPlan(
    requestedItems,
    productMetaById,
    optimalChoices,
    bestSingle
  );

  // 5. Compra dividida — Máximo 2 tiendas (`splitMax2Stores`, acotado a top 16 comercios -> <= 120 pares)
  const candidateMerchantIds = singleStoreRanking
    .slice(0, 16)
    .map((s) => s.merchantId);

  let bestPairMatched = -1;
  let bestPairTotal = Number.POSITIVE_INFINITY;
  let bestPairChoices = new Map<string, CartListingOffer>();

  if (candidateMerchantIds.length === 1) {
    const onlyMap = offersByMerchant.get(candidateMerchantIds[0])!;
    bestPairChoices = new Map(onlyMap);
  } else {
    for (let i = 0; i < candidateMerchantIds.length; i += 1) {
      const mA = offersByMerchant.get(candidateMerchantIds[i])!;
      for (let j = i + 1; j < candidateMerchantIds.length; j += 1) {
        const mB = offersByMerchant.get(candidateMerchantIds[j])!;
        let matched = 0;
        let total = 0;
        const choices = new Map<string, CartListingOffer>();

        for (const req of requestedItems) {
          const pid = req.productId.toLowerCase();
          const oA = mA.get(pid);
          const oB = mB.get(pid);
          let pick: CartListingOffer | undefined;
          if (oA && oB) {
            pick = oA.unitPrice <= oB.unitPrice ? oA : oB;
          } else {
            pick = oA ?? oB;
          }
          if (!pick) continue;
          matched += 1;
          total = round2(total + round2(pick.unitPrice * req.qty));
          choices.set(pid, pick);
        }

        if (
          matched > bestPairMatched ||
          (matched === bestPairMatched && total < bestPairTotal)
        ) {
          bestPairMatched = matched;
          bestPairTotal = total;
          bestPairChoices = choices;
        }
      }
    }
  }

  const splitMax2Stores = buildSplitPlan(
    requestedItems,
    productMetaById,
    bestPairChoices,
    bestSingle
  );

  const totalUnits = requestedItems.reduce((acc, i) => acc + i.qty, 0);

  return {
    totalItems: requestedItems.length,
    totalUnits,
    items: hydratedItems,
    singleStoreRanking,
    splitOptimal,
    splitMax2Stores,
  };
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Adjunta sugerencias de sustitutos equivalentes por comercio y producto faltante
 * SIN modificar nunca `totalPrice`, `matchedCount`, `coveragePct` ni `missingProductIds`.
 */
export function attachSubstitutesToComparison(
  comparison: CartCompareResponse,
  requestedItems: readonly CartRequestItem[],
  productsMeta: readonly CartProductMeta[],
  activeOffers: readonly CartListingOffer[],
  merchantCandidatesByStore: ReadonlyMap<string, readonly SubstituteMerchantCandidate[]>
): CartCompareResponse {
  const qtyByProductId = new Map<string, number>(
    requestedItems.map((i) => [i.productId.toLowerCase(), i.qty])
  );
  const metaById = new Map<string, CartProductMeta>(
    productsMeta.map((p) => [p.productId.toLowerCase(), p])
  );

  // Mediana de referencia por producto usando la mejor oferta por comercio
  const bestByMerchantProduct = new Map<string, CartListingOffer>();
  for (const offer of activeOffers) {
    if (!Number.isFinite(offer.unitPrice) || offer.unitPrice <= 0) continue;
    const pid = offer.productId.toLowerCase();
    const key = `${offer.merchantId}::${pid}`;
    const prev = bestByMerchantProduct.get(key);
    if (!prev || offer.unitPrice < prev.unitPrice) {
      bestByMerchantProduct.set(key, { ...offer, productId: pid });
    }
  }
  const pricesByProduct = new Map<string, number[]>();
  for (const offer of bestByMerchantProduct.values()) {
    const arr = pricesByProduct.get(offer.productId) ?? [];
    arr.push(offer.unitPrice);
    pricesByProduct.set(offer.productId, arr);
  }
  const medianByProduct = new Map<string, number>();
  for (const [pid, prices] of pricesByProduct.entries()) {
    const med = computeMedian(prices);
    if (med !== null && med > 0) {
      medianByProduct.set(pid, med);
    }
  }

  const enrichedRanking: SingleStoreRankEntry[] = comparison.singleStoreRanking.map(
    (store) => {
      if (store.missingProductIds.length === 0) return store;
      const storeCandidates = merchantCandidatesByStore.get(store.merchantId);
      if (!storeCandidates || storeCandidates.length === 0) return store;

      const substitutesMap: Record<string, readonly SubstituteCandidate[]> = {};
      let addedSubstitutesTotal = 0;
      let anySubstituteFound = false;

      for (const missingId of store.missingProductIds) {
        const pid = missingId.toLowerCase();
        const meta = metaById.get(pid);
        if (!meta || !meta.sectorSlug || !meta.subcategorySlug) continue;

        const targetInfo: SubstituteProductInfo = {
          productId: pid,
          name: meta.name,
          brand: meta.brand,
          sectorSlug: meta.sectorSlug,
          subcategorySlug: meta.subcategorySlug,
          presentationUnit: meta.presentationUnit ?? null,
          quantity: meta.quantity ?? null,
        };

        const refMedian = medianByProduct.get(pid) ?? null;
        if (refMedian === null || refMedian <= 0) continue;

        const candidates = findEquivalentSubstitutes(
          targetInfo,
          refMedian,
          storeCandidates,
          3
        );

        if (candidates.length > 0) {
          substitutesMap[pid] = candidates;
          anySubstituteFound = true;
          const qty = qtyByProductId.get(pid) ?? 1;
          addedSubstitutesTotal = round2(
            addedSubstitutesTotal + round2(candidates[0].price * qty)
          );
        }
      }

      if (!anySubstituteFound) return store;

      return {
        ...store,
        substitutesByMissingProduct: substitutesMap,
        totalWithSubstitutes: round2(store.totalPrice + addedSubstitutesTotal),
      };
    }
  );

  return {
    ...comparison,
    singleStoreRanking: enrichedRanking,
  };
}

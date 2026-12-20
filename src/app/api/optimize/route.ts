import { NextRequest, NextResponse } from "next/server";

import { db, DELIVERY_MODALITY_VALUES, type DeliveryModality } from "@/modules/db";
import {
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
  validateGeoRadius,
} from "@/modules/geo-shipping";
import {
  optimizeShoppingList,
  type ApprovedSubstitution,
  type OptimizerFiltersInput,
  type OptimizerRequestedLine,
} from "@/modules/optimizer";
import { BUDGET_MODES, type BudgetMode } from "@/modules/search-lists";

import {
  isValidUuid,
  MAX_APPROVED_SUBSTITUTIONS,
  MAX_FILTER_ARRAY_LENGTH,
  MAX_LINE_QUANTITY,
  MAX_OPTIMIZE_ITEMS,
  MAX_QUERY_LENGTH,
  resolveRequestedOrigin,
} from "../_utils/query-params";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VALID_DELIVERY_MODES = new Set<string>(DELIVERY_MODALITY_VALUES);
const VALID_BUDGET_MODES = new Set<string>(BUDGET_MODES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

export async function POST(request: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "El cuerpo de POST /api/optimize debe ser JSON válido." },
        { status: 400 }
      );
    }

    if (!isRecord(body)) {
      return NextResponse.json(
        { error: "El payload debe ser un objeto JSON." },
        { status: 400 }
      );
    }

    // 1. Validar maxStores congelado en 1
    if (body.maxStores !== undefined) {
      if (typeof body.maxStores !== "number" || body.maxStores !== 1) {
        return NextResponse.json(
          {
            error:
              "maxStores está congelado en 1 establecimiento en esta fase (no se permiten compras divididas).",
          },
          { status: 400 }
        );
      }
    }

    // 2. Validar minCoveragePct (0..100, default 90)
    let minCoveragePct: number | undefined;
    if (body.minCoveragePct !== undefined) {
      if (
        typeof body.minCoveragePct !== "number" ||
        !Number.isFinite(body.minCoveragePct) ||
        body.minCoveragePct < 0 ||
        body.minCoveragePct > 100
      ) {
        return NextResponse.json(
          { error: "minCoveragePct debe ser un número entre 0 y 100." },
          { status: 400 }
        );
      }
      minCoveragePct = body.minCoveragePct;
    }

    // 3. Validar items solicitados
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { error: "items es obligatorio y debe contener al menos 1 línea." },
        { status: 400 }
      );
    }
    if (body.items.length > MAX_OPTIMIZE_ITEMS) {
      return NextResponse.json(
        {
          error: `items admite un máximo de ${MAX_OPTIMIZE_ITEMS} líneas por optimización.`,
        },
        { status: 400 }
      );
    }

    const items: OptimizerRequestedLine[] = [];
    for (let i = 0; i < body.items.length; i += 1) {
      const raw = body.items[i];
      if (!isRecord(raw)) {
        return NextResponse.json(
          { error: `items[${i}] debe ser un objeto.` },
          { status: 400 }
        );
      }
      const lineId =
        typeof raw.lineId === "string" && raw.lineId.trim().length > 0
          ? raw.lineId.trim()
          : typeof raw.id === "string" && raw.id.trim().length > 0
            ? raw.id.trim()
            : "";
      const query = typeof raw.query === "string" ? raw.query.trim() : "";
      const quantity = Number(raw.quantity);

      if (!lineId || !query) {
        return NextResponse.json(
          { error: `items[${i}] requiere lineId y query no vacíos.` },
          { status: 400 }
        );
      }
      if (query.length > MAX_QUERY_LENGTH) {
        return NextResponse.json(
          {
            error: `items[${i}].query excede el máximo de ${MAX_QUERY_LENGTH} caracteres.`,
          },
          { status: 400 }
        );
      }
      if (
        !Number.isFinite(quantity) ||
        quantity < 1 ||
        quantity > MAX_LINE_QUANTITY
      ) {
        return NextResponse.json(
          {
            error: `items[${i}].quantity debe estar entre 1 y ${MAX_LINE_QUANTITY}.`,
          },
          { status: 400 }
        );
      }

      const listingId =
        typeof raw.listingId === "string" && isValidUuid(raw.listingId)
          ? raw.listingId
          : null;
      const productId =
        typeof raw.productId === "string" && isValidUuid(raw.productId)
          ? raw.productId
          : null;

      items.push({
        lineId,
        query,
        quantity: Math.round(quantity),
        listingId,
        productId,
        preferredBrand:
          typeof raw.preferredBrand === "string" &&
          raw.preferredBrand.trim().length > 0
            ? raw.preferredBrand.trim()
            : null,
      });
    }

    // 4. Validar deliveryMode
    let deliveryMode: DeliveryModality | undefined;
    if (body.deliveryMode !== undefined) {
      if (
        typeof body.deliveryMode !== "string" ||
        !VALID_DELIVERY_MODES.has(body.deliveryMode)
      ) {
        return NextResponse.json(
          { error: "deliveryMode debe ser 'envio' o 'retiro_en_local'." },
          { status: 400 }
        );
      }
      deliveryMode = body.deliveryMode as DeliveryModality;
    }

    // 5. Validar presupuesto
    let budget: { mode: BudgetMode; amountArs: number | null } | undefined;
    if (body.budget !== undefined) {
      if (!isRecord(body.budget) || typeof body.budget.mode !== "string") {
        return NextResponse.json(
          { error: "budget inválido." },
          { status: 400 }
        );
      }
      if (!VALID_BUDGET_MODES.has(body.budget.mode)) {
        return NextResponse.json(
          { error: `budget.mode inválido: ${body.budget.mode}.` },
          { status: 400 }
        );
      }
      const mode = body.budget.mode as BudgetMode;
      if (mode === "minimizar_gasto") {
        budget = { mode, amountArs: null };
      } else {
        const amount = Number(body.budget.amountArs);
        if (!Number.isFinite(amount) || amount <= 0) {
          return NextResponse.json(
            {
              error:
                "budget.amountArs debe ser > 0 para presupuesto_maximo o presupuesto_objetivo.",
            },
            { status: 400 }
          );
        }
        budget = { mode, amountArs: amount };
      }
    }

    // 6. Validar filtros acumulativos + ubicación opcional (5–50 km)
    let filters: OptimizerFiltersInput | undefined;
    if (body.filters !== undefined) {
      if (!isRecord(body.filters)) {
        return NextResponse.json(
          { error: "filters debe ser un objeto." },
          { status: 400 }
        );
      }

      let location: OptimizerFiltersInput["location"] = null;
      if (body.filters.location !== undefined && body.filters.location !== null) {
        if (!isRecord(body.filters.location)) {
          return NextResponse.json(
            { error: "filters.location inválido." },
            { status: 400 }
          );
        }
        const lat = Number(body.filters.location.lat);
        const lng = Number(body.filters.location.lng);
        const radiusKm =
          body.filters.location.radiusKm !== undefined
            ? Number(body.filters.location.radiusKm)
            : undefined;
        if (
          radiusKm !== undefined &&
          (!Number.isFinite(radiusKm) ||
            radiusKm < MIN_RADIUS_KM ||
            radiusKm > MAX_RADIUS_KM)
        ) {
          return NextResponse.json(
            {
              error: `filters.location.radiusKm debe estar entre ${MIN_RADIUS_KM} y ${MAX_RADIUS_KM} km.`,
            },
            { status: 400 }
          );
        }
        const validated = validateGeoRadius({ lat, lng, radiusKm });
        if (!validated) {
          return NextResponse.json(
            { error: "Coordenadas lat/lng de filters.location inválidas." },
            { status: 400 }
          );
        }
        location = {
          lat: validated.lat,
          lng: validated.lng,
          radiusKm: validated.radiusKm,
        };
      }

      const merchantIdsRaw = asStringArray(body.filters.merchantIds);
      const excludeMerchantIdsRaw = asStringArray(
        body.filters.excludeMerchantIds
      );
      const establishmentTypesRaw = asStringArray(
        body.filters.establishmentTypes
      );
      const brandsRaw = asStringArray(body.filters.brands);
      const excludeBrandsRaw = asStringArray(body.filters.excludeBrands);

      if (
        (merchantIdsRaw?.length ?? 0) > MAX_FILTER_ARRAY_LENGTH ||
        (excludeMerchantIdsRaw?.length ?? 0) > MAX_FILTER_ARRAY_LENGTH ||
        (establishmentTypesRaw?.length ?? 0) > MAX_FILTER_ARRAY_LENGTH ||
        (brandsRaw?.length ?? 0) > MAX_FILTER_ARRAY_LENGTH ||
        (excludeBrandsRaw?.length ?? 0) > MAX_FILTER_ARRAY_LENGTH
      ) {
        return NextResponse.json(
          {
            error: `Cada lista de filtros admite un máximo de ${MAX_FILTER_ARRAY_LENGTH} valores.`,
          },
          { status: 400 }
        );
      }

      filters = {
        merchantIds: merchantIdsRaw?.filter(isValidUuid),
        excludeMerchantIds: excludeMerchantIdsRaw?.filter(isValidUuid),
        establishmentTypes: establishmentTypesRaw,
        brands: brandsRaw,
        excludeBrands: excludeBrandsRaw,
        soloEnvioGratisConfirmado: Boolean(
          body.filters.soloEnvioGratisConfirmado
        ),
        incluirEnvioPago: body.filters.incluirEnvioPago !== false,
        soloRetiroEnLocal: Boolean(body.filters.soloRetiroEnLocal),
        onlyOnlineInStock: body.filters.onlyOnlineInStock !== false,
        onlyWholesaleBulk: Boolean(body.filters.onlyWholesaleBulk),
        location,
      };
    } else {
      // Pivote 100% compra online: exigir stock confirmado + `productUrl` real por defecto
      filters = { onlyOnlineInStock: true };
    }

    // 7. Validar sustituciones explícitamente autorizadas
    const approvedSubstitutions: ApprovedSubstitution[] = [];
    if (body.approvedSubstitutions !== undefined) {
      if (!Array.isArray(body.approvedSubstitutions)) {
        return NextResponse.json(
          { error: "approvedSubstitutions debe ser un array." },
          { status: 400 }
        );
      }
      if (body.approvedSubstitutions.length > MAX_APPROVED_SUBSTITUTIONS) {
        return NextResponse.json(
          {
            error: `approvedSubstitutions admite un máximo de ${MAX_APPROVED_SUBSTITUTIONS} entradas.`,
          },
          { status: 400 }
        );
      }
      for (let i = 0; i < body.approvedSubstitutions.length; i += 1) {
        const sub = body.approvedSubstitutions[i];
        if (!isRecord(sub)) {
          return NextResponse.json(
            { error: `approvedSubstitutions[${i}] inválido.` },
            { status: 400 }
          );
        }
        const lineId = typeof sub.lineId === "string" ? sub.lineId.trim() : "";
        const listingId =
          typeof sub.listingId === "string" ? sub.listingId.trim() : "";
        const matchKind = sub.matchKind;
        if (
          !lineId ||
          !isValidUuid(listingId) ||
          (matchKind !== "equivalente" && matchKind !== "alternativa")
        ) {
          return NextResponse.json(
            {
              error: `approvedSubstitutions[${i}] requiere lineId, listingId UUID y matchKind ('equivalente' | 'alternativa').`,
            },
            { status: 400 }
          );
        }
        approvedSubstitutions.push({
          lineId,
          listingId,
          productId:
            typeof sub.productId === "string" && isValidUuid(sub.productId)
              ? sub.productId
              : null,
          matchKind,
        });
      }
    }

    const inspectSubstitutionsForLineIds = asStringArray(
      body.inspectSubstitutionsForLineIds
    );
    const origen = resolveRequestedOrigin(request.nextUrl.searchParams);

    const response = await optimizeShoppingList(db, {
      items,
      deliveryMode,
      filters,
      budget,
      minCoveragePct,
      maxStores: 1,
      approvedSubstitutions,
      inspectSubstitutionsForLineIds,
      origen,
    });

    return NextResponse.json(response, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Error interno en POST /api/optimize.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

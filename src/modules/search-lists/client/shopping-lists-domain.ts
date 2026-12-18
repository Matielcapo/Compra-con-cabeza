import {
  BUDGET_MODES,
  SHOPPING_LISTS_EXPORT_SCHEMA_VERSION,
  type BudgetConfig,
  type BudgetMode,
  type ShoppingList,
  type ShoppingListItem,
  type ShoppingListsExportPayload,
} from "../types";

const VALID_BUDGET_MODES = new Set<string>(BUDGET_MODES);

function generateStableId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `list-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createDefaultBudgetConfig(): BudgetConfig {
  return {
    mode: "minimizar_gasto",
    amountArs: null,
    updatedAt: nowIso(),
  };
}

export type BudgetValidationResult =
  | { readonly valid: true; readonly config: BudgetConfig }
  | { readonly valid: false; readonly error: string };

/**
 * Valida la configuración de presupuesto.
 * - `minimizar_gasto` (predeterminado): no requiere monto (`amountArs = null`).
 * - `presupuesto_maximo` y `presupuesto_objetivo`: requieren monto numérico > 0 en ARS.
 */
export function validateBudgetConfig(input: {
  readonly mode: BudgetMode;
  readonly amountArs?: number | string | null;
}): BudgetValidationResult {
  if (!VALID_BUDGET_MODES.has(input.mode)) {
    return {
      valid: false,
      error: `Modo de presupuesto inválido: ${String(input.mode)}.`,
    };
  }

  if (input.mode === "minimizar_gasto") {
    return {
      valid: true,
      config: {
        mode: "minimizar_gasto",
        amountArs: null,
        updatedAt: nowIso(),
      },
    };
  }

  const raw = input.amountArs;
  const parsed =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim() !== ""
        ? Number(raw.replace(/\./g, "").replace(",", ".").trim())
        : Number.NaN;

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      valid: false,
      error:
        "Para presupuesto máximo u objetivo debés ingresar un monto numérico mayor a 0 en ARS.",
    };
  }

  return {
    valid: true,
    config: {
      mode: input.mode,
      amountArs: Math.round(parsed * 100) / 100,
      updatedAt: nowIso(),
    },
  };
}

export function createShoppingList(name: string): ShoppingList {
  const cleanedName = name.trim() || "Mi lista de compras";
  const ts = nowIso();
  return {
    id: generateStableId(),
    name: cleanedName,
    items: [],
    createdAt: ts,
    updatedAt: ts,
  };
}

export function renameShoppingList(
  lists: readonly ShoppingList[],
  listId: string,
  newName: string
): ShoppingList[] {
  const cleaned = newName.trim();
  if (cleaned.length === 0) return [...lists];
  const ts = nowIso();
  return lists.map((list) =>
    list.id === listId ? { ...list, name: cleaned, updatedAt: ts } : list
  );
}

export function deleteShoppingList(
  lists: readonly ShoppingList[],
  listId: string
): ShoppingList[] {
  return lists.filter((list) => list.id !== listId);
}

export interface AddShoppingListItemInput {
  readonly query: string;
  readonly quantity?: number;
  readonly listingId?: string | null;
  readonly productId?: string | null;
  readonly preferredBrand?: string | null;
  readonly unitHint?: string | null;
  readonly notes?: string | null;
}

export function addOrIncrementListItem(
  lists: readonly ShoppingList[],
  listId: string,
  input: AddShoppingListItemInput
): ShoppingList[] {
  const cleanedQuery = input.query.trim();
  if (cleanedQuery.length === 0) return [...lists];
  const qty =
    typeof input.quantity === "number" &&
    Number.isFinite(input.quantity) &&
    input.quantity >= 1
      ? Math.round(input.quantity)
      : 1;
  const ts = nowIso();

  return lists.map((list) => {
    if (list.id !== listId) return list;

    const existingIndex = list.items.findIndex((item) => {
      if (input.listingId && item.listingId) {
        return item.listingId === input.listingId;
      }
      return item.query.toLowerCase() === cleanedQuery.toLowerCase();
    });

    if (existingIndex >= 0) {
      const updatedItems = list.items.map((item, idx) =>
        idx === existingIndex
          ? { ...item, quantity: item.quantity + qty }
          : item
      );
      return { ...list, items: updatedItems, updatedAt: ts };
    }

    const newItem: ShoppingListItem = {
      id: generateStableId(),
      query: cleanedQuery,
      quantity: qty,
      listingId: input.listingId ?? null,
      productId: input.productId ?? null,
      preferredBrand: input.preferredBrand ?? null,
      unitHint: input.unitHint ?? null,
      notes: input.notes ?? null,
      addedAt: ts,
    };

    return {
      ...list,
      items: [...list.items, newItem],
      updatedAt: ts,
    };
  });
}

export function updateListItemQuantity(
  lists: readonly ShoppingList[],
  listId: string,
  itemId: string,
  quantity: number
): ShoppingList[] {
  if (!Number.isFinite(quantity) || quantity < 1) return [...lists];
  const rounded = Math.round(quantity);
  const ts = nowIso();
  return lists.map((list) => {
    if (list.id !== listId) return list;
    return {
      ...list,
      items: list.items.map((item) =>
        item.id === itemId ? { ...item, quantity: rounded } : item
      ),
      updatedAt: ts,
    };
  });
}

export function removeListItem(
  lists: readonly ShoppingList[],
  listId: string,
  itemId: string
): ShoppingList[] {
  const ts = nowIso();
  return lists.map((list) => {
    if (list.id !== listId) return list;
    return {
      ...list,
      items: list.items.filter((item) => item.id !== itemId),
      updatedAt: ts,
    };
  });
}

/**
 * Serializa una o todas las listas en formato JSON versionado (`schemaVersion: 1`).
 */
export function exportShoppingListsToJson(
  lists: readonly ShoppingList[]
): string {
  const payload: ShoppingListsExportPayload = {
    schemaVersion: SHOPPING_LISTS_EXPORT_SCHEMA_VERSION,
    exportedAt: nowIso(),
    app: "comparador-precios-ar",
    lists,
  };
  return JSON.stringify(payload, null, 2);
}

export type ImportListsResult =
  | { readonly ok: true; readonly lists: readonly ShoppingList[] }
  | { readonly ok: false; readonly errors: readonly string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoDateString(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/**
 * Parsea y valida estrictamente un archivo JSON de listas exportadas.
 * Ante cualquier error devuelve `ok: false` sin alterar las listas existentes.
 */
export function parseAndValidateImportedListsJson(
  rawJson: string
): ImportListsResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      errors: ["El archivo no contiene JSON válido."],
    };
  }

  const errors: string[] = [];
  if (!isRecord(parsed)) {
    return {
      ok: false,
      errors: ["La raíz del JSON debe ser un objeto con schemaVersion y lists."],
    };
  }

  if (parsed.schemaVersion !== SHOPPING_LISTS_EXPORT_SCHEMA_VERSION) {
    errors.push(
      `schemaVersion no soportada (${String(parsed.schemaVersion)}). Se esperaba ${SHOPPING_LISTS_EXPORT_SCHEMA_VERSION}.`
    );
  }

  if (!Array.isArray(parsed.lists)) {
    errors.push("El campo 'lists' es obligatorio y debe ser un array.");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const rawLists = parsed.lists as unknown[];
  if (rawLists.length === 0) {
    return {
      ok: false,
      errors: ["El JSON no contiene ninguna lista para importar."],
    };
  }

  const validatedLists: ShoppingList[] = [];

  for (let i = 0; i < rawLists.length; i += 1) {
    const rawList = rawLists[i];
    if (!isRecord(rawList)) {
      errors.push(`lists[${i}] debe ser un objeto.`);
      continue;
    }

    const id = typeof rawList.id === "string" ? rawList.id.trim() : "";
    const name = typeof rawList.name === "string" ? rawList.name.trim() : "";
    if (!id) errors.push(`lists[${i}].id es obligatorio.`);
    if (!name) errors.push(`lists[${i}].name es obligatorio.`);
    if (!Array.isArray(rawList.items)) {
      errors.push(`lists[${i}].items debe ser un array.`);
      continue;
    }

    const validatedItems: ShoppingListItem[] = [];
    for (let j = 0; j < rawList.items.length; j += 1) {
      const rawItem = rawList.items[j];
      if (!isRecord(rawItem)) {
        errors.push(`lists[${i}].items[${j}] debe ser un objeto.`);
        continue;
      }

      const itemId =
        typeof rawItem.id === "string" && rawItem.id.trim().length > 0
          ? rawItem.id.trim()
          : generateStableId();
      const query =
        typeof rawItem.query === "string" ? rawItem.query.trim() : "";
      const quantity = Number(rawItem.quantity);

      if (!query) {
        errors.push(`lists[${i}].items[${j}].query es obligatorio.`);
        continue;
      }
      if (!Number.isFinite(quantity) || quantity < 1) {
        errors.push(`lists[${i}].items[${j}].quantity debe ser >= 1.`);
        continue;
      }

      validatedItems.push({
        id: itemId,
        query,
        quantity: Math.round(quantity),
        listingId:
          typeof rawItem.listingId === "string" ? rawItem.listingId : null,
        productId:
          typeof rawItem.productId === "string" ? rawItem.productId : null,
        preferredBrand:
          typeof rawItem.preferredBrand === "string"
            ? rawItem.preferredBrand
            : null,
        unitHint: typeof rawItem.unitHint === "string" ? rawItem.unitHint : null,
        notes: typeof rawItem.notes === "string" ? rawItem.notes : null,
        addedAt: isIsoDateString(rawItem.addedAt) ? rawItem.addedAt : nowIso(),
      });
    }

    if (id && name) {
      validatedLists.push({
        id,
        name,
        items: validatedItems,
        createdAt: isIsoDateString(rawList.createdAt)
          ? rawList.createdAt
          : nowIso(),
        updatedAt: isIsoDateString(rawList.updatedAt)
          ? rawList.updatedAt
          : nowIso(),
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, lists: validatedLists };
}

/**
 * Fusiona listas importadas con las existentes por ID estable sin corromper listas previas.
 * Si un ID ya existe con contenido distinto, conserva la existente y agrega la importada con nuevo UUID
 * salvo que se indique `overwriteMatchingIds = true`.
 */
export function mergeImportedLists(
  existing: readonly ShoppingList[],
  imported: readonly ShoppingList[],
  options?: { readonly overwriteMatchingIds?: boolean }
): ShoppingList[] {
  const result = [...existing];
  const indexById = new Map(result.map((l, idx) => [l.id, idx]));

  for (const incoming of imported) {
    const existingIdx = indexById.get(incoming.id);
    if (existingIdx !== undefined) {
      if (options?.overwriteMatchingIds) {
        result[existingIdx] = incoming;
      } else {
        const cloned: ShoppingList = {
          ...incoming,
          id: generateStableId(),
          name: `${incoming.name} (importada)`,
          updatedAt: nowIso(),
        };
        indexById.set(cloned.id, result.length);
        result.push(cloned);
      }
    } else {
      indexById.set(incoming.id, result.length);
      result.push(incoming);
    }
  }

  return result;
}

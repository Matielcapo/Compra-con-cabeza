"use client";

import type { BudgetConfig, ShoppingList } from "../types";
import { createDefaultBudgetConfig } from "./shopping-lists-domain";

const DB_NAME = "comparador-precios-ar-local";
const DB_VERSION = 1;
const STORE_LISTS = "shopping_lists";
const STORE_PREFERENCES = "preferences";
const BUDGET_PREF_KEY = "budget_config";

function isIndexedDbAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.indexedDB !== "undefined" &&
    window.indexedDB !== null
  );
}

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_LISTS)) {
        db.createObjectStore(STORE_LISTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_PREFERENCES)) {
        db.createObjectStore(STORE_PREFERENCES, { keyPath: "key" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("No se pudo abrir IndexedDB."));
  });
}

function txPromise<T>(
  tx: IDBTransaction,
  request?: IDBRequest<T>
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    let result: T | undefined;
    if (request) {
      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Error en operación IndexedDB."));
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () =>
      reject(tx.error ?? new Error("Error en transacción IndexedDB."));
    tx.onabort = () =>
      reject(tx.error ?? new Error("Transacción IndexedDB abortada."));
  });
}

/**
 * Carga todas las listas guardadas en IndexedDB ordenadas por `updatedAt` descendente.
 */
export async function loadShoppingListsFromIndexedDb(): Promise<ShoppingList[]> {
  if (!isIndexedDbAvailable()) return [];
  const db = await openLocalDb();
  try {
    const tx = db.transaction(STORE_LISTS, "readonly");
    const store = tx.objectStore(STORE_LISTS);
    const req = store.getAll() as IDBRequest<ShoppingList[]>;
    const lists = (await txPromise(tx, req)) ?? [];
    return [...lists].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  } finally {
    db.close();
  }
}

/**
 * Sincroniza el conjunto completo de listas en IndexedDB de forma atómica.
 */
export async function saveShoppingListsToIndexedDb(
  lists: readonly ShoppingList[]
): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openLocalDb();
  try {
    const tx = db.transaction(STORE_LISTS, "readwrite");
    const store = tx.objectStore(STORE_LISTS);
    store.clear();
    for (const list of lists) {
      store.put(list);
    }
    await txPromise(tx);
  } finally {
    db.close();
  }
}

/**
 * Carga la configuración de presupuesto persistida en IndexedDB (independiente de las listas).
 * Si no existe, devuelve `{ mode: 'minimizar_gasto', amountArs: null }`.
 */
export async function loadBudgetConfigFromIndexedDb(): Promise<BudgetConfig> {
  if (!isIndexedDbAvailable()) return createDefaultBudgetConfig();
  const db = await openLocalDb();
  try {
    const tx = db.transaction(STORE_PREFERENCES, "readonly");
    const store = tx.objectStore(STORE_PREFERENCES);
    const req = store.get(BUDGET_PREF_KEY) as IDBRequest<
      { key: string; value: BudgetConfig } | undefined
    >;
    const record = await txPromise(tx, req);
    return record?.value ?? createDefaultBudgetConfig();
  } finally {
    db.close();
  }
}

/**
 * Guarda la configuración de presupuesto en IndexedDB de forma independiente a las listas.
 */
export async function saveBudgetConfigToIndexedDb(
  config: BudgetConfig
): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openLocalDb();
  try {
    const tx = db.transaction(STORE_PREFERENCES, "readwrite");
    const store = tx.objectStore(STORE_PREFERENCES);
    store.put({ key: BUDGET_PREF_KEY, value: config });
    await txPromise(tx);
  } finally {
    db.close();
  }
}

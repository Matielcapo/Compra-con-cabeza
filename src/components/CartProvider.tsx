"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  CART_MAX_ITEMS,
  CART_MAX_QTY,
  CART_MIN_QTY,
  type CartRequestItem,
} from "@/modules/cart/compare";

const STORAGE_KEY = "comparador_changuito_v1";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CartContextValue {
  readonly items: readonly CartRequestItem[];
  readonly totalItems: number;
  readonly totalUnits: number;
  readonly hydrated: boolean;
  readonly getQty: (productId: string | null | undefined) => number;
  readonly addItem: (productId: string, qty?: number) => void;
  readonly removeItem: (productId: string) => void;
  readonly setQty: (productId: string, qty: number) => void;
  readonly clearCart: () => void;
  readonly replaceCart: (nextItems: readonly CartRequestItem[]) => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function sanitizeItems(raw: unknown): CartRequestItem[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, number>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { productId, qty } = entry as { productId?: unknown; qty?: unknown };
    if (typeof productId !== "string" || !UUID_REGEX.test(productId.trim())) {
      continue;
    }
    const parsedQty =
      typeof qty === "number" && Number.isInteger(qty) ? qty : CART_MIN_QTY;
    if (parsedQty < CART_MIN_QTY) continue;
    const id = productId.trim().toLowerCase();
    merged.set(id, Math.min(CART_MAX_QTY, (merged.get(id) ?? 0) + parsedQty));
    if (merged.size >= CART_MAX_ITEMS) break;
  }
  return [...merged.entries()].map(([productId, qty]) => ({ productId, qty }));
}

export function CartProvider({ children }: { readonly children: ReactNode }) {
  const [items, setItems] = useState<CartRequestItem[]>([]);
  const [hydrated, setHydrated] = useState(false);

  // Hidratación segura en cliente (sin desajuste SSR)
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as unknown;
        setItems(sanitizeItems(parsed));
      }
    } catch {
      // Si el navegador bloquea el almacenamiento, mantener en memoria
    } finally {
      setHydrated(true);
    }
  }, []);

  // Sincronización con otras pestañas + persistencia
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignorar cuota llena o modo privado estricto
    }
  }, [items, hydrated]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      try {
        setItems(e.newValue ? sanitizeItems(JSON.parse(e.newValue)) : []);
      } catch {
        // Ignorar valores corruptos
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const qtyById = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      map.set(item.productId, item.qty);
    }
    return map;
  }, [items]);

  const getQty = useCallback(
    (productId: string | null | undefined): number => {
      if (!productId) return 0;
      return qtyById.get(productId.toLowerCase()) ?? 0;
    },
    [qtyById]
  );

  const addItem = useCallback((productId: string, qty = 1) => {
    const id = productId.trim().toLowerCase();
    if (!UUID_REGEX.test(id)) return;
    const delta = Math.max(1, Math.floor(qty));
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          productId: id,
          qty: Math.min(CART_MAX_QTY, next[idx].qty + delta),
        };
        return next;
      }
      if (prev.length >= CART_MAX_ITEMS) return prev;
      return [...prev, { productId: id, qty: Math.min(CART_MAX_QTY, delta) }];
    });
  }, []);

  const removeItem = useCallback((productId: string) => {
    const id = productId.trim().toLowerCase();
    setItems((prev) => prev.filter((i) => i.productId !== id));
  }, []);

  const setQty = useCallback((productId: string, qty: number) => {
    const id = productId.trim().toLowerCase();
    if (!UUID_REGEX.test(id)) return;
    const nextQty = Math.floor(qty);
    if (nextQty <= 0) {
      setItems((prev) => prev.filter((i) => i.productId !== id));
      return;
    }
    const clamped = Math.min(CART_MAX_QTY, nextQty);
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { productId: id, qty: clamped };
        return next;
      }
      if (prev.length >= CART_MAX_ITEMS) return prev;
      return [...prev, { productId: id, qty: clamped }];
    });
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const replaceCart = useCallback((nextItems: readonly CartRequestItem[]) => {
    setItems(sanitizeItems(nextItems));
  }, []);

  const totalItems = items.length;
  const totalUnits = useMemo(
    () => items.reduce((acc, i) => acc + i.qty, 0),
    [items]
  );

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      totalItems,
      totalUnits,
      hydrated,
      getQty,
      addItem,
      removeItem,
      setQty,
      clearCart,
      replaceCart,
    }),
    [
      items,
      totalItems,
      totalUnits,
      hydrated,
      getQty,
      addItem,
      removeItem,
      setQty,
      clearCart,
      replaceCart,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart debe utilizarse dentro de CartProvider");
  }
  return ctx;
}

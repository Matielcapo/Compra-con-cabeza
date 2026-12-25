"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";

import type { BudgetConfig, BudgetMode, ShoppingList } from "@/modules/search-lists";
import {
  exportShoppingListsToJson,
  parseAndValidateImportedListsJson,
  validateBudgetConfig,
} from "@/modules/search-lists/client";

import { formatProductTitle } from "./formatters";

interface ListsAndBudgetPanelProps {
  readonly lists: readonly ShoppingList[];
  readonly activeListId: string | null;
  readonly budget: BudgetConfig;
  readonly onSelectList: (id: string) => void;
  readonly onCreateList: (name: string) => void;
  readonly onRenameList: (id: string, name: string) => void;
  readonly onDeleteList: (id: string) => void;
  readonly onAddManualItem: (listId: string, query: string, quantity: number) => void;
  readonly onUpdateItemQty: (listId: string, itemId: string, qty: number) => void;
  readonly onRemoveItem: (listId: string, itemId: string) => void;
  readonly onClearListItems: (listId: string) => void;
  readonly onRestoreListItems: (
    listId: string,
    items: ShoppingList["items"]
  ) => void;
  readonly onImportLists: (imported: readonly ShoppingList[]) => void;
  readonly onChangeBudget: (next: BudgetConfig) => void;
  readonly onOptimizeActiveList: () => void;
  readonly optimizing?: boolean;
}

function downloadBackupFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ListsAndBudgetPanel({
  lists,
  activeListId,
  budget,
  onSelectList,
  onCreateList,
  onRenameList,
  onDeleteList,
  onAddManualItem,
  onUpdateItemQty,
  onRemoveItem,
  onClearListItems,
  onRestoreListItems,
  onImportLists,
  onChangeBudget,
  onOptimizeActiveList,
  optimizing = false,
}: ListsAndBudgetPanelProps) {
  const activeList =
    lists.find((l) => l.id === activeListId) ?? lists[0] ?? null;

  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [listSizeMode, setListSizeMode] = useState<"default" | "tall">("default");
  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [manualQuery, setManualQuery] = useState("");

  const [budgetAmountInput, setBudgetAmountInput] = useState(
    budget.amountArs !== null ? String(budget.amountArs) : ""
  );
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{
    readonly type: "ok" | "error";
    readonly message: string;
  } | null>(null);
  const [clearedBackup, setClearedBackup] = useState<{
    readonly listId: string;
    readonly items: ShoppingList["items"];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const handleClearActiveList = () => {
    if (!activeList || activeList.items.length === 0) return;
    const snapshot = activeList.items;
    const targetListId = activeList.id;
    onClearListItems(targetListId);
    setClearedBackup({ listId: targetListId, items: snapshot });
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    undoTimerRef.current = window.setTimeout(() => {
      setClearedBackup(null);
      undoTimerRef.current = null;
    }, 8000);
  };

  const handleUndoClearList = () => {
    if (!clearedBackup) return;
    onRestoreListItems(clearedBackup.listId, clearedBackup.items);
    setClearedBackup(null);
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  const handleBudgetModeChange = (mode: BudgetMode) => {
    setBudgetError(null);
    if (mode === "minimizar_gasto") {
      setBudgetAmountInput("");
      const res = validateBudgetConfig({ mode });
      if (res.valid) onChangeBudget(res.config);
      return;
    }
    const res = validateBudgetConfig({
      mode,
      amountArs: budgetAmountInput || "50000",
    });
    if (res.valid) {
      setBudgetAmountInput(String(res.config.amountArs ?? ""));
      onChangeBudget(res.config);
    } else {
      setBudgetError("Ingresá un monto mayor a 0.");
    }
  };

  const handleApplyBudgetAmount = () => {
    setBudgetError(null);
    const res = validateBudgetConfig({
      mode: budget.mode,
      amountArs: budgetAmountInput,
    });
    if (!res.valid) {
      setBudgetError("Ingresá un monto mayor a 0.");
      return;
    }
    onChangeBudget(res.config);
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    setBackupFeedback(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const text = await file.text();
    const parsed = parseAndValidateImportedListsJson(text);
    if (!parsed.ok) {
      setBackupFeedback({
        type: "error",
        message: "No pudimos leer ese archivo. Probá con una copia guardada desde acá.",
      });
      return;
    }

    onImportLists(parsed.lists);
    setBackupFeedback({
      type: "ok",
      message:
        parsed.lists.length === 1
          ? "Cargamos 1 lista desde tu copia."
          : `Cargamos ${parsed.lists.length} listas desde tu copia.`,
    });
  };

  const handleAddItemSubmit = () => {
    if (!activeList || !manualQuery.trim()) return;
    onAddManualItem(activeList.id, manualQuery.trim(), 1);
    setManualQuery("");
  };

  return (
    <aside id="mi-lista-panel" className="lists-column">
      {/* Lista de compras */}
      <section
        className={`card lists-main-card ${collapsed ? "lists-main-card-collapsed" : ""}`}
        aria-label="Mi lista de compras"
      >
        <div className="list-header-row">
          <div style={{ minWidth: 0 }}>
            <h2 className="section-title" style={{ margin: 0 }}>
              Mi lista
            </h2>
            {activeList && (
              <span className="muted-note" style={{ fontSize: "0.78rem" }}>
                {activeList.items.length === 0
                  ? "Vacía"
                  : activeList.items.length === 1
                    ? "1 producto"
                    : `${activeList.items.length} productos`}
              </span>
            )}
          </div>

          <div className="list-header-actions">
            <button
              type="button"
              className="btn btn-sm list-collapse-btn"
              aria-label={collapsed ? "Expandir Mi lista" : "Contraer Mi lista"}
              aria-expanded={!collapsed}
              title={collapsed ? "Expandir lista" : "Contraer lista"}
              onClick={() => setCollapsed((prev) => !prev)}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={collapsed ? "chevron-icon chevron-collapsed" : "chevron-icon"}
                aria-hidden="true"
              >
                <path d="M4 6l4 4 4-4" />
              </svg>
            </button>

            {/* Menú discreto ⋯ */}
            <div className="menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="btn btn-sm menu-trigger"
              aria-label="Opciones de lista"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              ⋯
            </button>

            {menuOpen && (
              <div className="menu-dropdown" role="menu">
                <button
                  type="button"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => {
                    setCreatingList(true);
                    setRenaming(false);
                    setMenuOpen(false);
                  }}
                >
                  Nueva lista
                </button>
                {activeList && (
                  <>
                    <button
                      type="button"
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        setRenameValue(activeList.name);
                        setRenaming(true);
                        setCreatingList(false);
                        setMenuOpen(false);
                      }}
                    >
                      Renombrar lista
                    </button>
                    <div className="menu-divider" />
                    <button
                      type="button"
                      className="menu-item"
                      role="menuitem"
                      onClick={() => {
                        downloadBackupFile(
                          `lista-${activeList.name
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")}.json`,
                          exportShoppingListsToJson([activeList])
                        );
                        setMenuOpen(false);
                      }}
                    >
                      Guardar copia
                    </button>
                    {lists.length > 1 && (
                      <button
                        type="button"
                        className="menu-item"
                        role="menuitem"
                        onClick={() => {
                          downloadBackupFile(
                            "mis-listas-compras.json",
                            exportShoppingListsToJson(lists)
                          );
                          setMenuOpen(false);
                        }}
                      >
                        Guardar todas las listas
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="menu-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  Cargar copia
                </button>
                {activeList && (
                  <>
                    <div className="menu-divider" />
                    {activeList.items.length > 0 && (
                      <button
                        type="button"
                        className="menu-item"
                        role="menuitem"
                        onClick={() => {
                          handleClearActiveList();
                          setMenuOpen(false);
                        }}
                      >
                        Vaciar lista
                      </button>
                    )}
                    <button
                      type="button"
                      className="menu-item menu-item-danger"
                      role="menuitem"
                      onClick={() => {
                        onDeleteList(activeList.id);
                        setMenuOpen(false);
                      }}
                    >
                      Eliminar lista
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileImport}
              style={{ display: "none" }}
              aria-hidden="true"
              tabIndex={-1}
            />
          </div>
        </div>

        {/* Selector de lista si hay más de una o lista activa */}
        {!collapsed && lists.length > 0 && activeList && (
          <div className="list-fixed-block" style={{ marginTop: "0.6rem", marginBottom: "0.55rem" }}>
            <select
              className="select"
              aria-label="Elegir lista"
              value={activeList.id}
              onChange={(e) => {
                onSelectList(e.target.value);
                setRenaming(false);
              }}
            >
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.items.length})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Formulario inline para crear nueva lista */}
        {!collapsed && creatingList && (
          <div style={{ display: "flex", gap: "0.35rem", marginBottom: "0.65rem" }}>
            <input
              className="input"
              placeholder="Nombre de la nueva lista"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onCreateList(newListName || `Lista ${lists.length + 1}`);
                  setNewListName("");
                  setCreatingList(false);
                }
              }}
              autoFocus
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onCreateList(newListName || `Lista ${lists.length + 1}`);
                setNewListName("");
                setCreatingList(false);
              }}
            >
              Crear
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setCreatingList(false)}
            >
              ×
            </button>
          </div>
        )}

        {/* Formulario inline para renombrar lista */}
        {!collapsed && renaming && activeList && (
          <div style={{ display: "flex", gap: "0.35rem", marginBottom: "0.65rem" }}>
            <input
              className="input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onRenameList(activeList.id, renameValue);
                  setRenaming(false);
                }
              }}
              autoFocus
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onRenameList(activeList.id, renameValue);
                setRenaming(false);
              }}
            >
              Guardar
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setRenaming(false)}
            >
              ×
            </button>
          </div>
        )}

        {activeList && (
          <>
            {!collapsed && (
              <>
                {/* Agregar producto rápido */}
                <div className="list-fixed-block" style={{ display: "flex", gap: "0.35rem", marginBottom: "0.6rem" }}>
                  <input
                    className="input"
                    placeholder="Agregar producto a la lista..."
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleAddItemSubmit();
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleAddItemSubmit}
                    aria-label="Agregar a la lista"
                  >
                    +
                  </button>
                </div>

                {/* Ítems de la lista con scroll interno y barra visible */}
                {activeList.items.length === 0 ? (
                  <p className="muted-note" style={{ margin: "0.25rem 0 0.7rem" }}>
                    Sumá productos desde la búsqueda o escribí arriba para armar tu
                    compra.
                  </p>
                ) : (
                  <>
                    <div
                      className={`shopping-list-scroll ${
                        listSizeMode === "tall" ? "shopping-list-scroll-tall" : ""
                      }`}
                    >
                      <ul className="shopping-list-items">
                        {activeList.items.map((item) => {
                          const formattedTitle = formatProductTitle(item.query);
                          return (
                            <li key={item.id} className="shopping-list-row">
                              <span
                                className="shopping-list-label"
                                title={formattedTitle}
                              >
                                {formattedTitle}
                              </span>
                              <div className="qty-stepper">
                                <button
                                  type="button"
                                  className="qty-btn"
                                  aria-label={`Restar cantidad de ${item.query}`}
                                  onClick={() =>
                                    item.quantity <= 1
                                      ? onRemoveItem(activeList.id, item.id)
                                      : onUpdateItemQty(
                                          activeList.id,
                                          item.id,
                                          item.quantity - 1
                                        )
                                  }
                                >
                                  −
                                </button>
                                <span className="qty-value">{item.quantity}</span>
                                <button
                                  type="button"
                                  className="qty-btn"
                                  aria-label={`Sumar cantidad de ${item.query}`}
                                  onClick={() =>
                                    onUpdateItemQty(
                                      activeList.id,
                                      item.id,
                                      item.quantity + 1
                                    )
                                  }
                                >
                                  +
                                </button>
                              </div>
                              <button
                                type="button"
                                className="remove-item-btn"
                                onClick={() => onRemoveItem(activeList.id, item.id)}
                                title="Quitar"
                                aria-label={`Quitar ${item.query}`}
                              >
                                ×
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <div className="list-height-toggle-row">
                      {activeList.items.length >= 6 ? (
                        <button
                          type="button"
                          className="btn-link list-height-toggle-btn"
                          onClick={() =>
                            setListSizeMode((prev) =>
                              prev === "default" ? "tall" : "default"
                            )
                          }
                        >
                          {listSizeMode === "default"
                            ? "Ver más alta"
                            : "Vista compacta"}
                        </button>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        className="btn-link list-clear-btn"
                        onClick={handleClearActiveList}
                      >
                        Vaciar lista
                      </button>
                    </div>
                  </>
                )}

                {clearedBackup && clearedBackup.listId === activeList.id && (
                  <div className="list-undo-banner" role="status" aria-live="polite">
                    <span>
                      Vaciaste {clearedBackup.items.length}{" "}
                      {clearedBackup.items.length === 1 ? "producto" : "productos"}.
                    </span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={handleUndoClearList}
                    >
                      Deshacer
                    </button>
                  </div>
                )}
              </>
            )}

            {/* CTA principal siempre fija debajo de la lista */}
            <div className="list-cta-footer">
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", padding: "0.62rem 0.9rem" }}
                disabled={activeList.items.length === 0 || optimizing}
                onClick={onOptimizeActiveList}
              >
                {optimizing
                  ? "Comparando precios..."
                  : activeList.items.length > 0
                    ? `Comparar dónde comprar (${activeList.items.length})`
                    : "Comparar dónde comprar"}
              </button>
            </div>
          </>
        )}

        {backupFeedback && (
          <div
            className={backupFeedback.type === "ok" ? "success-box" : "error-box"}
          >
            {backupFeedback.message}
          </div>
        )}
      </section>

      {/* Presupuesto siempre fijo debajo */}
      <section className="card budget-card" aria-label="Presupuesto">
        <h2 className="section-title">Presupuesto</h2>

        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          <label className="checkbox-row">
            <input
              type="radio"
              name="budget-mode"
              checked={budget.mode === "minimizar_gasto"}
              onChange={() => handleBudgetModeChange("minimizar_gasto")}
            />
            <span>Más barato</span>
          </label>
          <label className="checkbox-row">
            <input
              type="radio"
              name="budget-mode"
              checked={budget.mode === "presupuesto_maximo"}
              onChange={() => handleBudgetModeChange("presupuesto_maximo")}
            />
            <span>Tope máximo</span>
          </label>
          <label className="checkbox-row">
            <input
              type="radio"
              name="budget-mode"
              checked={budget.mode === "presupuesto_objetivo"}
              onChange={() => handleBudgetModeChange("presupuesto_objetivo")}
            />
            <span>Gasto aproximado</span>
          </label>
        </div>

        {budget.mode !== "minimizar_gasto" && (
          <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.55rem" }}>
            <input
              type="number"
              min={1}
              step="500"
              className="input"
              placeholder="Ej. 50000"
              aria-label="Monto del presupuesto"
              value={budgetAmountInput}
              onChange={(e) => setBudgetAmountInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleApplyBudgetAmount}
            >
              Aplicar
            </button>
          </div>
        )}

        {budgetError && <div className="error-box">{budgetError}</div>}
      </section>
    </aside>
  );
}

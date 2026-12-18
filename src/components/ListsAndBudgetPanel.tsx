"use client";

import { useState, type ChangeEvent } from "react";

import type { BudgetConfig, BudgetMode, ShoppingList } from "@/modules/search-lists";
import {
  exportShoppingListsToJson,
  parseAndValidateImportedListsJson,
  validateBudgetConfig,
} from "@/modules/search-lists/client";

import { formatDateTimeAr } from "./formatters";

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
  readonly onImportLists: (imported: readonly ShoppingList[]) => void;
  readonly onChangeBudget: (next: BudgetConfig) => void;
  readonly onOptimizeActiveList: () => void;
  readonly optimizing?: boolean;
}

function downloadJsonFile(filename: string, content: string): void {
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
  onImportLists,
  onChangeBudget,
  onOptimizeActiveList,
  optimizing = false,
}: ListsAndBudgetPanelProps) {
  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0] ?? null;

  const [newListName, setNewListName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [manualQuery, setManualQuery] = useState("");
  const [manualQty, setManualQty] = useState("1");

  const [budgetAmountInput, setBudgetAmountInput] = useState(
    budget.amountArs !== null ? String(budget.amountArs) : ""
  );
  const [budgetError, setBudgetError] = useState<string | null>(null);

  const [importFeedback, setImportFeedback] = useState<{
    readonly type: "ok" | "error";
    readonly message: string;
  } | null>(null);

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
      setBudgetError(res.error);
    }
  };

  const handleApplyBudgetAmount = () => {
    setBudgetError(null);
    const res = validateBudgetConfig({
      mode: budget.mode,
      amountArs: budgetAmountInput,
    });
    if (!res.valid) {
      setBudgetError(res.error);
      return;
    }
    onChangeBudget(res.config);
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    setImportFeedback(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const text = await file.text();
    const parsed = parseAndValidateImportedListsJson(text);
    if (!parsed.ok) {
      setImportFeedback({
        type: "error",
        message: `Importación rechazada: ${parsed.errors.join(" ")}`,
      });
      return;
    }

    onImportLists(parsed.lists);
    setImportFeedback({
      type: "ok",
      message: `Se importaron ${parsed.lists.length} lista(s) correctamente sin alterar tus listas previas.`,
    });
  };

  return (
    <aside className="lists-column" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* Presupuesto configurable (independiente de las listas) */}
      <section className="card" aria-label="Presupuesto configurable">
        <h2 className="section-title">Presupuesto</h2>
        <p className="muted-note" style={{ marginTop: 0, marginBottom: "0.6rem" }}>
          Guardado localmente en IndexedDB, independiente de las listas.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          <label className="checkbox-row">
            <input
              type="radio"
              name="budget-mode"
              checked={budget.mode === "minimizar_gasto"}
              onChange={() => handleBudgetModeChange("minimizar_gasto")}
            />
            <span>
              <strong>Minimizar gasto</strong> (predeterminado)
            </span>
          </label>
          <label className="checkbox-row">
            <input
              type="radio"
              name="budget-mode"
              checked={budget.mode === "presupuesto_maximo"}
              onChange={() => handleBudgetModeChange("presupuesto_maximo")}
            />
            <span>Presupuesto máximo (ARS)</span>
          </label>
          <label className="checkbox-row">
            <input
              type="radio"
              name="budget-mode"
              checked={budget.mode === "presupuesto_objetivo"}
              onChange={() => handleBudgetModeChange("presupuesto_objetivo")}
            />
            <span>Presupuesto objetivo (ARS)</span>
          </label>
        </div>

        {budget.mode !== "minimizar_gasto" && (
          <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.5rem" }}>
            <input
              type="number"
              min={1}
              step="500"
              className="input"
              placeholder="Monto en ARS"
              value={budgetAmountInput}
              onChange={(e) => setBudgetAmountInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleApplyBudgetAmount}
            >
              Guardar
            </button>
          </div>
        )}

        {budgetError && <div className="error-box">{budgetError}</div>}
      </section>

      {/* Listas guardadas en IndexedDB */}
      <section className="card" aria-label="Listas de compras en IndexedDB">
        <h2 className="section-title">Mis listas (IndexedDB local)</h2>
        <p className="muted-note" style={{ marginTop: 0, marginBottom: "0.65rem" }}>
          Sin cuenta ni registro. Cambiar filtros de búsqueda nunca altera tus listas.
        </p>

        {/* Crear nueva lista */}
        <div style={{ display: "flex", gap: "0.35rem", marginBottom: "0.7rem" }}>
          <input
            className="input"
            placeholder="Nueva lista (ej. Compra mensual)"
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              onCreateList(newListName || `Lista ${lists.length + 1}`);
              setNewListName("");
            }}
          >
            Crear
          </button>
        </div>

        {/* Selector de lista activa */}
        {lists.length > 0 && activeList && (
          <>
            <div style={{ display: "flex", gap: "0.35rem", marginBottom: "0.5rem" }}>
              <select
                className="select"
                aria-label="Lista activa"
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
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setRenameValue(activeList.name);
                  setRenaming((prev) => !prev);
                }}
              >
                Renombrar
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => onDeleteList(activeList.id)}
              >
                Eliminar
              </button>
            </div>

            {renaming && (
              <div style={{ display: "flex", gap: "0.35rem", marginBottom: "0.6rem" }}>
                <input
                  className="input"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    onRenameList(activeList.id, renameValue);
                    setRenaming(false);
                  }}
                >
                  OK
                </button>
              </div>
            )}

            <div className="muted-note" style={{ fontSize: "0.72rem", marginBottom: "0.6rem" }}>
              ID estable: <code>{activeList.id.slice(0, 8)}…</code> · Actualizada:{" "}
              {formatDateTimeAr(activeList.updatedAt)}
            </div>

            {/* Agregar línea manual a la lista activa */}
            <div style={{ display: "flex", gap: "0.35rem", marginBottom: "0.7rem" }}>
              <input
                className="input"
                placeholder="Agregar producto a la lista..."
                value={manualQuery}
                onChange={(e) => setManualQuery(e.target.value)}
              />
              <input
                type="number"
                min={1}
                className="input"
                style={{ width: 64 }}
                value={manualQty}
                onChange={(e) => setManualQty(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (!manualQuery.trim()) return;
                  onAddManualItem(
                    activeList.id,
                    manualQuery,
                    Math.max(1, Number(manualQty) || 1)
                  );
                  setManualQuery("");
                  setManualQty("1");
                }}
              >
                +
              </button>
            </div>

            {/* Líneas de la lista activa */}
            {activeList.items.length === 0 ? (
              <p className="muted-note" style={{ margin: "0.4rem 0" }}>
                Esta lista está vacía. Agregá ítems desde los resultados o arriba.
              </p>
            ) : (
              <ul
                style={{
                  listStyle: "none",
                  padding: 0,
                  margin: "0 0 0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.4rem",
                }}
              >
                {activeList.items.map((item) => (
                  <li
                    key={item.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.4rem",
                      padding: "0.4rem 0.55rem",
                      borderRadius: 8,
                      background: "var(--surface-muted)",
                      fontSize: "0.82rem",
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>{item.query}</span>
                    <input
                      type="number"
                      min={1}
                      aria-label={`Cantidad para ${item.query}`}
                      className="input"
                      style={{ width: 56, padding: "0.2rem 0.35rem" }}
                      value={item.quantity}
                      onChange={(e) =>
                        onUpdateItemQty(
                          activeList.id,
                          item.id,
                          Math.max(1, Number(e.target.value) || 1)
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => onRemoveItem(activeList.id, item.id)}
                      title="Quitar línea"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {/* Botón Fase 4: Optimizar lista activa (1 establecimiento, cobertura >= 90% por líneas) */}
            <div style={{ marginBottom: "0.75rem" }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%" }}
                disabled={activeList.items.length === 0 || optimizing}
                onClick={onOptimizeActiveList}
              >
                {optimizing
                  ? "Optimizando lista..."
                  : `Optimizar lista activa (${activeList.items.length} línea${activeList.items.length === 1 ? "" : "s"})`}
              </button>
            </div>

            {/* Exportación / Importación JSON versionada */}
            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: "0.65rem",
                display: "flex",
                flexWrap: "wrap",
                gap: "0.4rem",
              }}
            >
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadJsonFile(
                    `lista-${activeList.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`,
                    exportShoppingListsToJson([activeList])
                  )
                }
              >
                Exportar lista (JSON)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadJsonFile(
                    "comparador-listas-todas.json",
                    exportShoppingListsToJson(lists)
                  )
                }
              >
                Exportar todas
              </button>
              <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                Importar JSON
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={handleFileImport}
                  style={{ display: "none" }}
                />
              </label>
            </div>
          </>
        )}

        {importFeedback && (
          <div
            className={
              importFeedback.type === "ok" ? "success-box" : "error-box"
            }
          >
            {importFeedback.message}
          </div>
        )}
      </section>
    </aside>
  );
}

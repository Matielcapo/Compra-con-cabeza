"use client";

import { useEffect, useState } from "react";

import type { BudgetConfig, BudgetMode } from "@/modules/search-lists";
import { validateBudgetConfig } from "@/modules/search-lists/client";

interface BudgetCardProps {
  readonly budget: BudgetConfig;
  readonly onChangeBudget: (next: BudgetConfig) => void;
}

export function BudgetCard({ budget, onChangeBudget }: BudgetCardProps) {
  const [budgetAmountInput, setBudgetAmountInput] = useState(
    budget.amountArs !== null ? String(budget.amountArs) : ""
  );
  const [budgetError, setBudgetError] = useState<string | null>(null);

  useEffect(() => {
    setBudgetAmountInput(
      budget.amountArs !== null ? String(budget.amountArs) : ""
    );
  }, [budget.amountArs]);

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

  return (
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
            onKeyDown={(e) => {
              if (e.key === "Enter") handleApplyBudgetAmount();
            }}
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
  );
}

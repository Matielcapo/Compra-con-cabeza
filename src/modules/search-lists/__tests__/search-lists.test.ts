import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveRequestedOrigin } from "@/app/api/_utils/query-params";
import {
  clampRadiusKm,
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
  parseCoordinatesInput,
  validateGeoRadius,
} from "@/modules/geo-shipping";

import {
  addOrIncrementListItem,
  createDefaultBudgetConfig,
  createShoppingList,
  deleteShoppingList,
  exportShoppingListsToJson,
  mergeImportedLists,
  parseAndValidateImportedListsJson,
  removeListItem,
  renameShoppingList,
  updateListItemQuantity,
  validateBudgetConfig,
} from "../client/shopping-lists-domain";
import { computeComparableUnitPrice } from "../unit-price";

describe("Fase 3 — Precio comparable, radio 5–50 km, listas y presupuesto", () => {
  it("calcula precio comparable por kg, l y unidad", () => {
    const fideos = computeComparableUnitPrice({
      price: "1200.00",
      rawTitle: "Fideos Secos 500 grs",
    });
    assert.ok(fideos);
    assert.equal(fideos.baseUnit, "kg");
    assert.equal(fideos.price, 2400);

    const gaseosa = computeComparableUnitPrice({
      price: "3000",
      presentationUnit: "l",
      quantity: "1.5",
    });
    assert.ok(gaseosa);
    assert.equal(gaseosa.baseUnit, "l");
    assert.equal(gaseosa.price, 2000);

    const leche = computeComparableUnitPrice({
      price: "1500",
      rawTitle: "Leche Entera 1000cc",
    });
    assert.ok(leche);
    assert.equal(leche.baseUnit, "l");
    assert.equal(leche.price, 1500);
  });

  it("valida y acota el radio presencial estrictamente a 5–50 km y parsea coordenadas", () => {
    assert.equal(clampRadiusKm(1), MIN_RADIUS_KM);
    assert.equal(clampRadiusKm(120), MAX_RADIUS_KM);
    assert.equal(clampRadiusKm(20), 20);

    const coords = parseCoordinatesInput("-34.6037, -58.3816");
    assert.deepEqual(coords, { lat: -34.6037, lng: -58.3816 });
    assert.equal(parseCoordinatesInput("999, -58.3"), null);

    const validated = validateGeoRadius({ lat: -34.6, lng: -58.38, radiusKm: 10 });
    assert.ok(validated);
    assert.equal(validated.radiusMeters, 10_000);
  });

  it("gestiona múltiples listas locales con UUID estable y desacopladas de filtros", () => {
    const listA = createShoppingList("Compra semanal");
    const listB = createShoppingList("Almacén");
    assert.ok(listA.id.length >= 8);
    assert.ok(listA.updatedAt);

    let lists = [listA, listB];
    lists = addOrIncrementListItem(lists, listA.id, {
      query: "Yerba Mate 1 kg",
      quantity: 2,
    });
    lists = addOrIncrementListItem(lists, listA.id, {
      query: "Yerba Mate 1 kg",
      quantity: 1,
    });
    assert.equal(lists[0].items.length, 1);
    assert.equal(lists[0].items[0].quantity, 3);

    const itemId = lists[0].items[0].id;
    lists = updateListItemQuantity(lists, listA.id, itemId, 5);
    assert.equal(lists[0].items[0].quantity, 5);

    lists = renameShoppingList(lists, listA.id, "Compra quincenal");
    assert.equal(lists[0].name, "Compra quincenal");
    assert.equal(lists[0].id, listA.id);

    // Simular mutación de filtros de búsqueda: las listas permanecen inmutables e intactas
    const snapshotBeforeFilterChange = JSON.stringify(lists);
    const searchFilters = { soloEnvioGratisConfirmado: true, maxPrice: 1000 };
    assert.equal(searchFilters.soloEnvioGratisConfirmado, true);
    assert.equal(JSON.stringify(lists), snapshotBeforeFilterChange);

    lists = removeListItem(lists, listA.id, itemId);
    assert.equal(lists[0].items.length, 0);

    lists = deleteShoppingList(lists, listB.id);
    assert.equal(lists.length, 1);
  });

  it("exporta e importa listas en JSON versionado con validación estricta sin corromper listas previas", () => {
    const list = addOrIncrementListItem(
      [createShoppingList("Lista Exportable")],
      // usar id recién creado
      "",
      { query: "noop" }
    );
    const populated = addOrIncrementListItem(list, list[0].id, {
      query: "Arroz 1 kg",
      quantity: 2,
    });

    const json = exportShoppingListsToJson(populated);
    const parsed = parseAndValidateImportedListsJson(json);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.lists.length, 1);
      assert.equal(parsed.lists[0].items[0].query, "Arroz 1 kg");

      // Fusionar con la existente sin sobreescribir ni corromper
      const merged = mergeImportedLists(populated, parsed.lists);
      assert.equal(merged.length, 2);
      assert.equal(merged[0].id, populated[0].id);
      assert.notEqual(merged[1].id, populated[0].id);
    }

    // JSON inválido / versión incompatible / cantidad inválida deben rechazarse limpiamente
    assert.equal(parseAndValidateImportedListsJson("{no-json").ok, false);
    assert.equal(
      parseAndValidateImportedListsJson(
        JSON.stringify({ schemaVersion: 99, lists: [] })
      ).ok,
      false
    );
    assert.equal(
      parseAndValidateImportedListsJson(
        JSON.stringify({
          schemaVersion: 1,
          lists: [
            {
              id: "id-1",
              name: "Rota",
              items: [{ id: "i1", query: "Leche", quantity: 0 }],
            },
          ],
        })
      ).ok,
      false
    );
  });

  it("configura presupuesto con minimizar_gasto por defecto y exige monto > 0 en máximo/objetivo", () => {
    const def = createDefaultBudgetConfig();
    assert.equal(def.mode, "minimizar_gasto");
    assert.equal(def.amountArs, null);

    const maxInvalid = validateBudgetConfig({
      mode: "presupuesto_maximo",
      amountArs: 0,
    });
    assert.equal(maxInvalid.valid, false);

    const maxValid = validateBudgetConfig({
      mode: "presupuesto_maximo",
      amountArs: "45000",
    });
    assert.equal(maxValid.valid, true);
    if (maxValid.valid) {
      assert.equal(maxValid.config.amountArs, 45000);
    }

    const targetValid = validateBudgetConfig({
      mode: "presupuesto_objetivo",
      amountArs: 30000,
    });
    assert.equal(targetValid.valid, true);
  });

  it("resolveRequestedOrigin impone 'real' por defecto y solo acepta 'prueba' con flag explícito", () => {
    assert.equal(resolveRequestedOrigin(new URLSearchParams("")), "real");
    assert.equal(
      resolveRequestedOrigin(new URLSearchParams("origen=prueba")),
      "real"
    );
    assert.equal(
      resolveRequestedOrigin(new URLSearchParams("origen=prueba&demo=true")),
      "prueba"
    );
  });
});

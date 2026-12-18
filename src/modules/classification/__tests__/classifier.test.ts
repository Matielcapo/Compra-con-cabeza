import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  classifyMerchant,
  resolveEffectiveEstablishmentType,
} from "../index";

describe("Clasificador inicial de comercios (Fase 2)", () => {
  it("clasifica comercios con evidencia clara (ej. mayorista / supermercado / kiosco)", () => {
    const mayorista = classifyMerchant({
      name: "Distribuidora Mayorista del Oeste",
      hasVolumePriceTiers: true,
      volumeTierListingsCount: 3,
      totalListingsCount: 4,
    });
    assert.equal(mayorista.classificationStatus, "clasificado");
    assert.equal(mayorista.establishmentType, "mayorista");
    assert.ok(Number(mayorista.classificationConfidence) >= 0.7);

    const supermercado = classifyMerchant({
      name: "Mercado Familiar",
      schemaOrgTypes: ["GroceryStore"],
    });
    assert.equal(supermercado.classificationStatus, "clasificado");
    assert.equal(supermercado.establishmentType, "supermercado");
  });

  it("asigna pendiente_clasificacion y establishmentType = null cuando no hay señales claras (no inventa categorías)", () => {
    const uncertain = classifyMerchant({
      name: "Comercial El Trebol SRL",
      schemaOrgTypes: ["Organization", "LocalBusiness"],
    });

    assert.equal(uncertain.classificationStatus, "pendiente_clasificacion");
    assert.equal(uncertain.establishmentType, null);
    assert.equal(uncertain.classificationConfidence, null);
  });

  it("asigna pendiente_clasificacion si hay conflicto fuerte entre señales contradictorias", () => {
    const conflicted = classifyMerchant({
      name: "Kiosco y Farmacia Centro",
    });

    assert.equal(conflicted.classificationStatus, "pendiente_clasificacion");
    assert.equal(conflicted.establishmentType, null);
  });

  it("resolveEffectiveEstablishmentType prioriza corrección manual sin perder el tipo original", () => {
    assert.equal(
      resolveEffectiveEstablishmentType({
        establishmentType: null,
        manualEstablishmentType: "almacen",
      }),
      "almacen"
    );
    assert.equal(
      resolveEffectiveEstablishmentType({
        establishmentType: "autoservicio",
        manualEstablishmentType: "minimercado",
      }),
      "minimercado"
    );
  });
});

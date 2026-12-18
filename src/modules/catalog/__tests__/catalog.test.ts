import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildNormalizedProductCandidate,
  cleanProductTitle,
  normalizeArgentineMeasure,
  normalizeShippingOption,
} from "../index";

describe("Normalización de catálogo y shipping_options (Fase 2)", () => {
  it("normaliza títulos y unidades argentinas comunes (g, kg, ml, l, u, pack, docena)", () => {
    assert.equal(cleanProductTitle("  -- Yerba   Mate\t1 kg -- "), "Yerba Mate 1 kg");

    const gaseosa = normalizeArgentineMeasure({ title: "Gaseosa Cola 1,5 lts" });
    assert.deepEqual(gaseosa, {
      quantity: "1.5",
      numericQuantity: 1.5,
      presentationUnit: "l",
    });

    const fideos = normalizeArgentineMeasure({ title: "Fideos Secos 500 grs" });
    assert.deepEqual(fideos, {
      quantity: "500",
      numericQuantity: 500,
      presentationUnit: "g",
    });

    const lecheCc = normalizeArgentineMeasure({ title: "Leche Entera 1000cc" });
    assert.deepEqual(lecheCc, {
      quantity: "1000",
      numericQuantity: 1000,
      presentationUnit: "ml",
    });

    const pack = normalizeArgentineMeasure({ title: "Agua Mineral Pack x6 500 ml" });
    assert.equal(pack?.presentationUnit, "ml");
    assert.equal(pack?.quantity, "500");
    assert.equal(pack?.packCount, 6);

    const docena = normalizeArgentineMeasure({ title: "Huevos Blancos Docena" });
    assert.equal(docena?.presentationUnit, "u");
    assert.equal(docena?.quantity, "12");

    const candidate = buildNormalizedProductCandidate({
      rawTitle: "Azúcar Común Tipo A 1 kg",
      brand: "  Marca Prueba ",
    });
    assert.equal(candidate.brand, "Marca Prueba");
    assert.equal(candidate.presentationUnit, "kg");
    assert.equal(candidate.quantity, "1");
  });

  it("valida shipping_options estrictamente sin inventar tarifas", () => {
    // tarifa_publicada válida
    const published = normalizeShippingOption({
      modality: "envio",
      costType: "tarifa_publicada",
      cost: "2450.5",
    });
    assert.equal(published.valid, true);
    if (published.valid) {
      assert.equal(published.option.cost, "2450.50");
      assert.equal(published.option.modality, "envio");
    }

    // tarifa_publicada sin costo -> rechazada
    const publishedMissing = normalizeShippingOption({
      modality: "envio",
      costType: "tarifa_publicada",
      cost: null,
    });
    assert.equal(publishedMissing.valid, false);

    // envio_gratis_confirmado válido (retiro_en_local)
    const pickup = normalizeShippingOption({
      modality: "retiro_en_local",
      costType: "envio_gratis_confirmado",
      cost: "0",
    });
    assert.equal(pickup.valid, true);

    // no_informado con cost = null -> válido
    const uninformedOk = normalizeShippingOption({
      modality: "envio",
      costType: "no_informado",
      cost: null,
    });
    assert.equal(uninformedOk.valid, true);
    if (uninformedOk.valid) {
      assert.equal(uninformedOk.option.cost, null);
    }

    // no_informado con monto -> rechazado
    const uninformedBad = normalizeShippingOption({
      modality: "envio",
      costType: "no_informado",
      cost: "1500",
    });
    assert.equal(uninformedBad.valid, false);

    // estimacion_fundamentada sin estimationMethod -> rechazado
    const estBad = normalizeShippingOption({
      modality: "envio",
      costType: "estimacion_fundamentada",
      cost: "2000",
      estimationMethod: null,
    });
    assert.equal(estBad.valid, false);

    // estimacion_fundamentada con método explícito -> válido
    const estOk = normalizeShippingOption({
      modality: "envio",
      costType: "estimacion_fundamentada",
      cost: "2000",
      estimationMethod: "tabla_zonas_amba_publicada_2026",
    });
    assert.equal(estOk.valid, true);
  });
});

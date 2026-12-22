import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveListingGtin } from "../runner";

describe("ingestion/runner — resolveListingGtin", () => {
  it("resuelve GTIN desde record.gtin, rawData.gtin y rawData.ean/ean13/vtexEan descartando placeholders", () => {
    assert.equal(resolveListingGtin("7790070411719", {}), "7790070411719");
    assert.equal(resolveListingGtin(null, { gtin: "7790070411719" }), "7790070411719");
    assert.equal(resolveListingGtin(null, { ean: "7790070411719" }), "7790070411719");
    assert.equal(resolveListingGtin(null, { ean13: "7790070411719" }), "7790070411719");
    assert.equal(resolveListingGtin(null, { vtexEan: "7790070411719" }), "7790070411719");
    assert.equal(resolveListingGtin(null, { ean: "0000000000000" }), null);
  });
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  canOverwriteClassification,
  classifyBatchWithAi,
  validateAiClassificationPayload,
} from "../ai-classifier";

test("validateAiClassificationPayload accepts valid closed-enum pairs and null, rejects invented sectors and cross-sector subcategories", () => {
  const expectedIds = ["p1", "p2", "p3", "p4", "p5"];
  const raw = JSON.stringify({
    items: [
      { id: "p1", sector: "perfumeria-y-aseo", subcategory: "higiene-intima" },
      { id: "p2", sector: null, subcategory: null },
      { id: "p3", sector: "almacen", subcategory: "harinas-y-premezclas" }, // sector eliminado -> inválido
      { id: "p4", sector: "harinas-y-reposteria", subcategory: "cuidado-bucal" }, // sub de otro sector -> inválido
      // p5 omitido -> missingIds
    ],
  });

  const res = validateAiClassificationPayload(raw, expectedIds);
  assert.deepEqual(res.valid, [
    { id: "p1", sector: "perfumeria-y-aseo", subcategory: "higiene-intima" },
    { id: "p2", sector: null, subcategory: null },
  ]);
  assert.deepEqual(res.invalidIds, ["p3", "p4"]);
  assert.deepEqual(res.missingIds, ["p5"]);
});

test("validateAiClassificationPayload handles malformed JSON safely without throwing", () => {
  const res = validateAiClassificationPayload("not valid json {{{", ["a", "b"]);
  assert.deepEqual(res.valid, []);
  assert.deepEqual(res.invalidIds, ["a", "b"]);
});

test("canOverwriteClassification enforces manual > ai > rule precedence", () => {
  assert.equal(canOverwriteClassification("manual", "ai"), false);
  assert.equal(canOverwriteClassification("manual", "rule"), false);
  assert.equal(canOverwriteClassification("manual", "manual"), true);
  assert.equal(canOverwriteClassification("ai", "rule"), false);
  assert.equal(canOverwriteClassification("ai", "ai"), true);
  assert.equal(canOverwriteClassification("rule", "ai"), true);
  assert.equal(canOverwriteClassification(null, "rule"), true);
});

test("classifyBatchWithAi retries on HTTP 429 and parses valid Groq response", async () => {
  let calls = 0;
  const mockFetch: typeof fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response("rate limited", {
        status: 429,
        headers: { "Retry-After": "0" },
      });
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: [
                  {
                    id: "prod-1",
                    sector: "harinas-y-reposteria",
                    subcategory: "harinas-y-premezclas",
                  },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 24 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const result = await classifyBatchWithAi(
    [
      {
        id: "prod-1",
        title: "Harina de Almendras 200 g",
        brand: "Dicomere",
        rawCategory: "Harinas",
      },
    ],
    {
      provider: "groq",
      apiKey: "test-key",
      baseBackoffMs: 10,
      maxRetries: 2,
      fetchFn: mockFetch,
    }
  );

  assert.equal(result.attempts, 2);
  assert.equal(result.promptTokens, 120);
  assert.equal(result.completionTokens, 24);
  assert.deepEqual(result.validation.valid, [
    {
      id: "prod-1",
      sector: "harinas-y-reposteria",
      subcategory: "harinas-y-premezclas",
    },
  ]);
});

test("classifyBatchWithAi aborts immediately with quotaExhausted on daily TPD/RPD or Retry-After > 60s", async () => {
  let calls = 0;
  const mockFetch: typeof fetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        error: {
          message: "Rate limit reached for tokens per day (TPD): Limit 200000",
        },
      }),
      { status: 429, headers: { "Retry-After": "1800" } }
    );
  };

  const result = await classifyBatchWithAi(
    [{ id: "prod-2", title: "Yerba Playadito 1 kg", brand: "Playadito", rawCategory: null }],
    {
      provider: "groq",
      apiKey: "test-key",
      baseBackoffMs: 10,
      maxRetries: 3,
      fetchFn: mockFetch,
    }
  );

  assert.equal(calls, 1);
  assert.equal(result.attempts, 1);
  assert.equal(result.quotaExhausted, true);
  assert.ok(result.rawError?.includes("daily_quota_exhausted"));
});

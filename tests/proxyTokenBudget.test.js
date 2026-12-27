import test from "node:test";
import assert from "node:assert/strict";
import {
  recordProxyTokenUsage,
  getProxyTokenUsage,
  isProxyTokenBudgetExceeded,
  clearProxyTokenUsage,
} from "../src/services/proxyPools/tokenBudget.js";

test("tokenBudget tracks usage per proxy key within window and checks threshold", () => {
  clearProxyTokenUsage();
  const now = 1_700_000_000_000;
  const key = "test-warp-lane-1";

  const initial = getProxyTokenUsage(key, { now });
  assert.equal(initial.total_tokens, 0);
  assert.equal(initial.request_count, 0);

  recordProxyTokenUsage({ proxyKey: key, inputTokens: 1200, outputTokens: 300, now });
  recordProxyTokenUsage({ proxyKey: key, inputTokens: 500, outputTokens: 100, now });

  const usage = getProxyTokenUsage(key, { now });
  assert.equal(usage.input_tokens, 1700);
  assert.equal(usage.output_tokens, 400);
  assert.equal(usage.total_tokens, 2100);
  assert.equal(usage.request_count, 2);

  assert.equal(isProxyTokenBudgetExceeded(key, { budgetTokens: 0, now }), false);
  assert.equal(isProxyTokenBudgetExceeded(key, { budgetTokens: 3000, now }), false);
  assert.equal(isProxyTokenBudgetExceeded(key, { budgetTokens: 2000, now }), true);

  clearProxyTokenUsage(key);
  assert.equal(getProxyTokenUsage(key, { now }).total_tokens, 0);
});

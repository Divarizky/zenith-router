import test from "node:test";
import assert from "node:assert/strict";
import {
  FAILURE_REASONS,
  checkModelCompatibility,
  decideFallback,
  isModelCompatible,
  selectFallbackCandidates,
} from "../src/services/safeFallback.js";

function model(overrides = {}) {
  return {
    id: "candidate-a",
    provider: "provider-a",
    approved: true,
    paid: false,
    contextWindow: 128000,
    capabilities: {
      toolCalling: true,
      streaming: true,
      reasoning: true,
      structuredOutput: true,
    },
    ...overrides,
  };
}

function primary(overrides = {}) {
  return model({
    id: "primary-model",
    provider: "primary-provider",
    ...overrides,
  });
}

test("compatibility accepts a candidate matching all primary capabilities", () => {
  const result = checkModelCompatibility(primary(), model());
  assert.equal(result.compatible, true);
  assert.deepEqual(result.reasons, []);
  assert.equal(isModelCompatible(primary(), model()), true);
});

test("compatibility rejects missing toolCalling, streaming, reasoning, and structuredOutput", () => {
  for (const capability of ["toolCalling", "streaming", "reasoning", "structuredOutput"]) {
    const candidate = model({
      capabilities: {
        toolCalling: true,
        streaming: true,
        reasoning: true,
        structuredOutput: true,
        [capability]: false,
      },
    });
    // Top-level false must not be shadowed by the nested capability.
    candidate[capability] = false;
    const result = checkModelCompatibility(primary(), candidate);
    assert.equal(result.compatible, false, capability);
    assert.deepEqual(result.reasons, [{ code: "capability_missing", capability }]);
  }
});

test("compatibility accepts top-level capability flags as well as nested capabilities", () => {
  const candidate = {
    id: "flat",
    provider: "p",
    approved: true,
    paid: false,
    contextWindow: 200000,
    toolCalling: true,
    streaming: true,
    reasoning: true,
    structuredOutput: true,
  };
  assert.equal(checkModelCompatibility(primary(), candidate).compatible, true);
});

test("compatibility rejects a smaller context window and reports both values", () => {
  const result = checkModelCompatibility(
    primary({ contextWindow: 200000 }),
    model({ contextWindow: 32000 })
  );
  assert.equal(result.compatible, false);
  assert.deepEqual(result.reasons, [
    { code: "context_window_insufficient", required: 200000, actual: 32000 },
  ]);

  const missing = checkModelCompatibility(
    primary({ contextWindow: 200000 }),
    model({ contextWindow: undefined })
  );
  assert.deepEqual(missing.reasons, [
    { code: "context_window_insufficient", required: 200000, actual: null },
  ]);
});

test("compatibility allows a larger context window and does not require unused capabilities", () => {
  const relaxedPrimary = primary({
    capabilities: {
      toolCalling: false,
      streaming: false,
      reasoning: false,
      structuredOutput: false,
    },
  });
  const candidate = model({
    contextWindow: 256000,
    capabilities: {
      toolCalling: false,
      streaming: false,
      reasoning: false,
      structuredOutput: false,
    },
  });
  assert.equal(checkModelCompatibility(relaxedPrimary, candidate).compatible, true);
});

test("policy rejects paid and unapproved candidates by default", () => {
  const paid = checkModelCompatibility(primary(), model({ paid: true }));
  assert.equal(paid.compatible, false);
  assert.deepEqual(paid.reasons, [{ code: "paid_candidate_not_allowed" }]);

  const unapproved = checkModelCompatibility(primary(), model({ approved: false }));
  assert.equal(unapproved.compatible, false);
  assert.deepEqual(unapproved.reasons, [{ code: "unapproved_candidate" }]);

  const missingApproval = model();
  delete missingApproval.approved;
  assert.deepEqual(checkModelCompatibility(primary(), missingApproval).reasons, [
    { code: "unapproved_candidate" },
  ]);

  const both = checkModelCompatibility(primary(), model({ paid: true, approved: false }));
  assert.deepEqual(both.reasons, [
    { code: "paid_candidate_not_allowed" },
    { code: "unapproved_candidate" },
  ]);
});

test("policy explicitly permits paid and/or unapproved candidates", () => {
  assert.equal(
    checkModelCompatibility(primary(), model({ paid: true }), { allowPaidFallback: true }).compatible,
    true
  );
  assert.equal(
    checkModelCompatibility(primary(), model({ approved: false }), {
      allowUnapprovedFallback: true,
    }).compatible,
    true
  );
  const both = model({ paid: true, approved: false });
  assert.equal(checkModelCompatibility(primary(), both, { allowPaidFallback: true }).compatible, false);
  assert.equal(
    checkModelCompatibility(primary(), both, {
      allowPaidFallback: true,
      allowUnapprovedFallback: true,
    }).compatible,
    true
  );
});

test("invalid descriptor inputs are rejected with explicit reasons", () => {
  assert.deepEqual(checkModelCompatibility(null, model()).reasons, [
    { code: "missing_primary_descriptor" },
  ]);
  assert.deepEqual(checkModelCompatibility(primary(), null).reasons, [
    { code: "missing_candidate_descriptor" },
  ]);
});

test("decideFallback falls back for transport, provider, and quota failures", () => {
  for (const reason of [
    FAILURE_REASONS.TRANSPORT_UNAVAILABLE,
    FAILURE_REASONS.PROVIDER_UNAVAILABLE,
    FAILURE_REASONS.QUOTA_EXHAUSTED,
  ]) {
    const decision = decideFallback({ reason });
    assert.equal(decision.shouldFallback, true, reason);
    assert.equal(decision.action, "fallback", reason);
    assert.equal(decision.reason, reason);
  }
});

test("decideFallback maps timeout and connection codes to transport fallback", () => {
  assert.equal(decideFallback({ code: "ECONNRESET" }).shouldFallback, true);
  assert.equal(decideFallback({ code: "ECONNRESET" }).reason, FAILURE_REASONS.TRANSPORT_UNAVAILABLE);
  assert.equal(decideFallback({ code: "ETIMEDOUT" }).shouldFallback, true);
  assert.equal(decideFallback({ statusCode: 503 }).shouldFallback, true);
  assert.equal(decideFallback({ statusCode: 503 }).reason, FAILURE_REASONS.PROVIDER_UNAVAILABLE);
  assert.equal(decideFallback({ status: 502 }).shouldFallback, true);
});

test("decideFallback waits for a future Retry-After before rate-limit fallback", () => {
  const nowMs = Date.parse("2026-12-20T00:00:00.000Z");
  const decision = decideFallback({
    reason: FAILURE_REASONS.RATE_LIMITED,
    retryAfter: "30",
    nowMs,
  });
  assert.equal(decision.shouldFallback, false);
  assert.equal(decision.action, "wait");
  assert.equal(decision.reason, FAILURE_REASONS.RATE_LIMITED);
  assert.equal(decision.retryAfterMs, 30000);
  assert.equal(decision.retryAtMs, nowMs + 30000);

  const httpDate = decideFallback({
    reason: FAILURE_REASONS.RATE_LIMITED,
    retryAfter: "Sun, 20 Dec 2026 00:01:00 GMT",
    nowMs,
  });
  assert.equal(httpDate.action, "wait");
  assert.equal(httpDate.retryAfterMs, 60000);

  const explicitMs = decideFallback({
    reason: FAILURE_REASONS.RATE_LIMITED,
    retryAfterMs: 1500,
    nowMs,
  });
  assert.equal(explicitMs.action, "wait");
  assert.equal(explicitMs.retryAfterMs, 1500);
});

test("decideFallback falls back for rate limits after Retry-After elapsed or absent", () => {
  const nowMs = Date.parse("2026-12-20T00:00:00.000Z");
  const elapsedDate = decideFallback({
    reason: FAILURE_REASONS.RATE_LIMITED,
    retryAfter: "Sat, 19 Dec 2026 23:59:00 GMT",
    nowMs,
  });
  assert.equal(elapsedDate.shouldFallback, true);
  assert.equal(elapsedDate.action, "fallback");
  assert.equal(elapsedDate.retryAfterMs, null);

  const elapsedAt = decideFallback({
    reason: FAILURE_REASONS.RATE_LIMITED,
    retryAtMs: nowMs - 1000,
    nowMs,
  });
  assert.equal(elapsedAt.shouldFallback, true);

  const none = decideFallback({ statusCode: 429, nowMs });
  assert.equal(none.shouldFallback, true);
  assert.equal(none.action, "fallback");
  assert.equal(none.reason, FAILURE_REASONS.RATE_LIMITED);
});

test("decideFallback never falls back for auth failures or client aborts", () => {
  for (const input of [
    { reason: FAILURE_REASONS.AUTH_FAILURE },
    { statusCode: 401 },
    { statusCode: 403 },
    { reason: FAILURE_REASONS.CLIENT_ABORT },
    { code: "ABORT_ERR" },
    { name: "AbortError" },
    { clientAbort: true },
  ]) {
    const decision = decideFallback(input);
    assert.equal(decision.shouldFallback, false, JSON.stringify(input));
    assert.equal(decision.action, "stop", JSON.stringify(input));
    assert.ok(
      decision.reason === FAILURE_REASONS.AUTH_FAILURE ||
        decision.reason === FAILURE_REASONS.CLIENT_ABORT
    );
  }
});

test("decideFallback never falls back after first chunk or tool call was emitted", () => {
  for (const emitted of [
    { outputStarted: true },
    { firstChunkEmitted: true },
    { toolCallEmitted: true },
    { chunksEmitted: 1 },
    { bytesEmitted: 12 },
  ]) {
    const decision = decideFallback({
      reason: FAILURE_REASONS.TRANSPORT_UNAVAILABLE,
      ...emitted,
    });
    assert.equal(decision.shouldFallback, false, JSON.stringify(emitted));
    assert.equal(decision.action, "stop", JSON.stringify(emitted));
    assert.equal(decision.reason, FAILURE_REASONS.STREAM_INTERRUPTED_AFTER_OUTPUT);
    assert.equal(decision.outputStarted, true);
  }

  const rateLimitedAfterChunk = decideFallback({
    reason: FAILURE_REASONS.RATE_LIMITED,
    firstChunkEmitted: true,
    retryAfterMs: 5000,
  });
  assert.equal(rateLimitedAfterChunk.shouldFallback, false);
  assert.equal(rateLimitedAfterChunk.action, "stop");
});

test("decideFallback fails closed on unknown and invalid request failures", () => {
  assert.equal(decideFallback({ reason: "something_unexpected" }).shouldFallback, false);
  assert.equal(decideFallback({}).shouldFallback, false);
  assert.equal(decideFallback({}).reason, FAILURE_REASONS.UNKNOWN);
  assert.equal(decideFallback({ statusCode: 400 }).shouldFallback, false);
  assert.equal(decideFallback({ statusCode: 400 }).reason, FAILURE_REASONS.INVALID_REQUEST);
});

test("selectFallbackCandidates preserves order and returns detailed rejections", () => {
  const candidates = [
    model({ id: "good-1", provider: "p1" }),
    model({ id: "too-small", provider: "p2", contextWindow: 4096 }),
    model({
      id: "no-tools",
      provider: "p3",
      capabilities: {
        toolCalling: false,
        streaming: true,
        reasoning: true,
        structuredOutput: true,
      },
    }),
    model({ id: "paid", provider: "p4", paid: true }),
    model({ id: "unapproved", provider: "p5", approved: false }),
    model({ id: "good-2", provider: "p6" }),
  ];

  const result = selectFallbackCandidates({ primary: primary(), candidates });

  assert.deepEqual(
    result.eligible.map((candidate) => candidate.id),
    ["good-1", "good-2"]
  );
  assert.deepEqual(
    result.rejected.map((item) => [item.id, item.reasons]),
    [
      ["too-small", [{ code: "context_window_insufficient", required: 128000, actual: 4096 }]],
      ["no-tools", [{ code: "capability_missing", capability: "toolCalling" }]],
      ["paid", [{ code: "paid_candidate_not_allowed" }]],
      ["unapproved", [{ code: "unapproved_candidate" }]],
    ]
  );
});

test("selectFallbackCandidates is deterministic and rejects duplicate ids after first", () => {
  const candidates = [
    model({ id: "dup", provider: "first" }),
    model({ id: "dup", provider: "second" }),
    model({ id: "unique", provider: "third" }),
  ];
  const firstRun = selectFallbackCandidates({ primary: primary(), candidates });
  const secondRun = selectFallbackCandidates({
    primary: primary(),
    candidates: [...candidates],
  });
  assert.deepEqual(firstRun, secondRun);
  assert.deepEqual(firstRun.eligible.map((c) => `${c.id}:${c.provider}`), ["dup:first", "unique:third"]);
  assert.deepEqual(firstRun.rejected, [
    { id: "dup", provider: "second", reasons: [{ code: "duplicate_candidate" }] },
  ]);
});

test("selectFallbackCandidates honors explicit policy permissions and handles malformed input", () => {
  const candidates = [
    model({ id: "paid", paid: true }),
    model({ id: "unapproved", approved: false }),
  ];
  const allowed = selectFallbackCandidates({
    primary: primary(),
    candidates,
    policy: { allowPaidFallback: true, allowUnapprovedFallback: true },
  });
  assert.deepEqual(allowed.eligible.map((c) => c.id), ["paid", "unapproved"]);
  assert.deepEqual(allowed.rejected, []);

  const malformed = selectFallbackCandidates({
    primary: primary(),
    candidates: [null, "bad", model({ id: "ok" })],
  });
  assert.deepEqual(malformed.eligible.map((c) => c.id), ["ok"]);
  assert.equal(malformed.rejected.length, 2);
  assert.deepEqual(malformed.rejected[0].reasons, [{ code: "missing_candidate_descriptor" }]);

  const invalidList = selectFallbackCandidates({ primary: primary(), candidates: "nope" });
  assert.deepEqual(invalidList.eligible, []);
  assert.deepEqual(invalidList.rejected[0].reasons, [{ code: "invalid_candidates_list" }]);
});

test("decision payloads never expose credentials or secrets", () => {
  const secret = "sk-super-secret-token-123";
  const candidates = [
    model({
      id: "secret-ok",
      apiKey: secret,
      token: secret,
      credentials: { api_key: secret, access_token: secret },
      headers: { Authorization: `Bearer ${secret}` },
    }),
    model({
      id: "secret-rejected",
      paid: true,
      apiKey: secret,
      credentials: { api_key: secret },
    }),
  ];
  const selected = selectFallbackCandidates({ primary: primary(), candidates });
  assert.ok(!JSON.stringify(selected).includes(secret));
  assert.ok(!JSON.stringify(selected).includes("apiKey"));
  assert.ok(!JSON.stringify(selected).includes("credentials"));

  const decision = decideFallback({
    reason: FAILURE_REASONS.TRANSPORT_UNAVAILABLE,
    apiKey: secret,
    credentials: { api_key: secret },
    error: { message: `failed with ${secret}`, headers: { authorization: secret } },
  });
  assert.ok(!JSON.stringify(decision).includes(secret));
  assert.ok(!JSON.stringify(decision).includes("credentials"));
});

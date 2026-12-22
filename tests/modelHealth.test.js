import test from "node:test";
import assert from "node:assert/strict";
import {
  QUOTA_LATENCY_SENTINEL,
  HEALTH_CONDITIONS,
  isParkedLatency,
  classifyTestResult,
  classifyTestCondition,
  testModelHealth,
} from "../src/services/modelHealth.js";
import {
  INTERNAL_PROBE_HEADER,
  INTERNAL_PROBE_TOKEN,
} from "../src/security.js";

test("QUOTA_LATENCY_SENTINEL bernilai 999998", () => {
  assert.equal(QUOTA_LATENCY_SENTINEL, 999998);
});

test("isParkedLatency - mendeteksi latensi sentinel quota parkir", () => {
  assert.equal(isParkedLatency(999998), true);
  assert.equal(isParkedLatency(999999), true);
  assert.equal(isParkedLatency(1000000), true);
  assert.equal(isParkedLatency(500), false);
  assert.equal(isParkedLatency(0), false);
  assert.equal(isParkedLatency(-1), false);
  assert.equal(isParkedLatency(null), false);
  assert.equal(isParkedLatency(undefined), false);
  assert.equal(isParkedLatency("999998"), false);
});

test("classifyTestResult - sukses HTTP 200 menghasilkan status 'active'", () => {
  const result = classifyTestResult({
    status: 200,
    ok: true,
    latencyMs: 120,
  });
  assert.equal(result, "active");
});

test("classifyTestResult - latensi sentinel menghasilkan status 'quota'", () => {
  const result = classifyTestResult({
    status: 200,
    ok: true,
    latencyMs: QUOTA_LATENCY_SENTINEL,
  });
  assert.equal(result, "quota");
});

test("classifyTestResult - HTTP 429 menghasilkan status 'quota'", () => {
  const result = classifyTestResult({
    status: 429,
    ok: false,
    error: "Too Many Requests",
    latencyMs: 45,
  });
  assert.equal(result, "quota");
});

test("classifyTestResult - pesan error kuota/rate limit menghasilkan status 'quota'", () => {
  const cases = [
    "Rate limit exceeded. Please try again later.",
    "resource_exhausted: quota limit reached",
    "insufficient_quota: you exceeded your current quota",
    "credits exhausted for current billing cycle",
    "tokens limit reached",
    "model is overloaded",
  ];

  for (const errMsg of cases) {
    const result = classifyTestResult({
      status: 400,
      ok: false,
      error: errMsg,
      latencyMs: 80,
    });
    assert.equal(result, "quota", `Gagal pada pesan: ${errMsg}`);
  }
});

test("classifyTestResult - HTTP 404 menghasilkan status 'dead'", () => {
  const result = classifyTestResult({
    status: 404,
    ok: false,
    error: "Model not found",
    latencyMs: 50,
  });
  assert.equal(result, "dead");
});

test("classifyTestResult - HTTP 401 menghasilkan status 'dead'", () => {
  const result = classifyTestResult({
    status: 401,
    ok: false,
    error: "Unauthorized",
    latencyMs: 30,
  });
  assert.equal(result, "dead");
});

test("classifyTestResult - pesan error model deprecated atau invalid token menghasilkan status 'dead'", () => {
  const cases = [
    "Model 'gpt-3.5-turbo-0301' is deprecated and decommissioned",
    "model_not_found: The model does not exist",
    "invalid_api_key: Incorrect API key provided",
    "account suspended due to terms violation",
  ];

  for (const errMsg of cases) {
    const result = classifyTestResult({
      status: 400,
      ok: false,
      error: errMsg,
      latencyMs: 60,
    });
    assert.equal(result, "dead", `Gagal pada pesan: ${errMsg}`);
  }
});

test("classifyTestResult - error server umum dan jaringan menghasilkan status 'dead'", () => {
  const result = classifyTestResult({
    status: 500,
    ok: false,
    error: "Internal Server Error",
    latencyMs: 15,
  });
  assert.equal(result, "dead");
});

test("testModelHealth - memvalidasi argumen model ID", async () => {
  const res = await testModelHealth("");
  assert.equal(res.status, "dead");
  assert.equal(res.ok, false);
  assert.match(res.error, /wajib diisi/i);
});

test("testModelHealth - mengeksekusi micro-test sukses dan mencatat latensi asli", async () => {
  let capturedUrl = null;
  let capturedBody = null;
  let capturedHeaders = null;

  const mockFetch = async (url, options) => {
    capturedUrl = url;
    capturedBody = JSON.parse(options.body);
    capturedHeaders = options.headers;

    return new Response(
      JSON.stringify({
        id: "chatcmpl-test",
        choices: [{ message: { role: "assistant", content: "pong" } }],
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  };

  const res = await testModelHealth("openai/gpt-4o", {
    fetch: mockFetch,
    baseUrl: "http://127.0.0.1:20120",
    apiKey: "test-sk-12345",
  });

  assert.equal(capturedUrl, "http://127.0.0.1:20120/v1/chat/completions");
  assert.equal(capturedBody.model, "openai/gpt-4o");
  assert.deepEqual(capturedBody.messages, [{ role: "user", content: "ping" }]);
  assert.equal(capturedBody.max_tokens, 1);
  assert.equal(capturedHeaders["Authorization"], "Bearer test-sk-12345");

  assert.equal(res.status, "active");
  assert.equal(res.ok, true);
  assert.equal(res.httpStatus, 200);
  assert.equal(typeof res.latencyMs, "number");
  assert.ok(res.latencyMs > 0 && res.latencyMs < QUOTA_LATENCY_SENTINEL);
});

test("testModelHealth - mendeteksi rate limit 429 dan memarkir dengan latensi sentinel", async () => {
  const mockFetch = async () => {
    return new Response(
      JSON.stringify({
        error: { message: "Rate limit reached for gpt-4o" },
      }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }
    );
  };

  const res = await testModelHealth("openai/gpt-4o", {
    fetch: mockFetch,
  });

  assert.equal(res.status, "quota");
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 429);
  assert.equal(res.latencyMs, QUOTA_LATENCY_SENTINEL);
  assert.match(res.error, /rate limit/i);
});

test("testModelHealth - mendeteksi 404 model dead/not found", async () => {
  const mockFetch = async () => {
    return new Response(
      JSON.stringify({
        error: { message: "Model openai/gpt-legacy not found" },
      }),
      {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }
    );
  };

  const res = await testModelHealth("openai/gpt-legacy", {
    fetch: mockFetch,
  });

  assert.equal(res.status, "dead");
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 404);
  assert.match(res.error, /not found/i);
});

test("testModelHealth - mendeteksi 401 token invalid sebagai dead", async () => {
  const mockFetch = async () => {
    return new Response(
      JSON.stringify({
        error: { message: "Invalid API key" },
      }),
      {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }
    );
  };

  const res = await testModelHealth("openai/gpt-4o", {
    fetch: mockFetch,
  });

  assert.equal(res.status, "dead");
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 401);
});

test("testModelHealth - menangani network error dan timeout", async () => {
  const mockFetch = async () => {
    const err = new Error("Connection refused");
    err.code = "ECONNREFUSED";
    throw err;
  };

  const res = await testModelHealth("openai/gpt-4o", {
    fetch: mockFetch,
  });

  assert.equal(res.status, "dead");
  assert.equal(res.ok, false);
  assert.match(res.error, /connection refused/i);
});

test("testModelHealth - menyertakan API key aktif saat auth gateway aktif dan Authorization kosong", async () => {
  const { initDb } = await import("../src/db/index.js");
  const { setSetting } = await import("../src/services/settings.js");
  const { createApiKey } = await import("../src/services/apiKeys.js");
  initDb(":memory:");
  setSetting("require_api_key", "true");
  const created = createApiKey("probe-key");

  let capturedAuth = null;
  const mockFetch = async (_url, init) => {
    capturedAuth = init.headers?.["Authorization"] || init.headers?.["authorization"];
    return new Response(JSON.stringify({ choices: [] }), { status: 200 });
  };

  const res = await testModelHealth("openai/gpt-4o", {
    fetch: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.ok(capturedAuth, "Header Authorization harus terpasang");
  assert.ok(capturedAuth.startsWith("Bearer "), "Harus berupa Bearer token");
  assert.ok(capturedAuth.includes(created.key_prefix), "Bearer token harus memuat prefix key");
});

test("testModelHealth - mengirim header x-zenith-no-failover dan INTERNAL_PROBE_TOKEN", async () => {
  let capturedHeaders = null;
  const mockFetch = async (_url, options) => {
    capturedHeaders = options.headers;
    return new Response(JSON.stringify({ choices: [] }), { status: 200 });
  };

  await testModelHealth("openai/gpt-4o", { fetch: mockFetch });
  assert.equal(capturedHeaders["x-zenith-no-failover"], "1");
  assert.equal(capturedHeaders[INTERNAL_PROBE_HEADER], INTERNAL_PROBE_TOKEN);
});

test("testModelHealth - mengembalikan transportError: true saat ECONNREFUSED dan false saat timeout", async () => {
  const connErrFetch = async () => {
    const err = new Error("Connection refused");
    err.code = "ECONNREFUSED";
    throw err;
  };
  const connRes = await testModelHealth("openai/gpt-4o", { fetch: connErrFetch });
  assert.equal(connRes.transportError, true);
  assert.equal(connRes.ok, false);

  const timeoutFetch = async () => {
    const err = new Error("The operation was aborted due to timeout");
    err.name = "TimeoutError";
    throw err;
  };
  const timeoutRes = await testModelHealth("openai/gpt-4o", { fetch: timeoutFetch });
  assert.equal(timeoutRes.transportError, false);
  assert.equal(timeoutRes.httpStatus, 408);
  assert.equal(timeoutRes.ok, false);
});

test("gatewayAuth / v1 - loopback dengan INTERNAL_PROBE_TOKEN lolos auth meski require_api_key aktif", async () => {
  const { app } = await import("../src/index.js");
  const { initDb } = await import("../src/db/index.js");
  const { setSetting } = await import("../src/services/settings.js");
  initDb(":memory:");
  setSetting("require_api_key", "true");

  const body = JSON.stringify({
    model: "dummy/model",
    messages: [{ role: "user", content: "ping" }],
  });

  // 1. Tanpa API key dan tanpa probe token -> harus 401
  const resNoAuth = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.equal(resNoAuth.status, 401, "Permintaan tanpa token/key harus ditolak 401");

  // 2. Dengan probe token sah dari loopback (remote undefined) tanpa API key -> lolos gatewayAuth (bukan 401)
  const resProbe = await app.request("/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [INTERNAL_PROBE_HEADER]: INTERNAL_PROBE_TOKEN,
    },
    body,
  });
  assert.notEqual(resProbe.status, 401, "Internal probe dari loopback harus lolos auth gateway");

  // 3. Dengan probe token sah tetapi dari NON-loopback (remote IP eksternal) -> harus tetap 401
  const resRemoteProbe = await app.request(
    "/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [INTERNAL_PROBE_HEADER]: INTERNAL_PROBE_TOKEN,
      },
      body,
    },
    { incoming: { socket: { remoteAddress: "192.168.1.100" } } }
  );
  assert.equal(resRemoteProbe.status, 401, "Internal probe dari non-loopback harus ditolak 401");
});

test("classifyTestCondition - membedakan model unavailable, quota, policy, stream, dan transport", () => {
  assert.equal(classifyTestCondition({ status: 410, error: "Model retired" }), HEALTH_CONDITIONS.MODEL_UNAVAILABLE);
  assert.equal(classifyTestResult({ status: 410, error: "Model retired" }), "dead");

  assert.equal(classifyTestCondition({ status: 429, error: "FreeUsageLimitError" }), HEALTH_CONDITIONS.QUOTA_EXHAUSTED);
  assert.equal(classifyTestResult({ status: 429, error: "FreeUsageLimitError" }), "quota");

  assert.equal(classifyTestCondition({ status: 403, error: "Forbidden by policy" }), HEALTH_CONDITIONS.POLICY_REFUSED);
  assert.equal(classifyTestResult({ status: 403, error: "Forbidden by policy" }), "dead");

  assert.equal(classifyTestCondition({ error: "premature close: stream interrupted" }), HEALTH_CONDITIONS.STREAM_FAILURE);
  assert.equal(classifyTestCondition({ transportError: true, error: "ECONNRESET" }), HEALTH_CONDITIONS.TRANSPORT_ERROR);
  assert.equal(classifyTestCondition({ status: 404, error: "model_not_found" }), HEALTH_CONDITIONS.MODEL_UNAVAILABLE);
});

test("testModelHealth - mengekstrak Retry-After dan menandai kondisi stream/policy", async () => {
  const quotaRes = await testModelHealth("opencode/model-x", {
    fetch: async () => new Response(
      JSON.stringify({ error: { message: "FreeUsageLimitError: free usage limit reached" } }),
      { status: 429, headers: { "content-type": "application/json", "retry-after": "30" } },
    ),
  });
  assert.equal(quotaRes.status, "quota");
  assert.equal(quotaRes.condition, HEALTH_CONDITIONS.QUOTA_EXHAUSTED);
  assert.equal(quotaRes.retryAfterMs, 30000);
  assert.equal(quotaRes.latencyMs, QUOTA_LATENCY_SENTINEL);

  const policyRes = await testModelHealth("openai/gpt-4o", {
    fetch: async () => new Response(
      JSON.stringify({ error: { message: "Access denied by upstream policy" } }),
      { status: 403, headers: { "content-type": "application/json" } },
    ),
  });
  assert.equal(policyRes.status, "dead");
  assert.equal(policyRes.condition, HEALTH_CONDITIONS.POLICY_REFUSED);
  assert.equal(policyRes.retryAfterMs, null);
});

test("testModelHealth - catalog deprecated ditandai model_unavailable tanpa probe jaringan", async () => {
  let called = false;
  const res = await testModelHealth("opencode/retired", {
    catalogDeprecated: true,
    fetch: async () => { called = true; return new Response("{}", { status: 200 }); },
  });
  assert.equal(called, false);
  assert.equal(res.status, "dead");
  assert.equal(res.condition, HEALTH_CONDITIONS.MODEL_UNAVAILABLE);
  assert.equal(res.catalogDeprecated, true);
  assert.equal(res.ok, false);
});

test("testModelHealth - forceProbe dengan respons 200 mengklasifikasikan active meski catalog deprecated", async () => {
  let called = false;
  const res = await testModelHealth("opencode/retired", {
    catalogDeprecated: true,
    forceProbe: true,
    fetch: async () => {
      called = true;
      return new Response(JSON.stringify({ choices: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(called, true);
  assert.equal(res.status, "active");
  assert.equal(res.ok, true);
  assert.equal(res.httpStatus, 200);
  assert.equal(res.condition, HEALTH_CONDITIONS.ACTIVE);
  assert.equal(res.catalogDeprecated, true);
});

test("testModelHealth - forceProbe dengan respons gagal mengklasifikasikan error aktual meski catalog deprecated", async () => {
  let called = false;
  const res = await testModelHealth("opencode/retired", {
    catalogDeprecated: true,
    forceProbe: true,
    fetch: async () => {
      called = true;
      return new Response(
        JSON.stringify({ error: { message: "Upstream service unavailable" } }),
        { status: 503, headers: { "content-type": "application/json" } },
      );
    },
  });
  assert.equal(called, true);
  assert.equal(res.status, "dead");
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 503);
  assert.equal(res.condition, HEALTH_CONDITIONS.UPSTREAM_ERROR);
  assert.equal(res.catalogDeprecated, true);
});

test("classifyTestCondition - catalogDeprecated hanya menang jika forceProbe tidak true", () => {
  assert.equal(
    classifyTestCondition({ catalogDeprecated: true, status: 200, ok: true }),
    HEALTH_CONDITIONS.MODEL_UNAVAILABLE,
  );
  assert.equal(
    classifyTestCondition({ catalogDeprecated: true, forceProbe: true, status: 200, ok: true }),
    HEALTH_CONDITIONS.ACTIVE,
  );
});

import test from "node:test";
import assert from "node:assert";
import { app } from "../src/index.js";
import { initDb, addConnection, addProxyPool, getConnections, getModelLockUntil } from "../src/db/index.js";
import { executeWithFallback, createDispatchBudget } from "../src/services/fallback.js";
import { getProvider } from "../src/providers/index.js";
import { BaseExecutor, setCustomExecutor } from "../src/executors/base.js";
import { setSetting } from "../src/services/settings.js";
import {
  resetProxyRotation,
  setProxyRotationStrategy,
} from "../src/services/proxyPools.js";
import { resetTrafficGuardState } from "../src/services/trafficGuard.js";

const MAX_DISPATCHES = 3;

function attempt(executor) {
  return executeWithFallback({
    provider: getProvider("glm"),
    targetFormat: "openai",
    upstreamPayload: { model: "glm-4-flash", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    executor,
    signal: null,
    resolveUrl: () => "http://upstream.test/v1/chat/completions",
    stream: false,
    targetModel: "glm-4-flash",
    requestId: "budget-1",
  });
}

function resetError() {
  const err = new TypeError("fetch failed");
  err.cause = { code: "ECONNRESET" };
  return err;
}

test("dispatch budget - a request never exceeds the shared dispatch cap across accounts and transport retries", async () => {
  initDb(":memory:");
  addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  addConnection({ provider: "glm", name: "B", credentials: { api_key: "k2" } });
  addConnection({ provider: "glm", name: "C", credentials: { api_key: "k3" } });
  let dispatches = 0;
  const executor = new BaseExecutor({
    fetchFn: async () => {
      dispatches++;
      throw resetError();
    },
  });
  const out = await attempt(executor);
  assert.ok(dispatches <= MAX_DISPATCHES, `dispatch ${dispatches} melewati batas ${MAX_DISPATCHES}`);
  assert.strictEqual(out.ok, false);
});

test("transport health - repeated resets never park the account or lock the model", async () => {
  initDb(":memory:");
  const conn = addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  const executor = new BaseExecutor({
    fetchFn: async () => {
      throw resetError();
    },
  });
  const out = await attempt(executor);
  assert.strictEqual(out.ok, false);
  assert.ok(!(getConnections("glm")[0].cooldown_until > Date.now()), "akun tidak diparkir oleh error transport");
  assert.ok(!(getModelLockUntil(conn.id, "glm-4-flash") > Date.now()), "model tidak dikunci oleh error transport");
});

test("stream sent once - a delivered stream is never dispatched a second time", async () => {
  initDb(":memory:");
  addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  addConnection({ provider: "glm", name: "B", credentials: { api_key: "k2" } });
  let dispatches = 0;
  const executor = new BaseExecutor({
    fetchFn: async () => {
      dispatches++;
      const body = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n';
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });
  const out = await attempt(executor);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(dispatches, 1, "stream yang sudah dikirim tidak dikirim ulang");
});

test("transport retry - honors the shared dispatch deadline and stops before a retry past it", async () => {
  initDb(":memory:");
  addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  let dispatches = 0;
  const budget = createDispatchBudget(5, Date.now() + 25);
  const executor = new BaseExecutor({
    fetchFn: async () => {
      dispatches++;
      await new Promise((resolve) => setTimeout(resolve, 80));
      throw resetError();
    },
  });
  const startedAt = Date.now();
  const res = await executor.execute({
    url: "http://upstream.test/v1/chat/completions",
    method: "POST",
    body: "{}",
    headers: {},
    dispatchBudget: budget,
    timeoutMs: 25,
  });
  assert.strictEqual(res.status, 504);
  assert.strictEqual(dispatches, 1);
  assert.ok(Date.now() - startedAt < 500, "elapsed time must stay bounded by the shared deadline");
});

test("base transport - an already expired dispatch budget performs no fetch", async () => {
  let dispatches = 0;
  const executor = new BaseExecutor({
    fetchFn: async () => {
      dispatches++;
      throw resetError();
    },
  });
  const res = await executor.execute({
    url: "http://upstream.test/v1/chat/completions",
    method: "POST",
    body: "{}",
    headers: {},
    dispatchBudget: createDispatchBudget(3, Date.now() - 1),
    timeoutMs: 500,
  });
  assert.strictEqual(res.status, 504);
  assert.strictEqual(dispatches, 0);
});

test("base transport - client abort returns promptly even when fetch ignores the signal", async () => {
  const executor = new BaseExecutor({
    fetchFn: () => new Promise(() => {}),
  });
  const controller = new AbortController();
  const startedAt = Date.now();
  const promise = executor.execute({
    url: "http://upstream.test/v1/chat/completions",
    method: "POST",
    body: "{}",
    headers: {},
    signal: controller.signal,
    timeoutMs: 5_000,
  });
  setTimeout(() => controller.abort(new Error("client gone")), 15);
  const res = await promise;
  assert.strictEqual(res.status, 499);
  assert.ok(Date.now() - startedAt < 500, "abort must not wait for the headers timeout");
});

test("dispatch budget - combo/default fallback share one bounded request budget", async () => {
  initDb(":memory:");
  addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  addConnection({ provider: "glm", name: "B", credentials: { api_key: "k2" } });
  addConnection({ provider: "glm", name: "C", credentials: { api_key: "k3" } });
  addConnection({ provider: "together", name: "T", credentials: { api_key: "k4" } });
  setSetting("default_fallback_model", "together/meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8");
  let dispatches = 0;
  setCustomExecutor({
    async execute() {
      dispatches++;
      return new Response(JSON.stringify({ error: { message: "upstream down" } }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  try {
    await app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "glm/glm-4-flash", messages: [{ role: "user", content: "hi" }] }),
    });
    assert.ok(dispatches <= MAX_DISPATCHES, `fallback exceeded shared budget: ${dispatches}`);
    assert.strictEqual(dispatches, MAX_DISPATCHES);
  } finally {
    setCustomExecutor(null);
  }
});

test("fallback - a pre-aborted request dispatches nothing", async () => {
  initDb(":memory:");
  addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  let dispatches = 0;
  const controller = new AbortController();
  controller.abort(new Error("client gone"));
  const out = await executeWithFallback({
    provider: getProvider("glm"),
    targetFormat: "openai",
    upstreamPayload: { model: "glm-4-flash", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    executor: { async execute() { dispatches++; throw new Error("must not dispatch"); } },
    signal: controller.signal,
    resolveUrl: () => "http://upstream.test/v1/chat/completions",
    stream: false,
    targetModel: "glm-4-flash",
  });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.response.status, 499);
  assert.strictEqual(dispatches, 0);
});

test("soft 429 - Retry-After is honored instead of an immediate same-account retry", async () => {
  initDb(":memory:");
  resetTrafficGuardState();
  const conn = addConnection({ provider: "nous", name: "Nous", credentials: { api_key: "k1" } });
  let dispatches = 0;
  const out = await executeWithFallback({
    provider: getProvider("nous"),
    targetFormat: "openai",
    upstreamPayload: { model: "qwen4-max", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    executor: {
      async execute() {
        dispatches++;
        return new Response(JSON.stringify({ error: { message: "Too Many Requests" } }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "30" },
        });
      },
    },
    signal: null,
    resolveUrl: () => "http://upstream.test/v1/chat/completions",
    stream: false,
    targetModel: "qwen4-max",
  });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(dispatches, 1, "explicit Retry-After must not trigger an early same-account retry");
  const lock = getModelLockUntil(conn.id, "qwen4-max");
  assert.ok(lock > Date.now() && lock <= Date.now() + 31_000, "account lock must honor Retry-After");
});

test("policy/quota refusal - no egress rotation or proxy signal on a shared provider", async () => {
  resetTrafficGuardState();
  for (const [status, message] of [
    [429, "quota exhausted"],
    [403, "content policy violation"],
  ]) {
    initDb(":memory:");
    resetProxyRotation();
    addProxyPool({ name: "p1", url: "http://p1.local:3128", rotate_url: "http://rotate.local/rotate" });
    addProxyPool({ name: "p2", url: "http://p2.local:3128", rotate_url: "http://rotate.local/rotate" });
    setProxyRotationStrategy("llm7", "round_robin");
    const proxyCalls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      proxyCalls.push(String(url));
      return new Response("{}", { status: 200 });
    };
    let dispatches = 0;
    try {
      const out = await executeWithFallback({
        provider: getProvider("llm7"),
        targetFormat: "openai",
        upstreamPayload: { model: "default", messages: [{ role: "user", content: "hi" }] },
        baseHeaders: {},
        executor: {
          async execute() {
            dispatches++;
            return new Response(JSON.stringify({ error: { message } }), {
              status,
              headers: { "Content-Type": "application/json" },
            });
          },
        },
        signal: null,
        resolveUrl: () => "http://upstream.test/v1/chat/completions",
        stream: false,
        targetModel: "default",
      });
      assert.strictEqual(out.ok, false, `status ${status} must fail`);
      assert.strictEqual(dispatches, 1, `status ${status} must not rotate egress`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepStrictEqual(proxyCalls, [], `status ${status} must not signal proxy rotation`);
    } finally {
      globalThis.fetch = originalFetch;
      resetProxyRotation();
    }
  }
});

test("stream failure after output - never retried on another account", async () => {
  initDb(":memory:");
  addConnection({ provider: "glm", name: "A", credentials: { api_key: "k1" } });
  addConnection({ provider: "glm", name: "B", credentials: { api_key: "k2" } });
  let dispatches = 0;
  const encoder = new TextEncoder();
  const out = await executeWithFallback({
    provider: getProvider("glm"),
    targetFormat: "openai",
    upstreamPayload: { model: "glm-4-flash", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    executor: {
      async execute() {
        dispatches++;
        let sent = false;
        const body = new ReadableStream({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
            } else {
              controller.error(new Error("stream broke"));
            }
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      },
    },
    signal: null,
    resolveUrl: () => "http://upstream.test/v1/chat/completions",
    stream: true,
    targetModel: "glm-4-flash",
  });
  assert.strictEqual(out.ok, true);
  await assert.rejects(out.upstreamRes.text());
  assert.strictEqual(dispatches, 1, "a stream that already emitted output must not be replayed");
});

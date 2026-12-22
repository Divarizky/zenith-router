import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { app } from "../src/index.js";
import { initDb, addProxyPool } from "../src/db/index.js";
import { setSetting } from "../src/services/settings.js";
import { registerExecutor } from "../src/executors/base.js";
import { proxyFetch } from "../src/executors/proxy.js";
import {
  OpencodeExecutor,
  opencodeExecutorInstance,
  resetOpencodeProtocolLanes,
  resetOpencodeSessionCache,
} from "../src/executors/opencode.js";
import {
  resetOpencodeGate,
  getOpencodeGateState,
  msUntilNextMidnightUtc,
} from "../src/services/opencodeGate.js";
import {
  resetOpencodeCatalog,
  setOpencodeCatalog,
  isOpencodeModelDeprecated,
} from "../src/services/opencodeCatalog.js";
import {
  resetProxyRotation,
  setProxyRotationStrategy,
  resetProxyPoolExhausted,
  resetProxy429Debounce,
  resetProxyRotateDebounce,
  resetProxyStreamState,
  isProxyPoolExhausted,
  getProxyPoolExhaustedState,
} from "../src/services/proxyPools.js";
import { resetComboRotation } from "../src/gateway/route.js";
import { resetTrafficGuardState } from "../src/services/trafficGuard.js";
import { createCombo } from "../src/services/combos.js";
import { executeWithFallback, createDispatchBudget } from "../src/services/fallback.js";
import { getProvider } from "../src/providers/index.js";

const ORIGINAL_FETCH = globalThis.fetch.bind(globalThis);

function resetState() {
  initDb(":memory:");
  resetOpencodeGate();
  resetOpencodeProtocolLanes();
  resetOpencodeCatalog();
  resetOpencodeSessionCache();
  resetProxyRotation();
  resetProxyPoolExhausted();
  resetProxy429Debounce();
  resetProxyRotateDebounce();
  resetProxyStreamState();
  resetComboRotation();
  resetTrafficGuardState();
}

async function startMockUpstream(handler) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let json = null;
      try {
        json = JSON.parse(raw);
      } catch {}
      const record = { method: req.method, url: req.url, headers: req.headers, raw, json, req, res };
      requests.push(record);
      Promise.resolve(handler(req, res, record)).catch((err) => {
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
        try {
          res.end(JSON.stringify({ error: { message: err?.message || "mock failure" } }));
        } catch {}
      });
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    port,
    requests,
    async close() {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function startForwardProxy() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    let target;
    try {
      target = new URL(req.url);
    } catch {
      res.writeHead(400);
      res.end("bad proxy target");
      return;
    }
    const upstream = http.request(
      {
        host: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: req.method,
        headers: req.headers,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );
    upstream.on("error", () => {
      try {
        res.writeHead(502);
        res.end("proxy upstream error");
      } catch {}
    });
    req.pipe(upstream);
    req.on("aborted", () => upstream.destroy());
    res.on("close", () => upstream.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    url: `http://127.0.0.1:${server.address().port}`,
    hits,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function forwardToMock(mockPort, url, init) {
  const parsed = new URL(url);
  return ORIGINAL_FETCH(`http://127.0.0.1:${mockPort}${parsed.pathname}${parsed.search}`, init);
}

function installOpenCodeExecutor(mock, t, { useRealProxy = false } = {}) {
  const calls = { direct: 0, proxy: 0, proxyUrls: [] };
  const fetchFn = (url, init = {}) => {
    calls.direct++;
    return forwardToMock(mock.port, url, init);
  };
  const proxyFetchFn = (url, init = {}, proxyUrl) => {
    calls.proxy++;
    calls.proxyUrls.push(proxyUrl);
    if (useRealProxy) {
      const parsed = new URL(url);
      return proxyFetch(
        `http://127.0.0.1:${mock.port}${parsed.pathname}${parsed.search}`,
        init,
        proxyUrl
      );
    }
    return forwardToMock(mock.port, url, init);
  };
  registerExecutor("opencode", new OpencodeExecutor({ fetchFn, proxyFetchFn }));
  t.after(() => registerExecutor("opencode", opencodeExecutorInstance));
  return calls;
}

function post(path, body, { signal, headers = {} } = {}) {
  const request = new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  return app.request(request);
}

function chatBody(model, stream = false, extra = {}) {
  return {
    model,
    stream,
    messages: [{ role: "user", content: "hello" }],
    ...extra,
  };
}

function writeJson(res, status, payload, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(payload));
}

function writeChatSse(res, texts) {
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
  for (const text of texts) {
    res.write(
      `data: ${JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion.chunk",
        created: 1700000000,
        model: "mock",
        choices: [{ index: 0, delta: text ? { content: text } : {}, finish_reason: text ? null : "stop" }],
      })}\n\n`
    );
  }
  res.end("data: [DONE]\n\n");
}

function seedScopedPools(urls, { namePrefix = "static" } = {}) {
  return urls.map((url, index) => addProxyPool({ name: `${namePrefix}-${index + 1}`, url })).map((pool) => pool.id);
}

// ---------------------------------------------------------------------------
// 1. Routing + protocol selection
// ---------------------------------------------------------------------------

test("e2e routing: chat, responses, and messages select their OpenCode lanes", async (t) => {
  resetState();
  const mock = await startMockUpstream((req, res, record) => {
    if (record.url.endsWith("/chat/completions")) {
      writeChatSse(res, ["chat-ok", ""]);
      return;
    }
    if (record.url.endsWith("/responses")) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      res.write('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"responses-ok"}\n\n');
      res.write('event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_mock","status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n');
      res.end();
      return;
    }
    if (record.url.endsWith("/messages")) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      res.write('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"messages-ok"}}\n\n');
      res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      return;
    }
    writeJson(res, 404, { error: { message: `unexpected path ${record.url}` } });
  });
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const chat = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free", true));
  assert.equal(chat.status, 200);
  assert.match(await chat.text(), /chat-ok/);

  const responses = await post("/v1/responses", {
    model: "oc/muse-spark-1.2-contributor-free",
    input: "hello",
    stream: true,
  });
  assert.equal(responses.status, 200);
  const responsesText = await responses.text();
  assert.match(responsesText, /event: response\.output_text\.delta/);
  assert.match(responsesText, /responses-ok/);
  assert.match(responsesText, /event: response\.completed/);

  const messages = await post("/v1/messages", {
    model: "oc/union-alpha",
    max_tokens: 100,
    stream: true,
    messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
  });
  assert.equal(messages.status, 200);
  assert.match(await messages.text(), /messages-ok/);

  assert.equal(mock.requests.length, 3);
  const [chatReq, responsesReq, messagesReq] = mock.requests;
  assert.equal(chatReq.url, "/inference/openai/v1/chat/completions");
  assert.equal(responsesReq.url, "/inference/openai/v1/responses");
  assert.equal(messagesReq.url, "/inference/v1/messages");
  assert.equal(chatReq.headers.authorization, "Bearer public");
  assert.equal(chatReq.headers["user-agent"], "opencode/latest/2.2.5/cli");
  assert.match(chatReq.headers["x-opencode-session"], /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/);
  assert.equal(chatReq.json.stream, true);
  assert.ok(Array.isArray(chatReq.json.messages));
  assert.ok("input" in responsesReq.json);
  assert.equal("messages" in responsesReq.json, false);
  assert.ok(Array.isArray(messagesReq.json.messages));
  assert.equal(messagesReq.headers["anthropic-version"], "2023-06-01");
  assert.equal(calls.direct, 3);
  assert.equal(calls.proxy, 0);
});

test("e2e routing: unsupported OpenCode protocol fails explicitly with 400 and no upstream call", async (t) => {
  resetState();
  setSetting("default_fallback_model", "");
  setOpencodeCatalog({
    opencode: {
      api: "https://opencode.ai/inference/openai/v1",
      models: {
        "unsupported-e2e": {
          type: "chat",
          api: { "future-protocol": { base_url: "https://opencode.ai/inference/openai/v1" } },
          cost: { input: 0, output: 0 },
        },
      },
    },
  });
  const mock = await startMockUpstream((_req, res) => writeJson(res, 200, {}));
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const res = await post("/v1/chat/completions", chatBody("oc/unsupported-e2e"));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, "unsupported_protocol");
  assert.equal(mock.requests.length, 0);
  assert.equal(calls.direct, 0);
  assert.equal(calls.proxy, 0);
});

test("e2e routing: deprecated OpenCode model fails explicitly with 410 and no upstream call", async (t) => {
  resetState();
  setSetting("default_fallback_model", "");
  setOpencodeCatalog({
    opencode: {
      api: "https://opencode.ai/inference/openai/v1",
      models: {
        "retired-e2e": {
          type: "chat",
          status: "deprecated",
          cost: { input: 0, output: 0 },
        },
      },
    },
  });
  assert.equal(isOpencodeModelDeprecated("retired-e2e"), true);
  const mock = await startMockUpstream((_req, res) => writeJson(res, 200, {}));
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const res = await post("/v1/chat/completions", chatBody("oc/retired-e2e"));
  assert.equal(res.status, 410);
  const body = await res.json();
  assert.equal(body.error.code, "model_deprecated");
  assert.equal(mock.requests.length, 0);
  assert.equal(calls.direct, 0);
  assert.equal(calls.proxy, 0);
});

// ---------------------------------------------------------------------------
// 2. Proxy enforcement + optional proxy compatibility
// ---------------------------------------------------------------------------

test("e2e proxy: require policy with missing scoped proxy fails closed with zero outbound calls", async (t) => {
  resetState();
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([]));
  setSetting("default_fallback_model", "");
  const mock = await startMockUpstream((_req, res) => writeJson(res, 200, {}));
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free"));
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error.code, "proxy_required");
  assert.equal(mock.requests.length, 0);
  assert.equal(calls.direct, 0);
  assert.equal(calls.proxy, 0);
});

test("e2e proxy: require policy with inactive or invalid scoped proxy fails closed with zero outbound calls", async (t) => {
  resetState();
  setSetting("opencode_egress_policy", "require");
  setSetting("default_fallback_model", "");
  const inactive = addProxyPool({ name: "inactive-pool", url: "http://127.0.0.1:39991", is_active: 0 });
  setSetting("opencode_proxy_pool_ids", JSON.stringify([inactive.id]));
  const mock = await startMockUpstream((_req, res) => writeJson(res, 200, {}));
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  let res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free"));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, "proxy_required");
  assert.equal(mock.requests.length, 0);
  assert.equal(calls.proxy, 0);

  const invalid = addProxyPool({ name: "invalid-pool", url: "socks5://127.0.0.1:1080" });
  setSetting("opencode_proxy_pool_ids", JSON.stringify([invalid.id]));
  res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free"));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, "proxy_required");
  assert.equal(mock.requests.length, 0);
  assert.equal(calls.direct, 0);
  assert.equal(calls.proxy, 0);
});

test("e2e proxy: prefer compatibility routes through scoped HTTP proxy when present and direct when absent", async (t) => {
  resetState();
  setSetting("opencode_egress_policy", "prefer");
  setSetting("default_fallback_model", "");
  const mock = await startMockUpstream((_req, res) => writeChatSse(res, ["proxied", ""]));
  t.after(() => mock.close());
  const proxy = await startForwardProxy();
  t.after(() => proxy.close());
  const [poolId] = seedScopedPools([proxy.url], { namePrefix: "prefer" });
  setSetting("opencode_proxy_pool_ids", JSON.stringify([poolId]));
  setProxyRotationStrategy("opencode", "round_robin");
  const calls = installOpenCodeExecutor(mock, t, { useRealProxy: true });

  const viaProxy = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free", true));
  assert.equal(viaProxy.status, 200);
  assert.match(await viaProxy.text(), /proxied/);
  assert.equal(calls.proxy, 1);
  assert.equal(calls.direct, 0);
  assert.equal(calls.proxyUrls[0], proxy.url);
  assert.equal(proxy.hits.length, 1);
  assert.equal(mock.requests.length, 1);

  // With no scoped pool, prefer is allowed to fall back to direct.
  setSetting("opencode_proxy_pool_ids", "[]");
  const direct = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free", true));
  assert.equal(direct.status, 200);
  assert.match(await direct.text(), /proxied/);
  assert.equal(calls.proxy, 1);
  assert.equal(calls.direct, 1);
  assert.equal(mock.requests.length, 2);
});

// ---------------------------------------------------------------------------
// 3. Streaming, cancellation, and no retry after first output
// ---------------------------------------------------------------------------

test("e2e stream: SSE chunks pass through without buffering the whole stream", async (t) => {
  resetState();
  setSetting("default_fallback_model", "");
  let releaseSecond;
  const secondGate = new Promise((resolve) => {
    releaseSecond = resolve;
  });
  let firstChunkSent;
  const firstSent = new Promise((resolve) => {
    firstChunkSent = resolve;
  });
  const mock = await startMockUpstream(async (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
    const first = `data: ${JSON.stringify({
      id: "chatcmpl-stream",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { content: "first-chunk" }, finish_reason: null }],
    })}\n\n`;
    res.write(first);
    firstChunkSent();
    await secondGate;
    res.write(
      `data: ${JSON.stringify({
        id: "chatcmpl-stream",
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { content: "second-chunk" }, finish_reason: "stop" }],
      })}\n\n`
    );
    res.end("data: [DONE]\n\n");
  });
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free", true));
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const firstRead = await Promise.race([
    reader.read(),
    new Promise((_resolve, reject) => setTimeout(() => reject(new Error("stream was buffered")), 1500)),
  ]);
  assert.equal(firstRead.done, false);
  assert.match(decoder.decode(firstRead.value), /first-chunk/);
  await firstSent;
  releaseSecond();
  let rest = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += decoder.decode(value, { stream: true });
  }
  assert.match(rest, /second-chunk/);
  assert.match(rest, /\[DONE\]/);
  assert.equal(mock.requests.length, 1);
  assert.equal(calls.direct, 1);
});

test("e2e abort: client cancellation closes the upstream request promptly and never retries", async (t) => {
  resetState();
  setSetting("default_fallback_model", "");
  let upstreamClosed = false;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const mock = await startMockUpstream(async (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
    res.write(
      `data: ${JSON.stringify({
        id: "chatcmpl-abort",
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { content: "partial" }, finish_reason: null }],
      })}\n\n`
    );
    req.on("close", () => {
      if (!res.writableEnded) {
        upstreamClosed = true;
        resolveClosed();
      }
    });
    res.on("close", () => {
      if (!res.writableEnded) {
        upstreamClosed = true;
        resolveClosed();
      }
    });
  });
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const controller = new AbortController();
  const res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free", true), {
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  await reader.read();
  controller.abort(new Error("client left"));
  await reader.cancel().catch(() => {});
  await Promise.race([
    closed,
    new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error("upstream connection stayed open after abort")), 1500)
    ),
  ]);
  assert.equal(upstreamClosed, true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(mock.requests.length, 1, "cancelled stream must not be retried");
  assert.equal(calls.direct, 1);
});

test("e2e stream: upstream reset after first output is not retried or routed to another member", async (t) => {
  resetState();
  setSetting("default_fallback_model", "");
  createCombo({
    name: "oc-stream-combo",
    strategy: "fallback",
    models: ["oc/first-model", "oc/second-model"],
  });
  const mock = await startMockUpstream(async (req, res, record) => {
    if (record.json?.model === "first-model") {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      res.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-reset",
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { content: "partial-output" }, finish_reason: null }],
        })}\n\n`,
        () => {
          setTimeout(() => res.destroy(), 20);
        }
      );
      return;
    }
    writeChatSse(res, ["second-member-should-not-run", ""]);
  });
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const res = await post("/v1/chat/completions", chatBody("oc-stream-combo", true));
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /partial-output/);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(mock.requests.length, 1, "first model only; no retry or combo advance after output");
  assert.equal(mock.requests[0].json.model, "first-model");
  assert.equal(calls.direct, 1);
});

// ---------------------------------------------------------------------------
// 4. Refusal, quota cooldown, and shared budget contracts
// ---------------------------------------------------------------------------

test("e2e refusal: OpenCode 403 policy refusal fails closed without rotation, retry, or WARP signals", async (t) => {
  resetState();
  setSetting("opencode_egress_policy", "require");
  const p1 = addProxyPool({ name: "warp-node-1", url: "http://127.0.0.1:3129" });
  const p2 = addProxyPool({ name: "warp-node-2", url: "http://127.0.0.1:3130" });
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id]));
  setProxyRotationStrategy("opencode", "round_robin");
  const mock = await startMockUpstream((_req, res) => {
    writeJson(
      res,
      403,
      {
        type: "FreeTierError",
        message: "third-party inference is not allowed; access denied for this account",
      },
      { "x-opencode-log-id": "log-policy" }
    );
  });
  t.after(() => mock.close());
  const calls = installOpenCodeExecutor(mock, t);

  const signalCalls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    signalCalls.push({ url: String(url), init });
    return new Response("{}", { status: 500 });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free"));
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.match(body.error?.message || body.message || JSON.stringify(body), /third-party inference/i);
  assert.equal(mock.requests.length, 1, "policy refusal must not retry or sweep proxies");
  assert.equal(calls.proxy, 1);
  assert.equal(calls.direct, 0);
  assert.equal(calls.proxyUrls[0], p1.url);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(signalCalls, [], "no WARP /signal/429 or rotate request");
  assert.equal(getOpencodeGateState(p1.url), null, "policy refusal is not an egress cooldown");
  assert.equal(isProxyPoolExhausted(p1.id), false);
  assert.equal(isProxyPoolExhausted(p2.id), false);
});

test("e2e 429: FreeUsageLimitError records gate and pool cooldown and preserves the full Retry-After", async (t) => {
  resetState();
  setSetting("opencode_egress_policy", "require");
  setSetting("default_fallback_model", "");
  const availableSec = Math.floor(msUntilNextMidnightUtc(Date.now()) / 1000);
  // Stay inside the UTC window so the internal cooldown equals Retry-After.
  const retryAfterSec = Math.min(900, Math.max(1, availableSec - 5));
  const mock = await startMockUpstream((_req, res) => {
    writeJson(
      res,
      429,
      { type: "FreeUsageLimitError", message: "Free usage limit reached" },
      { "Retry-After": String(retryAfterSec), "x-opencode-log-id": "log-429" }
    );
  });
  t.after(() => mock.close());
  const pool = addProxyPool({
    name: "static-1",
    url: "http://127.0.0.1:39981",
    rotate_url: "http://127.0.0.1:8405/rotate",
  });
  const poolId = pool.id;
  setSetting("opencode_proxy_pool_ids", JSON.stringify([poolId]));
  setProxyRotationStrategy("opencode", "round_robin");
  const calls = installOpenCodeExecutor(mock, t);
  const signalCalls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    signalCalls.push({ url: String(url), init });
    return new Response("{\"ok\":true}", { status: 202 });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const res = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free"));
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), String(retryAfterSec));
  assert.equal(res.headers.get("x-opencode-gate"), "quota-exhausted");
  assert.equal(res.headers.get("x-opencode-log-id"), "log-429");
  assert.equal(mock.requests.length, 1);
  assert.equal(calls.proxy, 1);
  assert.equal(calls.direct, 0);

  const gate = getOpencodeGateState(pool.url);
  assert.ok(gate, "gate cooldown must be recorded");
  assert.equal(gate.gate, "quota-exhausted");
  assert.ok(
    Math.abs(gate.retryAfterMs - retryAfterSec * 1000) < 1000,
    `gate cooldown must follow the full Retry-After: ${gate.retryAfterMs}`
  );

  const exhausted = getProxyPoolExhaustedState(poolId);
  assert.ok(exhausted, "pool cooldown must be recorded");
  assert.equal(exhausted.source, "retry-after");
  assert.equal(exhausted.retryAfterMs, retryAfterSec * 1000);
  assert.ok(exhausted.until > Date.now());

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(signalCalls.length, 1, "configured rotate hook is called once");
  assert.match(signalCalls[0].url, /\/rotate$/);

  // A second request while cooling down is answered locally with no new upstream call.
  const second = await post("/v1/chat/completions", chatBody("oc/glm-5.3-flash-free"));
  assert.equal(second.status, 429);
  assert.equal(second.headers.get("x-opencode-gate"), "quota-exhausted");
  assert.equal(mock.requests.length, 1, "gate cooldown must prevent forwarding while active");
  assert.equal(calls.proxy, 1);
});

test("e2e budget: shared dispatch budget bounds OpenCode transport retries across combo and default fallback", async (t) => {
  resetState();
  setSetting("default_fallback_model", "oc/default-fallback-model");
  createCombo({
    name: "budget-combo",
    strategy: "fallback",
    models: ["oc/model-a", "oc/model-b", "oc/model-c", "oc/model-d"],
  });
  const mock = await startMockUpstream((_req, res) => writeChatSse(res, ["never", ""]));
  t.after(() => mock.close());
  let dispatches = 0;
  registerExecutor(
    "opencode",
    new OpencodeExecutor({
      fetchFn: async () => {
        dispatches++;
        const err = new TypeError("fetch failed");
        err.cause = { code: "ECONNRESET" };
        throw err;
      },
    })
  );
  t.after(() => registerExecutor("opencode", opencodeExecutorInstance));

  const res = await post("/v1/chat/completions", chatBody("budget-combo"));
  assert.equal(res.ok, false);
  assert.ok(dispatches <= 3, `shared budget exceeded: ${dispatches}`);
  assert.equal(dispatches, 3, "transport retry plus combo member must share the same cap");
  assert.equal(mock.requests.length, 0);
});

test("e2e budget: shared elapsed deadline stops further fallback attempts promptly", async (t) => {
  resetState();
  setSetting("opencode_egress_policy", "require");
  const poolIds = seedScopedPools(["http://127.0.0.1:39971", "http://127.0.0.1:39972"], {
    namePrefix: "static",
  });
  setSetting("opencode_proxy_pool_ids", JSON.stringify(poolIds));
  setProxyRotationStrategy("opencode", "round_robin");
  let dispatches = 0;
  const slowFetch = async () => {
    dispatches++;
    await new Promise((resolve) => setTimeout(resolve, 200));
    return new Response("{}", { status: 500 });
  };
  const executor = new OpencodeExecutor({
    fetchFn: slowFetch,
    proxyFetchFn: slowFetch,
  });
  const budget = createDispatchBudget(5, Date.now() + 60);
  const startedAt = Date.now();
  const out = await executeWithFallback({
    provider: getProvider("opencode"),
    targetFormat: "openai",
    upstreamPayload: { model: "glm-5.3-flash-free", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    executor,
    signal: null,
    resolveUrl: () => "https://opencode.ai/inference/openai/v1/chat/completions",
    stream: false,
    targetModel: "glm-5.3-flash-free",
    dispatchBudget: budget,
  });
  assert.equal(out.ok, false);
  assert.equal(out.response.status, 504);
  assert.equal(dispatches, 1, "expired shared deadline must not start another dispatch");
  assert.ok(Date.now() - startedAt < 1000, "elapsed time must stay bounded by the shared deadline");
});

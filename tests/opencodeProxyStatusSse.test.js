import test from "node:test";
import assert from "node:assert";
import { app } from "../src/index.js";
import { initDb, addProxyPool, addConnection } from "../src/db/index.js";
import { createCombo } from "../src/services/combos.js";
import { setSetting } from "../src/services/settings.js";
import {
  setProxyRotationStrategy,
  resetProxyRotation,
  resetProxyPoolExhausted,
  resetProxy429Debounce,
  resetProxyRotateDebounce,
  planProxyRotationEntries,
} from "../src/services/proxyPools.js";
import { executeWithFallback } from "../src/services/fallback.js";
import { setCustomExecutor } from "../src/executors/base.js";
import { getProvider } from "../src/providers/index.js";
import { resetComboRotation } from "../src/gateway/route.js";

function seed() {
  initDb(":memory:");
  resetProxyRotation();
  resetProxyPoolExhausted();
  resetProxy429Debounce();
  resetProxyRotateDebounce();
  resetComboRotation();
}

function sseStreamResponse(chunks, headers = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8", ...headers },
  });
}

function openAiChunk(content, finishReason = null) {
  return `data: ${JSON.stringify({
    id: "chatcmpl-upstream",
    object: "chat.completion.chunk",
    created: 1700000000,
    model: "big-pickle",
    choices: [{ index: 0, delta: content ? { content } : {}, finish_reason: finishReason }],
  })}\n\n`;
}

function parseSseFrames(text) {
  const blocks = text.split(/\r?\n\r?\n/).filter((b) => b.trim().length > 0);
  const frames = [];
  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""));
    if (dataLines.length === 0) continue;
    const raw = dataLines.join("\n").trim();
    if (raw === "[DONE]") {
      frames.push({ done: true });
    } else {
      frames.push({ done: false, data: JSON.parse(raw) });
    }
  }
  return frames;
}

function chatStream(model = "oc/big-pickle") {
  return app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: "user", content: "hello" }],
    }),
  });
}

test("full-pool sweep: opencode plans all 5 active scoped pools without 3-attempt cap", () => {
  seed();
  const pools = [];
  for (let i = 1; i <= 5; i++) {
    pools.push(addProxyPool({ name: `oc-pool-${i}`, url: `http://oc${i}.local:3128` }));
  }
  setProxyRotationStrategy("opencode", "round_robin");
  const scopedIds = pools.map((p) => p.id);
  const planned = planProxyRotationEntries("opencode", "round_robin", scopedIds);
  assert.strictEqual(planned.length, 5);
  assert.deepStrictEqual(
    planned.map((e) => e.name),
    ["oc-pool-1", "oc-pool-2", "oc-pool-3", "oc-pool-4", "oc-pool-5"]
  );
});

test("lazy SSE: first-attempt success emits zero status chunks in reasoning_content", async () => {
  seed();
  const p1 = addProxyPool({ name: "pool-1", url: "http://p1.local:3128" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  setCustomExecutor({
    async execute() {
      return sseStreamResponse([openAiChunk("Hello"), openAiChunk("", "stop"), "data: [DONE]\n\n"]);
    },
  });

  try {
    const res = await chatStream("oc/big-pickle");
    assert.strictEqual(res.status, 200);
    const body = await res.text();
    const frames = parseSseFrames(body);
    const reasoning = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.reasoning_content)
      .map((f) => f.data.choices[0].delta.reasoning_content);
    assert.deepStrictEqual(reasoning, []);
    const contents = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.content)
      .map((f) => f.data.choices[0].delta.content);
    assert.deepStrictEqual(contents, ["Hello"]);
    assert.strictEqual(frames.filter((f) => f.done).length, 1);
  } finally {
    setCustomExecutor(null);
  }
});

test("lazy SSE: 429 proxy rotation emits concise English status in reasoning_content and pipes upstream stream", async () => {
  seed();
  const p1 = addProxyPool({ name: "static-1", url: "http://s1.local:3128" });
  const p2 = addProxyPool({ name: "static-2", url: "http://s2.local:3128" });
  const p3 = addProxyPool({ name: "static-3", url: "http://s3.local:3128" });
  const p4 = addProxyPool({ name: "static-4", url: "http://s4.local:3128" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id, p3.id, p4.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  let calls = 0;
  setCustomExecutor({
    async execute({ proxyUrl }) {
      calls += 1;
      if (proxyUrl !== p4.url) {
        return new Response(JSON.stringify({ error: { message: "FreeUsageLimitError" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      }
      return sseStreamResponse([openAiChunk("Success after sweep"), openAiChunk("", "stop"), "data: [DONE]\n\n"]);
    },
  });

  try {
    const res = await chatStream("oc/big-pickle");
    assert.strictEqual(res.status, 200);
    const bodyText = await res.text();
    assert.strictEqual(calls, 4);
    const frames = parseSseFrames(bodyText);
    const reasoning = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.reasoning_content)
      .map((f) => f.data.choices[0].delta.reasoning_content.trim());

    assert.ok(reasoning.some((line) => line.includes("[zenith] oc/big-pickle: static-1 429 -> rotating to static-2 (2/4)")));
    assert.ok(reasoning.some((line) => line.includes("[zenith] oc/big-pickle: static-2 429 -> rotating to static-3 (3/4)")));
    assert.ok(reasoning.some((line) => line.includes("[zenith] oc/big-pickle: static-3 429 -> rotating to static-4 (4/4)")));
    assert.ok(reasoning.some((line) => line.includes("[zenith] connected via static-4, streaming response...")));

    const contents = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.content)
      .map((f) => f.data.choices[0].delta.content);
    assert.deepStrictEqual(contents, ["Success after sweep"]);
    assert.strictEqual(frames.filter((f) => f.done).length, 1);
  } finally {
    setCustomExecutor(null);
  }
});

test("WARP wait: all WARP pools 429 triggers single short wait, re-plans and retries once", async () => {
  seed();
  const w1 = addProxyPool({ name: "warp-node-1", url: "http://127.0.0.1:3129" });
  const w2 = addProxyPool({ name: "warp-node-2", url: "http://127.0.0.1:3130" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([w1.id, w2.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  const provider = getProvider("opencode");
  const statuses = [];
  let attempts = 0;

  const result = await executeWithFallback({
    provider,
    targetFormat: "openai",
    upstreamPayload: { model: "big-pickle", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    resolveUrl: () => "https://opencode.ai/zen/v1/chat/completions",
    targetModel: "big-pickle",
    stream: true,
    warpRotateWaitMs: 25,
    onStatus: (msg) => statuses.push(msg),
    executor: {
      async execute() {
        attempts += 1;
        if (attempts <= 2) {
          return new Response(JSON.stringify({ error: { message: "FreeUsageLimitError" } }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          });
        }
        return sseStreamResponse([openAiChunk("Recovered"), "data: [DONE]\n\n"]);
      },
    },
  });

  assert.strictEqual(result.ok, true);
  assert.strictEqual(attempts, 3);
  assert.ok(statuses.some((s) => s.includes("waiting ~") && s.includes("WARP IP rotation")));
});

test("WARP wait: respects AbortSignal during wait and does not retry", async () => {
  seed();
  const w1 = addProxyPool({ name: "warp-node-1", url: "http://127.0.0.1:3129" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([w1.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  const provider = getProvider("opencode");
  const ac = new AbortController();
  let attempts = 0;

  const result = await executeWithFallback({
    provider,
    targetFormat: "openai",
    upstreamPayload: { model: "big-pickle", messages: [{ role: "user", content: "hi" }] },
    baseHeaders: {},
    resolveUrl: () => "https://opencode.ai/zen/v1/chat/completions",
    targetModel: "big-pickle",
    signal: ac.signal,
    warpRotateWaitMs: 2000,
    onStatus: (msg) => {
      if (msg.includes("WARP IP rotation")) {
        setTimeout(() => ac.abort(new Error("client aborted")), 10);
      }
    },
    executor: {
      async execute() {
        attempts += 1;
        return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  });

  assert.strictEqual(result.ok, false);
  assert.strictEqual(attempts, 1);
});

test("handoff: exhausted oc/ proxies fall back to default_fallback_model and stream seamlessly", async () => {
  seed();
  const p1 = addProxyPool({ name: "static-1", url: "http://s1.local:3128" });
  const p2 = addProxyPool({ name: "static-2", url: "http://s2.local:3128" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  addConnection({
    provider: "glm",
    name: "glm-backup",
    auth_type: "apikey",
    credentials: { api_key: "sk-test" },
    proxy_url: "http://glm-fallback.local:3128",
  });
  setSetting("default_fallback_model", "glm/glm-4-plus");

  setCustomExecutor({
    async execute({ url }) {
      if (url.includes("opencode")) {
        return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      }
      return sseStreamResponse([openAiChunk("From fallback"), openAiChunk("", "stop"), "data: [DONE]\n\n"]);
    },
  });

  try {
    const res = await chatStream("oc/big-pickle");
    assert.strictEqual(res.status, 200);
    const frames = parseSseFrames(await res.text());
    const reasoning = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.reasoning_content)
      .map((f) => f.data.choices[0].delta.reasoning_content.trim());

    assert.ok(reasoning.some((l) => l.includes("static-1 429 -> rotating to static-2 (2/2)")));
    assert.ok(reasoning.some((l) => l.includes("all proxy nodes exhausted (2/2)")));
    assert.ok(reasoning.some((l) => l.includes("[zenith] switching to fallback: glm/glm-4-plus")));
    assert.ok(reasoning.some((l) => l.includes("[zenith] connected via glm/glm-4-plus, streaming response...")));

    const contents = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.content)
      .map((f) => f.data.choices[0].delta.content);
    assert.deepStrictEqual(contents, ["From fallback"]);
    assert.strictEqual(frames.filter((f) => f.done).length, 1);
  } finally {
    setCustomExecutor(null);
  }
});

test("handoff: combo with oc/ member rotates proxies then advances to next combo member", async () => {
  seed();
  const p1 = addProxyPool({ name: "static-1", url: "http://s1.local:3128" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  addConnection({
    provider: "glm",
    name: "glm-combo-member",
    auth_type: "apikey",
    credentials: { api_key: "sk-test" },
    proxy_url: "http://glm-combo.local:3128",
  });
  createCombo({
    name: "oc-then-glm",
    strategy: "fallback",
    models: ["oc/big-pickle", "glm/glm-4-plus"],
  });

  setCustomExecutor({
    async execute({ url }) {
      if (url.includes("opencode")) {
        return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        });
      }
      return sseStreamResponse([openAiChunk("Combo backup ok"), "data: [DONE]\n\n"]);
    },
  });

  try {
    const res = await chatStream("oc-then-glm");
    assert.strictEqual(res.status, 200);
    const frames = parseSseFrames(await res.text());
    const reasoning = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.reasoning_content)
      .map((f) => f.data.choices[0].delta.reasoning_content.trim());

    assert.ok(reasoning.some((l) => l.includes("all proxy nodes exhausted (1/1)")));
    assert.ok(reasoning.some((l) => l.includes("[zenith] switching to fallback: glm/glm-4-plus")));
    const contents = frames
      .filter((f) => !f.done && f.data?.choices?.[0]?.delta?.content)
      .map((f) => f.data.choices[0].delta.content);
    assert.deepStrictEqual(contents, ["Combo backup ok"]);
  } finally {
    setCustomExecutor(null);
  }
});

test("exhaustion: when all oc/ proxies and fallbacks fail after lazy SSE opens, emits SSE error event", async () => {
  seed();
  const p1 = addProxyPool({ name: "static-1", url: "http://s1.local:3128" });
  const p2 = addProxyPool({ name: "static-2", url: "http://s2.local:3128" });
  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  addConnection({
    provider: "glm",
    name: "glm-backup",
    auth_type: "apikey",
    credentials: { api_key: "sk-test" },
    proxy_url: "http://glm-fallback.local:3128",
  });
  setSetting("default_fallback_model", "glm/glm-4-plus");

  setCustomExecutor({
    async execute() {
      return new Response(JSON.stringify({ error: { message: "upstream down" } }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  try {
    const res = await chatStream("oc/big-pickle");
    assert.strictEqual(res.status, 200);
    const frames = parseSseFrames(await res.text());
    const errFrame = frames.find((f) => !f.done && f.data?.error);
    assert.ok(errFrame, "expected SSE error frame");
    assert.strictEqual(errFrame.data.error.code, "upstream_exhausted");
    assert.ok(errFrame.data.error.message.includes("All OpenCode proxy nodes and fallbacks were exhausted"));
  } finally {
    setCustomExecutor(null);
  }
});

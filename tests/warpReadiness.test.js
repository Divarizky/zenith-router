import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/index.js";
import { initDb, addProxyPool } from "../src/db/index.js";
import { setSetting } from "../src/services/settings.js";
import { setCustomExecutor } from "../src/executors/base.js";
import { getOpencodeGateState, noteOpencodeGateRejection, opencodeGateKey, resetOpencodeGate } from "../src/services/opencodeGate.js";
import {
  markProxyPoolExhausted,
  planProxyRotationEntries,
  resetProxyPoolExhausted,
  resetProxyRotation,
  resetWarpReadinessSnapshot,
  setWarpReadinessSnapshot,
  getWarpPoolReadiness,
  isProxyPoolExhausted,
  syncWarpReadiness,
  setProxyRotationStrategy,
} from "../src/services/proxyPools.js";

function seed() {
  initDb(":memory:");
  resetProxyRotation();
  resetWarpReadinessSnapshot();
  resetProxyPoolExhausted();
  setSetting("opencode_egress_policy", "legacy");
  setSetting("opencode_proxy_pool_ids", "[]");
}

function chat() {
  return app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "opencode/big-pickle", messages: [{ role: "user", content: "hi" }] }),
  });
}

function ok() {
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

test("syncWarpReadiness memprioritaskan WARP_POOL_STATUS_URL dari env", async () => {
  seed();
  const previous = process.env.WARP_POOL_STATUS_URL;
  process.env.WARP_POOL_STATUS_URL = "http://status.override.test:8405/custom";
  const calls = [];
  try {
    const result = await syncWarpReadiness(async (url) => {
      calls.push(url);
      return new Response(JSON.stringify({ fresh: true, nodes: [{ node: 1, ready: true, state: "ready" }] }), { status: 200 });
    }, 1000);
    assert.equal(result, true);
    assert.deepEqual(calls, ["http://status.override.test:8405/custom"]);
  } finally {
    if (previous === undefined) delete process.env.WARP_POOL_STATUS_URL;
    else process.env.WARP_POOL_STATUS_URL = previous;
  }
});

test("syncWarpReadiness menurunkan /status dari rotate_url WARP", async () => {
  seed();
  const previous = process.env.WARP_POOL_STATUS_URL;
  delete process.env.WARP_POOL_STATUS_URL;
  try {
    addProxyPool({ name: "warp-node-1", url: "http://warp.local:3129", rotate_url: "http://100.90.253.83:8405/rotate" });
    const calls = [];
    const result = await syncWarpReadiness(async (url) => {
      calls.push(url);
      return new Response(JSON.stringify({ fresh: true, nodes: [{ node: 1, ready: true, state: "ready" }] }), { status: 200 });
    }, 1000);
    assert.equal(result, true);
    assert.deepEqual(calls, ["http://100.90.253.83:8405/status"]);
  } finally {
    if (previous === undefined) delete process.env.WARP_POOL_STATUS_URL;
    else process.env.WARP_POOL_STATUS_URL = previous;
  }
});

test("syncWarpReadiness fallback ke status localhost tanpa rotate_url WARP yang valid", async () => {
  seed();
  const previous = process.env.WARP_POOL_STATUS_URL;
  delete process.env.WARP_POOL_STATUS_URL;
  try {
    addProxyPool({ name: "warp-node-1", url: "http://warp.local:3129", rotate_url: "not-a-url" });
    const calls = [];
    const result = await syncWarpReadiness(async (url) => {
      calls.push(url);
      return new Response(JSON.stringify({ fresh: true, nodes: [{ node: 1, ready: true, state: "ready" }] }), { status: 200 });
    }, 1000);
    assert.equal(result, true);
    assert.deepEqual(calls, ["http://127.0.0.1:8405/status"]);
  } finally {
    if (previous === undefined) delete process.env.WARP_POOL_STATUS_URL;
    else process.env.WARP_POOL_STATUS_URL = previous;
  }
});

test("setWarpReadinessSnapshot membersihkan cooldown gate dan exhausted saat node WARP recover atau ganti prefix", () => {
  seed();
  resetOpencodeGate();
  const w1 = addProxyPool({ name: "warp-node-1", url: "http://127.0.0.1:3129" });
  const w2 = addProxyPool({ name: "warp-node-2", url: "http://127.0.0.1:3130" });
  setWarpReadinessSnapshot({
    fresh: true,
    nodes: [
      { node: 1, ready: false, recovering: true, state: "recovering", ipv6_prefix64: "2a09:bac5:1::/64", last_restart_ts: 100 },
      { node: 2, ready: true, recovering: false, state: "ready", ipv6_prefix64: "2a09:bac5:2::/64", last_restart_ts: 100 },
    ],
  }, 1000);
  assert.equal(getWarpPoolReadiness(w1, 1000).state, "recovering");
  assert.equal(getWarpPoolReadiness(w1, 1000).recovering, true);

  markProxyPoolExhausted(w1, 50000);
  noteOpencodeGateRejection(opencodeGateKey(w1.url), { status: 429, shapeOk: true, error: "FreeUsageLimitError" }, 1000);
  markProxyPoolExhausted(w2, 50000);
  noteOpencodeGateRejection(opencodeGateKey(w2.url), { status: 429, shapeOk: true, error: "FreeUsageLimitError" }, 1000);

  setWarpReadinessSnapshot({
    fresh: true,
    nodes: [
      { node: 1, ready: true, recovering: false, state: "ready", ipv6_prefix64: "2a09:bac5:1::/64", last_restart_ts: 200 },
      { node: 2, ready: true, recovering: false, state: "ready", ipv6_prefix64: "2a09:bac5:99::/64", last_restart_ts: 205 },
    ],
  }, 2000);

  assert.equal(isProxyPoolExhausted(w1.id, 2000), false);
  assert.equal(getOpencodeGateState(opencodeGateKey(w1.url), 2000), null);
  assert.equal(isProxyPoolExhausted(w2.id, 2000), false);
  assert.equal(getOpencodeGateState(opencodeGateKey(w2.url), 2000), null);
});

test("single standard mode: opencode_egress_policy=require merutekan hanya pool dalam opencode_proxy_pool_ids", async () => {
  seed();
  const p1 = addProxyPool({ name: "warp-node-1", url: "http://127.0.0.1:3129" });
  const p2 = addProxyPool({ name: "vpn-proton-1", url: "http://127.0.0.1:3201" });
  addProxyPool({ name: "unscoped", url: "http://127.0.0.1:3999" });

  setSetting("opencode_egress_policy", "require");
  setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id]));
  setProxyRotationStrategy("opencode", "round_robin");

  const plan = planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id]);
  assert.deepEqual(plan.map((e) => e.id), [p1.id, p2.id]);
  resetProxyRotation();

  const seen = [];
  setCustomExecutor({
    async execute({ proxyUrl }) {
      seen.push(proxyUrl);
      return ok();
    },
  });
  try {
    const res = await chat();
    assert.equal(res.status, 200);
  } finally {
    setCustomExecutor(null);
  }
  assert.deepEqual(seen, [p1.url]);
});

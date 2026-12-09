import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/index.js";
import { initDb, addProxyPool } from "../src/db/index.js";
import { setSetting } from "../src/services/settings.js";
import { setCustomExecutor } from "../src/executors/base.js";
import { getOpencodeGateState, noteOpencodeGateRejection, opencodeGateKey, resetOpencodeGate } from "../src/services/opencodeGate.js";
import {
  getOpencodeHybridEgressConfig,
  getProtonPoolReadiness,
  markProxyPoolExhausted,
  planOpencodeHybridEntries,
  planProxyRotationEntries,
  resetProtonReadinessSnapshot,
  resetProxyPoolExhausted,
  resetProxyRotation,
  setWarpReadinessSnapshot,
  getWarpPoolReadiness,
  isProxyPoolExhausted,
  syncWarpReadiness,
  setProxyRotationStrategy,
  syncProtonReadiness,
} from "../src/services/proxyPools.js";

function seed() {
  initDb(":memory:");
  resetProxyRotation();
  resetProtonReadinessSnapshot();
  resetProxyPoolExhausted();
  setSetting("opencode_egress_mode", "off");
  setSetting("opencode_egress_registry", "{}");
  setSetting("opencode_proxy_pool_ids", "[]");
}

function configure(mode, entries, scope = Object.keys(entries).map(Number)) {
  setSetting("opencode_egress_mode", mode);
  setSetting("opencode_egress_registry", JSON.stringify(entries));
  setSetting("opencode_proxy_pool_ids", JSON.stringify(scope));
  setSetting("opencode_proton_probe_url", "https://probe.test/ip");
}

function chat() {
  return app.request("/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "opencode/big-pickle", messages: [{ role: "user", content: "hi" }] }),
  });
}

function transportFailure() {
  return new Response(JSON.stringify({ error: { type: "transport_error", message: "fixture transport failure" } }), {
    status: 502,
    headers: { "Content-Type": "application/json" },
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
    const warp = addProxyPool({ name: "warp", url: "http://warp.local:3128", rotate_url: "http://100.90.253.83:8405/rotate" });
    configure("enforce", { [warp.id]: { adapter: "warp", lane: 1 } });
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
    const warp = addProxyPool({ name: "warp", url: "http://warp.local:3128", rotate_url: "not-a-url" });
    configure("enforce", { [warp.id]: { adapter: "warp", lane: 1 } });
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

test("shadow mengecualikan Proton dari planner lama selama 12 request round-robin", () => {
  seed();
  const pools = [];
  for (let i = 1; i <= 12; i++) {
    pools.push(addProxyPool({ name: `pool-${i}`, url: `http://pool-${i}.local:3128` }));
  }
  const warp = pools[1];
  const proton = pools[11];
  const scope = pools.slice(1).map((pool) => pool.id);
  configure("shadow", {
    [warp.id]: { adapter: "warp", lane: 1 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  }, scope);

  for (let request = 0; request < 12; request++) {
    const plan = planProxyRotationEntries("opencode", "round_robin", scope);
    assert.ok(plan.every((entry) => entry.id !== proton.id), `Proton tidak boleh muncul pada request ke-${request + 1}`);
  }
});

test("shadow valid dengan scope WARP-only dan tetap memprobe Proton di luar scope", async () => {
  seed();
  const warp = addProxyPool({ name: "warp", url: "http://warp.local:3128" });
  const proton = addProxyPool({ name: "proton", url: "http://proton.local:3129" });
  configure("shadow", {
    [warp.id]: { adapter: "warp", lane: 1 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  }, [warp.id]);

  const config = getOpencodeHybridEgressConfig();
  assert.equal(config.valid, true);
  assert.deepEqual(config.entries.map((entry) => entry.poolId), [warp.id]);

  const probed = [];
  await syncProtonReadiness({
    now: 1000,
    probeFn: async (pool) => {
      probed.push(pool.id);
      return new Response("198.51.100.20");
    },
  });
  assert.deepEqual(probed, [proton.id]);
  assert.equal(getProtonPoolReadiness(proton.id, 1000).ready, true);
});

test("hybrid enforce tetap invalid bila Proton registry berada di luar scope WARP-only", () => {
  seed();
  const warp = addProxyPool({ name: "warp", url: "http://warp.local:3128" });
  const proton = addProxyPool({ name: "proton", url: "http://proton.local:3129" });
  configure("enforce", {
    [warp.id]: { adapter: "warp", lane: 1 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  }, [warp.id]);

  const config = getOpencodeHybridEgressConfig();
  assert.equal(config.valid, false);
  assert.match(config.errors.join(" "), /berada di luar scope OpenCode/);
});

test("hybrid enforce memvalidasi scope dan tidak fallback direct saat invalid", async () => {
  seed();
  const pool = addProxyPool({ name: "arbitrary-name", url: "http://warp.local:3128" });
  configure("enforce", { [pool.id]: { adapter: "warp", lane: 1 } }, [pool.id, 999]);
  assert.equal(getOpencodeHybridEgressConfig().valid, false);

  let dispatches = 0;
  setCustomExecutor({ async execute() { dispatches++; return ok(); } });
  try {
    const response = await chat();
    assert.equal(response.status, 503);
  } finally {
    setCustomExecutor(null);
  }
  assert.equal(dispatches, 0);
});

test("hybrid memakai mapping lane eksplisit dan Proton stale tidak eligible", async () => {
  seed();
  const warp = addProxyPool({ name: "not-a-warp-name", url: "http://warp.local:3128" });
  const proton = addProxyPool({ name: "not-a-proton-name", url: "http://proton.local:3129" });
  configure("enforce", {
    [warp.id]: { adapter: "warp", lane: 2 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  });
  setWarpReadinessSnapshot({ fresh: true, nodes: [{ node: 2, ready: true, state: "ready" }] }, 1000);
  await syncProtonReadiness({ now: 1000, probeFn: async () => new Response("198.51.100.7") });
  assert.deepEqual(planOpencodeHybridEntries("round_robin", 1000).map((entry) => entry.id), [warp.id, proton.id]);
  setWarpReadinessSnapshot({ fresh: true, nodes: [{ node: 2, ready: true, state: "ready" }] }, 181000);
  assert.equal(getProtonPoolReadiness(proton.id, 181001).stale, true);
  assert.deepEqual(planOpencodeHybridEntries("round_robin", 181001).map((entry) => entry.id), [warp.id]);
});

test("hybrid mencoba dua WARP lalu Proton setelah transport failure", async () => {
  seed();
  const w1 = addProxyPool({ name: "one", url: "http://w1.local:3128" });
  const w2 = addProxyPool({ name: "two", url: "http://w2.local:3128" });
  const proton = addProxyPool({ name: "three", url: "http://p.local:3128" });
  configure("enforce", {
    [w1.id]: { adapter: "warp", lane: 1 },
    [w2.id]: { adapter: "warp", lane: 2 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  });
  setProxyRotationStrategy("opencode", "round_robin");
  setWarpReadinessSnapshot({ fresh: true, nodes: [{ node: 1, ready: true, state: "ready" }, { node: 2, ready: true, state: "ready" }] });
  await syncProtonReadiness({ probeFn: async () => new Response("203.0.113.8") });

  const calls = [];
  setCustomExecutor({
    async execute({ proxyUrl }) {
      calls.push(proxyUrl);
      return calls.length < 3 ? transportFailure() : ok();
    },
  });
  try {
    const response = await chat();
    assert.equal(response.status, 200);
  } finally {
    setCustomExecutor(null);
  }
  assert.deepEqual(calls, [w1.url, w2.url, proton.url]);
});

test("hybrid memakai Proton saat semua lane WARP exhausted", async () => {
  seed();
  const warpOne = addProxyPool({ name: "warp-one", url: "http://w1.local:3128" });
  const warpTwo = addProxyPool({ name: "warp-two", url: "http://w2.local:3128" });
  const proton = addProxyPool({ name: "proton-only", url: "http://p.local:3128" });
  configure("enforce", {
    [warpOne.id]: { adapter: "warp", lane: 1 },
    [warpTwo.id]: { adapter: "warp", lane: 2 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  });
  setProxyRotationStrategy("opencode", "round_robin");
  setWarpReadinessSnapshot({ fresh: true, nodes: [
    { node: 1, ready: true, state: "ready" },
    { node: 2, ready: true, state: "ready" },
  ]});
  await syncProtonReadiness({ probeFn: async () => new Response("203.0.113.10") });
  const until = Date.now() + 60000;
  markProxyPoolExhausted(warpOne.id, until);
  markProxyPoolExhausted(warpTwo.id, until);
  assert.deepEqual(planOpencodeHybridEntries("round_robin").map((entry) => entry.id), [proton.id]);

  const calls = [];
  setCustomExecutor({
    async execute({ proxyUrl }) {
      calls.push(proxyUrl);
      return ok();
    },
  });
  try {
    const response = await chat();
    assert.equal(response.status, 200);
  } finally {
    setCustomExecutor(null);
  }
  assert.deepEqual(calls, [proton.url]);
});

test("hybrid tidak melompati upstream 429 ke Proton", async () => {
  seed();
  const warp = addProxyPool({ name: "warp", url: "http://w.local:3128" });
  const proton = addProxyPool({ name: "proton", url: "http://p.local:3128" });
  configure("enforce", {
    [warp.id]: { adapter: "warp", lane: 1 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  });
  setProxyRotationStrategy("opencode", "round_robin");
  setWarpReadinessSnapshot({ fresh: true, nodes: [{ node: 1, ready: true, state: "ready" }] });
  await syncProtonReadiness({ probeFn: async () => new Response("203.0.113.9") });
  const calls = [];
  setCustomExecutor({
    async execute({ proxyUrl }) {
      calls.push(proxyUrl);
      return new Response(JSON.stringify({ error: { message: "retry later" } }), { status: 429 });
    },
  });
  try {
    const response = await chat();
    assert.equal(response.status, 429);
  } finally {
    setCustomExecutor(null);
  }
  assert.deepEqual(calls, [warp.url]);
});

test("hybrid mencoba semua node WARP ready sebelum Proton dan fallback ke cooldown terpendek saat semua cooldown", async () => {
  seed();
  resetOpencodeGate();
  const w1 = addProxyPool({ name: "warp-node-1", url: "http://127.0.0.1:3129" });
  const w2 = addProxyPool({ name: "warp-node-2", url: "http://127.0.0.1:3130" });
  const w3 = addProxyPool({ name: "warp-node-3", url: "http://127.0.0.1:3131" });
  const proton = addProxyPool({ name: "vpn-proton-1", url: "http://proton.local:3128" });
  configure("enforce", {
    [w1.id]: { adapter: "warp", lane: 1 },
    [w2.id]: { adapter: "warp", lane: 2 },
    [w3.id]: { adapter: "warp", lane: 3 },
    [proton.id]: { adapter: "proton", lane: "proton" },
  });
  setProxyRotationStrategy("opencode", "round_robin");
  const now = 10000;
  setWarpReadinessSnapshot({
    fresh: true,
    nodes: [
      { node: 1, ready: true, state: "ready", ipv6_prefix64: "2a09:bac5:1::/64", last_restart_ts: 100 },
      { node: 2, ready: true, state: "ready", ipv6_prefix64: "2a09:bac5:2::/64", last_restart_ts: 100 },
      { node: 3, ready: true, state: "ready", ipv6_prefix64: "2a09:bac5:3::/64", last_restart_ts: 100 },
    ],
  }, now);
  await syncProtonReadiness({ now, probeFn: async () => new Response("203.0.113.50") });

  const plan = planOpencodeHybridEntries("round_robin", now);
  assert.deepEqual(plan.map((e) => e.id), [w1.id, w2.id, w3.id, proton.id]);

  markProxyPoolExhausted(w1.id, now + 45000);
  markProxyPoolExhausted(w2.id, now + 15000);
  markProxyPoolExhausted(w3.id, now + 30000);
  markProxyPoolExhausted(proton.id, now + 3600000);
  const fallbackPlan = planOpencodeHybridEntries("round_robin", now);
  assert.deepEqual(fallbackPlan.map((e) => e.id), [w2.id, w3.id, w1.id, proton.id]);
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

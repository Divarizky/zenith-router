import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { app } from "../src/index.js";
import { initDb, addProxyPool } from "../src/db/index.js";
import { setSetting } from "../src/services/settings.js";
import { setCustomExecutor } from "../src/executors/base.js";
import {
  getOpencodeGateState,
  noteOpencodeGateRejection,
  opencodeGateKey,
  resetOpencodeGate,
} from "../src/services/opencodeGate.js";
import {
  getProxyPoolExhaustedState,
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
import { sessionPins } from "../src/services/sessionPin.js";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const READ_TOKEN = "warp-read-token-secret-9281";
const ENV_KEYS = [
  "WARP_POOL_READ_TOKEN",
  "WARP_POOL_NODES_TOKEN",
  "WARP_READ_TOKEN",
  "WARP_NODES_TOKEN",
  "WARP_POOL_ROTATE_TOKEN",
  "WARP_POOL_NODES_URL",
  "WARP_NODES_URL",
  "WARP_POOL_STATUS_URL",
];

function clearWarpEnv() {
  const saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  return () => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
}

function seed() {
  initDb(":memory:");
  resetProxyRotation();
  resetWarpReadinessSnapshot();
  resetProxyPoolExhausted();
  resetOpencodeGate();
  sessionPins.clear();
  setSetting("opencode_egress_policy", "legacy");
  setSetting("opencode_proxy_pool_ids", "[]");
}

function node(overrides = {}) {
  const port = overrides.port ?? 3129;
  return {
    id: overrides.id ?? `warp-node-${port - 3128}`,
    port,
    state: "ready",
    transport_state: "healthy",
    provider_state: "healthy",
    route_state: "ready",
    active_sessions: 0,
    sessions_valid: true,
    sessions_fresh: true,
    sessions_measured_at: NOW,
    latency_ms: 15,
    dns_ok: true,
    https_ok: true,
    generation: 1,
    health_age_seconds: 2,
    provider_age_seconds: 2,
    ...overrides,
  };
}

function payload(nodes, extra = {}) {
  return {
    snapshot_ts: NOW,
    summary: { total: nodes.length },
    nodes,
    routing: { eligible_order: nodes.map((item) => item.id).filter(Boolean) },
    ...extra,
  };
}

function addWarpPool(index, rotateUrl, { token = null, host = `warp-${index}.local`, name = null } = {}) {
  return addProxyPool({
    name: name || `warp-node-${index}`,
    url: `http://${host}:${3128 + index}`,
    rotate_url: rotateUrl,
    rotate_token: token,
  });
}

async function startServer(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const entry = { method: req.method, url: req.url, headers: req.headers, body };
    requests.push(entry);
    let reply;
    try {
      reply = await handler(entry, requests);
    } catch (err) {
      reply = { status: 500, body: { error: String(err?.message || err) } };
    }
    if (reply?.raw !== undefined) {
      res.writeHead(reply.status ?? 200, reply.headers ?? { "content-type": "application/json" });
      res.end(reply.raw);
      return;
    }
    res.writeHead(reply?.status ?? 200, reply?.headers ?? { "content-type": "application/json" });
    res.end(JSON.stringify(reply?.body ?? {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test("real HTTP /v1/nodes uses Bearer auth, orders healthy lanes by active_sessions, and never exposes the token", async () => {
  seed();
  const restoreEnv = clearWarpEnv();
  const server = await startServer(({ url, headers }) => {
    if (url === "/v1/nodes") {
      if (headers.authorization !== `Bearer ${READ_TOKEN}`) {
        return { status: 401, body: { error: "unauthorized" } };
      }
      return {
        status: 200,
        body: payload([
          node({ id: "warp-node-1", port: 3129, active_sessions: 5, last_error: `bad token ${READ_TOKEN}` }),
          node({ id: "warp-node-2", port: 3130, active_sessions: 0 }),
          node({ id: "warp-node-3", port: 3131, active_sessions: 1 }),
        ], {
          routing: { eligible_order: ["warp-node-1", "warp-node-3", "warp-node-2"] },
        }),
      };
    }
    return { status: 500, body: { error: "unexpected legacy call" } };
  });
  try {
    const p1 = addWarpPool(1, `${server.url}/rotate`, { token: READ_TOKEN, host: "warp-a.local" });
    const p2 = addWarpPool(2, `${server.url}/rotate`, { token: READ_TOKEN, host: "warp-b.local" });
    const p3 = addWarpPool(3, `${server.url}/rotate`, { token: READ_TOKEN, host: "warp-c.local" });

    assert.equal(await syncWarpReadiness(fetch, NOW), true);
    assert.deepEqual(server.requests.map((r) => r.url), ["/v1/nodes"]);
    assert.equal(server.requests[0].headers.authorization, `Bearer ${READ_TOKEN}`);

    const r1 = getWarpPoolReadiness(p1, NOW);
    const r2 = getWarpPoolReadiness(p2, NOW);
    const r3 = getWarpPoolReadiness(p3, NOW);
    assert.equal(r1.protocol, "v1");
    assert.equal(r1.eligible, true);
    assert.equal(r1.activeSessions, 5);
    assert.equal(r2.activeSessions, 0);
    assert.equal(r3.activeSessions, 1);
    assert.ok(!String(r1.lastError || "").includes(READ_TOKEN), "node error must be redacted");
    assert.ok(!JSON.stringify([r1, r2, r3]).includes(READ_TOKEN), "readiness must never expose the token");

    const plan = planProxyRotationEntries(
      "opencode",
      "round_robin",
      [p1.id, p2.id, p3.id],
      NOW
    );
    assert.deepEqual(plan.map((entry) => entry.id).slice(0, 3), [p2.id, p3.id, p1.id]);
  } finally {
    await server.close();
    restoreEnv();
  }
});

test("real HTTP /v1/nodes 401, 404, and 503 fall back to legacy /status", async () => {
  for (const nodesStatus of [401, 404, 503]) {
    seed();
    const restoreEnv = clearWarpEnv();
    const server = await startServer(({ url }) => {
      if (url === "/v1/nodes") return { status: nodesStatus, body: { error: "not available" } };
      if (url === "/status") {
        return {
          status: 200,
          body: { fresh: true, nodes: [{ node: 1, ready: true, state: "ready", observed_at: NOW }] },
        };
      }
      return { status: 404, body: {} };
    });
    try {
      const pool = addWarpPool(1, `${server.url}/rotate`, { token: READ_TOKEN });
      assert.equal(await syncWarpReadiness(fetch, NOW), true);
      assert.deepEqual(server.requests.map((r) => r.url), ["/v1/nodes", "/status"]);
      const readiness = getWarpPoolReadiness(pool, NOW);
      assert.equal(readiness.protocol, "legacy");
      assert.equal(readiness.loadAware, false);
      assert.equal(readiness.state, "ready");
      assert.deepEqual(
        planProxyRotationEntries("opencode", "round_robin", [pool.id], NOW).map((entry) => entry.id),
        [pool.id]
      );
    } finally {
      await server.close();
      restoreEnv();
    }
  }
});

test("real HTTP /v1/nodes 403/429 and malformed 200 never fall back to healthy legacy /status", async () => {
  for (const reply of [
    { status: 403, body: { error: "forbidden" } },
    { status: 429, headers: { "content-type": "application/json", "retry-after": "120" }, body: { error: "limited" } },
    { status: 200, raw: "{not valid json" },
  ]) {
    seed();
    const restoreEnv = clearWarpEnv();
    const server = await startServer(({ url }) => {
      if (url === "/v1/nodes") return reply;
      if (url === "/status") {
        return {
          status: 200,
          body: { fresh: true, nodes: [{ node: 1, ready: true, state: "ready", observed_at: NOW }] },
        };
      }
      return { status: 404, body: {} };
    });
    try {
      const pool = addWarpPool(1, `${server.url}/rotate`, { token: READ_TOKEN });
      assert.equal(await syncWarpReadiness(fetch, NOW), false);
      assert.deepEqual(server.requests.map((r) => r.url), ["/v1/nodes"]);
      const readiness = getWarpPoolReadiness(pool, NOW);
      assert.equal(readiness.protocol, "v1");
      assert.equal(readiness.loadAware, true);
      assert.equal(readiness.eligible, false);
      assert.deepEqual(planProxyRotationEntries("opencode", "round_robin", [pool.id], NOW), []);
    } finally {
      await server.close();
      restoreEnv();
    }
  }
});

test("v1 readiness filters drain, unhealthy, missing, stale, and invalid load without zero-normalizing", () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const origin = "http://warp-state.local:8405";
    const pools = [];
    for (let i = 1; i <= 10; i++) {
      pools.push(addWarpPool(i, `${origin}/rotate`, { host: `warp-state-${i}.local` }));
    }
    const nodes = [
      node({ id: "warp-node-1", port: 3129, active_sessions: 0 }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 5, route_state: "drain" }),
      node({ id: "warp-node-3", port: 3131, active_sessions: 0, state: "degraded" }),
      node({ id: "warp-node-4", port: 3132, active_sessions: 0, transport_state: "down" }),
      node({ id: "warp-node-5", port: 3133, active_sessions: null }),
      node({ id: "warp-node-6", port: 3134, active_sessions: 0, sessions_valid: false }),
      node({ id: "warp-node-7", port: 3135, active_sessions: 0, sessions_fresh: false }),
      node({
        id: "warp-node-8",
        port: 3136,
        active_sessions: 0,
        sessions_measured_at: NOW - 180000,
      }),
      node({ id: "warp-node-9", port: 3137, active_sessions: "2" }),
      (() => {
        const missing = node({ id: "warp-node-10", port: 3138 });
        delete missing.active_sessions;
        return missing;
      })(),
    ];
    assert.equal(setWarpReadinessSnapshot(payload(nodes), NOW, { origin }), true);

    const r1 = getWarpPoolReadiness(pools[0], NOW);
    assert.equal(r1.eligible, true);
    assert.equal(r1.activeSessions, 0, "explicit zero sessions is valid load");

    const r2 = getWarpPoolReadiness(pools[1], NOW);
    assert.equal(r2.eligible, false);
    assert.equal(r2.reason, "draining");

    for (const index of [2, 3, 4, 5, 6, 7, 8, 9]) {
      const readiness = getWarpPoolReadiness(pools[index], NOW);
      assert.equal(readiness.eligible, false, `node ${index + 1} must not be eligible`);
    }
    for (const index of [4, 8, 9]) {
      assert.equal(getWarpPoolReadiness(pools[index], NOW).activeSessions, null, `node ${index + 1} load must stay null`);
    }

    const plan = planProxyRotationEntries(
      "opencode",
      "round_robin",
      pools.map((pool) => pool.id),
      NOW
    );
    assert.deepEqual(plan.map((entry) => entry.id), [pools[0].id]);
  } finally {
    restoreEnv();
  }
});

test("v1 snapshot validation rejects host/origin mismatches, node identity conflicts, and invalid snapshot_ts", () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const originA = "http://host-a.local:8405";
    const originB = "http://host-b.local:8405";
    const a1 = addWarpPool(1, `${originA}/rotate`, { host: "host-a.local", name: "a-warp-node-1" });
    const b1 = addWarpPool(1, `${originB}/rotate`, { host: "host-b.local", name: "b-warp-node-1" });

    // Same node id/port on two hosts must remain isolated.
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 4 }),
    ]), NOW, { origin: originA }), true);
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 9 }),
    ]), NOW, { origin: originB }), true);
    assert.equal(getWarpPoolReadiness(a1, NOW).activeSessions, 4);
    assert.equal(getWarpPoolReadiness(b1, NOW).activeSessions, 9);

    // A payload whose declared host does not match the target origin must not
    // overwrite a healthy snapshot for the target host.
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 1 }),
    ], { host: "host-b.local:8405" }), NOW, { origin: originA }), false);
    assert.equal(getWarpPoolReadiness(a1, NOW).eligible, false);
    assert.equal(getWarpPoolReadiness(b1, NOW).activeSessions, 9, "other host snapshot stays intact");

    // Conflicting id node number vs port offset is skipped rather than guessed.
    const originC = "http://host-c.local:8405";
    const c1 = addWarpPool(1, `${originC}/rotate`, { host: "host-c.local", name: "c-warp-node-1" });
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3130, active_sessions: 0 }),
    ]), NOW, { origin: originC }), true);
    assert.equal(getWarpPoolReadiness(c1, NOW).eligible, false);

    // Node row claiming another host is skipped.
    const originD = "http://host-d.local:8405";
    const d1 = addWarpPool(1, `${originD}/rotate`, { host: "host-d.local", name: "d-warp-node-1" });
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 0, origin: originB }),
    ]), NOW, { origin: originD }), true);
    assert.equal(getWarpPoolReadiness(d1, NOW).eligible, false);

    // Missing/stale/future/invalid snapshot_ts is unverified.
    const originE = "http://host-e.local:8405";
    const e1 = addWarpPool(1, `${originE}/rotate`, { host: "host-e.local", name: "e-warp-node-1" });
    for (const bad of [
      (() => {
        const value = payload([node({ id: "warp-node-1", port: 3129 })]);
        delete value.snapshot_ts;
        return value;
      })(),
      payload([node({ id: "warp-node-1", port: 3129 })], { snapshot_ts: NOW - 200000 }),
      payload([node({ id: "warp-node-1", port: 3129 })], { snapshot_ts: NOW + 120000 }),
      payload([node({ id: "warp-node-1", port: 3129 })], { snapshot_ts: "not-a-date" }),
    ]) {
      assert.equal(setWarpReadinessSnapshot(bad, NOW, { origin: originE }), false);
      const readiness = getWarpPoolReadiness(e1, NOW);
      assert.equal(readiness.protocol, "v1");
      assert.equal(readiness.loadAware, true);
      assert.equal(readiness.eligible, false);
      assert.equal(readiness.stale, true);
    }
  } finally {
    restoreEnv();
  }
});

test("v1 load tie-break respects eligible_order priority and rotates fairly only among equal rank", () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const origin = "http://warp-tie.local:8405";
    const p1 = addWarpPool(1, `${origin}/rotate`, { host: "warp-tie-1.local" });
    const p2 = addWarpPool(2, `${origin}/rotate`, { host: "warp-tie-2.local" });
    const p3 = addWarpPool(3, `${origin}/rotate`, { host: "warp-tie-3.local" });
    const ids = [p1.id, p2.id, p3.id];

    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 2 }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 2 }),
      node({ id: "warp-node-3", port: 3131, active_sessions: 2 }),
    ], { routing: { eligible_order: ["warp-node-3", "warp-node-1", "warp-node-2"] } }), NOW, { origin }), true);

    for (let i = 0; i < 3; i++) {
      assert.deepEqual(
        planProxyRotationEntries("opencode", "round_robin", ids, NOW).map((entry) => entry.id),
        [p3.id, p1.id, p2.id],
        "eligible_order rank stays ahead of fair tie rotation"
      );
    }

    // Without eligible_order, equal load rotates deterministically across requests.
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 2 }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 2 }),
      node({ id: "warp-node-3", port: 3131, active_sessions: 2 }),
    ], { routing: { eligible_order: [] } }), NOW, { origin }), true);
    resetProxyRotation();
    const first = planProxyRotationEntries("opencode", "round_robin", ids, NOW).map((entry) => entry.id);
    const second = planProxyRotationEntries("opencode", "round_robin", ids, NOW).map((entry) => entry.id);
    assert.notDeepEqual(first, second);
    assert.deepEqual([...first].sort((a, b) => a - b), [...ids].sort((a, b) => a - b));
  } finally {
    restoreEnv();
  }
});

test("session lane affinity beats load order but never overrides cooldowns or readiness filtering", () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const origin = "http://warp-pin.local:8405";
    const p1 = addWarpPool(1, `${origin}/rotate`, { host: "warp-pin-1.local" });
    const p2 = addWarpPool(2, `${origin}/rotate`, { host: "warp-pin-2.local" });
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 1 }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 8 }),
    ], { routing: { eligible_order: ["warp-node-1", "warp-node-2"] } }), NOW, { origin }), true);

    assert.deepEqual(
      planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id], NOW).map((entry) => entry.id),
      [p1.id, p2.id]
    );

    sessionPins.setLane("opencode", "sess-pin", p2.id, null);
    assert.deepEqual(
      planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id], NOW, {
        sessionKey: "sess-pin",
      }).map((entry) => entry.id),
      [p2.id, p1.id],
      "pinned healthy lane stays first despite higher load"
    );

    markProxyPoolExhausted(p2, NOW + 120000, { at: NOW, source: "retry-after" });
    assert.deepEqual(
      planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id], NOW, {
        sessionKey: "sess-pin",
      }).map((entry) => entry.id),
      [p1.id, p2.id],
      "pinned lane in cooldown is moved behind healthy lanes"
    );

    markProxyPoolExhausted(p2, NOW + 120000, { at: NOW, source: "retry-after" });
    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 1 }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 0, route_state: "drain" }),
    ]), NOW, { origin }), true);
    assert.equal(isProxyPoolExhausted(p2.id, NOW + 1000), true);
    assert.deepEqual(
      planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id], NOW, {
        sessionKey: "sess-pin",
      }).map((entry) => entry.id),
      [p1.id],
      "draining lane is removed even when pinned"
    );
  } finally {
    restoreEnv();
  }
});

test("executor end-to-end lane affinity keeps a session on its lane when load changes", async () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const origin = "http://warp-exec.local:8405";
    const p1 = addWarpPool(1, `${origin}/rotate`, { host: "warp-exec-1.local" });
    const p2 = addWarpPool(2, `${origin}/rotate`, { host: "warp-exec-2.local" });
    setSetting("opencode_egress_policy", "require");
    setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id]));
    setProxyRotationStrategy("opencode", "round_robin");
    const liveNow = Date.now();
    setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 1, sessions_measured_at: liveNow }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 9, sessions_measured_at: liveNow }),
    ], {
      snapshot_ts: liveNow,
      routing: { eligible_order: ["warp-node-1", "warp-node-2"] },
    }), liveNow, { origin });

    const calls = [];
    setCustomExecutor({
      async execute({ proxyUrl }) {
        calls.push(proxyUrl);
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const chat = (sessionId) => app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": sessionId },
      body: JSON.stringify({ model: "opencode/big-pickle", messages: [{ role: "user", content: "hi" }] }),
    });
    try {
      assert.equal((await chat("lane-session-a")).status, 200);
      assert.equal(calls.at(-1), p1.url);
      assert.ok(sessionPins.laneSize() > 0, "successful proxied request records lane affinity");

      // p1 becomes much busier than p2; a new session prefers p2, the pinned
      // session stays on p1.
      const liveNow2 = Date.now();
      setWarpReadinessSnapshot(payload([
        node({ id: "warp-node-1", port: 3129, active_sessions: 90, sessions_measured_at: liveNow2 }),
        node({ id: "warp-node-2", port: 3130, active_sessions: 1, sessions_measured_at: liveNow2 }),
      ], {
        snapshot_ts: liveNow2,
        routing: { eligible_order: ["warp-node-2", "warp-node-1"] },
      }), liveNow2, { origin });

      assert.equal((await chat("lane-session-a")).status, 200);
      assert.equal(calls.at(-1), p1.url, "same session remains on its established lane");
      assert.equal((await chat("lane-session-b")).status, 200);
      assert.equal(calls.at(-1), p2.url, "new session picks the healthier lower-load lane");
    } finally {
      setCustomExecutor(null);
    }
  } finally {
    restoreEnv();
  }
});

test("require policy fails closed when every WARP lane is draining, and non-WARP pools stay unaffected", async () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const origin = "http://warp-strict.local:8405";
    const p1 = addWarpPool(1, `${origin}/rotate`, { host: "warp-strict-1.local" });
    const p2 = addWarpPool(2, `${origin}/rotate`, { host: "warp-strict-2.local" });
    const proton = addProxyPool({ name: "vpn-proton-1", url: "http://proton.local:3201" });
    setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 0, route_state: "drain" }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 0, route_state: "drain" }),
    ]), NOW, { origin });

    assert.deepEqual(
      planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id, proton.id], NOW).map((entry) => entry.id),
      [proton.id],
      "non-WARP provider pool is preserved while draining WARP lanes are excluded"
    );

    setSetting("opencode_egress_policy", "require");
    setSetting("opencode_proxy_pool_ids", JSON.stringify([p1.id, p2.id]));
    setProxyRotationStrategy("opencode", "round_robin");
    let calls = 0;
    setCustomExecutor({
      async execute() {
        calls += 1;
        return new Response("{}", { status: 200 });
      },
    });
    try {
      const res = await app.request("/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": "strict-session" },
        body: JSON.stringify({ model: "opencode/big-pickle", messages: [{ role: "user", content: "hi" }] }),
      });
      assert.equal(res.status, 503);
      assert.match(await res.text(), /proxy_required/);
      assert.equal(calls, 0, "no direct delivery occurs under require policy");
    } finally {
      setCustomExecutor(null);
    }
  } finally {
    restoreEnv();
  }
});


test("per-host read tokens come from matching pool rotate_token without cross-host leakage", async () => {
  seed();
  const restoreEnv = clearWarpEnv();
  const serverA = await startServer(({ headers }) => {
    if (headers.authorization !== "Bearer token-a") return { status: 401, body: { error: "bad token" } };
    return { status: 200, body: payload([node({ id: "warp-node-1", port: 3129, active_sessions: 0 })]) };
  });
  const serverB = await startServer(({ headers }) => {
    if (headers.authorization !== "Bearer token-b") return { status: 401, body: { error: "bad token" } };
    return { status: 200, body: payload([node({ id: "warp-node-1", port: 3129, active_sessions: 9 })]) };
  });
  try {
    const poolA = addProxyPool({
      name: "warp-node-1-a",
      url: "http://127.0.0.1:3129",
      rotate_url: `${serverA.url}/rotate`,
      rotate_token: "token-a",
    });
    const poolB = addProxyPool({
      name: "warp-node-1-b",
      url: "http://127.0.0.1:3129",
      rotate_url: `${serverB.url}/rotate`,
      rotate_token: "token-b",
    });
    assert.equal(await syncWarpReadiness(fetch, NOW), true);
    assert.equal(serverA.requests[0].headers.authorization, "Bearer token-a");
    assert.equal(serverB.requests[0].headers.authorization, "Bearer token-b");
    assert.equal(getWarpPoolReadiness(poolA, NOW).eligible, true);
    assert.equal(getWarpPoolReadiness(poolA, NOW).activeSessions, 0);
    assert.equal(getWarpPoolReadiness(poolB, NOW).eligible, true);
    assert.equal(getWarpPoolReadiness(poolB, NOW).activeSessions, 9);
  } finally {
    await serverA.close();
    await serverB.close();
    restoreEnv();
  }
});

test("v1 readiness refreshes never clear Retry-After/gate cooldowns or rotate provider identity", () => {
  seed();
  const restoreEnv = clearWarpEnv();
  try {
    const origin = "http://warp-cooldown.local:8405";
    const p1 = addWarpPool(1, `${origin}/rotate`, { host: "warp-cooldown-1.local" });
    const p2 = addWarpPool(2, `${origin}/rotate`, { host: "warp-cooldown-2.local" });
    markProxyPoolExhausted(p1, NOW + 120000, { at: NOW, source: "retry-after", retryAfterMs: 120000 });
    noteOpencodeGateRejection(opencodeGateKey(p1.url), {
      status: 429,
      shapeOk: true,
      error: "FreeUsageLimitError",
    }, NOW);
    assert.ok(getProxyPoolExhaustedState(p1.id, NOW + 1));
    assert.ok(getOpencodeGateState(opencodeGateKey(p1.url), NOW + 1));

    assert.equal(setWarpReadinessSnapshot(payload([
      node({ id: "warp-node-1", port: 3129, active_sessions: 0 }),
      node({ id: "warp-node-2", port: 3130, active_sessions: 5 }),
    ]), NOW, { origin }), true);

    assert.equal(isProxyPoolExhausted(p1.id, NOW + 1000), true, "quota cooldown must survive readiness refresh");
    assert.ok(getOpencodeGateState(opencodeGateKey(p1.url), NOW + 1000), "gate cooldown must survive readiness refresh");
    assert.deepEqual(
      planProxyRotationEntries("opencode", "round_robin", [p1.id, p2.id], NOW + 1000).map((entry) => entry.id),
      [p2.id, p1.id],
      "cooling-down lane stays behind healthy lane despite lower reported load"
    );
  } finally {
    restoreEnv();
  }
});

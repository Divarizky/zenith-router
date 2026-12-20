import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { initDb, addConnection, addProxyPool, updateProxyPool } from "../src/db/index.js";
import { app } from "../src/index.js";
import {
  PROXY_HEALTH_TTL_MS,
  getProxyHealth,
  listProxyPools,
  testProxyPool,
  resolveConnectionProxy,
} from "../src/services/proxyPools.js";
import { setCustomExecutor } from "../src/executors/base.js";

async function deadProxyUrl() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

function healthBadge(html, poolId) {
  const m = html.match(new RegExp(`data-proxy-health="${poolId}" data-health-state="([^"]+)"`));
  return m ? m[1] : null;
}

async function apiPool(poolId) {
  const res = await app.request("/api/proxies/status");
  assert.strictEqual(res.status, 200);
  const payload = await res.json();
  return payload.pools.find((p) => p.id === poolId);
}

test("proxy health - missing test is unknown and keeps active flag", async () => {
  initDb(":memory:");
  const pool = addProxyPool({ name: "belum-dites", url: "http://10.0.0.10:3128", is_active: 1 });

  assert.equal(getProxyHealth(pool).state, "unknown");
  const row = listProxyPools().find((p) => p.id === pool.id);
  assert.equal(row.healthState, "unknown");
  assert.equal(row.healthStale, false);
  assert.equal(row.is_active, 1);

  const html = await (await app.request("/dashboard/proxies")).text();
  assert.equal(healthBadge(html, pool.id), "unknown");
  assert.ok(html.includes("unknown (Belum dites)"), "label unknown tampil untuk tes yang belum ada");

  const api = await apiPool(pool.id);
  assert.equal(api.healthState, "unknown");
  assert.equal(api.is_active, true);
});

test("proxy health - fresh successful test is ok and does not change active flag", async () => {
  initDb(":memory:");
  const server = http.createServer((req, res) => {
    res.writeHead(403);
    res.end("nope");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const pool = addProxyPool({
    name: "segar-ok",
    url: `http://127.0.0.1:${server.address().port}`,
    is_active: 1,
  });

  try {
    const result = await testProxyPool(pool.id);
    assert.equal(result.ok, true);

    const row = listProxyPools().find((p) => p.id === pool.id);
    assert.equal(row.healthState, "ok");
    assert.equal(row.healthStale, false);
    assert.equal(row.is_active, 1);

    const html = await (await app.request("/dashboard/proxies")).text();
    assert.equal(healthBadge(html, pool.id), "ok");
    assert.ok(html.includes(">ok</span>"), "badge ok segar tampil");

    const api = await apiPool(pool.id);
    assert.equal(api.healthState, "ok");
    assert.equal(api.healthStale, false);
    assert.equal(api.is_active, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("proxy health - fresh failed test is error and keeps active flag and routing", async () => {
  initDb(":memory:");
  const url = await deadProxyUrl();
  const pool = addProxyPool({ name: "segar-error", url, is_active: 1 });

  const result = await testProxyPool(pool.id);
  assert.equal(result.ok, false);

  const row = listProxyPools().find((p) => p.id === pool.id);
  assert.equal(row.healthState, "error");
  assert.equal(row.healthStale, false);
  assert.equal(row.is_active, 1);

  const html = await (await app.request("/dashboard/proxies")).text();
  assert.equal(healthBadge(html, pool.id), "error");

  const api = await apiPool(pool.id);
  assert.equal(api.healthState, "error");
  assert.equal(api.last_test_ok, 0);
  assert.equal(api.is_active, true);

  const routed = resolveConnectionProxy({ proxy_pool_id: pool.id });
  assert.equal(routed.blocked, false);
  assert.equal(routed.proxyUrl, url, "status health tidak mengubah routing proxy aktif");
});

test("proxy health - expired success and failure become stale, preserving active and routing", async () => {
  initDb(":memory:");
  const okPool = addProxyPool({ name: "basi-ok", url: "http://10.0.0.11:3128", is_active: 1 });
  const errorPool = addProxyPool({ name: "basi-error", url: "http://10.0.0.12:3128", is_active: 1 });
  const now = Date.now();
  const old = now - PROXY_HEALTH_TTL_MS - 1000;
  updateProxyPool(okPool.id, {
    last_test_at: old,
    last_test_ok: 1,
    last_test_ms: 20,
    last_test_error: null,
  });
  updateProxyPool(errorPool.id, {
    last_test_at: old,
    last_test_ok: 0,
    last_test_ms: 8000,
    last_test_error: "connect ECONNREFUSED",
  });

  const rows = listProxyPools();
  for (const pool of [okPool, errorPool]) {
    const row = rows.find((p) => p.id === pool.id);
    assert.equal(row.healthState, "stale", `pool ${pool.name} kedaluwarsa`);
    assert.equal(row.healthStale, true);
    assert.equal(row.is_active, 1, "TTL tidak menonaktifkan proxy");
  }

  const html = await (await app.request("/dashboard/proxies")).text();
  assert.equal(healthBadge(html, okPool.id), "stale");
  assert.equal(healthBadge(html, errorPool.id), "stale");
  assert.ok(html.includes("stale (Kedaluwarsa)"), "label stale tampil");
  assert.ok(html.includes("stale (kedaluwarsa, perlu dites ulang)"), "detail stale tampil");

  for (const pool of [okPool, errorPool]) {
    const api = await apiPool(pool.id);
    assert.equal(api.healthState, "stale");
    assert.equal(api.healthStale, true);
    assert.equal(api.is_active, true);
    const routed = resolveConnectionProxy({ proxy_pool_id: pool.id });
    assert.equal(routed.blocked, false);
    assert.equal(routed.proxyUrl, pool.url, "routing proxy aktif tetap berjalan saat health stale");
  }
});

test("proxy health - TTL boundary and custom now", () => {
  const pool = { last_test_at: 1_000_000, last_test_ok: 1 };
  assert.equal(getProxyHealth(pool, 1_000_000 + PROXY_HEALTH_TTL_MS).state, "ok");
  assert.equal(getProxyHealth(pool, 1_000_000 + PROXY_HEALTH_TTL_MS + 1).state, "stale");
  assert.equal(getProxyHealth({ ...pool, last_test_ok: 0 }, 1_000_001).state, "error");
  assert.equal(getProxyHealth({ last_test_at: null, last_test_ok: 1 }, 1_000_001).state, "unknown");
});

test("proxy health - stale pool still routes bound account traffic through proxy", async () => {
  initDb(":memory:");
  const pool = addProxyPool({ name: "basi-rute", url: "http://10.0.0.13:3128", is_active: 1 });
  updateProxyPool(pool.id, {
    last_test_at: Date.now() - PROXY_HEALTH_TTL_MS - 1000,
    last_test_ok: 1,
    last_test_ms: 15,
    last_test_error: null,
  });
  addConnection({
    provider: "glm",
    name: "Akun Basi",
    credentials: { api_key: "k" },
    proxy_pool_id: pool.id,
  });

  const seen = [];
  setCustomExecutor({
    async execute({ proxyUrl }) {
      seen.push(proxyUrl);
      return new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });
  try {
    const res = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "glm/glm-4-flash",
        messages: [{ role: "user", content: "hi" }],
      }),
    });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(seen, [pool.url], "akun tetap memakai proxy walau health stale");
  } finally {
    setCustomExecutor(null);
  }
});

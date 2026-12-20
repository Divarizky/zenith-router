import test from "node:test";
import assert from "node:assert/strict";
import { PROXY_HEALTH_TTL_MS } from "../src/services/proxyPools/pools.js";
import {
  ADMIN_STATES,
  MANUAL_TEST_STATES,
  RUNTIME_HEALTH_STATES,
  DEFAULT_RUNTIME_HEALTH_OPTIONS,
  normalizeRuntimeState,
  resolveAdministrativeState,
  resolveManualTestState,
  combineProxyHealthView,
  createRuntimeHealthCache,
} from "../src/services/proxyPools/runtimeHealthCache.js";

test("default options match specification", () => {
  assert.deepEqual(DEFAULT_RUNTIME_HEALTH_OPTIONS, {
    refreshMs: 10_000,
    ttlMs: 30_000,
    apiTimeoutMs: 2_000,
    jitterRatio: 0.2,
  });
});

test("separates administrative, manual test, and runtime health states", () => {
  const now = 1_000_000;
  const enabledOkPool = {
    id: 1,
    name: "warp-1",
    is_active: 1,
    last_test_at: now - 1_000,
    last_test_ok: 1,
  };
  const disabledFailedPool = {
    id: 2,
    name: "warp-2",
    is_active: 0,
    last_test_at: now - 1_000,
    last_test_ok: 0,
  };
  const stalePool = {
    id: 3,
    name: "warp-3",
    is_active: 1,
    last_test_at: now - PROXY_HEALTH_TTL_MS - 1,
    last_test_ok: 1,
  };
  const untestedPool = {
    id: 4,
    name: "warp-4",
    is_active: 1,
    last_test_at: null,
  };

  assert.equal(resolveAdministrativeState(enabledOkPool), ADMIN_STATES.ENABLED);
  assert.equal(resolveAdministrativeState(disabledFailedPool), ADMIN_STATES.DISABLED);

  assert.equal(resolveManualTestState(enabledOkPool, now), MANUAL_TEST_STATES.SUCCESS);
  assert.equal(resolveManualTestState(disabledFailedPool, now), MANUAL_TEST_STATES.FAILED);
  assert.equal(resolveManualTestState(stalePool, now), MANUAL_TEST_STATES.STALE);
  assert.equal(resolveManualTestState(untestedPool, now), MANUAL_TEST_STATES.UNKNOWN);

  assert.equal(normalizeRuntimeState("healthy"), RUNTIME_HEALTH_STATES.HEALTHY);
  assert.equal(normalizeRuntimeState("DEGRADED"), RUNTIME_HEALTH_STATES.DEGRADED);
  assert.equal(normalizeRuntimeState("unhealthy"), RUNTIME_HEALTH_STATES.UNHEALTHY);
  assert.equal(normalizeRuntimeState("draining"), RUNTIME_HEALTH_STATES.DRAINING);
  assert.equal(normalizeRuntimeState("maintenance"), RUNTIME_HEALTH_STATES.MAINTENANCE);
  assert.equal(normalizeRuntimeState("bogus"), RUNTIME_HEALTH_STATES.UNKNOWN);
  assert.equal(normalizeRuntimeState(null), RUNTIME_HEALTH_STATES.UNKNOWN);

  // Disabled pool can still show fresh manual success and runtime HEALTHY independently
  const view = combineProxyHealthView(
    { ...enabledOkPool, is_active: 0 },
    { state: "HEALTHY", fetchedAt: now - 500, ttlMs: 30_000 },
    now
  );
  assert.equal(view.isActive, false);
  assert.equal(view.adminState, ADMIN_STATES.DISABLED);
  assert.equal(view.manualTestState, MANUAL_TEST_STATES.SUCCESS);
  assert.equal(view.runtimeState, RUNTIME_HEALTH_STATES.HEALTHY);
  assert.equal(view.runtimeStale, false);
});

test("combineProxyHealthView returns UNKNOWN when runtimeEntry is missing or expired", () => {
  const now = 2_000_000;
  const pool = {
    id: 10,
    name: "warp-10",
    is_active: 1,
    last_test_at: now - 5_000,
    last_test_ok: 1,
  };

  const missingView = combineProxyHealthView(pool, null, now);
  assert.equal(missingView.adminState, ADMIN_STATES.ENABLED);
  assert.equal(missingView.manualTestState, MANUAL_TEST_STATES.SUCCESS);
  assert.equal(missingView.runtimeState, RUNTIME_HEALTH_STATES.UNKNOWN);
  assert.equal(missingView.runtimeStale, false);

  const expiredView = combineProxyHealthView(
    pool,
    { state: "HEALTHY", fetchedAt: now - 30_001, ttlMs: 30_000 },
    now
  );
  assert.equal(expiredView.adminState, ADMIN_STATES.ENABLED);
  assert.equal(expiredView.manualTestState, MANUAL_TEST_STATES.SUCCESS);
  assert.equal(expiredView.runtimeState, RUNTIME_HEALTH_STATES.UNKNOWN);
  assert.equal(expiredView.runtimeStale, true);
  assert.equal(expiredView.runtimeAgeMs, 30_001);
});

test("caches /v1/nodes responses with optional Bearer auth and never leaks token", async () => {
  let currentNow = 10_000;
  const requests = [];
  const secretToken = "super-secret-bearer-token-123";

  const cache = createRuntimeHealthCache({
    baseUrl: "http://warp.local:8080/",
    authToken: secretToken,
    now: () => currentNow,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          nodes: [
            { id: "node-a", state: "HEALTHY" },
            { id: "node-b", status: "draining" },
            { name: "node-c", health: "MAINTENANCE" },
          ],
        }),
      };
    },
  });

  const result = await cache.refresh();
  assert.equal(result.ok, true);
  assert.equal(result.count, 3);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://warp.local:8080/v1/nodes");
  assert.equal(requests[0].init.headers.Authorization, `Bearer ${secretToken}`);

  assert.equal(cache.getNodeEntry("node-a").state, RUNTIME_HEALTH_STATES.HEALTHY);
  assert.equal(cache.getNodeEntry("node-b").state, RUNTIME_HEALTH_STATES.DRAINING);
  assert.equal(cache.getNodeEntry("node-c").state, RUNTIME_HEALTH_STATES.MAINTENANCE);
  assert.equal(cache.getNodeEntry("node-missing").state, RUNTIME_HEALTH_STATES.UNKNOWN);

  // Status never exposes authToken
  const statusJson = JSON.stringify(cache.getStatus());
  assert.equal(statusJson.includes(secretToken), false);

  // At exact TTL boundary entry is still valid
  currentNow = 10_000 + 30_000;
  assert.equal(cache.getNodeEntry("node-a").state, RUNTIME_HEALTH_STATES.HEALTHY);
  assert.equal(cache.getNodeEntry("node-a").stale, false);

  // Past TTL boundary entry returns UNKNOWN and stale=true
  currentNow = 10_000 + 30_001;
  const expired = cache.getNodeEntry("node-a");
  assert.equal(expired.state, RUNTIME_HEALTH_STATES.UNKNOWN);
  assert.equal(expired.stale, true);
  assert.equal(expired.ageMs, 30_001);
});

test("API failure and timeout never throw, never expose secret, and preserve TTL behavior", async () => {
  let currentNow = 50_000;
  const secretToken = "top-secret-xyz";
  let mode = "ok";

  const cache = createRuntimeHealthCache({
    baseUrl: "http://warp.local:8080",
    authToken: secretToken,
    apiTimeoutMs: 50,
    now: () => currentNow,
    fetchImpl: async (_url, init) => {
      if (mode === "ok") {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: "node-1", state: "DEGRADED" }],
        };
      }
      if (mode === "http500") {
        return { ok: false, status: 500 };
      }
      if (mode === "secretError") {
        throw new Error(`failed with token ${secretToken}`);
      }
      // timeout mode: wait for abort signal
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(init.signal.reason || new Error("aborted"));
        });
      });
    },
  });

  // Seed cache
  assert.equal((await cache.refresh()).ok, true);
  assert.equal(cache.getNodeEntry("node-1").state, RUNTIME_HEALTH_STATES.DEGRADED);

  // HTTP 500 keeps previous entry until TTL expires
  mode = "http500";
  const httpErr = await cache.refresh();
  assert.equal(httpErr.ok, false);
  assert.equal(httpErr.error, "http_500");
  assert.equal(cache.getNodeEntry("node-1").state, RUNTIME_HEALTH_STATES.DEGRADED);

  // Thrown error redacts secret
  mode = "secretError";
  const secErr = await cache.refresh();
  assert.equal(secErr.ok, false);
  assert.equal(secErr.error.includes(secretToken), false);
  assert.ok(secErr.error.includes("[REDACTED]"));

  // Timeout does not throw
  mode = "timeout";
  const timeoutErr = await cache.refresh();
  assert.equal(timeoutErr.ok, false);
  assert.ok(timeoutErr.error.includes("runtime_health_timeout_50ms"));

  // Once TTL passes, entry returns UNKNOWN
  currentNow = 50_000 + 30_001;
  assert.equal(cache.getNodeEntry("node-1").state, RUNTIME_HEALTH_STATES.UNKNOWN);
  assert.equal(cache.getNodeEntry("node-1").stale, true);
});

test("computes bounded refresh jitter around refreshMs", () => {
  const low = createRuntimeHealthCache({
    baseUrl: "http://warp.local:8080",
    refreshMs: 10_000,
    jitterRatio: 0.2,
    random: () => 0,
  });
  const mid = createRuntimeHealthCache({
    baseUrl: "http://warp.local:8080",
    refreshMs: 10_000,
    jitterRatio: 0.2,
    random: () => 0.5,
  });
  const high = createRuntimeHealthCache({
    baseUrl: "http://warp.local:8080",
    refreshMs: 10_000,
    jitterRatio: 0.2,
    random: () => 1,
  });

  assert.equal(low.getNextRefreshDelay(), 8_000);
  assert.equal(mid.getNextRefreshDelay(), 10_000);
  assert.equal(high.getNextRefreshDelay(), 12_000);
});

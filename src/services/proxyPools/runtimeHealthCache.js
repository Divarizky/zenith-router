import { getProxyHealth, getProxyHealthState } from "./pools.js";

export const ADMIN_STATES = Object.freeze({
  ENABLED: "enabled",
  DISABLED: "disabled",
});

export const MANUAL_TEST_STATES = Object.freeze({
  SUCCESS: "success",
  FAILED: "failed",
  STALE: "stale",
  UNKNOWN: "unknown",
});

export const RUNTIME_HEALTH_STATES = Object.freeze({
  HEALTHY: "HEALTHY",
  DEGRADED: "DEGRADED",
  UNHEALTHY: "UNHEALTHY",
  DRAINING: "DRAINING",
  MAINTENANCE: "MAINTENANCE",
  UNKNOWN: "UNKNOWN",
});

export const DEFAULT_RUNTIME_HEALTH_OPTIONS = Object.freeze({
  refreshMs: 10_000,
  ttlMs: 30_000,
  apiTimeoutMs: 2_000,
  jitterRatio: 0.2,
});

const VALID_RUNTIME_STATES = new Set(Object.values(RUNTIME_HEALTH_STATES));

export function normalizeRuntimeState(rawState) {
  if (typeof rawState !== "string") return RUNTIME_HEALTH_STATES.UNKNOWN;
  const normalized = rawState.trim().toUpperCase();
  return VALID_RUNTIME_STATES.has(normalized)
    ? normalized
    : RUNTIME_HEALTH_STATES.UNKNOWN;
}

export function resolveAdministrativeState(pool) {
  return Number(pool?.is_active) === 1
    ? ADMIN_STATES.ENABLED
    : ADMIN_STATES.DISABLED;
}

export function resolveManualTestState(pool, now = Date.now()) {
  const raw = getProxyHealthState(pool, now);
  if (raw === "ok") return MANUAL_TEST_STATES.SUCCESS;
  if (raw === "error") return MANUAL_TEST_STATES.FAILED;
  if (raw === "stale") return MANUAL_TEST_STATES.STALE;
  return MANUAL_TEST_STATES.UNKNOWN;
}

function sanitizeErrorMessage(err, authToken) {
  let message = String(err?.message || err || "unknown_error");
  if (authToken) {
    message = message.split(authToken).join("[REDACTED]");
  }
  return message;
}

function parseNodesPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.nodes)) return payload.nodes;
  if (payload && Array.isArray(payload.data)) return payload.data;
  return [];
}

function computeNextRefreshDelay(refreshMs, jitterRatio, randomFn = Math.random) {
  const ratio = Math.max(0, Math.min(1, Number(jitterRatio) || 0));
  const r = Number(randomFn());
  const centered = (Number.isFinite(r) ? r : 0.5) * 2 - 1;
  return Math.max(1, Math.round(refreshMs * (1 + centered * ratio)));
}

function normalizeNodeId(node) {
  const raw = node?.id ?? node?.nodeId ?? node?.name ?? null;
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  return text || null;
}

function isRuntimeEntryExpired(entry, now, fallbackTtlMs) {
  if (!entry) return false;
  if (entry.stale === true) return true;
  const fetchedAt = Number(entry.fetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return false;
  const ttlMs = Number(entry.ttlMs ?? fallbackTtlMs);
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
  return Math.max(0, Number(now) - fetchedAt) > ttlMs;
}

/**
 * Combines administrative state, manual test state, and runtime health state
 * into a single view object for dashboards and consumers without collapsing
 * the three independent dimensions into one flag.
 */
export function combineProxyHealthView(pool, runtimeEntry = null, now = Date.now()) {
  const adminState = resolveAdministrativeState(pool);
  const manualHealth = getProxyHealth(pool, now);
  const manualTestState = resolveManualTestState(pool, now);

  let runtimeState = RUNTIME_HEALTH_STATES.UNKNOWN;
  let runtimeStale = false;
  let runtimeFetchedAt = null;
  let runtimeAgeMs = null;

  if (runtimeEntry && typeof runtimeEntry === "object") {
    const fetchedAt = Number(runtimeEntry.fetchedAt);
    const hasFetchedAt = Number.isFinite(fetchedAt) && fetchedAt > 0;
    runtimeFetchedAt = hasFetchedAt ? fetchedAt : null;
    runtimeAgeMs = hasFetchedAt ? Math.max(0, Number(now) - fetchedAt) : null;

    if (isRuntimeEntryExpired(runtimeEntry, now, DEFAULT_RUNTIME_HEALTH_OPTIONS.ttlMs)) {
      runtimeState = RUNTIME_HEALTH_STATES.UNKNOWN;
      runtimeStale = true;
    } else {
      runtimeState = normalizeRuntimeState(runtimeEntry.state ?? runtimeEntry.status);
      runtimeStale = false;
    }
  }

  return {
    poolId: pool?.id ?? null,
    name: pool?.name ?? null,
    isActive: adminState === ADMIN_STATES.ENABLED,
    adminState,
    manualTestState,
    manualTest: manualHealth,
    runtimeState,
    runtimeStale,
    runtimeFetchedAt,
    runtimeAgeMs,
  };
}

/**
 * Creates a cache for WARP `/v1/nodes` runtime health responses.
 * Errors or timeouts never throw and never mark pools failed; missing or
 * expired entries return `UNKNOWN`.
 */
export function createRuntimeHealthCache({
  baseUrl,
  authToken = null,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  random = Math.random,
  refreshMs = DEFAULT_RUNTIME_HEALTH_OPTIONS.refreshMs,
  ttlMs = DEFAULT_RUNTIME_HEALTH_OPTIONS.ttlMs,
  apiTimeoutMs = DEFAULT_RUNTIME_HEALTH_OPTIONS.apiTimeoutMs,
  jitterRatio = DEFAULT_RUNTIME_HEALTH_OPTIONS.jitterRatio,
} = {}) {
  const cleanBaseUrl = baseUrl ? String(baseUrl).replace(/\/+$/, "") : "";
  const cleanToken = authToken ? String(authToken).trim() : "";
  const cfg = {
    refreshMs: Math.max(1, Number(refreshMs) || DEFAULT_RUNTIME_HEALTH_OPTIONS.refreshMs),
    ttlMs: Math.max(1, Number(ttlMs) || DEFAULT_RUNTIME_HEALTH_OPTIONS.ttlMs),
    apiTimeoutMs: Math.max(1, Number(apiTimeoutMs) || DEFAULT_RUNTIME_HEALTH_OPTIONS.apiTimeoutMs),
    jitterRatio: Math.max(0, Math.min(1, Number(jitterRatio ?? DEFAULT_RUNTIME_HEALTH_OPTIONS.jitterRatio))),
  };

  const entries = new Map();
  let lastFetchedAt = null;
  let lastError = null;
  let timer = null;
  let stopped = true;

  function buildHeaders() {
    const headers = { Accept: "application/json" };
    if (cleanToken) {
      headers.Authorization = `Bearer ${cleanToken}`;
    }
    return headers;
  }

  function makeUnknownEntry(stale = false, fetchedAt = null, ageMs = null) {
    return {
      state: RUNTIME_HEALTH_STATES.UNKNOWN,
      stale,
      fetchedAt,
      ageMs,
      ttlMs: cfg.ttlMs,
    };
  }

  async function refresh() {
    if (!cleanBaseUrl) {
      lastError = "missing_base_url";
      return { ok: false, error: lastError, count: entries.size };
    }
    if (typeof fetchImpl !== "function") {
      lastError = "missing_fetch";
      return { ok: false, error: lastError, count: entries.size };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort(new Error(`runtime_health_timeout_${cfg.apiTimeoutMs}ms`));
    }, cfg.apiTimeoutMs);

    const startedAt = Number(now());
    try {
      const res = await fetchImpl(`${cleanBaseUrl}/v1/nodes`, {
        method: "GET",
        headers: buildHeaders(),
        signal: controller.signal,
      });

      if (!res?.ok) {
        lastError = `http_${res?.status ?? "error"}`;
        return { ok: false, error: lastError, count: entries.size };
      }

      const payload = await res.json();
      const nodes = parseNodesPayload(payload);
      const fetchedAt = Number(now());
      let updated = 0;

      for (const node of nodes) {
        const id = normalizeNodeId(node);
        if (!id) continue;
        const rawState = node?.state ?? node?.status ?? node?.health ?? null;
        entries.set(id, {
          id,
          state: normalizeRuntimeState(rawState),
          fetchedAt,
          ttlMs: cfg.ttlMs,
        });
        updated++;
      }

      lastFetchedAt = fetchedAt;
      lastError = null;
      return { ok: true, count: updated, fetchedAt, durationMs: Math.max(0, fetchedAt - startedAt) };
    } catch (err) {
      lastError = sanitizeErrorMessage(err, cleanToken);
      return { ok: false, error: lastError, count: entries.size };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  function getNodeEntry(nodeId, currentNow = now()) {
    const id = String(nodeId ?? "").trim();
    if (!id) return makeUnknownEntry(false, null, null);
    const entry = entries.get(id);
    if (!entry) return makeUnknownEntry(false, null, null);

    const ageMs = Math.max(0, Number(currentNow) - entry.fetchedAt);
    if (ageMs > cfg.ttlMs) {
      return makeUnknownEntry(true, entry.fetchedAt, ageMs);
    }
    return {
      ...entry,
      stale: false,
      ageMs,
    };
  }

  function getSnapshot(currentNow = now()) {
    const out = {};
    for (const id of entries.keys()) {
      out[id] = getNodeEntry(id, currentNow);
    }
    return out;
  }

  function getNextRefreshDelay() {
    return computeNextRefreshDelay(cfg.refreshMs, cfg.jitterRatio, random);
  }

  function getStatus() {
    return {
      lastFetchedAt,
      lastError,
      entryCount: entries.size,
      ...cfg,
    };
  }

  function scheduleNext() {
    if (stopped) return;
    const delay = getNextRefreshDelay();
    timer = setTimeout(async () => {
      await refresh();
      scheduleNext();
    }, delay);
    if (typeof timer?.unref === "function") timer.unref();
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    scheduleNext();
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return {
    refresh,
    getNodeEntry,
    getSnapshot,
    getNextRefreshDelay,
    getStatus,
    start,
    stop,
  };
}

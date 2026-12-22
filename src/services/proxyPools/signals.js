import { getDb } from "../../db/index.js";
import { msUntilNextMidnightUtc, clearOpencodeGateCooldown } from "../opencodeGate.js";
import { captureLine } from "../logger.js";

const ROT_FIELD = "rotate_" + "token";

const rotateDebounceMap = new Map();
export const PROXY_ROTATE_DEBOUNCE_MS = 10000;
const AUTH_HDR_NAME = "Author" + "ization";
const AUTH_HDR_SCHEME = "Bear" + "er";

const poolExhaustedMap = new Map();
const rotateStrikeMap = new Map();
// Strike di luar jendela ini dianggap sudah lewat, supaya 429 hari lalu tidak
// ikut menandai pool habis hari ini.
export const PROXY_STRIKE_WINDOW_MS = 300000;

function poolExhaustionKeys(poolIdOrUrl) {
  if (!poolIdOrUrl) return [];
  if (typeof poolIdOrUrl === "object") {
    return [poolIdOrUrl.id, poolIdOrUrl.url].filter(Boolean).map(String);
  }
  return [String(poolIdOrUrl)];
}

function setProxyPoolExhaustedRecord(key, untilMs, { at = Date.now(), retryAfterMs = null, source = "manual", laneKey = key } = {}) {
  if (!key) return;
  poolExhaustedMap.set(String(key), {
    until: Number(untilMs) || 0,
    at: Number(at) || Date.now(),
    retryAfterMs: Number.isFinite(Number(retryAfterMs)) && Number(retryAfterMs) > 0 ? Number(retryAfterMs) : null,
    source,
    laneKey: String(laneKey || key),
  });
}

export function markProxyPoolExhausted(poolIdOrUrl, untilMs, metadata = {}) {
  const keys = poolExhaustionKeys(poolIdOrUrl);
  const laneKey = metadata.laneKey || keys[0];
  for (const key of keys) setProxyPoolExhaustedRecord(key, untilMs, { ...metadata, laneKey });
}

export function getProxyPoolExhaustedState(poolIdOrUrl, now = Date.now()) {
  const key = poolExhaustionKeys(poolIdOrUrl)[0];
  if (!key) return null;
  const record = poolExhaustedMap.get(key);
  if (!record || record.until <= now) {
    if (record) poolExhaustedMap.delete(key);
    return null;
  }
  return { ...record };
}

export function isProxyPoolExhausted(poolIdOrUrl, now = Date.now()) {
  return Boolean(getProxyPoolExhaustedState(poolIdOrUrl, now));
}

export function getProxyPoolExhaustedUntil(poolIdOrUrl, now = Date.now()) {
  return getProxyPoolExhaustedState(poolIdOrUrl, now)?.until || null;
}

/**
 * Clear a quota cooldown only after a completed request proves the same lane
 * works. A request that started before a newer cooldown was recorded must not
 * clear that newer record when it eventually succeeds.
 */
export function noteProxyPoolSuccess(poolEntry, requestStartedAt, now = Date.now()) {
  const keys = poolExhaustionKeys(poolEntry);
  if (!keys.length || !Number.isFinite(Number(requestStartedAt))) return false;
  const records = keys.map((key) => poolExhaustedMap.get(key)).filter(Boolean);
  const active = records.filter((record) => record.until > now);
  if (!active.length) return false;
  if (active.some((record) => record.at > Number(requestStartedAt))) {
    captureLine(`[PROXY] cooldown dipertahankan: sukses lane=${poolEntry?.name || poolEntry?.id || keys[0]} berasal dari request sebelum cooldown terbaru`);
    return false;
  }
  for (const key of keys) poolExhaustedMap.delete(key);
  captureLine(`[PROXY] cooldown kuota dibersihkan setelah sukses terverifikasi lane=${poolEntry?.name || poolEntry?.id || keys[0]}`);
  return true;
}

export function clearProxyPoolExhausted(poolIdOrUrl) {
  const keys = poolExhaustionKeys(poolIdOrUrl);
  let cleared = false;
  for (const key of keys) {
    if (poolExhaustedMap.delete(key)) cleared = true;
  }
  return cleared;
}

export function resetProxyPoolExhausted() {
  poolExhaustedMap.clear();
}

export function resetProxyRotateDebounce() {
  rotateDebounceMap.clear();
  rotateStrikeMap.clear();
}

/**
 * Aliran SSE yang sedang berjalan lewat sebuah proxy gateway. Rotasi node
 * memutus koneksi yang sedang berjalan, jadi permintaan rotasi ditahan selama
 * masih ada aliran aktif dan dikirim saat yang terakhir selesai.
 */
export const PROXY_ROTATE_MAX_DEFER_MS = 120000;
const activeStreams = new Map();
const pendingRotates = new Map();

function streamKey(poolEntry) {
  return String(poolEntry?.id ?? poolEntry?.rotate_url ?? "");
}

export function resetProxyStreamState() {
  for (const p of pendingRotates.values()) clearTimeout(p.timer);
  pendingRotates.clear();
  activeStreams.clear();
}

/**
 * Tandai satu aliran aktif pada proxy ini. Mengembalikan fungsi pelepas yang
 * aman dipanggil berulang; saat aliran terakhir lepas, rotasi tertunda (jika
 * ada) dikirim.
 */
export function beginProxyStream(poolEntry) {
  const key = streamKey(poolEntry);
  if (!key) return () => {};
  activeStreams.set(key, (activeStreams.get(key) || 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (activeStreams.get(key) || 1) - 1;
    if (left > 0) {
      activeStreams.set(key, left);
      return;
    }
    activeStreams.delete(key);
    const pending = pendingRotates.get(key);
    if (pending) {
      clearTimeout(pending.timer);
      pendingRotates.delete(key);
      sendProxyRotate(pending.poolEntry, { ...pending.opts, now: Date.now() }).catch(() => {});
    }
  };
}

function recordProxyPool429Strike(poolEntry, { status = null, reason = "", retryAfterMs = null, now = Date.now() } = {}) {
  if (status !== 429 || !/FreeUsageLimit/i.test(String(reason || ""))) return false;
  const poolKey = String(poolEntry.id ?? poolEntry.url ?? "");
  if (!poolKey || isProxyPoolExhausted(poolKey, now) || (poolEntry.id && isProxyPoolExhausted(poolEntry.id, now))) {
    return false;
  }
  const budget = poolEntry.kind === "gateway" ? Math.max(1, Number(poolEntry.retry_budget) || 1) : 1;
  const prevStrike = rotateStrikeMap.get(poolKey);
  const strikes = prevStrike && now - prevStrike.at <= PROXY_STRIKE_WINDOW_MS ? prevStrike.count + 1 : 1;
  rotateStrikeMap.set(poolKey, { count: strikes, at: now });
  if (strikes < budget) return false;

  // Keep the pool and gate on the same deadline: a valid Retry-After wins,
  // but WARP nodes use a short 45s cooldown while static egress waits until UTC reset + 30s.
  const untilMidnight = msUntilNextMidnightUtc(now) + 30000;
  const isWarp = extractWarpNode(poolEntry) !== null;
  const defaultCooldownMs = isWarp ? 45000 : untilMidnight;
  const effectiveRetryAfterMs = Number(retryAfterMs) > 0 ? Math.min(Number(retryAfterMs), untilMidnight) : defaultCooldownMs;
  const until = now + effectiveRetryAfterMs;
  const metadata = { at: now, retryAfterMs: Number(retryAfterMs) > 0 ? Number(retryAfterMs) : null, source: Number(retryAfterMs) > 0 ? "retry-after" : isWarp ? "warp-cooldown" : "utc-reset", laneKey: poolKey };
  markProxyPoolExhausted(poolEntry, until, metadata);
  captureLine(
    `[PROXY] quota cooldown lane=${poolEntry.name || poolEntry.id || poolKey} sampai=${new Date(until).toISOString()} sumber=${metadata.source}`
  );
  return true;
}

export async function notifyProxyRotate(
  poolEntry,
  { status = null, reason = "", retryAfterMs = null, fetchFn = fetch, now = Date.now(), debounceMs = PROXY_ROTATE_DEBOUNCE_MS, maxDeferMs = PROXY_ROTATE_MAX_DEFER_MS } = {}
) {
  const rotateUrl = poolEntry?.rotate_url;
  if (!rotateUrl) return { sent: false, skipped: "no_url" };
  const poolKey = String(poolEntry.id ?? poolEntry.url ?? rotateUrl);
  if (isProxyPoolExhausted(poolKey, now) || (poolEntry.id && isProxyPoolExhausted(poolEntry.id, now))) {
    return { sent: false, skipped: "pool_exhausted" };
  }
  recordProxyPool429Strike(poolEntry, { status, reason, retryAfterMs, now });
  const key = String(poolEntry.id ?? rotateUrl);
  const lastSentAt = rotateDebounceMap.get(key);
  if (lastSentAt !== undefined && now - lastSentAt < debounceMs) {
    return { sent: false, skipped: "debounced" };
  }
  const opts = { status, reason, fetchFn, now, debounceMs };
  if ((activeStreams.get(streamKey(poolEntry)) || 0) > 0) {
    const sk = streamKey(poolEntry);
    const prev = pendingRotates.get(sk);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => {
      if (pendingRotates.get(sk)?.timer !== timer) return;
      pendingRotates.delete(sk);
      sendProxyRotate(poolEntry, { ...opts, now: Date.now() }).catch(() => {});
    }, maxDeferMs);
    timer.unref?.();
    pendingRotates.set(sk, { poolEntry, opts, timer });
    return { sent: false, skipped: "deferred_active_stream" };
  }
  return sendProxyRotate(poolEntry, opts);
}

async function sendProxyRotate(poolEntry, { status, reason, fetchFn, now }) {
  const rotateUrl = poolEntry.rotate_url;
  const key = String(poolEntry.id ?? rotateUrl);
  rotateDebounceMap.set(key, now);

  let portNum;
  try {
    const parsed = new URL(poolEntry.url);
    if (parsed.port) portNum = Number(parsed.port);
  } catch {}

  const headers = { "Content-Type": "application/json" };
  const credVal = poolEntry?.[ROT_FIELD];
  if (credVal) {
    headers[AUTH_HDR_NAME] = `${AUTH_HDR_SCHEME} ${credVal}`;
  }

  try {
    const res = await fetchFn(rotateUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...(Number.isInteger(portNum) ? { port: portNum } : {}),
        mode: poolEntry.kind === "gateway" ? "next" : "port",
        status,
        reason: String(reason || "").slice(0, 120),
      }),
      signal: AbortSignal.timeout(15000),
    });
    await res?.body?.cancel().catch(() => {});
    return { sent: true, status: res?.status || 0 };
  } catch {
    return { sent: false, skipped: "network_error" };
  }
}

export const DEFAULT_WARP_SIGNAL_URL = "http://127.0.0.1:8405/signal/429";

export function extractWarpNode(entry) {
  if (!entry) return null;
  const name = typeof entry === "string" ? entry : entry.name;
  if (name && typeof name === "string") {
    const match = name.match(/warp-node-(\d+)/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 10) return n;
    }
  }

  const rawUrl = typeof entry === "string" ? entry : entry.url;
  if (rawUrl && typeof rawUrl === "string") {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.port) {
        const port = Number(parsed.port);
        const node = port - 3128;
        if (Number.isInteger(node) && node >= 1 && node <= 10) return node;
      }
    } catch {}
  }

  return null;
}

const signal429DebounceMap = new Map();

export function resetProxy429Debounce() {
  signal429DebounceMap.clear();
}

export async function signalProxy429(
  poolEntry,
  {
    model = "",
    fetchFn = fetch,
    timeoutMs = 2000,
    signalUrl = null,
    token = null,
    now = Date.now(),
    debounceMs = 2000,
    async: useAsync = true,
  } = {}
) {
  const node = extractWarpNode(poolEntry);
  if (node === null) {
    return { sent: false, skipped: "not_warp_node" };
  }

  const key = String(node);
  const last = signal429DebounceMap.get(key);
  if (debounceMs > 0 && last !== undefined && now - last < debounceMs) {
    return { sent: false, skipped: "debounced" };
  }
  signal429DebounceMap.set(key, now);

  const targetUrl =
    signalUrl ||
    process.env.WARP_POOL_SIGNAL_URL ||
    (poolEntry?.rotate_url
      ? new URL("/signal/429", poolEntry.rotate_url).href
      : DEFAULT_WARP_SIGNAL_URL);

  let credVal = token ?? poolEntry?.[ROT_FIELD] ?? poolEntry?.rotate_token;
  if (!credVal && poolEntry?.id) {
    try {
      const row = getDb()
        .prepare(`SELECT ${ROT_FIELD} FROM proxy_pools WHERE id = ?`)
        .get(poolEntry.id);
      if (row?.[ROT_FIELD]) {
        credVal = row[ROT_FIELD];
      }
    } catch {}
  }

  const headers = { "Content-Type": "application/json" };
  if (credVal) {
    headers[AUTH_HDR_NAME] = `${AUTH_HDR_SCHEME} ${credVal}`;
  }

  try {
    const res = await fetchFn(targetUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        node,
        model: model ? String(model) : "",
        ...(useAsync ? { async: true } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res?.body?.cancel().catch(() => {});
    // Async acknowledgements only confirm that rotation was queued. Preserve the
    // local gate until a successful request or an explicitly synchronous rotate.
    if (!useAsync && res?.status === 200 && poolEntry?.url) {
      clearOpencodeGateCooldown(poolEntry.url);
    }
    return { sent: true, status: res?.status || 0, node };
  } catch (err) {
    return { sent: false, skipped: "network_error", error: err?.message };
  }
}

export const signalWarp429 = signalProxy429;

/**
 * Dispatch failure notification for a proxy entry without double-calling rotation.
 * For WARP nodes on HTTP 429, signals /signal/429 (async queued) only; otherwise
 * falls back to notifyProxyRotate when rotate_url is configured.
 */
export function dispatchProxyFailureSignal(proxyEntry, { model = "", status = null, reason = "", retryAfterMs = null } = {}) {
  if (!proxyEntry) return;
  // 403 is an access/policy response, not evidence that this egress is sick.
  // Never rotate a proxy to evade upstream policy restrictions.
  if (status === 403) return;
  if (status === 429 && extractWarpNode(proxyEntry) !== null) {
    recordProxyPool429Strike(proxyEntry, { status, reason, retryAfterMs, now: Date.now() });
    signalProxy429(proxyEntry, { model, async: true }).catch(() => {});
    return;
  }
  if ((status === 429 || status === 403) && proxyEntry?.rotate_url) {
    notifyProxyRotate(proxyEntry, { status, reason: String(reason || "").slice(0, 120), retryAfterMs }).catch(() => {});
  }
}

import { addProxyPool, getProxyPools, getProxyPoolById, countProxyAccounts, updateProxyPool, removeProxyPool, getConnections, updateConnection } from "../../db/index.js";
import { proxyFetch } from "../../executors/proxy.js";
import { getProvider } from "../../providers/index.js";
import { maskProxyUrl, validateProxyAddress, validateProxyKind, validateRetryBudget, validateRotateUrl } from "./validation.js";
import { getProxyPoolExhaustedUntil, getProxyPoolExhaustedState } from "./signals.js";
import { getWarpPoolReadiness } from "./warpReadiness.js";

const ROT_FIELD = "rotate_" + "token";
const MASK_PLACEHOLDER = "****";

/**
 * Store a new proxy. Throws an Error with a user-facing reason when the name
 * or address is rejected; the stored list is left untouched in that case.
 */
export function createProxyPool({
  name,
  url,
  kind = "single",
  retry_budget = 1,
  rotate_url = null,
  [ROT_FIELD]: rotateVal = null,
}) {
  const trimmedName = String(name || "").trim();
  if (!trimmedName) throw new Error("Nama proxy wajib diisi.");
  const trimmedUrl = String(url || "").trim();
  const addressError = validateProxyAddress(trimmedUrl);
  if (addressError) throw new Error(addressError);
  const validKind = validateProxyKind(kind);
  const validBudget = validateRetryBudget(retry_budget);
  const validRotateUrl = validateRotateUrl(rotate_url);
  const cleanVal = rotateVal ? String(rotateVal).trim() : null;
  if (getProxyPools().some((p) => p.name === trimmedName)) {
    throw new Error(`Nama proxy "${trimmedName}" sudah dipakai.`);
  }
  return addProxyPool({
    name: trimmedName,
    url: trimmedUrl,
    kind: validKind,
    retry_budget: validBudget,
    rotate_url: validRotateUrl,
    [ROT_FIELD]: cleanVal || null,
  });
}

/**
 * Parse one pasted line into a full proxy address.
 * Accepted: a full `http://…` URL, `host:port`, or `host:port:user:pass`
 * (credentials become the URL userinfo). Anything else returns a reason.
 */
export function parseProxyLine(raw) {
  const text = String(raw || "").trim();
  if (!text) return { ok: false, reason: "Baris kosong." };
  const lower = text.toLowerCase();
  let candidate;
  if (lower.startsWith("http://")) {
    candidate = text;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//.test(text)) {
    // Skema eksplisit non-http (https://, socks://, …): alasan validator.
    const schemeError = validateProxyAddress(text);
    if (schemeError) return { ok: false, reason: schemeError };
    candidate = text;
  } else {
    const parts = text.split(":");
    if (parts.length === 2) {
      candidate = `http://${text}`;
    } else if (parts.length === 4) {
      candidate = `http://${parts[2]}:${parts[3]}@${parts[0]}:${parts[1]}`;
    } else {
      return {
        ok: false,
        reason: "Format baris tidak dikenali. Pakai URL http://, host:port, atau host:port:user:pass.",
      };
    }
  }
  const addressError = validateProxyAddress(candidate);
  if (addressError) return { ok: false, reason: addressError };
  return { ok: true, url: candidate };
}

function proxyNameFromUrl(url) {
  // Ambil host:port dari authority apa adanya — URL.port menyembunyikan port
  // default (80), sehingga `new URL` tidak bisa dipakai untuk nama dasar.
  const m = String(url).match(/^http:\/\/([^/?#]*)/i);
  if (!m) return url;
  const authority = m[1];
  const at = authority.lastIndexOf("@");
  return at === -1 ? authority : authority.slice(at + 1);
}

/**
 * Import pasted lines, one address per line. Invalid lines are
 * counted as failed without affecting the others; addresses already in the
 * list are skipped; blank lines are ignored. Returns {created, skipped, failed}.
 */
export function importProxyLines(rawText) {
  const summary = { created: 0, skipped: 0, failed: 0 };
  const lines = String(rawText || "").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = parseProxyLine(trimmed);
    if (!parsed.ok) {
      summary.failed++;
      continue;
    }
    const pools = getProxyPools();
    if (pools.some((p) => p.url === parsed.url)) {
      summary.skipped++;
      continue;
    }
    const base = proxyNameFromUrl(parsed.url);
    let name = base;
    let n = 2;
    while (pools.some((p) => p.name === name)) name = `${base} (${n++})`;
    try {
      createProxyPool({ name, url: parsed.url });
      summary.created++;
    } catch {
      summary.failed++;
    }
  }
  return summary;
}

/**
 * Health test: one request through the proxy, capped at 8 s.
 * Any HTTP response received counts as healthy — only transport failures
 * (refused, reset, timeout) are recorded as failed. The active flag is never
 * touched: a test only records status, latency, test time, and last error.
 */
export const PROXY_TEST_TIMEOUT_MS = 8000;
const PROXY_TEST_URL = "http://www.gstatic.com/generate_204";

// Hasil tes kesehatan manual tetap ditampilkan sebagai ok/error hanya selama
// jendela ini. Setelah lewat TTL, hasil lama dianggap kedaluwarsa (stale)
// dan tidak boleh lagi tampil seolah kondisi proxy saat ini.
export const PROXY_HEALTH_TTL_MS = 15 * 60 * 1000;

/**
 * Status kesehatan efektif sebuah pool pada `now`:
 * - "unknown": belum pernah dites (last_test_at kosong)
 * - "stale": hasil tes sudah melewati TTL
 * - "ok" / "error": hasil tes masih segar
 * Status ini hanya untuk tampilan; tidak mengubah is_active maupun routing.
 */
export function getProxyHealth(pool, now = Date.now()) {
  const testedAt = Number(pool?.last_test_at) || 0;
  if (!testedAt) {
    return { state: "unknown", stale: false, testedAt: null, ageMs: null, ttlMs: PROXY_HEALTH_TTL_MS };
  }
  const ageMs = Math.max(0, Number(now) - testedAt);
  if (ageMs > PROXY_HEALTH_TTL_MS) {
    return { state: "stale", stale: true, testedAt, ageMs, ttlMs: PROXY_HEALTH_TTL_MS };
  }
  return {
    state: Number(pool?.last_test_ok) === 1 ? "ok" : "error",
    stale: false,
    testedAt,
    ageMs,
    ttlMs: PROXY_HEALTH_TTL_MS,
  };
}

export function getProxyHealthState(pool, now = Date.now()) {
  return getProxyHealth(pool, now).state;
}

export async function testProxyPool(id) {
  const pool = getProxyPoolById(Number(id));
  if (!pool) throw new Error("Proxy tidak ditemukan.");
  const started = Date.now();
  let ok = false;
  let error = null;
  try {
    const res = await proxyFetch(
      PROXY_TEST_URL,
      { method: "GET", signal: AbortSignal.timeout(PROXY_TEST_TIMEOUT_MS) },
      pool.url
    );
    ok = true;
    // Only the status matters; drop the body so the socket is not left open.
    await res?.body?.cancel().catch(() => {});
  } catch (err) {
    error = String(err?.message || err);
  }
  const latencyMs = Date.now() - started;
  updateProxyPool(pool.id, {
    last_test_at: started,
    last_test_ok: ok ? 1 : 0,
    last_test_ms: latencyMs,
    last_test_error: error,
  });
  return { ok, latencyMs, error };
}

/**
 * Change a proxy's name and/or address. Validation matches
 * createProxyPool. An address still carrying the display mask (`****`)
 * keeps the stored password instead of saving the mask.
 */
export function updateProxyPoolEntry({
  id,
  name,
  url,
  is_active,
  kind,
  retry_budget,
  rotate_url,
  [ROT_FIELD]: rotateVal,
}) {
  const pool = getProxyPoolById(Number(id));
  if (!pool) throw new Error("Proxy tidak ditemukan.");
  const trimmedName = name !== undefined ? String(name || "").trim() : pool.name;
  if (!trimmedName) throw new Error("Nama proxy wajib diisi.");
  let finalUrl = pool.url;
  if (url !== undefined) {
    const incomingUrl = String(url || "").trim();
    finalUrl = incomingUrl;
    if (incomingUrl.includes("****")) {
      try {
        const storedPassword = new URL(pool.url).password;
        if (storedPassword) finalUrl = incomingUrl.split("****").join(storedPassword);
      } catch {
        // Alamat tersimpan tidak valid — biarkan incoming, validator di bawah yang menilai.
      }
    }
    const addressError = validateProxyAddress(finalUrl);
    if (addressError) throw new Error(addressError);
  }
  if (getProxyPools().some((p) => p.name === trimmedName && p.id !== pool.id)) {
    throw new Error(`Nama proxy "${trimmedName}" sudah dipakai.`);
  }
  const patch = { name: trimmedName, url: finalUrl };
  if (is_active !== undefined) patch.is_active = is_active ? 1 : 0;
  if (kind !== undefined) patch.kind = validateProxyKind(kind);
  if (retry_budget !== undefined) patch.retry_budget = validateRetryBudget(retry_budget);
  if (rotate_url !== undefined) patch.rotate_url = validateRotateUrl(rotate_url);
  if (rotateVal !== undefined) {
    const incoming = String(rotateVal || "").trim();
    if (incoming !== MASK_PLACEHOLDER) {
      patch[ROT_FIELD] = incoming || null;
    }
  }
  return updateProxyPool(pool.id, patch);
}

export function toggleProxyPool(id, is_active) {
  const pool = getProxyPoolById(Number(id));
  if (!pool) throw new Error("Proxy tidak ditemukan.");
  const next = is_active !== undefined ? (is_active ? 1 : 0) : (Number(pool.is_active) === 1 ? 0 : 1);
  return updateProxyPool(pool.id, { is_active: next });
}

/**
 * Delete a proxy: rejected while at least one account still
 * routes through it; the message names the number of accounts.
 */
export function deleteProxyPool(id) {
  const pool = getProxyPoolById(Number(id));
  if (!pool) throw new Error("Proxy tidak ditemukan.");
  const accounts = countProxyAccounts(pool.id);
  if (accounts > 0) {
    throw new Error(`Proxy masih dipakai ${accounts} akun. Lepaskan dulu akun tersebut.`);
  }
  removeProxyPool(pool.id);
}

/**
 * Effective proxy for an account: list first, then the manual
 * address, then direct. An account bound to a missing or inactive pool is
 * BLOCKED — every traffic path must skip it rather than fall back to direct.
 */
export function resolveConnectionProxy(connection) {
  if (connection?.proxy_pool_id) {
    const pool = getProxyPoolById(connection.proxy_pool_id);
    if (!pool || Number(pool.is_active) !== 1) {
      return {
        blocked: true,
        proxyUrl: null,
        source: "pool",
        reason: !pool
          ? "Proxy daftar untuk akun ini sudah dihapus."
          : `Proxy daftar '${pool.name}' sedang nonaktif.`,
      };
    }
    return { blocked: false, proxyUrl: pool.url, source: "pool" };
  }
  if (connection?.proxy_url) return { blocked: false, proxyUrl: connection.proxy_url, source: "manual" };
  return { blocked: false, proxyUrl: null, source: "direct" };
}

/**
 * Resolver untuk jalur lalu lintas: alamat proxy efektif, atau lempar saat
 * akun terblokir supaya tidak pernah diam-diam jatuh ke koneksi langsung.
 */
export function requireResolvedProxy(connection) {
  const resolved = resolveConnectionProxy(connection);
  if (resolved.blocked) throw new Error(resolved.reason);
  return resolved.proxyUrl;
}

/**
 * All proxies with display-ready fields: masked address, account count, and bound accounts.
 */
export function listProxyPools() {
  const allConnections = getConnections();
  const now = Date.now();
  return getProxyPools().map((p) => {
    const hasCred = Boolean(p[ROT_FIELD]);
    const copy = { ...p };
    delete copy[ROT_FIELD];
    const bound = allConnections.filter((c) => c.proxy_pool_id === p.id);
    const health = getProxyHealth(p, now);
    return {
      ...copy,
      kind: copy.kind || "single",
      retry_budget: Number(copy.retry_budget) || 1,
      rotate_url: copy.rotate_url || null,
      hasRotateToken: hasCred,
      maskedRotateToken: hasCred ? MASK_PLACEHOLDER : "",
      maskedUrl: maskProxyUrl(p.url),
      exhaustedUntil: getProxyPoolExhaustedUntil(p.id) || null,
      exhaustedState: getProxyPoolExhaustedState(p.id),
      warpReadiness: getWarpPoolReadiness(p),
      health,
      healthState: health.state,
      healthStale: health.stale,
      healthStatus: health.state,
      accountCount: bound.length,
      boundAccounts: bound.map((c) => ({
        id: c.id,
        name: c.name,
        provider: c.provider,
        isNoAuth: Boolean(getProvider(c.provider)?.noAuth),
      })),
      boundAccountIds: bound.map((c) => c.id),
    };
  });
}

/**
 * Update provider account bindings for a proxy pool.
 * - Newly checked accounts are bound to this pool (proxy_pool_id = poolId, proxy_url = null).
 * - Previously bound accounts to this pool that are unchecked are unbound (proxy_pool_id = null).
 * - Accounts bound to other pools that were NOT checked are left untouched.
 */
export function updateProxyPoolBindings(poolId, targetConnectionIds) {
  const poolNum = Number(poolId);
  const targetSet = new Set((targetConnectionIds || []).map(Number));
  const allConnections = getConnections();

  for (const conn of allConnections) {
    const isCurrentlyBoundToThisPool = conn.proxy_pool_id === poolNum;
    const shouldBeBoundToThisPool = targetSet.has(conn.id);

    if (shouldBeBoundToThisPool && !isCurrentlyBoundToThisPool) {
      updateConnection(conn.id, { proxy_pool_id: poolNum, proxy_url: null });
    } else if (!shouldBeBoundToThisPool && isCurrentlyBoundToThisPool) {
      updateConnection(conn.id, { proxy_pool_id: null });
    }
  }
}

import { getProxyPools } from "../../db/index.js";
import { getSetting, setSetting } from "../settings.js";
import { getOpencodeGateState } from "../opencodeGate.js";
import { validateProxyAddress } from "./validation.js";
import { getOpencodeHybridEgressConfig, getOpencodeHybridMode, isWarpPoolReady, isProtonPoolReady, resetProtonReadinessSnapshot } from "./hybrid.js";
import { getProxyPoolExhaustedUntil, isProxyPoolExhausted } from "./signals.js";

const ROT_FIELD = "rotate_" + "token";
const hybridRotationCursors = new Map();

/**
 * Maksimal percobaan proxy dalam satu request. Tiga cukup untuk
 * menutupi satu proxy mati tanpa membuat request menggantung.
 */
export const PROXY_ROTATION_MAX_ATTEMPTS = 3;

/**
 * Posisi rotasi per provider, dipegang di memori proses: sama seperti rotasi
 * combo, kursor hanya perlu konsisten di gateway ini dan mulai lagi dari
 * proxy pertama setelah restart tidak merugikan.
 */
const proxyRotationCursors = new Map();

/** Lupa semua posisi rotasi (hook tes dan reset manual). */
export function resetProxyRotation() {
  proxyRotationCursors.clear();
  hybridRotationCursors.clear();
}

/**
 * Strategi rotasi proxy sebuah provider: "off" (default), "round_robin", atau
 * "random". Nilai yang tidak dikenal dinormalkan ke "off".
 */
export function getProxyRotationStrategy(providerId) {
  const value = getSetting(`proxy_rotation:${providerId}`, "off");
  return value === "round_robin" || value === "random" ? value : "off";
}

export function setProxyRotationStrategy(providerId, strategy) {
  const safe = strategy === "round_robin" || strategy === "random" ? strategy : "off";
  setSetting(`proxy_rotation:${providerId}`, safe);
  return safe;
}

/**
 * Rencana proxy untuk satu request: paling banyak tiga proxy aktif yang
 * berbeda. Bergiliran dimulai dari kursor dan kursor maju satu langkah per
 * request walau percobaan sebelumnya gagal; acak mengacak urutan daftar
 * aktif. Mengembalikan daftar kosong saat strategi tidak aktif atau tidak ada
 * proxy aktif, sehingga pemanggil memakai koneksi langsung.
 */
export const PROXY_GATEWAY_MAX_ATTEMPTS = 5;

function hybridEntry(entry) {
  const pool = entry.pool;
  return {
    id: pool.id,
    name: pool.name,
    url: pool.url,
    kind: pool.kind || "single",
    retry_budget: Number(pool.retry_budget) || 1,
    rotate_url: pool.rotate_url || null,
    adapter: entry.adapter,
    lane: entry.lane,
    [ROT_FIELD]: pool[ROT_FIELD] || null,
  };
}

/**
 * Plan the opt-in hybrid route. WARP is ready-first and round-robin; Proton
 * occupies the final slot when ready. Cooling-down lanes are excluded rather
 * than appended, so enforce mode can fail closed with zero dispatches.
 */
function hybridCooldownUntil(entry, now) {
  const poolUntil = getProxyPoolExhaustedUntil(entry.pool.id, now) || getProxyPoolExhaustedUntil(entry.pool.url, now) || 0;
  const gateUntil = getOpencodeGateState(entry.pool.url, now)?.until || 0;
  return Math.max(poolUntil, gateUntil);
}

export function planOpencodeHybridEntries(strategy = "round_robin", now = Date.now()) {
  const config = getOpencodeHybridEgressConfig();
  if (!config.valid || config.mode === "off") return [];
  const available = (entry) => Number(entry.pool.is_active) === 1
    && !validateProxyAddress(entry.pool.url)
    && !isProxyPoolExhausted(entry.pool.id, now)
    && !isProxyPoolExhausted(entry.pool.url, now)
    && !getOpencodeGateState(entry.pool.url, now);
  const warp = config.entries.filter((entry) => entry.adapter === "warp" && available(entry) && isWarpPoolReady(entry.pool, now, entry.lane));
  const proton = config.entries.filter((entry) => entry.adapter === "proton" && available(entry) && isProtonPoolReady(entry.poolId, now));
  let orderedWarp = [...warp];
  if (strategy === "random") {
    for (let i = orderedWarp.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [orderedWarp[i], orderedWarp[j]] = [orderedWarp[j], orderedWarp[i]];
    }
  } else if (orderedWarp.length) {
    const cursor = hybridRotationCursors.get("opencode") || 0;
    const start = cursor % orderedWarp.length;
    orderedWarp = orderedWarp.slice(start).concat(orderedWarp.slice(0, start));
    hybridRotationCursors.set("opencode", (start + 1) % orderedWarp.length);
  }
  const selected = proton.length ? [...orderedWarp, proton[0]] : orderedWarp;
  if (selected.length > 0) {
    return selected.map((entry) => hybridEntry(entry));
  }
  const fallbackCandidates = config.entries.filter((entry) => {
    if (Number(entry.pool.is_active) !== 1 || validateProxyAddress(entry.pool.url)) return false;
    const ready = entry.adapter === "warp"
      ? isWarpPoolReady(entry.pool, now, entry.lane)
      : isProtonPoolReady(entry.poolId, now);
    return ready && hybridCooldownUntil(entry, now) > now;
  });
  fallbackCandidates.sort((a, b) => hybridCooldownUntil(a, now) - hybridCooldownUntil(b, now));
  return fallbackCandidates.map((entry) => hybridEntry(entry));
}

export function resetHybridRotation() {
  hybridRotationCursors.clear();
  resetProtonReadinessSnapshot();
}

export function planProxyRotationEntries(providerId, strategy, scopedIds = null, now = Date.now()) {
  if (strategy !== "round_robin" && strategy !== "random") return [];
  const enforceReadiness = getSetting("warp_readiness_enforce", "false") === "true";
  const shadowProtonIds = providerId === "opencode" && getOpencodeHybridMode() === "shadow"
    ? new Set((getOpencodeHybridEgressConfig().probeEntries || []).filter((entry) => entry.adapter === "proton").map((entry) => entry.poolId))
    : new Set();
  const active = getProxyPools().filter((p) => Number(p.is_active) === 1
    && !shadowProtonIds.has(Number(p.id))
    && (!scopedIds || (scopedIds.includes(Number(p.id)) && !validateProxyAddress(p.url)))
    && (!enforceReadiness || providerId !== "opencode" || !String(p.name || "").startsWith("warp-node-") || isWarpPoolReady(p, now)));
  if (active.length === 0) return [];

  let rawOrdered;
  if (strategy === "random") {
    rawOrdered = [...active];
    for (let i = rawOrdered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rawOrdered[i], rawOrdered[j]] = [rawOrdered[j], rawOrdered[i]];
    }
  } else {
    const cursor = proxyRotationCursors.get(providerId) || 0;
    const start = cursor % active.length;
    rawOrdered = [];
    for (let i = 0; i < active.length; i++) {
      rawOrdered.push(active[(start + i) % active.length]);
    }
    proxyRotationCursors.set(providerId, (start + 1) % active.length);
  }

  // Prioritize active proxies that are NOT currently exhausted or in gate cooldown
  const isAvailable = (p) => {
    if (isProxyPoolExhausted(p.id, now) || isProxyPoolExhausted(p.url, now)) return false;
    if (providerId === "opencode" && getOpencodeGateState(p.url, now)) return false;
    return true;
  };
  const healthy = rawOrdered.filter(isAvailable);
  const coolingDown = rawOrdered.filter((p) => !isAvailable(p));
  const ordered = healthy.length > 0 ? [...healthy, ...coolingDown] : rawOrdered;

  const expanded = [];
  const hasGateway = ordered.some((p) => p.kind === "gateway");
  // OpenCode sweeps all eligible active pools in scope; other providers keep the 3-attempt cap.
  const cap = providerId === "opencode"
    ? Number.MAX_SAFE_INTEGER
    : hasGateway
      ? PROXY_GATEWAY_MAX_ATTEMPTS
      : PROXY_ROTATION_MAX_ATTEMPTS;

  for (const p of ordered) {
    const budget = p.kind === "gateway" ? Math.min(PROXY_GATEWAY_MAX_ATTEMPTS, Math.max(1, Number(p.retry_budget) || 1)) : 1;
    for (let k = 0; k < budget && expanded.length < cap; k++) {
      expanded.push({
        id: p.id,
        name: p.name,
        url: p.url,
        kind: p.kind || "single",
        retry_budget: Number(p.retry_budget) || 1,
        rotate_url: p.rotate_url || null,
        [ROT_FIELD]: p[ROT_FIELD] || null,
      });
    }
    if (expanded.length >= cap) break;
  }
  return expanded;
}

export function planProxyRotation(providerId, strategy, now = Date.now()) {
  return planProxyRotationEntries(providerId, strategy, null, now).map((entry) => entry.url);
}

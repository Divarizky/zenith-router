import { getProxyPools } from "../../db/index.js";
import { getSetting, setSetting } from "../settings.js";
import { getOpencodeGateState } from "../opencodeGate.js";
import { sessionPins, PIN_SCOPE_CLIENT } from "../sessionPin.js";
import { validateProxyAddress } from "./validation.js";
import { getProxyPoolExhaustedUntil, isProxyPoolExhausted, extractWarpNode } from "./signals.js";
import { getWarpPoolReadiness } from "./warpReadiness.js";
import { isProxyTokenBudgetExceeded } from "./tokenBudget.js";

const ROT_FIELD = "rotate_" + "token";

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
const warpFairTieCounters = new Map();

/** Lupa semua posisi rotasi (hook tes dan reset manual). */
export function resetProxyRotation() {
  proxyRotationCursors.clear();
  warpFairTieCounters.clear();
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

function isPoolAvailableForPlan(pool, providerId, now) {
  if (isProxyPoolExhausted(pool.id, now) || isProxyPoolExhausted(pool.url, now)) return false;
  if (providerId === "opencode" && getOpencodeGateState(pool.url, now)) return false;
  return true;
}

function shuffleCopy(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function rotateByCursor(providerId, list) {
  if (list.length === 0) return [];
  const cursor = proxyRotationCursors.get(providerId) || 0;
  const start = cursor % list.length;
  const ordered = [];
  for (let i = 0; i < list.length; i++) {
    ordered.push(list[(start + i) % list.length]);
  }
  proxyRotationCursors.set(providerId, (start + 1) % list.length);
  return ordered;
}

function sortVerifiedLanesByLoad(entries, providerId) {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => {
    const loadDiff = a.readiness.activeSessions - b.readiness.activeSessions;
    if (loadDiff !== 0) return loadDiff;
    const rankA = Number.isFinite(a.readiness.eligibleOrderRank) ? a.readiness.eligibleOrderRank : Number.MAX_SAFE_INTEGER;
    const rankB = Number.isFinite(b.readiness.eligibleOrderRank) ? b.readiness.eligibleOrderRank : Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    const nodeA = extractWarpNode(a.pool);
    const nodeB = extractWarpNode(b.pool);
    if (nodeA !== null && nodeB !== null && nodeA !== nodeB) return nodeA - nodeB;
    if (nodeA === null && nodeB !== null) return 1;
    if (nodeA !== null && nodeB === null) return -1;
    return Number(a.pool.id) - Number(b.pool.id);
  });

  const tieSeq = warpFairTieCounters.get(providerId) || 0;
  const fair = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length
      && sorted[j].readiness.activeSessions === sorted[i].readiness.activeSessions
      && sorted[j].readiness.eligibleOrderRank === sorted[i].readiness.eligibleOrderRank) {
      j++;
    }
    const group = sorted.slice(i, j);
    const offset = tieSeq % group.length;
    for (let k = 0; k < group.length; k++) {
      fair.push(group[(offset + k) % group.length].pool);
    }
    i = j;
  }
  warpFairTieCounters.set(providerId, tieSeq + 1);
  return fair;
}

function resolvePinnedLane(providerId, options) {
  const opts = typeof options === "string" ? { sessionKey: options } : options;
  if (!opts || typeof opts !== "object" || !opts.sessionKey) return null;
  const scope = opts.sessionScope || opts.scope || PIN_SCOPE_CLIENT;
  const model = opts.model ?? opts.modelId ?? null;
  return sessionPins.getLane(providerId, opts.sessionKey, model, scope);
}

function poolMatchesLanePin(pool, lanePin) {
  if (!lanePin) return false;
  return String(pool.id) === String(lanePin) || String(pool.url) === String(lanePin);
}

/**
 * Rencana proxy untuk satu request: paling banyak tiga proxy aktif yang
 * berbeda. Bergiliran dimulai dari kursor dan kursor maju satu langkah per
 * request walau percobaan sebelumnya gagal; acak mengacak urutan daftar
 * aktif. Mengembalikan daftar kosong saat strategi tidak aktif atau tidak ada
 * proxy aktif, sehingga pemanggil memakai koneksi langsung.
 */
export const PROXY_GATEWAY_MAX_ATTEMPTS = 5;

export function planProxyRotationEntries(providerId, strategy, scopedIds = null, now = Date.now(), options = null) {
  if (strategy !== "round_robin" && strategy !== "random") return [];
  const active = getProxyPools().filter((p) => Number(p.is_active) === 1
    && (!scopedIds || (scopedIds.includes(Number(p.id)) && !validateProxyAddress(p.url))));
  if (active.length === 0) return [];

  const loadAwareEntries = [];
  const regularPools = [];
  for (const pool of active) {
    if (extractWarpNode(pool) !== null) {
      const readiness = getWarpPoolReadiness(pool, now);
      if (readiness.loadAware === true) {
        // A verified /v1/nodes snapshot owns this lane: unhealthy, draining,
        // stale, or load-unknown lanes are never treated as healthy/zero-load.
        if (readiness.eligible === true && readiness.activeSessions !== null) {
          loadAwareEntries.push({ pool, readiness });
        }
        continue;
      }
    }
    regularPools.push(pool);
  }

  const orderedCandidates = [];
  if (loadAwareEntries.length > 0) {
    orderedCandidates.push(...sortVerifiedLanesByLoad(loadAwareEntries, providerId));
  }

  if (loadAwareEntries.length === 0 && regularPools.length === active.length) {
    // Historical ordering path: identical cursor/random semantics when no
    // verified /v1/nodes snapshot participates in this plan.
    if (strategy === "random") {
      orderedCandidates.push(...shuffleCopy(active));
    } else {
      orderedCandidates.push(...rotateByCursor(providerId, active));
    }
  } else if (regularPools.length > 0) {
    if (strategy === "random") orderedCandidates.push(...shuffleCopy(regularPools));
    else orderedCandidates.push(...rotateByCursor(providerId, regularPools));
  }

  // Prioritize active proxies that are NOT currently exhausted or in gate cooldown,
  // and among healthy lanes prefer those still under the hourly token budget (250k default).
  const healthy = orderedCandidates.filter((p) => isPoolAvailableForPlan(p, providerId, now));
  const underBudget = healthy.filter((p) => !isProxyTokenBudgetExceeded(p, { now }));
  const overBudget = healthy.filter((p) => isProxyTokenBudgetExceeded(p, { now }));
  const coolingDown = orderedCandidates.filter((p) => !isPoolAvailableForPlan(p, providerId, now));
  let ordered = healthy.length > 0 ? [...underBudget, ...overBudget, ...coolingDown] : orderedCandidates;

  // Established session affinity wins among currently healthy lanes, but never
  // overrides a quota/gate cooldown or a lane removed by readiness validation.
  const pinnedLane = resolvePinnedLane(providerId, options);
  if (pinnedLane && healthy.length > 0) {
    const pinnedIndex = healthy.findIndex((p) => poolMatchesLanePin(p, pinnedLane));
    if (pinnedIndex > 0) {
      const pinnedPool = healthy[pinnedIndex];
      ordered = [pinnedPool, ...healthy.filter((_, idx) => idx !== pinnedIndex), ...coolingDown];
    }
  }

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

export function planProxyRotation(providerId, strategy, now = Date.now(), options = null) {
  return planProxyRotationEntries(providerId, strategy, null, now, options).map((entry) => entry.url);
}

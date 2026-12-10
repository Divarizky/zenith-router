import { getProxyPools } from "../../db/index.js";
import { clearOpencodeGateCooldown } from "../opencodeGate.js";
import { getSetting } from "../settings.js";
import { clearProxyPoolExhausted, extractWarpNode } from "./signals.js";

const DEFAULT_WARP_POOL_STATUS_URL = "http://127.0.0.1:8405/status";
const WARP_READINESS_TTL_MS = 180000;
let warpReadinessSnapshot = null;

export function setWarpReadinessSnapshot(snapshot, now = Date.now()) {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.nodes)) {
    warpReadinessSnapshot = null;
    return false;
  }
  const prevNodes = warpReadinessSnapshot?.nodes || null;
  const nodes = new Map();
  const recoveredNodes = new Set();
  for (const node of snapshot.nodes) {
    const number = Number(node?.node);
    if (Number.isInteger(number) && number > 0) {
      const nextNode = {
        ready: node.ready === true,
        state: String(node.state || "unknown"),
        lastError: node.last_error || null,
        observedAt: Number(node?.observed_at ?? node?.observedAt ?? node?.checked_at ?? node?.checkedAt ?? now),
        ipv6Prefix64: node?.ipv6_prefix64 ? String(node.ipv6_prefix64) : null,
        lastRestartTs: Number(node?.last_restart_ts) || 0,
        recovering: node?.recovering === true || String(node?.state || "").toLowerCase() === "recovering",
      };
      nodes.set(number, nextNode);
      const prev = prevNodes?.get(number);
      if (prev) {
        const prefixChanged = Boolean(nextNode.ipv6Prefix64 && prev.ipv6Prefix64 && nextNode.ipv6Prefix64 !== prev.ipv6Prefix64);
        const restarted = nextNode.lastRestartTs > (prev.lastRestartTs || 0);
        const recovered = nextNode.ready === true && (prev.ready === false || prev.state === "recovering" || prev.state === "degraded");
        if (prefixChanged || restarted || recovered) {
          recoveredNodes.add(number);
        }
      }
    }
  }
  warpReadinessSnapshot = { checkedAt: now, fresh: snapshot.fresh === true, nodes };
  if (recoveredNodes.size > 0) {
    for (const pool of getProxyPools()) {
      const nodeNum = extractWarpNode(pool);
      if (nodeNum !== null && recoveredNodes.has(nodeNum)) {
        clearOpencodeGateCooldown(pool.url);
        clearProxyPoolExhausted(pool);
      }
    }
  }
  return true;
}

export function resetWarpReadinessSnapshot() {
  warpReadinessSnapshot = null;
}

export function getWarpPoolReadiness(pool, now = Date.now()) {
  const lane = extractWarpNode(pool);
  if (!Number.isInteger(lane) || !warpReadinessSnapshot) return { state: "unknown", checkedAt: null, lastError: null };
  if (warpReadinessSnapshot.fresh !== true || now - warpReadinessSnapshot.checkedAt > WARP_READINESS_TTL_MS) {
    return { state: "unknown", checkedAt: warpReadinessSnapshot.checkedAt, lastError: null };
  }
  const node = warpReadinessSnapshot.nodes.get(lane);
  if (!node) return { state: "unknown", checkedAt: warpReadinessSnapshot.checkedAt, lastError: null };
  const observedAt = Number(node.observedAt) || warpReadinessSnapshot.checkedAt;
  if (now - observedAt > WARP_READINESS_TTL_MS) {
    return { state: "unknown", checkedAt: observedAt, lastError: node.lastError || null };
  }
  const normalizedState = node.ready === true && node.state === "ready"
    ? "ready"
    : node.state === "recovering" || node.recovering
      ? "recovering"
      : node.state === "degraded"
        ? "degraded"
        : "unknown";
  return {
    state: normalizedState,
    checkedAt: observedAt,
    lastError: node.lastError || null,
    ipv6Prefix64: node.ipv6Prefix64 || null,
    lastRestartTs: node.lastRestartTs || 0,
    recovering: Boolean(node.recovering || normalizedState === "recovering"),
  };
}

function deriveWarpStatusUrl(rawRotateUrl) {
  const value = String(rawRotateUrl || "").trim();
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) return null;
  const path = parsed.pathname.replace(/\/+$/, "");
  if (/(^|\/)rotate$/i.test(path)) {
    parsed.pathname = path.replace(/\/rotate$/i, "/status");
  } else if (/(^|\/)status$/i.test(path)) {
    parsed.pathname = path || "/status";
  } else {
    parsed.pathname = `${path || ""}/status`;
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.href;
}

function resolveWarpStatusUrls() {
  const configured = String(process.env.WARP_POOL_STATUS_URL || "").trim();
  if (configured) return [configured];

  const warpPools = getProxyPools().filter((pool) => (
    Number(pool?.is_active) === 1
    && extractWarpNode(pool) !== null
  ));
  const urlsByOrigin = new Map();
  for (const pool of warpPools) {
    const statusUrl = deriveWarpStatusUrl(pool?.rotate_url);
    if (!statusUrl) continue;
    try {
      const origin = new URL(statusUrl).origin;
      if (!urlsByOrigin.has(origin)) urlsByOrigin.set(origin, statusUrl);
    } catch {
      // deriveWarpStatusUrl already validates this, but keep resolution defensive.
    }
  }
  return urlsByOrigin.size ? [...urlsByOrigin.values()] : [DEFAULT_WARP_POOL_STATUS_URL];
}

export async function syncWarpReadiness(fetchFn = fetch, now = Date.now()) {
  const statusUrls = resolveWarpStatusUrls();
  const results = await Promise.allSettled(statusUrls.map(async (statusUrl) => {
    const res = await fetchFn(statusUrl, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`WARP readiness HTTP ${res.status}`);
    return res.json();
  }));
  const snapshots = results
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value)
    .filter((snapshot) => snapshot && typeof snapshot === "object" && Array.isArray(snapshot.nodes));
  if (!snapshots.length) {
    resetWarpReadinessSnapshot();
    return false;
  }
  const mergedNodes = snapshots.flatMap((snapshot) => snapshot.nodes);
  return setWarpReadinessSnapshot({
    ...snapshots[0],
    fresh: snapshots.every((snapshot) => snapshot.fresh === true),
    nodes: mergedNodes,
  }, now);
}

export function getOpencodeEgressPolicy() {
  const value = getSetting("opencode_egress_policy", "legacy");
  return ["legacy", "direct", "prefer", "require"].includes(value) ? value : value === "require_proxy" ? "require" : "legacy";
}

export function getOpencodeScopedPoolIds() {
  try {
    const ids = JSON.parse(getSetting("opencode_proxy_pool_ids", "[]"));
    return Array.isArray(ids) ? ids.filter((id) => Number.isSafeInteger(id) && id > 0) : [];
  } catch { return []; }
}

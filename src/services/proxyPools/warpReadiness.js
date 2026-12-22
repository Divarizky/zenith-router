import { getProxyPools } from "../../db/index.js";
import { clearOpencodeGateCooldown } from "../opencodeGate.js";
import { getSetting } from "../settings.js";
import { clearProxyPoolExhausted, extractWarpNode } from "./signals.js";

const DEFAULT_WARP_POOL_ORIGIN = "http://127.0.0.1:8405";
const DEFAULT_WARP_POOL_STATUS_URL = "http://127.0.0.1:8405/status";
const ROT_FIELD = "rotate_" + "token";
const READ_TOKEN_ENV_KEYS = [
  "WARP_POOL_READ_TOKEN",
  "WARP_POOL_NODES_TOKEN",
  "WARP_READ_TOKEN",
  "WARP_NODES_TOKEN",
  "WARP_POOL_ROTATE_TOKEN",
];
const NODES_URL_ENV_KEYS = ["WARP_POOL_NODES_URL", "WARP_NODES_URL"];
const HEALTHY_STATES = new Set(["healthy", "ready", "ok", "up", "active", "connected"]);
const URL_CREDENTIAL_RE = /([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/gi;
const BEARER_RE = /\b(bearer)\s+[a-z0-9._~+/-]+=*/gi;

export const WARP_READINESS_TTL_MS = 180000;
export const WARP_NODES_MAX_AGE_MS = 120000;
export const WARP_NODES_MAX_FUTURE_SKEW_MS = 60000;
export const WARP_NODES_MAX_HEALTH_AGE_SECONDS = 120;
export const WARP_NODES_MAX_SESSIONS_AGE_MS = WARP_NODES_MAX_AGE_MS;

// Snapshot storage:
// - unscopedSnapshot keeps the historical direct-set form used by fixtures.
// - scopedSnapshots keys snapshots by control origin (or host when only a host is
//   supplied) so equal node numbers/ports on different WARP hosts never collide.
let unscopedSnapshot = null;
const scopedSnapshots = new Map();

function normalizeLower(value) {
  return value === null || value === undefined ? "" : String(value).trim().toLowerCase();
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function scrubText(value, maxLen = 160, secrets = []) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object" || typeof value === "function") return null;
  let text = String(value).trim();
  if (!text) return null;
  for (const secret of secrets) {
    const clean = secret === null || secret === undefined ? "" : String(secret);
    if (clean) text = text.split(clean).join("[redacted]");
  }
  return text
    .replace(URL_CREDENTIAL_RE, "$1[redacted]@")
    .replace(BEARER_RE, "$1 [redacted]")
    .slice(0, maxLen);
}

function sanitizeError(err, secrets = []) {
  return scrubText(err?.message || err || "unknown_error", 240, secrets) || "unknown_error";
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toStrictNonNegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function toStrictNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function toStrictPort(value) {
  if (typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const num = Number(value.trim());
    if (Number.isInteger(num) && num > 0 && num <= 65535) return num;
  }
  return null;
}

function parseOriginInfo(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const value = String(raw).trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
      return {
        origin: parsed.origin.toLowerCase(),
        host: parsed.host.toLowerCase(),
        hostname: parsed.hostname.toLowerCase(),
      };
    }
  } catch {
    // Fall through to host-only handling.
  }
  if (/^[a-z0-9.-]+(?::\d+)?$/i.test(value)) {
    const host = value.toLowerCase();
    const hostname = host.replace(/:\d+$/, "");
    return { origin: null, host, hostname };
  }
  return null;
}

function hasExplicitPort(identity) {
  return Boolean(identity?.host && identity.host !== identity.hostname);
}

function identitiesCompatible(a, b) {
  if (!a || !b) return false;
  if (a.origin && b.origin) return a.origin === b.origin;
  if (a.host && b.host) {
    if (a.host === b.host) return true;
    if (a.hostname !== b.hostname) return false;
    return !hasExplicitPort(a) || !hasExplicitPort(b);
  }
  return Boolean(a.hostname && b.hostname && a.hostname === b.hostname);
}

function hostMatchesIdentity(identity, rawHost) {
  const declared = parseOriginInfo(String(rawHost));
  if (!declared) return false;
  return identitiesCompatible(identity, declared);
}

function normalizeOriginKey(raw) {
  const parsed = parseOriginInfo(raw);
  return parsed?.origin || "";
}

function toTimestampMs(value, referenceNow = Date.now()) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    if (value >= 1e11) return value;
    const ref = Number.isFinite(referenceNow) && referenceNow > 0 ? referenceNow : Date.now();
    const asMs = value;
    const asSecondsMs = value * 1000;
    return Math.abs(asSecondsMs - ref) < Math.abs(asMs - ref) ? asSecondsMs : asMs;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      return toTimestampMs(Number(trimmed), referenceNow);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function deriveWarpEndpointUrl(rawUrl, endpoint) {
  const value = String(rawUrl || "").trim();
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
    parsed.pathname = path.replace(/\/rotate$/i, endpoint);
  } else if (/(^|\/)status$/i.test(path)) {
    parsed.pathname = path.replace(/\/status$/i, endpoint);
  } else if (/(^|\/)v1\/nodes$/i.test(path)) {
    parsed.pathname = path.replace(/\/v1\/nodes$/i, endpoint);
  } else if (!path) {
    parsed.pathname = endpoint;
  } else {
    parsed.pathname = `${path}${endpoint}`;
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.href;
}

function resolveReadTokenForOrigin(originInfo, pools = [], options = {}) {
  const override = String(options.readToken ?? options.token ?? "").trim();
  if (override) return override;
  for (const key of READ_TOKEN_ENV_KEYS) {
    const value = String(process.env[key] || "").trim();
    if (value) return value;
  }
  if (!originInfo) return "";
  const matches = [];
  for (const pool of pools) {
    const token = String(pool?.[ROT_FIELD] || "").trim();
    if (!token) continue;
    const poolOrigin = parseOriginInfo(pool?.rotate_url);
    if (!poolOrigin || !identitiesCompatible(originInfo, poolOrigin)) continue;
    matches.push({ token, active: Number(pool?.is_active) === 1 });
  }
  const active = matches.find((item) => item.active);
  return (active || matches[0])?.token || "";
}

function resolveWarpTargets(options = {}) {
  let pools = [];
  try {
    pools = getProxyPools();
  } catch {
    pools = [];
  }
  const explicitNodes = String(options.nodesUrl || NODES_URL_ENV_KEYS.map((key) => process.env[key]).find((v) => String(v || "").trim()) || "").trim();
  const explicitStatus = String(options.statusUrl || process.env.WARP_POOL_STATUS_URL || "").trim();

  const buildTarget = ({ statusUrl, nodesUrl, originInfo, tryNodes }) => {
    if (!originInfo?.origin) return null;
    const token = resolveReadTokenForOrigin(originInfo, pools, options);
    return {
      origin: originInfo.origin,
      originInfo,
      host: originInfo.host,
      statusUrl,
      nodesUrl,
      token,
      tryNodes: tryNodes === undefined ? Boolean(token) : Boolean(tryNodes || token),
    };
  };

  if (explicitNodes) {
    const nodesInfo = parseOriginInfo(explicitNodes);
    if (!nodesInfo) return [];
    const statusUrl = explicitStatus || deriveWarpEndpointUrl(explicitNodes, "/status");
    return [buildTarget({
      statusUrl,
      nodesUrl: explicitNodes,
      originInfo: nodesInfo,
      tryNodes: true,
    })].filter(Boolean);
  }

  if (explicitStatus) {
    const statusInfo = parseOriginInfo(explicitStatus);
    if (!statusInfo) return [];
    const target = buildTarget({
      statusUrl: explicitStatus,
      nodesUrl: deriveWarpEndpointUrl(explicitStatus, "/v1/nodes"),
      originInfo: statusInfo,
      tryNodes: undefined,
    });
    return target ? [target] : [];
  }

  const warpPools = pools.filter((pool) => (
    Number(pool?.is_active) === 1 && extractWarpNode(pool) !== null
  ));
  const targetsByOrigin = new Map();
  for (const pool of warpPools) {
    const statusUrl = deriveWarpEndpointUrl(pool?.rotate_url, "/status");
    if (!statusUrl) continue;
    const originInfo = parseOriginInfo(statusUrl);
    if (!originInfo?.origin || targetsByOrigin.has(originInfo.origin)) continue;
    targetsByOrigin.set(originInfo.origin, buildTarget({
      statusUrl,
      nodesUrl: deriveWarpEndpointUrl(pool?.rotate_url, "/v1/nodes") || deriveWarpEndpointUrl(statusUrl, "/v1/nodes"),
      originInfo,
      tryNodes: undefined,
    }));
  }
  if (targetsByOrigin.size > 0) return [...targetsByOrigin.values()].filter(Boolean);

  const defaultInfo = parseOriginInfo(DEFAULT_WARP_POOL_ORIGIN);
  const fallback = buildTarget({
    statusUrl: DEFAULT_WARP_POOL_STATUS_URL,
    nodesUrl: deriveWarpEndpointUrl(DEFAULT_WARP_POOL_ORIGIN, "/v1/nodes"),
    originInfo: defaultInfo,
    tryNodes: undefined,
  });
  return fallback ? [fallback] : [];
}

function nodeNumberFromId(id) {
  if (typeof id !== "string" && typeof id !== "number") return null;
  const text = String(id).trim();
  if (!text) return null;
  const match = text.match(/^(?:warp[-_]?)?node[-_]?(\d+)$/i)
    || text.match(/^warp[-_]?(\d+)$/i)
    || text.match(/^(\d+)$/);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isInteger(number) && number >= 1 && number <= 10 ? number : null;
}

function nodeNumberFromPort(port) {
  if (!Number.isInteger(port)) return null;
  const number = port - 3128;
  return Number.isInteger(number) && number >= 1 && number <= 10 ? number : null;
}

function normalizeRouteState(raw) {
  if (raw === null || raw === undefined) return { value: null, valid: true };
  if (typeof raw !== "string") return { value: null, valid: false };
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return { value: null, valid: true };
  if (normalized === "ready" || normalized === "drain") return { value: normalized, valid: true };
  return { value: normalized, valid: false };
}

function isV1Payload(payload) {
  if (!isPlainObject(payload)) return false;
  if (payload.protocol === "v1") return true;
  if (payload.snapshot_ts !== undefined) return true;
  if (payload.routing !== undefined || payload.summary !== undefined) return true;
  if (!Array.isArray(payload.nodes)) return false;
  return payload.nodes.some((node) => isPlainObject(node) && (
    "active_sessions" in node
    || "transport_state" in node
    || "provider_state" in node
    || "route_state" in node
    || "sessions_valid" in node
    || "sessions_fresh" in node
    || "sessions_measured_at" in node
    || ("port" in node && !("node" in node))
  ));
}

function normalizeV1Node(raw, { expectedIdentity = null, now, referenceTs, secrets = [] } = {}) {
  if (!isPlainObject(raw)) return null;

  const nodeOriginRaw = raw.origin !== undefined && raw.origin !== null ? String(raw.origin) : "";
  const nodeHostRaw = raw.host !== undefined && raw.host !== null ? String(raw.host) : "";
  const nodeOriginIdentity = nodeOriginRaw ? parseOriginInfo(nodeOriginRaw) : null;
  if (nodeOriginRaw && (!nodeOriginIdentity || !nodeOriginIdentity.origin)) return null;
  const nodeHostIdentity = nodeHostRaw ? parseOriginInfo(nodeHostRaw) : null;
  if (nodeHostRaw && !nodeHostIdentity) return null;
  if (nodeOriginIdentity && nodeHostIdentity && !identitiesCompatible(nodeOriginIdentity, nodeHostIdentity)) return null;
  const nodeIdentity = nodeOriginIdentity || nodeHostIdentity || null;
  if (expectedIdentity && nodeIdentity && !identitiesCompatible(nodeIdentity, expectedIdentity)) return null;

  let id = null;
  const rawId = raw.id ?? raw.node_id ?? raw.nodeId;
  if (typeof rawId === "string" || (typeof rawId === "number" && Number.isFinite(rawId))) {
    id = scrubText(rawId, 128, secrets);
  }
  const port = toStrictPort(raw.port);
  if (!id && port === null) return null;

  const idNodeNumber = nodeNumberFromId(id);
  const portNodeNumber = nodeNumberFromPort(port);
  if (idNodeNumber !== null && portNodeNumber !== null && idNodeNumber !== portNodeNumber) {
    // Conflicting node identity: never guess which lane this row describes.
    return null;
  }
  const nodeNumber = idNodeNumber ?? portNodeNumber;

  const state = (scrubText(raw.state, 64, secrets) || "").toLowerCase();
  const transportState = (scrubText(raw.transport_state, 64, secrets) || "").toLowerCase();
  const providerState = (scrubText(raw.provider_state, 64, secrets) || "").toLowerCase();
  const routeState = normalizeRouteState(raw.route_state);
  const activeSessions = toStrictNonNegativeInt(raw.active_sessions);
  const sessionsValid = raw.sessions_valid === true;
  const sessionsFreshFlag = raw.sessions_fresh === true;
  const hasMeasuredAt = raw.sessions_measured_at !== undefined
    && raw.sessions_measured_at !== null
    && raw.sessions_measured_at !== "";
  const sessionsMeasuredAt = hasMeasuredAt ? toTimestampMs(raw.sessions_measured_at, now) : null;
  const sessionsMeasuredInvalid = hasMeasuredAt && sessionsMeasuredAt === null;
  const healthAgeSeconds = toStrictNonNegativeNumber(raw.health_age_seconds);
  const providerAgeSeconds = toStrictNonNegativeNumber(raw.provider_age_seconds);
  const latencyMs = toStrictNonNegativeNumber(raw.latency_ms);
  const generation = toStrictNonNegativeInt(raw.generation);
  const dnsOk = typeof raw.dns_ok === "boolean" ? raw.dns_ok : null;
  const httpsOk = typeof raw.https_ok === "boolean" ? raw.https_ok : null;
  const lastError = scrubText(raw.last_error, 240, secrets);

  return {
    id,
    nodeNumber,
    port,
    state,
    transportState,
    providerState,
    routeState: routeState.value,
    routeStateValid: routeState.valid,
    activeSessions,
    sessionsValid,
    sessionsFreshFlag,
    sessionsMeasuredAt,
    sessionsMeasuredInvalid,
    healthAgeSeconds,
    providerAgeSeconds,
    latencyMs,
    dnsOk,
    httpsOk,
    generation,
    lastError,
    nodeIdentity,
    referenceTs,
  };
}

function parseEligibleOrder(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (typeof item === "string" || typeof item === "number") {
      const token = scrubText(item, 128);
      if (token) out.push(token);
    } else if (isPlainObject(item)) {
      const token = scrubText(item.id ?? item.node_id ?? item.port, 128);
      if (token) out.push(token);
    }
  }
  return out;
}

function validateDeclaredHost(payload, expectedIdentity) {
  if (payload.host === undefined || payload.host === null) return true;
  const declared = parseOriginInfo(String(payload.host));
  if (!declared) return false;
  if (expectedIdentity && !identitiesCompatible(declared, expectedIdentity)) return false;
  return true;
}

function buildV1Snapshot(payload, {
  originInfo = null,
  declaredHost = null,
  now = Date.now(),
  secrets = [],
} = {}) {
  if (!isPlainObject(payload) || !Array.isArray(payload.nodes)) return null;

  const hostIdentity = declaredHost !== null && declaredHost !== undefined && declaredHost !== ""
    ? parseOriginInfo(String(declaredHost))
    : null;
  if (declaredHost !== null && declaredHost !== undefined && declaredHost !== "" && !hostIdentity) return null;
  const expectedIdentity = originInfo || hostIdentity;
  if (originInfo && hostIdentity && !identitiesCompatible(originInfo, hostIdentity)) return null;

  let payloadOriginIdentity = null;
  if (payload.origin !== undefined && payload.origin !== null) {
    payloadOriginIdentity = parseOriginInfo(String(payload.origin));
    if (!payloadOriginIdentity || !payloadOriginIdentity.origin) return null;
    if (expectedIdentity && !identitiesCompatible(payloadOriginIdentity, expectedIdentity)) return null;
  }
  if (!validateDeclaredHost(payload, expectedIdentity || payloadOriginIdentity)) return null;

  const snapshotTs = toTimestampMs(payload.snapshot_ts, now);
  if (snapshotTs === null || snapshotTs <= 0) return null;

  const canonicalIdentity = expectedIdentity
    || payloadOriginIdentity
    || parseOriginInfo(normalizeOriginKey(payload.origin) || "");
  const canonicalOrigin = originInfo?.origin || payloadOriginIdentity?.origin || canonicalIdentity?.origin || null;
  const originHost = originInfo?.host || canonicalIdentity?.host || null;
  const resolvedHost = originHost
    || (hostIdentity?.host || null)
    || scrubText(declaredHost, 128);
  const nodeExpectedIdentity = expectedIdentity || payloadOriginIdentity || null;

  const nodes = [];
  for (const rawNode of payload.nodes) {
    const node = normalizeV1Node(rawNode, {
      expectedIdentity: nodeExpectedIdentity,
      now,
      referenceTs: snapshotTs,
      secrets,
    });
    if (!node) continue;
    // A node row must belong to this origin/host when it declares one.
    if (node.nodeIdentity && canonicalIdentity && !identitiesCompatible(node.nodeIdentity, canonicalIdentity)) continue;
    node.eligibleOrderRank = null;
    nodes.push(node);
  }

  const eligibleOrder = parseEligibleOrder(
    payload.routing && typeof payload.routing === "object" ? payload.routing.eligible_order : null
  );
  const ageMs = now - snapshotTs;
  const stale = ageMs > WARP_NODES_MAX_AGE_MS || -ageMs > WARP_NODES_MAX_FUTURE_SKEW_MS;
  return {
    protocol: "v1",
    checkedAt: now,
    fresh: !stale,
    stale,
    snapshotTs,
    origin: canonicalOrigin,
    originHost,
    declaredHost: resolvedHost || null,
    nodes,
    routing: { eligibleOrder },
  };
}

function normalizeLegacySnapshot(snapshot, now, prevSnapshot = null) {
  if (!isPlainObject(snapshot) || !Array.isArray(snapshot.nodes)) return null;
  const prevNodes = prevSnapshot?.protocol === "legacy" ? prevSnapshot.nodes : null;
  const nodes = new Map();
  const recoveredNodes = new Set();
  for (const node of snapshot.nodes) {
    if (!isPlainObject(node)) continue;
    const number = Number(node?.node);
    if (!Number.isInteger(number) || number <= 0) continue;
    const nextNode = {
      ready: node.ready === true,
      state: scrubText(node.state || "unknown", 64) || "unknown",
      lastError: node.last_error ? scrubText(node.last_error, 240) : null,
      observedAt: Number(node?.observed_at ?? node?.observedAt ?? node?.checked_at ?? node?.checkedAt ?? now),
      ipv6Prefix64: node?.ipv6_prefix64 ? scrubText(node.ipv6_prefix64, 64) : null,
      lastRestartTs: Number(node?.last_restart_ts) || 0,
      recovering: node?.recovering === true || String(node?.state || "").toLowerCase() === "recovering",
    };
    nodes.set(number, nextNode);
    const prev = prevNodes?.get(number);
    if (prev) {
      const prefixChanged = Boolean(nextNode.ipv6Prefix64 && prev.ipv6Prefix64 && nextNode.ipv6Prefix64 !== prev.ipv6Prefix64);
      const restarted = nextNode.lastRestartTs > (prev.lastRestartTs || 0);
      const recovered = nextNode.ready === true && (prev.ready === false || prev.state === "recovering" || prev.state === "degraded");
      if (prefixChanged || restarted || recovered) recoveredNodes.add(number);
    }
  }
  return { nodes, recoveredNodes };
}

function poolControlOrigin(pool) {
  return parseOriginInfo(pool?.rotate_url);
}

function poolProxyOrigin(pool) {
  return parseOriginInfo(pool?.url);
}

function poolMatchesRecoveredOrigin(pool, snapshot) {
  if (!snapshot.origin && !snapshot.declaredHost && !snapshot.originHost) return true;
  const identities = [poolControlOrigin(pool), poolProxyOrigin(pool)].filter(Boolean);
  if (identities.length === 0) return !snapshot.origin && !snapshot.declaredHost && !snapshot.originHost;
  for (const info of identities) {
    if (snapshot.origin && info.origin === snapshot.origin) return true;
    if (snapshot.originHost && info.host === snapshot.originHost) return true;
    if (snapshot.declaredHost && info.host === snapshot.declaredHost) return true;
    if (snapshot.declaredHost && !snapshot.declaredHost.includes(":") && info.hostname === snapshot.declaredHost) return true;
  }
  return false;
}

function clearRecoveredPoolState(snapshot, recoveredNodes) {
  if (!recoveredNodes || recoveredNodes.size === 0) return;
  for (const pool of getProxyPools()) {
    const nodeNum = extractWarpNode(pool);
    if (nodeNum === null || !recoveredNodes.has(nodeNum)) continue;
    if (!poolMatchesRecoveredOrigin(pool, snapshot)) continue;
    clearOpencodeGateCooldown(pool.url);
    clearProxyPoolExhausted(pool);
  }
}

function snapshotStorageKey(snapshot) {
  if (snapshot?.origin) return `origin:${snapshot.origin}`;
  const hostIdentity = snapshot?.originHost
    ? parseOriginInfo(snapshot.originHost)
    : snapshot?.declaredHost
      ? parseOriginInfo(snapshot.declaredHost)
      : null;
  if (hostIdentity?.host) return `host:${hostIdentity.host}`;
  return null;
}

function storeSnapshot(snapshot) {
  const key = snapshotStorageKey(snapshot);
  if (key) scopedSnapshots.set(key, snapshot);
  else unscopedSnapshot = snapshot;
}

function makeUnverifiedV1Snapshot({
  originInfo = null,
  declaredHost = null,
  now = Date.now(),
  lastError = null,
} = {}) {
  const hostIdentity = originInfo || (declaredHost ? parseOriginInfo(String(declaredHost)) : null);
  return {
    protocol: "v1",
    checkedAt: now,
    fresh: false,
    stale: true,
    snapshotTs: null,
    origin: originInfo?.origin || null,
    originHost: hostIdentity?.host || null,
    declaredHost: hostIdentity?.host || scrubText(declaredHost, 128),
    nodes: [],
    routing: { eligibleOrder: [] },
    lastError: scrubText(lastError, 160),
    unverified: true,
  };
}

export function setWarpReadinessSnapshot(snapshot, now = Date.now(), options = {}) {
  if (!isPlainObject(snapshot) || !Array.isArray(snapshot.nodes)) {
    return false;
  }

  const optionOriginRaw = options.origin ?? options.control_origin ?? null;
  const optionOrigin = optionOriginRaw !== null && optionOriginRaw !== undefined && String(optionOriginRaw).trim()
    ? parseOriginInfo(String(optionOriginRaw))
    : null;

  const payloadOriginRaw = snapshot.origin ?? snapshot.control_origin ?? null;
  const payloadOrigin = payloadOriginRaw !== null && payloadOriginRaw !== undefined && String(payloadOriginRaw).trim()
    ? parseOriginInfo(String(payloadOriginRaw))
    : null;

  const declaredHost = snapshot.host ?? options.host ?? null;
  const declaredIdentity = declaredHost !== null && declaredHost !== undefined && String(declaredHost).trim()
    ? parseOriginInfo(String(declaredHost))
    : null;

  const looksV1 = options.protocol === "v1"
    || snapshot.protocol === "v1"
    || snapshot.snapshot_ts !== undefined
    || snapshot.routing !== undefined
    || snapshot.summary !== undefined
    || snapshot.nodes.some((node) => isPlainObject(node) && (
      "active_sessions" in node
      || "transport_state" in node
      || "provider_state" in node
      || "route_state" in node
      || "sessions_valid" in node
      || "sessions_fresh" in node
      || "sessions_measured_at" in node
    ));

  const markTargetUnverified = (reason) => {
    const targetOrigin = optionOrigin?.origin
      ? optionOrigin
      : optionOrigin?.host
        ? optionOrigin
        : payloadOrigin?.origin
          ? payloadOrigin
          : payloadOrigin?.host
            ? payloadOrigin
            : declaredIdentity?.host
              ? declaredIdentity
              : null;
    const marker = makeUnverifiedV1Snapshot({
      originInfo: targetOrigin?.origin ? targetOrigin : null,
      declaredHost: targetOrigin?.host || null,
      now,
      lastError: reason,
    });
    if (snapshotStorageKey(marker)) storeSnapshot(marker);
    else if (looksV1) unscopedSnapshot = marker;
    return false;
  };

  if (optionOriginRaw !== null && optionOriginRaw !== undefined && String(optionOriginRaw).trim() && !optionOrigin) {
    return false;
  }
  if (payloadOriginRaw !== null && payloadOriginRaw !== undefined && String(payloadOriginRaw).trim() && !payloadOrigin) {
    if (looksV1) return markTargetUnverified("snapshot_unverified");
    return false;
  }
  if (optionOrigin?.origin && payloadOrigin?.origin && optionOrigin.origin !== payloadOrigin.origin) {
    if (looksV1) return markTargetUnverified("origin_mismatch");
    return false;
  }
  if (optionOrigin && payloadOrigin && !identitiesCompatible(optionOrigin, payloadOrigin)) {
    if (looksV1) return markTargetUnverified("origin_mismatch");
    return false;
  }

  const originInfo = optionOrigin?.origin
    ? optionOrigin
    : payloadOrigin?.origin
      ? payloadOrigin
      : optionOrigin || payloadOrigin || null;
  if (declaredHost !== null && declaredHost !== undefined && declaredHost !== "") {
    if (!declaredIdentity) {
      if (looksV1) return markTargetUnverified("snapshot_unverified");
      return false;
    }
    if (originInfo && !identitiesCompatible(originInfo, declaredIdentity)) {
      if (looksV1) return markTargetUnverified("host_origin_mismatch");
      return false;
    }
  }

  if (looksV1) {
    const built = buildV1Snapshot(snapshot, {
      originInfo,
      declaredHost,
      now,
      secrets: options.secrets || [],
    });
    if (!built) {
      // Keep other hosts/snapshots intact. Only replace this scope with an
      // unverified marker so stale/invalid v1 data is never treated as healthy.
      const marker = makeUnverifiedV1Snapshot({
        originInfo,
        declaredHost,
        now,
        lastError: "snapshot_unverified",
      });
      if (snapshotStorageKey(marker)) storeSnapshot(marker);
      else unscopedSnapshot = marker;
      return false;
    }
    storeSnapshot(built);
    // V1 readiness refreshes never clear quota/gate cooldowns: only explicit
    // legacy recovery semantics clear them, so Retry-After/429 state is kept.
    return built.fresh === true;
  }

  const built = normalizeLegacySnapshot(snapshot, now, null);
  if (!built) return false;
  const scopeKeyOrigin = originInfo?.origin || null;
  const scopeKeyHost = !scopeKeyOrigin && originInfo?.host
    ? originInfo.host
    : !scopeKeyOrigin && declaredHost
      ? parseOriginInfo(String(declaredHost))?.host || null
      : null;
  const prevSnapshot = scopeKeyOrigin
    ? scopedSnapshots.get(`origin:${scopeKeyOrigin}`) || null
    : scopeKeyHost
      ? scopedSnapshots.get(`host:${scopeKeyHost}`) || null
      : unscopedSnapshot;
  const normalized = normalizeLegacySnapshot(snapshot, now, prevSnapshot);
  if (!normalized) return false;
  const snapshotHost = originInfo?.host
    || (declaredHost !== null && declaredHost !== undefined && String(declaredHost).trim()
      ? parseOriginInfo(String(declaredHost))?.host || null
      : null);
  const legacySnapshot = {
    protocol: "legacy",
    checkedAt: now,
    fresh: snapshot.fresh === true,
    origin: scopeKeyOrigin,
    originHost: snapshotHost,
    declaredHost: snapshotHost,
    nodes: normalized.nodes,
  };
  storeSnapshot(legacySnapshot);
  clearRecoveredPoolState(legacySnapshot, normalized.recoveredNodes);
  return true;
}

export function resetWarpReadinessSnapshot() {
  unscopedSnapshot = null;
  scopedSnapshots.clear();
}

function findScopedSnapshotForPool(pool) {
  const control = poolControlOrigin(pool);
  const proxy = poolProxyOrigin(pool);
  if (control?.origin && scopedSnapshots.has(`origin:${control.origin}`)) {
    return scopedSnapshots.get(`origin:${control.origin}`);
  }
  if (proxy?.origin && scopedSnapshots.has(`origin:${proxy.origin}`)) {
    return scopedSnapshots.get(`origin:${proxy.origin}`);
  }
  if (control?.host && scopedSnapshots.has(`host:${control.host}`)) {
    return scopedSnapshots.get(`host:${control.host}`);
  }
  const identities = [control, proxy].filter(Boolean);
  if (identities.length === 0) return null;
  const matches = [];
  for (const snapshot of scopedSnapshots.values()) {
    const snapshotIdentity = snapshot.origin
      ? parseOriginInfo(snapshot.origin)
      : snapshot.originHost
        ? parseOriginInfo(snapshot.originHost)
        : snapshot.declaredHost
          ? parseOriginInfo(snapshot.declaredHost)
          : null;
    if (!snapshotIdentity) continue;
    const compatible = identities.some((identity) => {
      if (snapshot.origin && identity.origin) return snapshot.origin === identity.origin;
      return identitiesCompatible(identity, snapshotIdentity);
    });
    if (compatible) matches.push(snapshot);
  }
  return matches.length === 1 ? matches[0] : null;
}

function resolveSnapshotForPool(pool) {
  const scoped = findScopedSnapshotForPool(pool);
  if (scoped) return scoped;
  if (scopedSnapshots.size > 0) {
    // There is host-scoped data, but none for this pool: never borrow another
    // host's snapshot just because node numbers/ports happen to match.
    if (poolControlOrigin(pool) || poolProxyOrigin(pool)) return null;
  }
  return unscopedSnapshot;
}

function poolPort(pool) {
  try {
    const parsed = new URL(String(pool?.url || ""));
    if (!parsed.port) return null;
    const port = Number(parsed.port);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

function nodeMatchesPool(node, pool, lane) {
  if (node.nodeIdentity) {
    const poolIdentities = [poolControlOrigin(pool), poolProxyOrigin(pool)].filter(Boolean);
    if (poolIdentities.length > 0 && !poolIdentities.some((info) => identitiesCompatible(node.nodeIdentity, info))) {
      return false;
    }
  }
  const port = poolPort(pool);
  let matched = false;
  if (node.nodeNumber !== null && node.nodeNumber !== undefined && lane !== null) {
    if (node.nodeNumber !== lane) return false;
    matched = true;
  }
  if (node.port !== null && node.port !== undefined && port !== null) {
    if (node.port !== port) return false;
    matched = true;
  }
  if (!matched && node.id && pool?.name) {
    matched = normalizeLower(node.id) === normalizeLower(pool.name);
  }
  return matched;
}

function eligibleOrderRankFor(node, order) {
  if (!Array.isArray(order) || order.length === 0) return null;
  for (let i = 0; i < order.length; i++) {
    const token = order[i];
    const lower = normalizeLower(token);
    if (node.id && normalizeLower(node.id) === lower) return i;
    const tokenNumber = nodeNumberFromId(token);
    if (tokenNumber !== null && node.nodeNumber !== null && tokenNumber === node.nodeNumber) return i;
    if (node.nodeNumber !== null && /^\d+$/.test(lower) && Number(lower) === node.nodeNumber) return i;
    if (node.port !== null && /^\d+$/.test(lower) && Number(lower) === node.port) return i;
  }
  return null;
}

function v1UnknownReadiness(snapshot, lastError, reason) {
  return {
    state: "unknown",
    checkedAt: snapshot?.checkedAt ?? null,
    lastError: lastError || null,
    eligible: false,
    loadAware: true,
    source: "v1",
    protocol: "v1",
    reason: reason || null,
    stale: snapshot?.fresh !== true,
    snapshotTs: snapshot?.snapshotTs ?? null,
    activeSessions: null,
    sessionsValid: false,
    sessionsFresh: false,
    sessionsMeasuredAt: null,
    routeState: null,
    transportState: null,
    providerState: null,
    nodeState: "unknown",
    nodeId: null,
    port: null,
    latencyMs: null,
    dnsOk: null,
    httpsOk: null,
    generation: null,
    healthAgeSeconds: null,
    providerAgeSeconds: null,
    ipv6Prefix64: null,
    lastRestartTs: 0,
    recovering: false,
  };
}

function evaluateV1Readiness(snapshot, pool, lane, now) {
  const snapshotStale = snapshot.fresh !== true
    || !Number.isFinite(snapshot.snapshotTs)
    || snapshot.snapshotTs - now > WARP_NODES_MAX_FUTURE_SKEW_MS
    || now - snapshot.snapshotTs > WARP_NODES_MAX_AGE_MS
    || now - snapshot.checkedAt > WARP_NODES_MAX_AGE_MS;
  if (snapshotStale) {
    return {
      ...v1UnknownReadiness(snapshot, snapshot.lastError || "snapshot_stale", "snapshot_stale"),
      stale: true,
    };
  }

  const matches = (snapshot.nodes || []).filter((candidate) => nodeMatchesPool(candidate, pool, lane));
  if (matches.length !== 1) {
    const reason = matches.length > 1 ? "ambiguous_node_identity" : "node_unknown";
    return v1UnknownReadiness(snapshot, matches.length > 1 ? "ambiguous node identity" : null, reason);
  }
  const node = matches[0];

  const dataFresh = !node.sessionsMeasuredInvalid
    && node.sessionsMeasuredAt !== null
    && node.sessionsMeasuredAt - now <= WARP_NODES_MAX_FUTURE_SKEW_MS
    && now - node.sessionsMeasuredAt <= WARP_NODES_MAX_SESSIONS_AGE_MS;
  const sessionsFresh = node.sessionsFreshFlag === true && dataFresh;
  const snapshotAgeSeconds = Math.max(0, now - snapshot.snapshotTs) / 1000;
  const effectiveHealthAge = node.healthAgeSeconds === null
    ? null
    : node.healthAgeSeconds + snapshotAgeSeconds;
  const healthAgeOk = effectiveHealthAge !== null
    && effectiveHealthAge <= WARP_NODES_MAX_HEALTH_AGE_SECONDS;
  const providerAgeOk = node.providerAgeSeconds === null
    || node.providerAgeSeconds + snapshotAgeSeconds <= WARP_NODES_MAX_HEALTH_AGE_SECONDS;
  const stateHealthy = HEALTHY_STATES.has(node.state);
  const transportHealthy = HEALTHY_STATES.has(node.transportState);
  const providerOk = node.providerState === "" || HEALTHY_STATES.has(node.providerState);
  const routeAllowed = node.routeStateValid === true && node.routeState !== "drain";
  const mediaOk = node.dnsOk !== false && node.httpsOk !== false;
  const eligible = Boolean(
    stateHealthy
    && transportHealthy
    && providerOk
    && routeAllowed
    && node.sessionsValid === true
    && sessionsFresh
    && node.activeSessions !== null
    && healthAgeOk
    && providerAgeOk
    && mediaOk
  );

  let state = "unknown";
  if (eligible) state = "ready";
  else if (
    node.routeState === "drain"
    || !node.routeStateValid
    || !stateHealthy
    || !transportHealthy
    || !providerOk
    || !mediaOk
    || (effectiveHealthAge !== null && !healthAgeOk)
    || !providerAgeOk
  ) {
    state = "degraded";
  }

  let lastError = node.lastError || null;
  let reason = null;
  if (!eligible) {
    if (node.routeState === "drain") {
      lastError = "route_state=drain";
      reason = "draining";
    } else if (!node.routeStateValid) {
      lastError = "route_state unverified";
      reason = "route_unverified";
    } else if (!stateHealthy || !transportHealthy || !providerOk) {
      lastError = "node unhealthy";
      reason = "node_unhealthy";
    } else if (!mediaOk) {
      lastError = "dns/https unhealthy";
      reason = "media_unhealthy";
    } else if (!healthAgeOk || !providerAgeOk) {
      lastError = "health stale";
      reason = "health_unverified";
    } else if (!node.sessionsValid || !sessionsFresh || node.activeSessions === null) {
      lastError = "sessions unknown";
      reason = "sessions_unverified";
    } else {
      reason = "not_eligible";
    }
  }

  return {
    state,
    checkedAt: snapshot.checkedAt,
    lastError,
    eligible,
    loadAware: true,
    source: "v1",
    protocol: "v1",
    reason,
    stale: false,
    snapshotTs: snapshot.snapshotTs,
    nodeId: node.id,
    port: node.port,
    activeSessions: node.activeSessions,
    sessionsValid: node.sessionsValid,
    sessionsFresh,
    sessionsMeasuredAt: node.sessionsMeasuredAt,
    routeState: node.routeState,
    transportState: node.transportState,
    providerState: node.providerState,
    nodeState: node.state,
    latencyMs: node.latencyMs,
    dnsOk: node.dnsOk,
    httpsOk: node.httpsOk,
    generation: node.generation,
    healthAgeSeconds: effectiveHealthAge,
    providerAgeSeconds: node.providerAgeSeconds,
    eligibleOrderRank: eligibleOrderRankFor(node, snapshot.routing?.eligibleOrder),
    ipv6Prefix64: null,
    lastRestartTs: 0,
    recovering: false,
  };
}

export function getWarpPoolReadiness(pool, now = Date.now()) {
  const lane = extractWarpNode(pool);
  if (!Number.isInteger(lane) || lane <= 0) {
    return {
      state: "unknown",
      checkedAt: null,
      lastError: null,
      eligible: false,
      loadAware: false,
      source: "none",
      activeSessions: null,
    };
  }
  const snapshot = resolveSnapshotForPool(pool);
  if (!snapshot) {
    return {
      state: "unknown",
      checkedAt: null,
      lastError: null,
      eligible: false,
      loadAware: false,
      source: "none",
      activeSessions: null,
    };
  }

  if (snapshot.protocol === "v1") {
    return evaluateV1Readiness(snapshot, pool, lane, now);
  }

  if (snapshot.fresh !== true || now - snapshot.checkedAt > WARP_READINESS_TTL_MS) {
    return {
      state: "unknown",
      checkedAt: snapshot.checkedAt,
      lastError: null,
      eligible: false,
      loadAware: false,
      source: "legacy",
      activeSessions: null,
    };
  }
  const node = snapshot.nodes.get(lane);
  if (!node) {
    return {
      state: "unknown",
      checkedAt: snapshot.checkedAt,
      lastError: null,
      eligible: false,
      loadAware: false,
      source: "legacy",
      activeSessions: null,
    };
  }
  const observedAt = Number(node.observedAt) || snapshot.checkedAt;
  if (now - observedAt > WARP_READINESS_TTL_MS) {
    return {
      state: "unknown",
      checkedAt: observedAt,
      lastError: node.lastError || null,
      eligible: false,
      loadAware: false,
      source: "legacy",
      activeSessions: null,
    };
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
    eligible: normalizedState === "ready",
    loadAware: false,
    source: "legacy",
    protocol: "legacy",
    activeSessions: null,
    sessionsValid: false,
    sessionsFresh: false,
    sessionsMeasuredAt: null,
    routeState: null,
    transportState: null,
    providerState: null,
    nodeState: node.state,
    latencyMs: null,
    dnsOk: null,
    httpsOk: null,
    generation: null,
    healthAgeSeconds: null,
    providerAgeSeconds: null,
  };
}

async function cancelResponseBody(res) {
  try {
    const cancelled = res?.body?.cancel?.();
    if (cancelled && typeof cancelled.catch === "function") await cancelled.catch(() => {});
  } catch {
    // Ignore body cancellation failures.
  }
}

async function fetchNodesResult(fetchFn, target, now) {
  const headers = { Accept: "application/json" };
  if (target.token) headers.Authorization = `Bearer ${target.token}`;
  let res;
  try {
    res = await fetchFn(target.nodesUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(2000),
    });
  } catch (err) {
    return { kind: "unavailable", error: sanitizeError(err, [target.token]) };
  }
  if (!res?.ok) {
    await cancelResponseBody(res);
    const status = res?.status ?? 0;
    if (status === 401 || status === 404 || status >= 500) return { kind: "unavailable", status };
    return { kind: "blocked", status };
  }
  let payload;
  try {
    payload = await res.json();
  } catch {
    return { kind: "invalid_v1", status: res?.status ?? 200 };
  }
  if (!isV1Payload(payload)) return { kind: "not_v1", status: res?.status ?? 200 };
  const snapshot = buildV1Snapshot(payload, {
    originInfo: target.originInfo,
    declaredHost: target.host,
    now,
    secrets: [target.token],
  });
  if (!snapshot) return { kind: "invalid_v1", status: res?.status ?? 200 };
  if (snapshot.fresh !== true) return { kind: "stale_v1", snapshot };
  return { kind: "ok", snapshot };
}

async function fetchLegacyPayload(fetchFn, target) {
  let res;
  try {
    res = await fetchFn(target.statusUrl, { signal: AbortSignal.timeout(2000) });
  } catch {
    return { kind: "unavailable" };
  }
  if (!res?.ok) {
    await cancelResponseBody(res);
    return { kind: "unavailable", status: res?.status ?? 0 };
  }
  let payload;
  try {
    payload = await res.json();
  } catch {
    return { kind: "invalid" };
  }
  if (!isPlainObject(payload) || !Array.isArray(payload.nodes)) return { kind: "invalid" };
  if (payload.origin !== undefined && payload.origin !== null) {
    const payloadOrigin = parseOriginInfo(String(payload.origin));
    if (!payloadOrigin?.origin || payloadOrigin.origin !== target.origin) return { kind: "invalid" };
  }
  if (payload.host !== undefined && payload.host !== null) {
    if (!hostMatchesIdentity(target.originInfo, String(payload.host))) return { kind: "invalid" };
  }
  return { kind: "ok", payload };
}

export async function syncWarpReadiness(fetchFn = fetch, now = Date.now(), options = {}) {
  const targets = resolveWarpTargets(options);
  const previousScoped = new Map(scopedSnapshots);
  const previousUnscoped = unscopedSnapshot;

  const results = await Promise.all(targets.map(async (target) => {
    const shouldTryNodes = Boolean(target.token) || target.tryNodes === true;
    let marker = null;

    if (shouldTryNodes && target.nodesUrl) {
      const nodesResult = await fetchNodesResult(fetchFn, target, now);
      if (nodesResult.kind === "ok") {
        return { target, kind: "snapshot", snapshot: nodesResult.snapshot };
      }
      if (nodesResult.kind === "stale_v1") {
        return { target, kind: "snapshot", snapshot: { ...nodesResult.snapshot, fresh: false, stale: true } };
      }
      if (nodesResult.kind === "invalid_v1") {
        marker = makeUnverifiedV1Snapshot({
          originInfo: target.originInfo,
          declaredHost: target.host,
          now,
          lastError: "nodes_snapshot_unverified",
        });
        return { target, kind: "snapshot", snapshot: marker };
      }
      if (nodesResult.kind === "blocked") {
        marker = makeUnverifiedV1Snapshot({
          originInfo: target.originInfo,
          declaredHost: target.host,
          now,
          lastError: `nodes_http_${nodesResult.status || 0}`,
        });
        return { target, kind: "snapshot", snapshot: marker };
      }
      // unavailable / 401 / 404 / 5xx / non-v1 response: fall back to legacy.
    }

    const legacyResult = await fetchLegacyPayload(fetchFn, target);
    if (legacyResult.kind === "ok") {
      return { target, kind: "legacy", payload: legacyResult.payload };
    }

    if (shouldTryNodes || marker) {
      return {
        target,
        kind: "snapshot",
        snapshot: marker || makeUnverifiedV1Snapshot({
          originInfo: target.originInfo,
          declaredHost: target.host,
          now,
          lastError: "nodes_unavailable",
        }),
      };
    }
    return { target, kind: "none" };
  }));

  unscopedSnapshot = null;
  scopedSnapshots.clear();
  let anyFresh = false;

  for (const result of results) {
    if (result.kind === "snapshot" && result.snapshot) {
      const snapshot = result.snapshot;
      storeSnapshot(snapshot);
      if (snapshot.fresh === true) anyFresh = true;
      continue;
    }
    if (result.kind === "legacy" && result.payload) {
      const target = result.target;
      const scopeProbe = {
        origin: target.origin || null,
        originHost: target.host || null,
        declaredHost: target.host || null,
      };
      const scopeKey = snapshotStorageKey(scopeProbe);
      const prev = scopeKey
        ? previousScoped.get(scopeKey) || null
        : previousUnscoped;
      const normalized = normalizeLegacySnapshot(result.payload, now, prev);
      if (!normalized) {
        const marker = makeUnverifiedV1Snapshot({
          originInfo: target.originInfo,
          declaredHost: target.host,
          now,
          lastError: "legacy_snapshot_unverified",
        });
        storeSnapshot(marker);
        continue;
      }
      const legacySnapshot = {
        protocol: "legacy",
        checkedAt: now,
        fresh: result.payload.fresh === true,
        origin: target.origin || null,
        originHost: target.host || null,
        declaredHost: target.host || null,
        nodes: normalized.nodes,
      };
      storeSnapshot(legacySnapshot);
      clearRecoveredPoolState(legacySnapshot, normalized.recoveredNodes);
      if (legacySnapshot.fresh === true) anyFresh = true;
    }
  }

  return anyFresh;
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

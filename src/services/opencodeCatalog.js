/**
 * OpenCode publishes its own catalog at models.opencode.ai/api.json: the base
 * URL its CLI calls and which models upstream has retired. Both used to be
 * hardcoded, so a model the official CLI sends to `/inference/openai/v1` was
 * sent to the `/inference/v1` gateway instead (its abuse filter is stricter),
 * and retired ids kept being routed until upstream answered 410.
 *
 * The defaults below serve until the first successful fetch. A failed fetch
 * never clears a good snapshot, so a flaky network cannot reroute traffic.
 */
import { captureLine } from "./logger.js";
import { isOpencodeBridgeActive } from "./opencodeBridge.js";
import { DEFAULT_BRIDGE_URL } from "../bridge/opencode-bridge.js";

// v2 is the official OpenCode CLI catalog query. The legacy /api.json shape is
// still accepted below for mirrors and older snapshots.
export const OPENCODE_CATALOG_URL = "https://models.opencode.ai/experimental/v2.0/api.json?type=chat,decision,image,video,realtime,embedding,transcription,speech&include=openai-codex,openai-chatgpt";
export const OPENCODE_CATALOG_LEGACY_URL = "https://models.opencode.ai/api.json";
export const OPENCODE_DEFAULT_BASE_URL = "https://opencode.ai/inference/openai/v1";
export const OPENCODE_LEGACY_BASE_URL = "https://opencode.ai/inference/v1";
export const OPENCODE_CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
export const OPENCODE_CATALOG_TIMEOUT_MS = 8000;

const TRUSTED_CATALOG_BASE_RE = /^https:\/\/([a-z0-9-]+\.)*opencode\.ai(\/|$)/i;

let snapshot = null;
let inflight = null;

export function resetOpencodeCatalog() {
  snapshot = null;
  inflight = null;
}

export function isTrustedCatalogBaseUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    // Do not accept credentials, non-HTTPS URLs, or a hostname which merely
    // contains the trusted suffix. Catalog data is an endpoint authority.
    return parsed.protocol === "https:" &&
      !parsed.username && !parsed.password &&
      TRUSTED_CATALOG_BASE_RE.test(parsed.href);
  } catch {
    return false;
  }
}

function trimBase(url) {
  return String(url).replace(/\/+$/, "");
}

function laneSuffix(lane) {
  if (lane === "responses") return "/responses";
  if (lane === "messages") return "/messages";
  return "/chat/completions";
}

/**
 * Map one catalog entry. `api` may pin a different base for that model alone
 * (the anthropic-protocol models live under /inference/anthropic/v1), and
 * `cost.input === 0` is what makes a model free — the name suffix is not
 * authoritative upstream, e.g. `jev-*` are free evaluation models.
 */
const SUPPORTED_PROTOCOLS = new Set(["chat-completions", "chat", "responses", "messages"]);

function finitePrice(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function protocolForKey(key) {
  const value = String(key || "").toLowerCase();
  if (value === "chat-completions" || value === "completions" || value === "chat") return "chat";
  if (value === "responses" || value === "openai-responses") return "responses";
  if (value === "messages" || value === "anthropic-messages") return "messages";
  return value || null;
}

function routeMetadata(raw) {
  const routes = raw?.api && typeof raw.api === "object" && !Array.isArray(raw.api) ? raw.api : {};
  // v2 orders APIs by preference; preserve that order when selecting a route.
  for (const [key, entry] of Object.entries(routes)) {
    const protocol = protocolForKey(key);
    const base = entry && typeof entry === "object" ? entry.base_url ?? entry.baseURL : entry;
    if (!protocol) continue;
    return {
      protocol,
      supported: SUPPORTED_PROTOCOLS.has(protocol),
      api: isTrustedCatalogBaseUrl(base) ? trimBase(base) : null,
    };
  }
  const legacyApi = raw?.provider?.api ?? (typeof raw?.api === "string" ? raw.api : null);
  return {
    protocol: raw?.protocol ? protocolForKey(raw.protocol) : null,
    supported: !raw?.protocol || SUPPORTED_PROTOCOLS.has(protocolForKey(raw.protocol)),
    api: isTrustedCatalogBaseUrl(legacyApi) ? trimBase(legacyApi) : null,
  };
}

function parseModel(id, raw) {
  if (!raw || typeof raw !== "object") return null;
  const legacyCost = raw.cost && typeof raw.cost === "object" ? raw.cost : null;
  const v2Cost = legacyCost?.text && typeof legacyCost.text === "object" ? legacyCost.text : null;
  const inputPrice = finitePrice(v2Cost?.input?.price ?? legacyCost?.input);
  const outputPrice = finitePrice(v2Cost?.output?.price ?? legacyCost?.output);
  const route = routeMetadata(raw);
  const rawStatus = typeof raw.status === "string" ? raw.status.toLowerCase() : "";
  const status = new Set(["alpha", "beta", "deprecated"]).has(rawStatus) ? rawStatus : "active";
  const capabilities = raw.capabilities && typeof raw.capabilities === "object" ? raw.capabilities : {};
  const reasoning = Boolean(raw.reasoning ?? capabilities.reasoning?.supported);
  const tools = capabilities.tools?.supported === true || Boolean(raw.tools);
  // Legacy catalogs omit output cost for free entries; v2 requires both prices.
  const isFree = v2Cost ? inputPrice === 0 && outputPrice === 0 : inputPrice === 0;
  return {
    id,
    name: typeof raw.name === "string" && raw.name ? raw.name : id,
    type: typeof raw.type === "string" ? raw.type.toLowerCase() : "chat",
    status,
    deprecated: status === "deprecated",
    api: route.api,
    protocol: route.protocol,
    supportedProtocol: route.supported,
    isFree,
    prices: { input: inputPrice, output: outputPrice },
    reasoning,
    capabilities: { tools, reasoning, temperature: capabilities.temperature === true },
    limit: raw.limit ?? raw.limits ?? null,
  };
}

/** Parse a catalog payload into `{ baseUrl, models }`, or null when unusable. */
export function parseOpencodeCatalog(json) {
  // v2 is a provider map; v1 was wrapped as { opencode: { api, models } }.
  const oc = json?.opencode && typeof json.opencode === "object"
    ? json.opencode
    : json && typeof json === "object" && json.models && json.id === "opencode"
      ? json
      : null;
  if (!oc || typeof oc !== "object") return null;
  const models = new Map();
  for (const [id, raw] of Object.entries(oc.models || {})) {
    const model = parseModel(id, raw);
    if (model) models.set(id, model);
  }
  // Provider-level v2 API entries are defaults; v1 has `api` directly.
  const providerApis = oc.api && typeof oc.api === "object" && !Array.isArray(oc.api) ? oc.api : {};
  const firstApi = Object.values(providerApis).find((entry) => entry && typeof entry === "object");
  const providerBase = firstApi?.base_url ?? firstApi?.baseURL ?? oc.api;
  const hasBase = isTrustedCatalogBaseUrl(providerBase);
  if (models.size === 0 && !hasBase) return null;
  return { baseUrl: hasBase ? trimBase(providerBase) : OPENCODE_DEFAULT_BASE_URL, models, schema: json?.opencode?.api ? "v2" : "legacy" };
}

/** Install a payload without fetching; used by the model sync and by tests. */
export function setOpencodeCatalog(json) {
  const parsed = parseOpencodeCatalog(json);
  if (!parsed) return null;
  snapshot = { ...parsed, fetchedAt: Date.now() };
  return snapshot;
}

export function getOpencodeCatalog() {
  return snapshot;
}

export function getOpencodeCatalogBaseUrl() {
  return snapshot?.baseUrl || OPENCODE_DEFAULT_BASE_URL;
}

export function getOpencodeModelInfo(model) {
  const id = typeof model === "string" ? model : model?.id;
  if (!id || !snapshot) return null;
  return snapshot.models.get(id) || snapshot.models.get(String(id).toLowerCase()) || null;
}

export function getOpencodeModelProtocol(model) {
  return getOpencodeModelInfo(model)?.protocol || null;
}

export function isOpencodeModelDeprecated(model) {
  return Boolean(getOpencodeModelInfo(model)?.deprecated);
}

export function getOpencodeCatalogAgeMs(now = Date.now()) {
  return snapshot ? now - snapshot.fetchedAt : Infinity;
}

export function isOpencodeCatalogStale(now = Date.now()) {
  return getOpencodeCatalogAgeMs(now) >= OPENCODE_CATALOG_TTL_MS;
}

/** Free, still-supported models of the installed snapshot. */
export function listOpencodeCatalogFreeModels() {
  if (!snapshot) return [];
  const out = [];
  for (const model of snapshot.models.values()) {
    if (model.deprecated || !model.isFree) continue;
    if (/^jev-/i.test(model.id)) continue;
    out.push({ id: model.id, name: model.name });
  }
  return out;
}

/**
 * Base URL for an external bridge (`opencode-free-bridge` running under Bun,
 * for its TLS fingerprint). Set ZENITH_OPENCODE_BASE_URL to e.g.
 * `http://127.0.0.1:20129/v1`; a trailing slash is ignored.
 */
export function getOpencodeBaseUrlOverride() {
  const raw = process.env.ZENITH_OPENCODE_BASE_URL;
  if (typeof raw === "string" && raw.trim()) return trimBase(raw.trim());
  if (isOpencodeBridgeActive()) return DEFAULT_BRIDGE_URL;
  return null;
}

/**
 * `/messages` carries a Claude-shaped body, which the OpenAI-compatible base
 * refuses. The legacy base serves it today, so that stays the default unless
 * the catalog pins an anthropic base for the model.
 */
function messagesBase(modelApi) {
  if (modelApi && /\/anthropic\//i.test(modelApi)) return modelApi;
  return OPENCODE_LEGACY_BASE_URL;
}

/** Full upstream URL for a model on a lane: chat, responses or messages. */
export function resolveOpencodeUrl(model, lane = "chat") {
  const override = getOpencodeBaseUrlOverride();
  if (override) return `${override}${laneSuffix(lane)}`;

  const modelApi = getOpencodeModelInfo(model)?.api || null;
  const base = modelApi || getOpencodeCatalogBaseUrl();

  if (lane === "messages") return `${messagesBase(modelApi)}${laneSuffix(lane)}`;
  // The Responses lane is that same base with /responses; a base that is not a
  // versioned one cannot be split that way, so such a model stays on chat.
  if (lane === "responses" && !base.endsWith("/v1")) return `${base}${laneSuffix("chat")}`;
  return `${base}${laneSuffix(lane)}`;
}

/**
 * Refresh the snapshot from the catalog. Concurrent callers share one request,
 * and a stale snapshot stays installed when the fetch fails.
 */
export async function refreshOpencodeCatalog({ fetchImpl, timeoutMs = OPENCODE_CATALOG_TIMEOUT_MS, force = false } = {}) {
  if (!force && !isOpencodeCatalogStale()) return { ok: true, cached: true };
  if (inflight) return inflight;

  const doFetch = fetchImpl || globalThis.fetch;
  inflight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const request = (url) => doFetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      let res = await request(OPENCODE_CATALOG_URL);
      let payload = res?.ok ? await res.json() : null;
      let parsed = payload ? parseOpencodeCatalog(payload) : null;
      // Mirrors and older OpenCode installations may only expose v1. A failed
      // or unusable v2 response falls back to the legacy endpoint; a good
      // installed snapshot is retained if both forms fail.
      if (!parsed && res?.status !== 304) {
        res = await request(OPENCODE_CATALOG_LEGACY_URL);
        payload = res?.ok ? await res.json() : null;
        parsed = payload ? parseOpencodeCatalog(payload) : null;
      }
      if (!res?.ok || !parsed) return { ok: false, status: res?.status, code: parsed ? "upstream_error" : "malformed" };
      snapshot = { ...parsed, fetchedAt: Date.now() };
      captureLine(`[OPENCODE] Catalog synced: ${parsed.models.size} models, base ${parsed.baseUrl}`);
      return { ok: true, count: parsed.models.size };
    } catch (err) {
      captureLine(`[OPENCODE] Catalog fetch failed: ${err?.name === "AbortError" ? "timeout" : err?.message || err}`);
      return { ok: false, code: "upstream_error" };
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  })();

  return inflight;
}

/**
 * Keep the snapshot fresh when the model sync scheduler is off (its run also
 * installs the catalog). Unref'd so it never holds the process open.
 */
export function startOpencodeCatalogRefresh({ fetchImpl, intervalMs = OPENCODE_CATALOG_TTL_MS } = {}) {
  const refresh = () => refreshOpencodeCatalog({ fetchImpl }).catch(() => {});
  refresh();
  const timer = setInterval(refresh, intervalMs);
  timer.unref?.();
  return timer;
}

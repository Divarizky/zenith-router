/**
 * WARP pool + OpenCode request monitoring aggregation.
 *
 * This module is intentionally side-effect free: it consumes the allowlisted
 * request-tracing schema (see requestTracing.js), the canonical error classes
 * (see errorClassifier.js), and a WARP `/v1/nodes` snapshot, then produces a
 * dashboard-ready view model.
 *
 * Nothing here performs I/O, reads credentials, or emits prompts/response
 * bodies. Every string that reaches the output is re-sanitized, and events are
 * projected onto a strict allowlist.
 */
import {
  TRACE_SCHEMA_FIELDS,
  sanitizeProxyNode,
} from "./requestTracing.js";
import { ERROR_CLASSES, classifyError } from "./errorClassifier.js";

export const INSTANCE_SCOPES = Object.freeze(["all", "office", "homelab"]);

export const WARP_NODE_STATES = Object.freeze([
  "healthy",
  "degraded",
  "maintenance",
  "unknown",
]);

export const DEFAULT_RECENT_EVENT_LIMIT = 50;
export const MAX_RECENT_EVENT_LIMIT = 200;
export const DEFAULT_STALE_AFTER_SECONDS = 120;

const MAX_STRING_LENGTH = 160;
const URL_CREDENTIAL_RE = /([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/gi;
const BEARER_RE = /\b(bearer)\s+[a-z0-9._~+/-]+=*/gi;

const CANONICAL_ERROR_CLASSES = new Set(Object.values(ERROR_CLASSES));

const TRANSPORT_ERROR_CLASSES = new Set([
  ERROR_CLASSES.TRANSPORT_REFUSED,
  ERROR_CLASSES.TRANSPORT_RESET,
  ERROR_CLASSES.TLS_ERROR,
  ERROR_CLASSES.TIMEOUT,
]);

const ERROR_CLASS_ALIASES = new Map([
  ["ratelimit", ERROR_CLASSES.RATE_LIMIT],
  ["rate_limited", ERROR_CLASSES.RATE_LIMIT],
  ["too_many_requests", ERROR_CLASSES.RATE_LIMIT],
  ["http_429", ERROR_CLASSES.RATE_LIMIT],
  ["clientabort", ERROR_CLASSES.CLIENT_ABORT],
  ["client_disconnect", ERROR_CLASSES.CLIENT_ABORT],
  ["aborted", ERROR_CLASSES.CLIENT_ABORT],
  ["streaminterrupted", ERROR_CLASSES.STREAM_INTERRUPTED],
  ["stream_incomplete", ERROR_CLASSES.STREAM_INTERRUPTED],
  ["dns", ERROR_CLASSES.DNS_ERROR],
  ["dnserror", ERROR_CLASSES.DNS_ERROR],
  ["timedout", ERROR_CLASSES.TIMEOUT],
  ["timeout_error", ERROR_CLASSES.TIMEOUT],
  ["econnrefused", ERROR_CLASSES.TRANSPORT_REFUSED],
  ["econnreset", ERROR_CLASSES.TRANSPORT_RESET],
  ["freeusagelimiterror", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["free_usage_limit", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["free_usage_limit_error", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["quota_exhausted", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["quota", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["insufficient_quota", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["http_402", ERROR_CLASSES.QUOTA_EXHAUSTED],
  ["model_unavailable", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["model_deprecated", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["model_not_found", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["model_retired", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["deprecated", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["decommissioned", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["http_410", ERROR_CLASSES.MODEL_UNAVAILABLE],
  ["policy_refused", ERROR_CLASSES.ACCESS_DENIED],
  ["forbidden", ERROR_CLASSES.ACCESS_DENIED],
  ["http_403", ERROR_CLASSES.ACCESS_DENIED],
]);

/**
 * Distinct provider health conditions exposed by the monitoring summary.
 */
export const PROVIDER_HEALTH_CONDITIONS = Object.freeze({
  OK: "ok",
  QUOTA_EXHAUSTED: "quota_exhausted",
  MODEL_UNAVAILABLE: "model_unavailable",
  POLICY_REFUSED: "policy_refused",
  AUTH_ERROR: "auth_error",
  STREAM_FAILURE: "stream_failure",
  TRANSPORT_ERROR: "transport_error",
  UPSTREAM_UNAVAILABLE: "upstream_unavailable",
  CLIENT_ABORT: "client_abort",
  UNKNOWN_ERROR: "unknown_error",
});

const ALL_HEALTH_CONDITIONS = Object.values(PROVIDER_HEALTH_CONDITIONS);

function scrubText(value, maxLen = MAX_STRING_LENGTH) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object" || typeof value === "function") return null;
  const raw = String(value).trim();
  if (!raw) return null;
  return raw
    .replace(URL_CREDENTIAL_RE, "$1")
    .replace(BEARER_RE, "$1 [redacted]")
    .slice(0, maxLen);
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toNonNegativeNumber(value) {
  const num = toFiniteNumber(value);
  if (num === null) return null;
  return Math.max(0, num);
}

function toCount(value) {
  const num = toFiniteNumber(value);
  if (num === null) return null;
  return Math.max(0, Math.trunc(num));
}

function toDuration(value) {
  const num = toFiniteNumber(value);
  if (num === null) return null;
  return Math.max(0, Math.round(num * 100) / 100);
}

function toHttpStatus(value) {
  const num = toFiniteNumber(value);
  if (num === null) return null;
  return Math.trunc(num);
}

function toNullableBoolean(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
    if (normalized === "false" || normalized === "0" || normalized === "no") return false;
    return null;
  }
  return Boolean(value);
}

function toTimestampMs(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.getTime() : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      return Number.isFinite(num) ? num : null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeNodeState(value) {
  const raw = scrubText(value)?.toLowerCase();
  if (!raw) return "unknown";
  if (["healthy", "ready", "ok", "up", "active"].includes(raw)) return "healthy";
  if (["degraded", "recovering", "warn", "warning", "slow"].includes(raw)) return "degraded";
  if (["maintenance", "draining", "disabled", "paused"].includes(raw)) return "maintenance";
  return "unknown";
}

function classForStatus(status) {
  if (status === 429) return ERROR_CLASSES.RATE_LIMIT;
  if (status === 402) return ERROR_CLASSES.QUOTA_EXHAUSTED;
  if (status === 401) return ERROR_CLASSES.AUTH_ERROR;
  if (status === 403) return ERROR_CLASSES.ACCESS_DENIED;
  if (status === 404 || status === 410) return ERROR_CLASSES.MODEL_UNAVAILABLE;
  if (status === 502 || status === 503 || status === 504) {
    return ERROR_CLASSES.UPSTREAM_UNAVAILABLE;
  }
  return null;
}

/**
 * Projects an arbitrary record onto the request-tracing schema.
 *
 * Missing or malformed values become null. Records with no schema data at all
 * (empty objects, primitives, arrays) are discarded. Secrets and prompts are
 * never copied because only schema fields are read.
 *
 * @param {unknown} input Raw trace record.
 * @returns {object | null} Normalized record, or null when unusable.
 */
export function normalizeTraceRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;

  const record = {
    request_id: scrubText(input.request_id),
    instance: scrubText(input.instance),
    provider: scrubText(input.provider),
    model: scrubText(input.model),
    proxy_node:
      typeof input.proxy_node === "string" || typeof input.proxy_node === "number"
        ? sanitizeProxyNode(input.proxy_node)
        : null,
    transport: scrubText(input.transport),
    stream: toNullableBoolean(input.stream),
    http_status: toHttpStatus(input.http_status),
    connect_ms: toDuration(input.connect_ms),
    ttft_ms: toDuration(input.ttft_ms),
    duration_ms: toDuration(input.duration_ms),
    stream_completed: toNullableBoolean(input.stream_completed),
    error_class: scrubText(input.error_class),
    error_stage: scrubText(input.error_stage),
    retry_after_ms: toNonNegativeNumber(
      input.retry_after_ms !== undefined ? input.retry_after_ms : input.retryAfterMs,
    ),
    ts: null,
    ts_ms: toTimestampMs(input.ts),
  };

  if (record.ts_ms !== null) record.ts = new Date(record.ts_ms).toISOString();

  const hasData = TRACE_SCHEMA_FIELDS.some(
    (field) => record[field] !== null && record[field] !== undefined,
  );
  return hasData ? record : null;
}

function parseJsonLines(text) {
  const candidates = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      candidates.push(JSON.parse(trimmed));
    } catch {
      // Malformed line: skip without failing the whole aggregation.
    }
  }
  return candidates;
}

function normalizeRecordList(input) {
  if (input === null || input === undefined) return [];

  let candidates;
  if (typeof input === "string") {
    candidates = parseJsonLines(input);
  } else if (Array.isArray(input)) {
    candidates = input;
  } else if (typeof input === "object" && typeof input[Symbol.iterator] === "function") {
    candidates = Array.from(input);
  } else {
    candidates = [input];
  }

  const records = [];
  for (const candidate of candidates) {
    const record = normalizeTraceRecord(candidate);
    if (record) records.push(record);
  }
  return records;
}

function normalizeNameList(value) {
  const values = Array.isArray(value) ? value : [value];
  const out = [];
  for (const item of values) {
    const name = scrubText(item)?.toLowerCase();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * Normalizes dashboard filters. Unknown instance scopes fall back to "all";
 * provider/model accept a string or an array and match case-insensitively.
 *
 * @param {object} [filters]
 * @param {string} [filters.instance] "all" | "office" | "homelab".
 * @param {string | string[]} [filters.provider]
 * @param {string | string[]} [filters.model]
 * @param {number} [filters.sinceMs] Inclusive lower bound (epoch ms).
 * @param {number} [filters.untilMs] Inclusive upper bound (epoch ms).
 * @returns {{ instance: string, providers: string[], models: string[], sinceMs: number | null, untilMs: number | null }}
 */
export function normalizeFilters(filters = {}) {
  const src = filters && typeof filters === "object" ? filters : {};
  const rawInstance = scrubText(src.instance)?.toLowerCase() || "all";
  const instance = INSTANCE_SCOPES.includes(rawInstance) ? rawInstance : "all";

  return {
    instance,
    providers: normalizeNameList(src.provider !== undefined ? src.provider : src.providers),
    models: normalizeNameList(src.model !== undefined ? src.model : src.models),
    sinceMs: toTimestampMs(src.sinceMs),
    untilMs: toTimestampMs(src.untilMs),
  };
}

function matchesFilters(record, filters) {
  if (filters.instance !== "all") {
    if (!record.instance || record.instance.toLowerCase() !== filters.instance) return false;
  }

  if (filters.providers.length > 0) {
    if (!record.provider) return false;
    if (!filters.providers.includes(record.provider.toLowerCase())) return false;
  }

  if (filters.models.length > 0) {
    if (!record.model) return false;
    if (!filters.models.includes(record.model.toLowerCase())) return false;
  }

  if (filters.sinceMs !== null) {
    if (record.ts_ms === null || record.ts_ms < filters.sinceMs) return false;
  }

  if (filters.untilMs !== null) {
    if (record.ts_ms === null || record.ts_ms > filters.untilMs) return false;
  }

  return true;
}

/**
 * Filters trace records by instance, provider, model, and inclusive time window.
 *
 * @param {unknown} records Array, iterable, single record, or JSONL string.
 * @param {object} [filters] See normalizeFilters.
 * @returns {object[]} Normalized matching records.
 */
export function filterTraceRecords(records, filters = {}) {
  const normalizedFilters = normalizeFilters(filters);
  return normalizeRecordList(records).filter((record) =>
    matchesFilters(record, normalizedFilters),
  );
}

/**
 * Resolves a trace record's error_class into a canonical error class.
 *
 * Canonical class names and common aliases are recognized first, then the
 * shared classifier is used, and finally the HTTP status provides a fallback.
 *
 * @param {object} record Trace record (raw or normalized).
 * @returns {string | null} Canonical class or null when the record is not an error.
 */
export function resolveErrorClass(record) {
  const src = record && typeof record === "object" ? record : {};
  const raw = scrubText(src.error_class);

  if (raw) {
    const key = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const stripped = key.replace(/_?(error|exception)$/, "");

    if (CANONICAL_ERROR_CLASSES.has(key)) return key;
    if (CANONICAL_ERROR_CLASSES.has(stripped)) return stripped;

    const alias = ERROR_CLASS_ALIASES.get(key) || ERROR_CLASS_ALIASES.get(stripped);
    if (alias) return alias;

    if (/^\d{3}$/.test(raw)) {
      const byStatus = classForStatus(Number(raw));
      if (byStatus) return byStatus;
    }

    const classified = classifyError(raw);
    if (classified !== ERROR_CLASSES.UNKNOWN) return classified;
  }

  return classForStatus(toHttpStatus(src.http_status));
}

/**
 * Classifies a trace record into a dashboard outcome.
 *
 * @param {object} record Trace record (raw or normalized).
 * @returns {"success" | "interrupted" | "rate_limited" | "client_abort" | "transport_error" | "dns_error" | "error"}
 */
export function classifyTraceOutcome(record) {
  const src = record && typeof record === "object" ? record : {};
  const errorClass = resolveErrorClass(src);

  if (errorClass === ERROR_CLASSES.RATE_LIMIT) return "rate_limited";
  if (errorClass === ERROR_CLASSES.QUOTA_EXHAUSTED) return "rate_limited";
  if (errorClass === ERROR_CLASSES.CLIENT_ABORT) return "client_abort";
  if (errorClass === ERROR_CLASSES.DNS_ERROR) return "dns_error";
  if (TRANSPORT_ERROR_CLASSES.has(errorClass)) return "transport_error";
  if (errorClass === ERROR_CLASSES.STREAM_INTERRUPTED) return "interrupted";
  if (errorClass) return "error";

  const status = toHttpStatus(src.http_status);
  if (status !== null && (status < 200 || status >= 300)) return "error";

  if (src.stream_completed === false && src.stream !== false) return "interrupted";

  return "success";
}

function roundRate(value) {
  return Math.round(value * 10000) / 10000;
}

function diagnoseRecord(record) {
  const outcome = classifyTraceOutcome(record);
  if (outcome === "success") return { outcome, errorClass: null };

  const errorClass = resolveErrorClass(record)
    || (outcome === "interrupted" ? ERROR_CLASSES.STREAM_INTERRUPTED : ERROR_CLASSES.UNKNOWN);
  return { outcome, errorClass };
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return null;
  const rank = Math.ceil((p / 100) * sortedValues.length) - 1;
  const index = Math.min(sortedValues.length - 1, Math.max(0, rank));
  return sortedValues[index];
}

function sortedCounts(counts) {
  return Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/**
 * Computes OpenCode request metrics from trace records.
 *
 * Definitions:
 * - success: 2xx (or no status), no error class, and completed when streaming.
 * - interrupted: stream_interrupted class or an incomplete streaming request.
 * - inferenceSuccessRate: success / (total - client aborts); client-cancelled
 *   requests are not inference failures.
 * - streamCompletionRate: completed streams / requests flagged stream=true.
 * - TTFT percentiles use successful or interrupted requests with a finite TTFT
 *   (nearest-rank, so p95 of 4 samples is the 4th).
 * - Rates are 0 when the denominator is empty; percentiles are null.
 *
 * @param {unknown} records Array, iterable, single record, or JSONL string.
 * @returns {object} Metrics summary.
 */
/**
 * Classifies a trace record into a distinct provider health condition.
 *
 * Stream failures and transport/network errors are separate conditions, and
 * quota/rate-limit exhaustion is separate from policy/access refusal.
 *
 * @param {object} record Trace record (raw or normalized).
 * @returns {string} One of PROVIDER_HEALTH_CONDITIONS values.
 */
export function classifyHealthCondition(record) {
  const src = record && typeof record === "object" ? record : {};
  const errorClass = resolveErrorClass(src);

  if (errorClass === ERROR_CLASSES.RATE_LIMIT || errorClass === ERROR_CLASSES.QUOTA_EXHAUSTED) {
    return PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED;
  }
  if (errorClass === ERROR_CLASSES.MODEL_UNAVAILABLE) {
    return PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE;
  }
  if (errorClass === ERROR_CLASSES.ACCESS_DENIED) {
    return PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED;
  }
  if (errorClass === ERROR_CLASSES.AUTH_ERROR) {
    return PROVIDER_HEALTH_CONDITIONS.AUTH_ERROR;
  }
  if (errorClass === ERROR_CLASSES.CLIENT_ABORT) {
    return PROVIDER_HEALTH_CONDITIONS.CLIENT_ABORT;
  }
  if (errorClass === ERROR_CLASSES.STREAM_INTERRUPTED) {
    return PROVIDER_HEALTH_CONDITIONS.STREAM_FAILURE;
  }
  if (TRANSPORT_ERROR_CLASSES.has(errorClass) || errorClass === ERROR_CLASSES.DNS_ERROR) {
    return PROVIDER_HEALTH_CONDITIONS.TRANSPORT_ERROR;
  }
  if (errorClass === ERROR_CLASSES.UPSTREAM_UNAVAILABLE) {
    return PROVIDER_HEALTH_CONDITIONS.UPSTREAM_UNAVAILABLE;
  }
  if (errorClass) return PROVIDER_HEALTH_CONDITIONS.UNKNOWN_ERROR;

  const status = toHttpStatus(src.http_status);
  if (status !== null && (status < 200 || status >= 300)) {
    return PROVIDER_HEALTH_CONDITIONS.UNKNOWN_ERROR;
  }
  if (src.stream_completed === false && src.stream !== false) {
    return PROVIDER_HEALTH_CONDITIONS.STREAM_FAILURE;
  }
  return PROVIDER_HEALTH_CONDITIONS.OK;
}

export function aggregateTraceMetrics(records) {
  const list = normalizeRecordList(records);

  let successCount = 0;
  let interruptedCount = 0;
  let rateLimited429Count = 0;
  let clientAbortCount = 0;
  let transportErrorCount = 0;
  let dnsErrorCount = 0;
  let streamingRequests = 0;
  let completedStreams = 0;
  let errorCount = 0;
  let modelUnavailableCount = 0;
  let quotaExhaustedCount = 0;
  let policyRefusedCount = 0;
  let authErrorCount = 0;
  let streamFailureCount = 0;

  const ttftSamples = [];
  const connectSamples = [];
  const durationSamples = [];
  const byClass = {};
  const byStage = {};

  for (const record of list) {
    const { outcome, errorClass } = diagnoseRecord(record);
    const condition = classifyHealthCondition(record);

    if (outcome === "success") {
      successCount += 1;
    } else {
      errorCount += 1;
    }

    if (outcome === "interrupted") interruptedCount += 1;
    if (outcome === "rate_limited") rateLimited429Count += 1;
    if (outcome === "client_abort") clientAbortCount += 1;
    if (outcome === "transport_error") transportErrorCount += 1;
    if (outcome === "dns_error") dnsErrorCount += 1;

    if (condition === PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE) modelUnavailableCount += 1;
    if (condition === PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED) quotaExhaustedCount += 1;
    if (condition === PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED) policyRefusedCount += 1;
    if (condition === PROVIDER_HEALTH_CONDITIONS.AUTH_ERROR) authErrorCount += 1;
    if (condition === PROVIDER_HEALTH_CONDITIONS.STREAM_FAILURE) streamFailureCount += 1;

    if (record.stream === true) {
      streamingRequests += 1;
      if (record.stream_completed === true) completedStreams += 1;
    }

    if (outcome === "success" || outcome === "interrupted") {
      if (record.ttft_ms !== null) ttftSamples.push(record.ttft_ms);
      if (record.connect_ms !== null) connectSamples.push(record.connect_ms);
      if (record.duration_ms !== null) durationSamples.push(record.duration_ms);
    }

    if (outcome !== "success") {
      byClass[errorClass] = (byClass[errorClass] || 0) + 1;
      const stage = record.error_stage || "unknown";
      byStage[stage] = (byStage[stage] || 0) + 1;
    }
  }

  ttftSamples.sort((a, b) => a - b);
  connectSamples.sort((a, b) => a - b);
  durationSamples.sort((a, b) => a - b);

  const inferenceAttempts = list.length - clientAbortCount;
  const streamCompletionRate = streamingRequests === 0
    ? 0
    : roundRate(completedStreams / streamingRequests);
  const inferenceSuccessRate = inferenceAttempts <= 0
    ? 0
    : roundRate(successCount / inferenceAttempts);

  const latency = {
    connectP50Ms: percentile(connectSamples, 50),
    connectP95Ms: percentile(connectSamples, 95),
    connectSamples: connectSamples.length,
    ttftP50Ms: percentile(ttftSamples, 50),
    ttftP95Ms: percentile(ttftSamples, 95),
    ttftSamples: ttftSamples.length,
    durationP50Ms: percentile(durationSamples, 50),
    durationP95Ms: percentile(durationSamples, 95),
    durationSamples: durationSamples.length,
  };

  return {
    totalRequests: list.length,
    successCount,
    interruptedCount,
    rateLimited429Count,
    clientAbortCount,
    transportErrorCount,
    dnsErrorCount,
    errorCount,
    modelUnavailableCount,
    quotaExhaustedCount,
    policyRefusedCount,
    authErrorCount,
    streamFailureCount,
    streamingRequests,
    streamCompletionRate,
    inferenceSuccessRate,
    ttftP50Ms: percentile(ttftSamples, 50),
    ttftP95Ms: percentile(ttftSamples, 95),
    connectP50Ms: latency.connectP50Ms,
    connectP95Ms: latency.connectP95Ms,
    durationP50Ms: latency.durationP50Ms,
    durationP95Ms: latency.durationP95Ms,
    latency,
    streams: {
      requests: streamingRequests,
      completed: completedStreams,
      incomplete: Math.max(0, streamingRequests - completedStreams),
      completionRate: streamCompletionRate,
      failureCount: streamFailureCount,
    },
    errorBreakdown: {
      byClass: sortedCounts(byClass),
      byStage: sortedCounts(byStage),
    },
  };
}

function latencySummary(connectSamples, ttftSamples, durationSamples) {
  const sortedConnect = [...connectSamples].sort((a, b) => a - b);
  const sortedTtft = [...ttftSamples].sort((a, b) => a - b);
  const sortedDuration = [...durationSamples].sort((a, b) => a - b);
  return {
    connect: {
      p50Ms: percentile(sortedConnect, 50),
      p95Ms: percentile(sortedConnect, 95),
      samples: sortedConnect.length,
    },
    ttft: {
      p50Ms: percentile(sortedTtft, 50),
      p95Ms: percentile(sortedTtft, 95),
      samples: sortedTtft.length,
    },
    duration: {
      p50Ms: percentile(sortedDuration, 50),
      p95Ms: percentile(sortedDuration, 95),
      samples: sortedDuration.length,
    },
  };
}

function summarizeHealthBucket(list) {
  const conditions = Object.fromEntries(ALL_HEALTH_CONDITIONS.map((c) => [c, 0]));
  let successCount = 0;
  let failureCount = 0;
  let clientAbortCount = 0;
  let rateLimitedCount = 0;
  let quotaClassCount = 0;
  let retryAfterHints = 0;
  let maxRetryAfterMs = null;
  let streamRequests = 0;
  let streamCompleted = 0;
  let streamFailureCount = 0;
  const connectSamples = [];
  const ttftSamples = [];
  const durationSamples = [];

  for (const record of list) {
    const condition = classifyHealthCondition(record);
    conditions[condition] += 1;

    if (condition === PROVIDER_HEALTH_CONDITIONS.OK) successCount += 1;
    else if (condition === PROVIDER_HEALTH_CONDITIONS.CLIENT_ABORT) clientAbortCount += 1;
    else failureCount += 1;

    if (condition === PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED) {
      const cls = resolveErrorClass(record);
      if (cls === ERROR_CLASSES.QUOTA_EXHAUSTED) quotaClassCount += 1;
      else rateLimitedCount += 1;
      if (typeof record.retry_after_ms === "number" && Number.isFinite(record.retry_after_ms)) {
        retryAfterHints += 1;
        maxRetryAfterMs = maxRetryAfterMs === null
          ? record.retry_after_ms
          : Math.max(maxRetryAfterMs, record.retry_after_ms);
      }
    }

    const incompleteStream = record.stream === true && record.stream_completed !== true;
    if (condition === PROVIDER_HEALTH_CONDITIONS.STREAM_FAILURE || incompleteStream) {
      streamFailureCount += 1;
    }

    if (record.stream === true) {
      streamRequests += 1;
      if (record.stream_completed === true) streamCompleted += 1;
    }

    if (condition === PROVIDER_HEALTH_CONDITIONS.OK || condition === PROVIDER_HEALTH_CONDITIONS.STREAM_FAILURE) {
      if (record.connect_ms !== null) connectSamples.push(record.connect_ms);
      if (record.ttft_ms !== null) ttftSamples.push(record.ttft_ms);
      if (record.duration_ms !== null) durationSamples.push(record.duration_ms);
    }
  }

  return {
    conditions,
    totals: {
      requests: list.length,
      successCount,
      failureCount,
      clientAbortCount,
      modelUnavailableCount: conditions[PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE],
      quotaExhaustedCount: conditions[PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED],
      policyRefusedCount: conditions[PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED],
      authErrorCount: conditions[PROVIDER_HEALTH_CONDITIONS.AUTH_ERROR],
      streamFailureCount,
      transportErrorCount: conditions[PROVIDER_HEALTH_CONDITIONS.TRANSPORT_ERROR],
      upstreamUnavailableCount: conditions[PROVIDER_HEALTH_CONDITIONS.UPSTREAM_UNAVAILABLE],
      unknownErrorCount: conditions[PROVIDER_HEALTH_CONDITIONS.UNKNOWN_ERROR],
      retryAfterPresentCount: retryAfterHints,
      maxRetryAfterMs,
    },
    quota: {
      exhaustedCount: conditions[PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED],
      rateLimited429Count: rateLimitedCount,
      quotaClassCount,
      policyRefusedCount: conditions[PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED],
      retryAfterPresentCount: retryAfterHints,
      maxRetryAfterMs,
    },
    modelAvailability: {
      unavailableCount: conditions[PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE],
    },
    streams: {
      requests: streamRequests,
      completed: streamCompleted,
      incomplete: Math.max(0, streamRequests - streamCompleted),
      completionRate: streamRequests === 0 ? 0 : roundRate(streamCompleted / streamRequests),
      failureCount: streamFailureCount,
    },
    latency: latencySummary(connectSamples, ttftSamples, durationSamples),
  };
}

/**
 * Builds a structured, secret-free provider health summary from trace records.
 *
 * Conditions separate model unavailability, quota/rate-limit exhaustion,
 * policy refusal, auth errors, stream failures, and transport errors. Only
 * allowlisted trace fields are read; raw error text and secrets never appear.
 *
 * @param {unknown} records Array, iterable, single record, or JSONL string.
 * @returns {object} Health summary with totals, quota, streams, latency, and per-provider buckets.
 */
export function buildProviderHealthSummary(records) {
  const list = normalizeRecordList(records);
  const overall = summarizeHealthBucket(list);

  const providerGroups = new Map();
  for (const record of list) {
    const label = (record.provider || "unknown").toLowerCase();
    if (!providerGroups.has(label)) providerGroups.set(label, []);
    providerGroups.get(label).push(record);
  }

  const byProvider = {};
  for (const label of [...providerGroups.keys()].sort((a, b) => a.localeCompare(b))) {
    byProvider[label] = summarizeHealthBucket(providerGroups.get(label));
  }

  return {
    ...overall,
    byProvider,
  };
}

function pickCount(value, fallback) {
  const num = toCount(value);
  return num === null ? fallback : num;
}

/**
 * Normalizes a WARP `/v1/nodes` snapshot into a pool summary plus node rows.
 *
 * Explicit snapshot counts win when valid; otherwise counts are derived from
 * node states. healthAgeSeconds is the oldest (max) node health age and drives
 * the stale flag together with snapshot.stale.
 *
 * @param {object | null} snapshot WARP nodes snapshot.
 * @param {object} [options]
 * @param {number} [options.staleAfterSeconds] Health-age threshold.
 * @returns {{ pool: object, nodes: object[] }}
 */
export function normalizeWarpSnapshot(snapshot, options = {}) {
  const src = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
    ? snapshot
    : {};
  const configuredThreshold = toNonNegativeNumber(options?.staleAfterSeconds);
  const staleAfterSeconds = configuredThreshold === null
    ? DEFAULT_STALE_AFTER_SECONDS
    : configuredThreshold;

  const rawNodes = Array.isArray(src.nodes) ? src.nodes : [];
  const nodes = [];

  for (const rawNode of rawNodes) {
    if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) continue;
    const id = scrubText(rawNode.id) || scrubText(rawNode.node);
    if (!id) continue;

    const healthAgeSeconds = toNonNegativeNumber(rawNode.health_age_seconds);
    nodes.push({
      id,
      port: toCount(rawNode.port),
      state: normalizeNodeState(rawNode.state),
      activeSessions: toCount(rawNode.active_sessions) ?? 0,
      latencyMs: toDuration(rawNode.latency_ms),
      dnsOk: toNullableBoolean(rawNode.dns_ok),
      httpsOk: toNullableBoolean(rawNode.https_ok),
      generation: toCount(rawNode.generation),
      healthAgeSeconds,
      stale: healthAgeSeconds !== null && healthAgeSeconds > staleAfterSeconds,
    });
  }

  const derived = { healthy: 0, degraded: 0, maintenance: 0, unknown: 0 };
  for (const node of nodes) derived[node.state] += 1;

  const activeSessions = nodes.reduce((sum, node) => sum + node.activeSessions, 0);
  const ages = nodes
    .map((node) => node.healthAgeSeconds)
    .filter((age) => age !== null);
  const healthAgeSeconds = ages.length > 0 ? Math.max(...ages) : null;
  const stale = src.stale === true
    || (healthAgeSeconds !== null && healthAgeSeconds > staleAfterSeconds);

  return {
    pool: {
      healthy: pickCount(src.healthy, derived.healthy),
      degraded: pickCount(src.degraded, derived.degraded),
      maintenance: pickCount(src.maintenance, derived.maintenance),
      unknown: pickCount(src.unknown, derived.unknown),
      total: pickCount(src.total, nodes.length),
      activeSessions,
      healthAgeSeconds,
      stale,
    },
    nodes,
  };
}

function normalizeEventLimit(limit) {
  const num = toFiniteNumber(limit);
  if (num === null) return DEFAULT_RECENT_EVENT_LIMIT;
  return Math.min(MAX_RECENT_EVENT_LIMIT, Math.max(0, Math.trunc(num)));
}

function toEvent(record) {
  const { outcome, errorClass } = diagnoseRecord(record);
  return {
    requestId: record.request_id,
    ts: record.ts,
    tsMs: record.ts_ms,
    instance: record.instance,
    provider: record.provider,
    model: record.model,
    proxyNode: record.proxy_node,
    transport: record.transport,
    stream: record.stream,
    httpStatus: record.http_status,
    ttftMs: record.ttft_ms,
    durationMs: record.duration_ms,
    outcome,
    errorClass,
    errorStage: record.error_stage,
  };
}

/**
 * Builds recent events, newest first, capped to the requested limit.
 * Records with invalid timestamps sort last while preserving input order.
 *
 * @param {unknown} records Trace records.
 * @param {number} [limit=50] Maximum number of events (0..200).
 * @returns {object[]} Sanitized event rows.
 */
export function buildRecentEvents(records, limit = DEFAULT_RECENT_EVENT_LIMIT) {
  const list = normalizeRecordList(records);
  const cap = normalizeEventLimit(limit);

  const ordered = list
    .map((record, index) => ({ record, index }))
    .sort((a, b) => {
      const aTs = a.record.ts_ms;
      const bTs = b.record.ts_ms;
      if (aTs === null && bTs === null) return a.index - b.index;
      if (aTs === null) return 1;
      if (bTs === null) return -1;
      if (bTs !== aTs) return bTs - aTs;
      return a.index - b.index;
    });

  return ordered.slice(0, cap).map(({ record }) => toEvent(record));
}

/**
 * Builds the dashboard view model combining the WARP pool summary, per-node
 * rows, filtered OpenCode metrics, and recent events.
 *
 * @param {object} [input]
 * @param {unknown} [input.traces] Trace records (array, iterable, JSONL string).
 * @param {object | null} [input.snapshot] WARP `/v1/nodes` snapshot.
 * @param {object} [input.filters] Instance/provider/model/time filters.
 * @param {number} [input.recentEventLimit=50] Recent event cap.
 * @param {number} [input.staleAfterSeconds=120] Pool staleness threshold.
 * @param {() => number | number} [input.now=Date.now] Clock for generatedAt.
 * @returns {object} Dashboard view model.
 */
export function buildWarpMonitoringViewModel(input = {}) {
  const {
    traces = [],
    snapshot = null,
    filters = {},
    recentEventLimit = DEFAULT_RECENT_EVENT_LIMIT,
    staleAfterSeconds = DEFAULT_STALE_AFTER_SECONDS,
    now = Date.now,
  } = input && typeof input === "object" ? input : {};

  const normalizedFilters = normalizeFilters(filters);
  const matchedRecords = filterTraceRecords(traces, normalizedFilters);
  const opencode = aggregateTraceMetrics(matchedRecords);
  const providerHealth = buildProviderHealthSummary(matchedRecords);
  const { pool, nodes } = normalizeWarpSnapshot(snapshot, { staleAfterSeconds });
  const recentEvents = buildRecentEvents(matchedRecords, recentEventLimit);

  const rawNow = typeof now === "function" ? now() : now;
  const generatedAtMs = Number.isFinite(rawNow) ? rawNow : Date.now();

  return {
    generatedAt: new Date(generatedAtMs).toISOString(),
    filters: normalizedFilters,
    pool,
    nodes,
    opencode,
    providerHealth,
    recentEvents,
  };
}

/**
 * Convenience alias for consumers that call the dashboard view model by its
 * UI-facing name.
 */
export const buildDashboardViewModel = buildWarpMonitoringViewModel;

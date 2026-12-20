/**
 * Standalone safe compatible provider fallback policy.
 *
 * This module is intentionally self-contained: it performs no I/O, does not
 * read connection stores, and never returns credentials or secret material in
 * its results. Callers pass plain model descriptors and an explicit policy.
 */

export const CAPABILITY_KEYS = Object.freeze([
  "toolCalling",
  "streaming",
  "reasoning",
  "structuredOutput",
]);

export const FAILURE_REASONS = Object.freeze({
  TRANSPORT_UNAVAILABLE: "transport_unavailable",
  PROVIDER_UNAVAILABLE: "provider_unavailable",
  QUOTA_EXHAUSTED: "quota_exhausted",
  RATE_LIMITED: "rate_limited",
  AUTH_FAILURE: "auth_failure",
  CLIENT_ABORT: "client_abort",
  STREAM_INTERRUPTED_AFTER_OUTPUT: "stream_interrupted_after_output",
  INVALID_REQUEST: "invalid_request",
  UNKNOWN: "unknown",
});

const REASON_ALIASES = new Map([
  ["transport_unavailable", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["transport_error", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["transport_refused", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["transport_reset", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["network_error", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["timeout", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["dns_error", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],
  ["tls_error", FAILURE_REASONS.TRANSPORT_UNAVAILABLE],

  ["provider_unavailable", FAILURE_REASONS.PROVIDER_UNAVAILABLE],
  ["upstream_unavailable", FAILURE_REASONS.PROVIDER_UNAVAILABLE],
  ["server_error", FAILURE_REASONS.PROVIDER_UNAVAILABLE],
  ["overloaded", FAILURE_REASONS.PROVIDER_UNAVAILABLE],

  ["quota_exhausted", FAILURE_REASONS.QUOTA_EXHAUSTED],
  ["quota", FAILURE_REASONS.QUOTA_EXHAUSTED],
  ["insufficient_quota", FAILURE_REASONS.QUOTA_EXHAUSTED],
  ["quota_error", FAILURE_REASONS.QUOTA_EXHAUSTED],

  ["rate_limited", FAILURE_REASONS.RATE_LIMITED],
  ["rate_limit", FAILURE_REASONS.RATE_LIMITED],
  ["too_many_requests", FAILURE_REASONS.RATE_LIMITED],

  ["auth_failure", FAILURE_REASONS.AUTH_FAILURE],
  ["auth_error", FAILURE_REASONS.AUTH_FAILURE],
  ["access_denied", FAILURE_REASONS.AUTH_FAILURE],
  ["unauthorized", FAILURE_REASONS.AUTH_FAILURE],
  ["forbidden", FAILURE_REASONS.AUTH_FAILURE],
  ["authentication_error", FAILURE_REASONS.AUTH_FAILURE],
  ["permission_error", FAILURE_REASONS.AUTH_FAILURE],

  ["client_abort", FAILURE_REASONS.CLIENT_ABORT],
  ["client_aborted", FAILURE_REASONS.CLIENT_ABORT],
  ["aborted", FAILURE_REASONS.CLIENT_ABORT],
  ["abort", FAILURE_REASONS.CLIENT_ABORT],
  ["abort_error", FAILURE_REASONS.CLIENT_ABORT],
  ["cancelled", FAILURE_REASONS.CLIENT_ABORT],
  ["canceled", FAILURE_REASONS.CLIENT_ABORT],

  ["stream_interrupted", FAILURE_REASONS.STREAM_INTERRUPTED_AFTER_OUTPUT],
  ["stream_interrupted_after_output", FAILURE_REASONS.STREAM_INTERRUPTED_AFTER_OUTPUT],

  ["invalid_request", FAILURE_REASONS.INVALID_REQUEST],
  ["bad_request", FAILURE_REASONS.INVALID_REQUEST],
]);

const TRANSPORT_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readCapability(model, key) {
  if (!isPlainObject(model)) return undefined;
  if (isPlainObject(model.capabilities) && key in model.capabilities) {
    return model.capabilities[key];
  }
  return model[key];
}

function readContextWindow(model) {
  const value =
    (isPlainObject(model?.capabilities) ? model.capabilities.contextWindow : undefined) ??
    model?.contextWindow;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function candidateId(candidate, index) {
  if (!isPlainObject(candidate)) return null;
  if (typeof candidate.id === "string" && candidate.id.trim()) return candidate.id;
  if (typeof candidate.model === "string" && candidate.model.trim()) return candidate.model;
  return typeof index === "number" ? `candidate-${index}` : null;
}

function candidateProvider(candidate) {
  return isPlainObject(candidate) && typeof candidate.provider === "string"
    ? candidate.provider
    : null;
}

/**
 * Explicit compatibility checks between a primary model and a fallback candidate.
 *
 * A candidate must satisfy every capability required by the primary, provide at
 * least as large a context window, and pass the approved/non-paid policy gate.
 * The policy permits paid or unapproved candidates only with an explicit opt-in.
 */
export function checkModelCompatibility(primary, candidate, policy = {}) {
  const reasons = [];

  if (!isPlainObject(primary)) {
    reasons.push({ code: "missing_primary_descriptor" });
  }
  if (!isPlainObject(candidate)) {
    reasons.push({ code: "missing_candidate_descriptor" });
    return { compatible: false, reasons };
  }

  for (const key of CAPABILITY_KEYS) {
    const required = isPlainObject(primary) ? readCapability(primary, key) === true : false;
    if (required && readCapability(candidate, key) !== true) {
      reasons.push({ code: "capability_missing", capability: key });
    }
  }

  const requiredContext = readContextWindow(primary);
  if (requiredContext !== null) {
    const candidateContext = readContextWindow(candidate);
    if (candidateContext === null || candidateContext < requiredContext) {
      reasons.push({
        code: "context_window_insufficient",
        required: requiredContext,
        actual: candidateContext,
      });
    }
  }

  const allowPaid = policy?.allowPaidFallback === true;
  const allowUnapproved = policy?.allowUnapprovedFallback === true;

  const paid = candidate.paid === true || candidate.isPaid === true;
  if (paid && !allowPaid) {
    reasons.push({ code: "paid_candidate_not_allowed" });
  }

  const approved = candidate.approved === true;
  if (!approved && !allowUnapproved) {
    reasons.push({ code: "unapproved_candidate" });
  }

  return { compatible: reasons.length === 0, reasons };
}

export function isModelCompatible(primary, candidate, policy = {}) {
  return checkModelCompatibility(primary, candidate, policy).compatible;
}

function normalizeReason(input) {
  const rawReason =
    input?.reason ??
    input?.failureReason ??
    input?.failure ??
    input?.error?.reason ??
    input?.error?.kind ??
    input?.error?.code;

  if (typeof rawReason === "string") {
    const normalized = REASON_ALIASES.get(rawReason.trim().toLowerCase());
    if (normalized) return normalized;
  }

  const status = firstFiniteNumber(
    input?.statusCode,
    input?.status,
    input?.error?.statusCode,
    input?.error?.status,
    input?.response?.status
  );
  if (status !== null) {
    if (status === 401 || status === 403) return FAILURE_REASONS.AUTH_FAILURE;
    if (status === 429) return FAILURE_REASONS.RATE_LIMITED;
    if (status === 408) return FAILURE_REASONS.TRANSPORT_UNAVAILABLE;
    if (status === 502 || status === 503 || status === 504) {
      return FAILURE_REASONS.PROVIDER_UNAVAILABLE;
    }
    if (status === 400 || status === 404 || status === 422) {
      return FAILURE_REASONS.INVALID_REQUEST;
    }
  }

  const code = input?.code ?? input?.error?.code;
  if (typeof code === "string") {
    const upper = code.trim().toUpperCase();
    if (TRANSPORT_ERROR_CODES.has(upper)) return FAILURE_REASONS.TRANSPORT_UNAVAILABLE;
    if (upper === "ABORT_ERR" || upper === "ERR_CANCELED") return FAILURE_REASONS.CLIENT_ABORT;
  }

  if (input?.clientAbort === true || input?.error?.clientAbort === true) {
    return FAILURE_REASONS.CLIENT_ABORT;
  }

  const name = input?.name ?? input?.error?.name;
  if (typeof name === "string" && name.trim().toLowerCase() === "aborterror") {
    return FAILURE_REASONS.CLIENT_ABORT;
  }

  if (status !== null) return FAILURE_REASONS.UNKNOWN;
  return FAILURE_REASONS.UNKNOWN;
}

function firstFiniteNumber(...values) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function parseRetryAfter(value, nowMs) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 0 ? value * 1000 : null;
  }
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  const seconds = Number(raw);
  if (Number.isFinite(seconds)) {
    return seconds > 0 ? seconds * 1000 : null;
  }

  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(raw)) {
    return null;
  }
  const targetMs = Date.parse(raw);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  return diffMs > 0 ? diffMs : null;
}

function getRetryWaitMs(input, nowMs) {
  const retryAtMs = firstFiniteNumber(
    input?.retryAtMs,
    input?.error?.retryAtMs,
    input?.response?.retryAtMs
  );
  if (retryAtMs !== null) {
    const remaining = retryAtMs - nowMs;
    if (remaining <= 0) return 0;
    return remaining;
  }

  const explicitMs = firstFiniteNumber(
    input?.retryAfterMs,
    input?.error?.retryAfterMs,
    input?.response?.retryAfterMs
  );
  if (explicitMs !== null) {
    return explicitMs > 0 ? explicitMs : 0;
  }

  const header = input?.retryAfter ?? input?.error?.retryAfter ?? input?.headers?.["retry-after"];
  const parsed = parseRetryAfter(header, nowMs);
  return parsed !== null ? parsed : 0;
}

function hasEmittedOutput(input) {
  if (input?.outputStarted === true) return true;
  if (input?.firstChunkEmitted === true) return true;
  if (input?.toolCallEmitted === true) return true;
  if (typeof input?.chunksEmitted === "number" && input.chunksEmitted > 0) return true;
  if (typeof input?.bytesEmitted === "number" && input.bytesEmitted > 0) return true;
  return false;
}

/**
 * Decide whether a failed primary attempt may safely fall back.
 *
 * - transport_unavailable / provider_unavailable / quota_exhausted: fallback.
 * - rate_limited: wait while Retry-After has not elapsed, then fallback.
 * - auth_failure / client_abort: never fallback.
 * - Any failure after a first chunk/user-visible output or tool call: never
 *   fallback (the downstream response has already started).
 * - Unknown failures fail closed.
 */
export function decideFallback(input = {}) {
  const nowMs =
    typeof input?.nowMs === "number" && Number.isFinite(input.nowMs)
      ? input.nowMs
      : Date.now();
  const normalizedReason = normalizeReason(input);
  const emitted = hasEmittedOutput(input);

  if (emitted) {
    return {
      shouldFallback: false,
      action: "stop",
      reason: FAILURE_REASONS.STREAM_INTERRUPTED_AFTER_OUTPUT,
      originalReason: normalizedReason,
      retryAfterMs: null,
      retryAtMs: null,
      outputStarted: true,
    };
  }

  if (normalizedReason === FAILURE_REASONS.AUTH_FAILURE) {
    return {
      shouldFallback: false,
      action: "stop",
      reason: normalizedReason,
      retryAfterMs: null,
      retryAtMs: null,
      outputStarted: false,
    };
  }

  if (normalizedReason === FAILURE_REASONS.CLIENT_ABORT) {
    return {
      shouldFallback: false,
      action: "stop",
      reason: normalizedReason,
      retryAfterMs: null,
      retryAtMs: null,
      outputStarted: false,
    };
  }

  if (normalizedReason === FAILURE_REASONS.RATE_LIMITED) {
    const waitMs = getRetryWaitMs(input, nowMs);
    if (waitMs > 0) {
      return {
        shouldFallback: false,
        action: "wait",
        reason: normalizedReason,
        retryAfterMs: waitMs,
        retryAtMs: nowMs + waitMs,
        outputStarted: false,
      };
    }
    return {
      shouldFallback: true,
      action: "fallback",
      reason: normalizedReason,
      retryAfterMs: null,
      retryAtMs: null,
      outputStarted: false,
    };
  }

  if (
    normalizedReason === FAILURE_REASONS.TRANSPORT_UNAVAILABLE ||
    normalizedReason === FAILURE_REASONS.PROVIDER_UNAVAILABLE ||
    normalizedReason === FAILURE_REASONS.QUOTA_EXHAUSTED
  ) {
    return {
      shouldFallback: true,
      action: "fallback",
      reason: normalizedReason,
      retryAfterMs: null,
      retryAtMs: null,
      outputStarted: false,
    };
  }

  return {
    shouldFallback: false,
    action: "stop",
    reason: normalizedReason === FAILURE_REASONS.INVALID_REQUEST
      ? normalizedReason
      : FAILURE_REASONS.UNKNOWN,
    retryAfterMs: null,
    retryAtMs: null,
    outputStarted: false,
  };
}

function sanitizeCandidate(candidate) {
  const capabilities = {};
  for (const key of CAPABILITY_KEYS) {
    const value = readCapability(candidate, key);
    if (typeof value === "boolean") capabilities[key] = value;
  }
  const contextWindow = readContextWindow(candidate);
  if (contextWindow !== null) capabilities.contextWindow = contextWindow;

  return {
    id: isPlainObject(candidate) && typeof candidate.id === "string" ? candidate.id : null,
    provider: candidateProvider(candidate),
    capabilities,
    contextWindow,
    paid: candidate?.paid === true || candidate?.isPaid === true,
    approved: candidate?.approved === true,
  };
}

/**
 * Deterministically filter and order fallback candidates.
 *
 * Input order is preserved for eligible candidates. Duplicate candidate ids are
 * rejected after their first occurrence. Rejections carry structured reasons,
 * and result entries never contain raw candidate objects (so credentials,
 * API keys, tokens, or headers cannot leak into the decision payload).
 */
export function selectFallbackCandidates({ primary, candidates = [], policy = {} } = {}) {
  const eligible = [];
  const rejected = [];
  const seen = new Set();

  if (!Array.isArray(candidates)) {
    return {
      eligible,
      rejected: [{ id: null, provider: null, reasons: [{ code: "invalid_candidates_list" }] }],
    };
  }

  candidates.forEach((candidate, index) => {
    const id = candidateId(candidate, index);
    const provider = candidateProvider(candidate);

    if (!isPlainObject(candidate)) {
      rejected.push({
        id,
        provider,
        reasons: [{ code: "missing_candidate_descriptor" }],
      });
      return;
    }

    if (id !== null && seen.has(id)) {
      rejected.push({
        id,
        provider,
        reasons: [{ code: "duplicate_candidate" }],
      });
      return;
    }
    if (id !== null) seen.add(id);

    const compatibility = checkModelCompatibility(primary, candidate, policy);
    if (!compatibility.compatible) {
      rejected.push({
        id,
        provider,
        reasons: compatibility.reasons,
      });
      return;
    }

    eligible.push(sanitizeCandidate(candidate));
  });

  return { eligible, rejected };
}

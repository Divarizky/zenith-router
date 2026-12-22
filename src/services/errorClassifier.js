/**
 * Centralized error classification and proxy-health helpers.
 */

export const ERROR_CLASSES = Object.freeze({
  TRANSPORT_REFUSED: 'transport_refused',
  TRANSPORT_RESET: 'transport_reset',
  TIMEOUT: 'timeout',
  DNS_ERROR: 'dns_error',
  TLS_ERROR: 'tls_error',
  AUTH_ERROR: 'auth_error',
  ACCESS_DENIED: 'access_denied',
  RATE_LIMIT: 'rate_limit',
  QUOTA_EXHAUSTED: 'quota_exhausted',
  MODEL_UNAVAILABLE: 'model_unavailable',
  UPSTREAM_UNAVAILABLE: 'upstream_unavailable',
  CLIENT_ABORT: 'client_abort',
  STREAM_INTERRUPTED: 'stream_interrupted',
  UNKNOWN: 'unknown',
});

const NON_PENALIZING_ERROR_CLASSES = new Set([
  ERROR_CLASSES.RATE_LIMIT,
  ERROR_CLASSES.QUOTA_EXHAUSTED,
  ERROR_CLASSES.MODEL_UNAVAILABLE,
  ERROR_CLASSES.AUTH_ERROR,
  ERROR_CLASSES.ACCESS_DENIED,
  ERROR_CLASSES.CLIENT_ABORT,
]);

const DNS_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_FAIL',
  'EAI_NODATA',
  'EAI_NONAME',
  'EAI_FAMILY',
  'ENODATA',
]);

const RESET_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ECONNABORTED',
]);

const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'TIMEOUT_ERR',
]);

const TLS_CODE_PREFIXES = [
  'CERT_',
  'ERR_TLS_',
  'ERR_SSL_',
  'ERR_CERT_',
];

const TLS_EXACT_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'HOSTNAME_MISMATCH',
]);

const MAX_CAUSE_DEPTH = 5;

function collectErrorChain(input) {
  const chain = [];
  let current = input;
  const seen = new Set();

  while (current && typeof current === 'object' && !seen.has(current) && chain.length < MAX_CAUSE_DEPTH) {
    seen.add(current);
    chain.push(current);
    current = current.cause;
  }

  return chain;
}

function extractStatus(input, context) {
  const candidates = [
    context?.status,
    context?.statusCode,
    typeof input === 'number' ? input : undefined,
    input?.status,
    input?.statusCode,
    input?.response?.status,
    input?.response?.statusCode,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 100 && candidate <= 599) {
      return candidate;
    }
  }
  return null;
}

function classifyByStatus(status) {
  if (status === 401) return ERROR_CLASSES.AUTH_ERROR;
  if (status === 402) return ERROR_CLASSES.QUOTA_EXHAUSTED;
  if (status === 403) return ERROR_CLASSES.ACCESS_DENIED;
  if (status === 404 || status === 410) return ERROR_CLASSES.MODEL_UNAVAILABLE;
  if (status === 429) return ERROR_CLASSES.RATE_LIMIT;
  if (status === 502 || status === 503 || status === 504) return ERROR_CLASSES.UPSTREAM_UNAVAILABLE;
  return null;
}

function isTlsCode(code) {
  if (!code) return false;
  if (TLS_EXACT_CODES.has(code)) return true;
  return TLS_CODE_PREFIXES.some((prefix) => code.startsWith(prefix));
}

function classifyByCodeNameMessage(code, name, message) {
  const upperCode = typeof code === 'string' ? code.toUpperCase() : '';
  const msg = typeof message === 'string' ? message : '';
  const errName = typeof name === 'string' ? name : '';

  if (upperCode === 'CLIENT_ABORT') return ERROR_CLASSES.CLIENT_ABORT;
  if (upperCode === 'STREAM_INTERRUPTED' || upperCode === 'ERR_STREAM_PREMATURE_CLOSE') {
    return ERROR_CLASSES.STREAM_INTERRUPTED;
  }

  if (upperCode === 'ECONNREFUSED') return ERROR_CLASSES.TRANSPORT_REFUSED;
  if (RESET_CODES.has(upperCode)) return ERROR_CLASSES.TRANSPORT_RESET;
  if (DNS_CODES.has(upperCode)) return ERROR_CLASSES.DNS_ERROR;
  if (isTlsCode(upperCode)) return ERROR_CLASSES.TLS_ERROR;
  if (TIMEOUT_CODES.has(upperCode)) return ERROR_CLASSES.TIMEOUT;

  if (errName === 'TimeoutError') return ERROR_CLASSES.TIMEOUT;
  if (errName === 'AbortError' && /time(?:d)?\s*out|timeout|deadline/i.test(msg)) {
    return ERROR_CLASSES.TIMEOUT;
  }

  if (/\bECONNREFUSED\b|connection refused/i.test(msg)) {
    return ERROR_CLASSES.TRANSPORT_REFUSED;
  }
  if (/\bECONNRESET\b|socket hang up|connection reset/i.test(msg)) {
    return ERROR_CLASSES.TRANSPORT_RESET;
  }
  if (/\b(?:ENOTFOUND|EAI_AGAIN)\b|getaddrinfo|dns.*timeout|lookup.*timeout|name resolution/i.test(msg)) {
    return ERROR_CLASSES.DNS_ERROR;
  }
  if (/\b(?:tls|ssl)\b.*(?:handshake|error|alert|fail|version|record|unexpected eof)|certificate|self[- ]signed|unable to verify|cert_has_expired|hostname\/ip does not match/i.test(msg)) {
    return ERROR_CLASSES.TLS_ERROR;
  }
  if (/\bETIMEDOUT\b|time(?:d)?\s*out|timeout|deadline exceeded/i.test(msg)) {
    return ERROR_CLASSES.TIMEOUT;
  }
  if (/truncated sse|sse.*truncat|stream interrupted|premature close|unexpected end of stream|incomplete sse/i.test(msg)) {
    return ERROR_CLASSES.STREAM_INTERRUPTED;
  }
  if (/client abort|client disconnect|aborted by client|aborted by user/i.test(msg)) {
    return ERROR_CLASSES.CLIENT_ABORT;
  }
  if (/FreeUsageLimitError|free usage limit|quota|resource_exhausted|insufficient_quota|usage limit/i.test(msg)) {
    return ERROR_CLASSES.QUOTA_EXHAUSTED;
  }
  if (/rate[_\s-]?limit|too many requests/i.test(msg)) {
    return ERROR_CLASSES.RATE_LIMIT;
  }
  if (/model[_\s-]?not[_\s-]?found|model[_\s-]?deprecated|deprecated[_\s-]?model|model[_\s-]?decommissioned|model[_\s-]?retired|model[_\s-]?does not exist/i.test(msg)) {
    return ERROR_CLASSES.MODEL_UNAVAILABLE;
  }
  if (/access[_\s-]?denied|policy[_\s-]?(?:refus|violation)|forbidden/i.test(msg)) {
    return ERROR_CLASSES.ACCESS_DENIED;
  }

  return null;
}

/**
 * Classify an error, status code, or message into a canonical error class.
 *
 * @param {unknown} input Error instance, plain object, string, or HTTP status code.
 * @param {object} [context] Optional classification hints (status, statusCode, clientAbort, isClientAbort, streamInterrupted, truncated).
 * @returns {string} One of ERROR_CLASSES values.
 */
export function classifyError(input, context = {}) {
  if (context?.clientAbort === true || context?.isClientAbort === true || input?.clientAbort === true) {
    return ERROR_CLASSES.CLIENT_ABORT;
  }

  if (context?.streamInterrupted === true || context?.truncated === true || input?.streamInterrupted === true || input?.truncated === true) {
    return ERROR_CLASSES.STREAM_INTERRUPTED;
  }

  const status = extractStatus(input, context);
  const byStatus = classifyByStatus(status);
  if (byStatus) return byStatus;

  if (typeof input === 'string') {
    return classifyByCodeNameMessage('', '', input) || ERROR_CLASSES.UNKNOWN;
  }

  const chain = collectErrorChain(input);
  for (const item of chain) {
    const classified = classifyByCodeNameMessage(item.code, item.name, item.message);
    if (classified) return classified;
  }

  return ERROR_CLASSES.UNKNOWN;
}

/**
 * Parse an HTTP Retry-After header value into milliseconds.
 * Supports numeric delay-seconds and HTTP-date values.
 *
 * @param {string | number | null | undefined} headerValue Raw Retry-After header value.
 * @param {number} [nowMs=Date.now()] Reference timestamp in milliseconds.
 * @returns {number | null} Non-negative delay in milliseconds, or null if invalid/missing.
 */
export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (headerValue === null || headerValue === undefined) return null;

  if (typeof headerValue === 'number') {
    if (!Number.isFinite(headerValue) || headerValue < 0) return null;
    return Math.round(headerValue * 1000);
  }

  if (typeof headerValue !== 'string') return null;

  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.round(seconds * 1000);
  }

  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return null;

  const refNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  return Math.max(0, dateMs - refNow);
}

/**
 * Determine whether an error class should penalize proxy egress health.
 *
 * @param {string} errorClass Error class returned by classifyError.
 * @returns {boolean} False for rate_limit, auth_error, access_denied, and client_abort; true otherwise.
 */
export function shouldPenalizeProxyHealth(errorClass) {
  return !NON_PENALIZING_ERROR_CLASSES.has(errorClass);
}

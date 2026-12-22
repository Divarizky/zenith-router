/**
 * Evaluasi Live Pre-test Tri-State untuk model (active | quota | dead).
 *
 * Mengadopsi arsitektur dari 9router-auto-free untuk mengevaluasi kesehatan
 * model secara terukur sebelum atau saat digunakan:
 * - active: model responsif, prompt micro-test sukses, latensi tercatat.
 * - quota: model mengalami rate limit (HTTP 429) atau kuota habis, diparkir
 *   dengan penanda latensi sentinel (QUOTA_LATENCY_SENTINEL = 999998).
 * - dead: model mengembalikan HTTP 404, deprecated, atau 401 token invalid/unauthorized.
 */

import {
  isApiKeyRequired,
  INTERNAL_PROBE_HEADER,
  INTERNAL_PROBE_TOKEN,
} from "../security.js";
import { listApiKeys } from "./apiKeys.js";
import { parseRetryAfterMs } from "./errorClassifier.js";
import { isOpencodeModelDeprecated } from "./opencodeCatalog.js";

/**
 * Latensi sentinel untuk menandai model yang terkena rate limit / kuota habis
 * dan diparkir di urutan terbawah tanpa dihapus permanen.
 */
export const QUOTA_LATENCY_SENTINEL = 999998;

const QUOTA_PATTERN =
  /rate[_\s-]?limit|quota|resource_exhausted|too many requests|insufficient_quota|credits?[_\s-]?(?:exhausted|limit)|tokens?[_\s-]?(?:exhausted|limit)|limit[_\s-]?reached|overloaded|exceeded your current quota|capacity/i;

const MODEL_UNAVAILABLE_PATTERN =
  /model[_\s-]?not[_\s-]?found|deprecated|decommissioned|retired|does not exist|no longer available/i;

const AUTH_PATTERN =
  /invalid[_\s-]?api[_\s-]?key|unauthorized|invalid[_\s-]?token|revoked/i;

const POLICY_PATTERN =
  /access[_\s-]?denied|forbidden|policy[_\s-]?(?:refus|violation)|not permitted|account[_\s-]?suspended/i;

const STREAM_PATTERN =
  /truncated sse|sse.*truncat|stream interrupted|premature close|unexpected end of stream|incomplete sse|mid-stream|stream.*(?:abort|incomplete|interrupt)/i;

const TIMEOUT_PATTERN = /\bETIMEDOUT\b|time(?:d)?\s*out|timeout|deadline exceeded/i;

const TRANSPORT_PATTERN =
  /\bECONNREFUSED\b|\bECONNRESET\b|\bENOTFOUND\b|\bEAI_AGAIN\b|connection refused|connection reset|socket hang up|network error|fetch failed|getaddrinfo|\b(?:tls|ssl)\b|certificate/i;

/**
 * Distinct provider health conditions. The legacy tri-state `status` collapses
 * these to `active | quota | dead`; `condition` keeps the cause explicit.
 */
export const HEALTH_CONDITIONS = Object.freeze({
  ACTIVE: "active",
  QUOTA_EXHAUSTED: "quota_exhausted",
  MODEL_UNAVAILABLE: "model_unavailable",
  POLICY_REFUSED: "policy_refused",
  AUTH_ERROR: "auth_error",
  STREAM_FAILURE: "stream_failure",
  TRANSPORT_ERROR: "transport_error",
  TIMEOUT: "timeout",
  UPSTREAM_ERROR: "upstream_error",
  UNKNOWN: "unknown",
});

/**
 * Classifies a probe result into a detailed health condition.
 *
 * @param {object} [result]
 * @param {number} [result.status] HTTP status code
 * @param {string|Error|object} [result.error]
 * @param {boolean} [result.ok]
 * @param {number} [result.latencyMs]
 * @param {boolean} [result.transportError]
 * @param {boolean} [result.catalogDeprecated]
 * @param {boolean} [result.forceProbe] When true, classify from the probe outcome only.
 * @returns {string} One of HEALTH_CONDITIONS values.
 */
export function classifyTestCondition({
  status,
  error,
  ok,
  latencyMs,
  transportError,
  catalogDeprecated,
  forceProbe,
} = {}) {
  if (catalogDeprecated === true && forceProbe !== true) {
    return HEALTH_CONDITIONS.MODEL_UNAVAILABLE;
  }
  if (isParkedLatency(latencyMs)) return HEALTH_CONDITIONS.QUOTA_EXHAUSTED;

  const statusCode = typeof status === "number" ? status : Number.parseInt(status, 10);
  const errText = typeof error === "string"
    ? error
    : (error?.message || error?.error?.message || error?.details || "");

  if (statusCode === 429 || QUOTA_PATTERN.test(errText)) {
    return HEALTH_CONDITIONS.QUOTA_EXHAUSTED;
  }
  if (statusCode === 403) return HEALTH_CONDITIONS.POLICY_REFUSED;
  if (statusCode === 410 || statusCode === 404) return HEALTH_CONDITIONS.MODEL_UNAVAILABLE;
  if (statusCode === 401) return HEALTH_CONDITIONS.AUTH_ERROR;

  if (STREAM_PATTERN.test(errText)) return HEALTH_CONDITIONS.STREAM_FAILURE;
  if (MODEL_UNAVAILABLE_PATTERN.test(errText)) return HEALTH_CONDITIONS.MODEL_UNAVAILABLE;
  if (AUTH_PATTERN.test(errText)) return HEALTH_CONDITIONS.AUTH_ERROR;
  if (POLICY_PATTERN.test(errText)) return HEALTH_CONDITIONS.POLICY_REFUSED;
  if (statusCode === 408 || TIMEOUT_PATTERN.test(errText)) return HEALTH_CONDITIONS.TIMEOUT;
  if (transportError === true || TRANSPORT_PATTERN.test(errText)) {
    return HEALTH_CONDITIONS.TRANSPORT_ERROR;
  }
  if (statusCode >= 500 && statusCode < 600) return HEALTH_CONDITIONS.UPSTREAM_ERROR;

  if ((ok === true || (statusCode >= 200 && statusCode < 300)) && !errText) {
    return HEALTH_CONDITIONS.ACTIVE;
  }
  if (ok === true) return HEALTH_CONDITIONS.ACTIVE;
  return HEALTH_CONDITIONS.UNKNOWN;
}

/**
 * Maps a detailed condition to the legacy tri-state status.
 *
 * @param {string} condition One of HEALTH_CONDITIONS values.
 * @returns {'active' | 'quota' | 'dead'}
 */
export function conditionToHealthStatus(condition) {
  if (condition === HEALTH_CONDITIONS.ACTIVE) return "active";
  if (condition === HEALTH_CONDITIONS.QUOTA_EXHAUSTED) return "quota";
  return "dead";
}

/**
 * Memeriksa apakah nilai latensi merupakan penanda status quota parkir.
 *
 * @param {number|unknown} latencyMs
 * @returns {boolean}
 */
export function isParkedLatency(latencyMs) {
  return typeof latencyMs === "number" && latencyMs >= QUOTA_LATENCY_SENTINEL;
}

/**
 * Mengklasifikasikan hasil pengujian model ke dalam status tri-state:
 * 'active' | 'quota' | 'dead'.
 *
 * @param {object} [result]
 * @param {number} [result.status] HTTP status code
 * @param {string|Error|object} [result.error] Pesan error atau objek error
 * @param {boolean} [result.ok] Apakah pemanggilan sukses
 * @param {number} [result.latencyMs] Latensi yang terukur
 * @returns {'active' | 'quota' | 'dead'}
 */
export function classifyTestResult(input = {}) {
  return conditionToHealthStatus(classifyTestCondition(input));
}

/**
 * Mengeksekusi prompt mini (1 token / ping) melalui router lokal untuk mengukur
 * latensi dan status kesehatan model secara terukur.
 *
 * @param {string} fullModelId - ID model lengkap, misal 'openai/gpt-4o'
 * @param {object} [options]
 * @param {string} [options.baseUrl] - Base URL router (default http://127.0.0.1:20120)
 * @param {number} [options.port] - Port router (default 20120 atau process.env.PORT)
 * @param {string} [options.apiKey] - API key untuk otentikasi ke router lokal jika dibutuhkan
 * @param {number} [options.timeoutMs] - Batas waktu pengujian dalam milidetik (default 10000)
 * @param {Function} [options.fetch] - Custom fetch implementation (untuk mocking/testing)
 * @param {object} [options.headers] - Header tambahan
 * @param {object} [options.payload] - Payload tambahan untuk request body
 * @returns {Promise<{
 *   status: 'active' | 'quota' | 'dead',
 *   ok: boolean,
 *   latencyMs: number,
 *   httpStatus: number | null,
 *   error: string | null,
 *   rawLatencyMs: number
 * }>}
 */
export async function testModelHealth(fullModelId, options = {}) {
  if (!fullModelId || typeof fullModelId !== "string") {
    return {
      status: "dead",
      ok: false,
      latencyMs: 0,
      httpStatus: 400,
      error: "Model ID wajib diisi",
      rawLatencyMs: 0,
      condition: HEALTH_CONDITIONS.UNKNOWN,
      retryAfterMs: null,
      catalogDeprecated: false,
    };
  }

  let catalogDeprecated = options.catalogDeprecated === true;
  if (!catalogDeprecated) {
    try {
      catalogDeprecated = isOpencodeModelDeprecated(fullModelId);
    } catch {
      catalogDeprecated = false;
    }
  }
  if (catalogDeprecated && options.forceProbe !== true) {
    return {
      status: "dead",
      ok: false,
      latencyMs: 0,
      httpStatus: null,
      error: "Model ditandai deprecated di katalog",
      rawLatencyMs: 0,
      condition: HEALTH_CONDITIONS.MODEL_UNAVAILABLE,
      retryAfterMs: null,
      catalogDeprecated: true,
    };
  }

  const fetchFn = options.fetch || globalThis.fetch;
  const port = options.port || process.env.PORT || 20120;
  const baseUrl = options.baseUrl || `http://127.0.0.1:${port}`;
  const url = options.url || `${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  const timeoutMs = options.timeoutMs ?? 10000;

  const headers = {
    "Content-Type": "application/json",
    "x-zenith-no-failover": "1",
    [INTERNAL_PROBE_HEADER]: INTERNAL_PROBE_TOKEN,
    ...(options.headers || {}),
  };
  if (options.apiKey) {
    headers["Authorization"] = `Bearer ${options.apiKey}`;
  }

  const hasAuth = Boolean(headers["Authorization"] || headers["authorization"]);
  if (!hasAuth) {
    try {
      if (typeof isApiKeyRequired === "function" && isApiKeyRequired()) {
        const keys = typeof listApiKeys === "function" ? listApiKeys() : [];
        const active = keys.find((k) => k && (k.is_active === 1 || k.is_active === true || k.isActive));
        const token =
          typeof active === "string"
            ? active
            : active?.key || active?.apiKey || active?.token || active?.key_prefix;
        if (token) {
          headers["Authorization"] = `Bearer ${token}`;
        }
      }
    } catch {
      // Abaikan jika DB belum siap atau modul gagal diakses
    }
  }

  const body = {
    model: fullModelId,
    messages: [{ role: "user", content: "ping" }],
    max_tokens: 1,
    stream: false,
    ...(options.payload || {}),
  };

  const start = Date.now();
  let rawLatencyMs = 0;

  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    rawLatencyMs = Math.max(1, Date.now() - start);

    let parsedBody = null;
    let errorMsg = null;

    try {
      parsedBody = await res.json();
      if (parsedBody?.error) {
        errorMsg = parsedBody.error?.message || String(parsedBody.error);
      }
    } catch {
      // Body bukan JSON
    }

    if (!res.ok && !errorMsg) {
      errorMsg = `HTTP ${res.status}`;
    }

    const isOk = res.ok && !parsedBody?.error;
    const retryAfterHeader = res.headers?.get?.("retry-after");
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
    const condition = classifyTestCondition({
      status: res.status,
      ok: isOk,
      error: errorMsg,
      latencyMs: rawLatencyMs,
      catalogDeprecated,
      forceProbe: options.forceProbe === true,
    });
    const verdict = conditionToHealthStatus(condition);

    const latencyMs = verdict === "quota" ? QUOTA_LATENCY_SENTINEL : rawLatencyMs;

    return {
      status: verdict,
      ok: verdict === "active",
      latencyMs,
      httpStatus: res.status,
      error: errorMsg || null,
      rawLatencyMs,
      condition,
      retryAfterMs,
      catalogDeprecated,
    };
  } catch (err) {
    rawLatencyMs = Math.max(1, Date.now() - start);
    const isTimeout =
      err?.name === "TimeoutError" || String(err?.message || "").toLowerCase().includes("timeout");
    const errorMsg = isTimeout ? "Request timeout" : (err?.message || "Network error");

    const condition = classifyTestCondition({
      status: isTimeout ? 408 : 0,
      ok: false,
      error: errorMsg,
      latencyMs: rawLatencyMs,
      transportError: !isTimeout,
      catalogDeprecated,
      forceProbe: options.forceProbe === true,
    });
    const verdict = conditionToHealthStatus(condition);

    return {
      status: verdict,
      ok: false,
      latencyMs: verdict === "quota" ? QUOTA_LATENCY_SENTINEL : rawLatencyMs,
      httpStatus: isTimeout ? 408 : null,
      error: errorMsg,
      rawLatencyMs,
      transportError: !isTimeout,
      condition,
      retryAfterMs: null,
      catalogDeprecated,
    };
  }
}

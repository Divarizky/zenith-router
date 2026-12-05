import { getProviderModels } from "../../providers/index.js";
import { MODEL_ACCESS_DENIED_403 } from "../../providers/params.js";
import { captureLine } from "../logger.js";
import { redactSecrets } from "../dlp.js";
import { extractRetryHint, isTransportFailure } from "./retryHints.js";
import { listAvailableConnections } from "./connectionSelection.js";

function classifyModelLevelDenial(res, errText, model, providerName) {
  const header = (name) => res.headers?.get?.(name);
  if (res.status === 429) {
    const reqLimit = header("x-ratelimit-limit-req-minute");
    const tokLimit = header("x-ratelimit-limit-tokens-minute");
    if (reqLimit === "0" || tokLimit === "0") {
      return {
        status: 403,
        code: "model_not_available",
        message: `Model '${model}' is not available on this ${providerName} account tier (rate limit is 0 requests/minute).`,
      };
    }
    const tokRemaining = header("x-ratelimit-remaining-tokens-minute");
    if (tokLimit && Number(tokLimit) > 0 && tokRemaining === tokLimit) {
      return {
        status: 413,
        code: "request_too_large",
        message: `Request is too large for model '${model}': it exceeds the ${tokLimit} tokens/minute limit of this ${providerName} account tier. Shorten the context or use another model.`,
      };
    }
    return null;
  }
  if (res.status === 403 && MODEL_ACCESS_DENIED_403.test(errText)) return {};
  return null;
}

// "<provider>/<model>" pairs that rejected reasoning_effort. Clients like Pi send
// it to every model, so later requests drop it up front instead of failing first.
const reasoningUnsupported = new Set();

function isReasoningRejected(res, errText) {
  return (
    (res.status === 400 || res.status === 422) &&
    (/reasoning_effort.*?(?:is\s+)?not\s+(?:currently\s+)?(enabled|supported)/i.test(errText) ||
      /(?:not\s+support|unsupported).*?reasoning_effort/i.test(errText))
  );
}

function buildErrorPayload(targetFormat, type, message, code) {
  return targetFormat === "claude"
    ? { type: "error", error: { type, message } }
    : { error: { message, type, code } };
}

function kiroProfileUnavailableResponse(targetFormat) {
  return new Response(
    JSON.stringify(
      buildErrorPayload(
        targetFormat,
        "invalid_request_error",
        "Kiro account profile is unavailable. Reconnect this Kiro account or import it again.",
        "kiro_profile_unavailable"
      )
    ),
    { status: 400, headers: { "Content-Type": "application/json" } }
  );
}

// The account stayed at its concurrency cap for the whole queue wait. Sending
// anyway would break the cap, so the request moves on to the next account and
// this is what the client sees when none is left.
function accountBusyResponse(targetFormat, connection) {
  const message = `Account '${connection.name || connection.id}' is at its concurrency limit; retry shortly.`;
  return new Response(
    JSON.stringify(buildErrorPayload(targetFormat, "rate_limit_error", message, "account_busy")),
    { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "5" } }
  );
}

/**
 * Models that draw from the account's free-tier budget: the free models synced for
 * the provider, plus any `:free` id in its builtin list, plus the model that was called.
 */
function freeTierModelIds(provider, modelId) {
  const ids = new Set(modelId ? [modelId] : []);
  for (const m of getProviderModels(provider)) {
    if (m.source === "synced" || String(m.id).endsWith(":free")) ids.add(m.id);
  }
  return ids;
}

// Same-account retries for a 429 that means contention, not exhaustion.
const MAX_SOFT_RATE_LIMIT_RETRIES = 1;

/**
 * A 429 from a provider that serialises its turns means the account was pushed
 * while another turn was still running, not that its quota is spent. Locking the
 * model for a minute (and parking the whole account after two such failures)
 * would punish a healthy account for the router's own scheduling.
 */
function isSoftRateLimitResponse(provider, res) {
  return res.status === 429 && provider?.softRateLimit === true;
}

function parsedErrorPayload(bodyText) {
  try {
    return JSON.parse(bodyText);
  } catch {
    return null;
  }
}

/**
 * Nous fair-share throttles are authoritative model/account cooldowns, not
 * short-lived serialized-turn contention. Retrying the same account after the
 * local 2.5s throttle only repeats a several-minute upstream refusal.
 */
function isNousFairShareRateLimit(provider, res, bodyText) {
  if (provider?.id !== "nous" || res?.status !== 429) return false;
  const payload = parsedErrorPayload(bodyText);
  const error = payload?.error && typeof payload.error === "object" ? payload.error : payload || {};
  return error.reason === "rate_limited" || /fair.?share\s+rate\s+limit/i.test(String(error.message || ""));
}

/**
 * Cooldown after a 429 or 5xx on one account. A 429 with `x-ratelimit-scope: free`
 * means the account's daily free-token budget is spent. That budget is shared by
 * every free model on the account, so all of them wait for the same reset. The
 * quota is then re-synced so the dashboard stops showing the stale balance.
 */

export function captureKiro400Diagnostic({ response, bodyText, requestId, model = "", phase = "request" } = {}) {
  if (response?.status !== 400) return;

  let safeBody = String(bodyText || "");
  try {
    const parsed = JSON.parse(safeBody);
    const redacted = redactSecrets(parsed);
    safeBody = redacted.value === null ? "[redaction_failed]" : JSON.stringify(redacted.value);
  } catch {
    const redacted = redactSecrets(safeBody);
    safeBody = redacted.value === null ? "[redaction_failed]" : String(redacted.value);
  }

  // Provider validation errors can echo credential-like assignments inside a
  // sentence instead of returning a JSON field. Cover that form as well.
  safeBody = safeBody
    .replace(/(\b(?:access[_-]?token|refresh[_-]?token|api[_-]?key|authorization|bearer|token)\s*[:=]\s*["']?)[^\s,;}"']+/gi, "$1[REDACTED]")
    .replace(/(\b(?:authorization)\s*:\s*bearer\s+)[A-Za-z0-9._~+\/-]+/gi, "$1[REDACTED]");

  const requestHeader = ["x-amzn-requestid", "x-amzn-request-id", "x-request-id"]
    .map((name) => response.headers?.get?.(name))
    .find(Boolean);
  const requestPart = requestHeader ? ` upstream_request_id=${requestHeader}` : "";
  captureLine(
    `[KIRO_400] request_id=${requestId || "unknown"} phase=${phase} model=${model || "unknown"}${requestPart} body=${safeBody.slice(0, 2000)}`,
    "warn"
  );
}

export function buildErrorResponse(res, bodyText, targetFormat, { provider = null, model = "" } = {}) {
  if (isNousFairShareRateLimit(provider, res, bodyText)) {
    const hint = extractRetryHint(res, bodyText);
    const retryAfter = hint ? Math.max(1, Math.ceil(hint.ms / 1000)) : null;
    const message = retryAfter
      ? `Nous membatasi model '${model || "ini"}'. Coba lagi dalam ${retryAfter} detik.`
      : `Nous membatasi model '${model || "ini"}'. Coba lagi nanti.`;
    const headers = {
      "Content-Type": "application/json",
      "X-Zenith-Error": "fair_share_rate_limited",
    };
    if (retryAfter) headers["Retry-After"] = String(retryAfter);
    return new Response(
      JSON.stringify(buildErrorPayload(targetFormat, "rate_limit_error", message, "fair_share_rate_limited")),
      { status: 429, headers }
    );
  }

  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    if (targetFormat === "claude") {
      payload = {
        type: "error",
        error: {
          type: "upstream_error",
          message: bodyText || `Upstream returned HTTP ${res.status}`,
        },
      };
    } else {
      payload = {
        error: {
          message: bodyText || `Upstream returned HTTP ${res.status}`,
          type: "upstream_error",
          code: `http_${res.status}`,
        },
      };
    }
  }
  const headers = { "Content-Type": "application/json" };
  // Clients back off on Retry-After; the gate labels say why a route was refused.
  for (const name of [
    "retry-after",
    "x-opencode-gate",
    "x-opencode-log-id",
    "x-zenith-auth-expired",
    "x-zenith-error",
  ]) {
    const value = res.headers?.get?.(name);
    if (value) headers[name] = value;
  }
  if (!headers["retry-after"] && (res.status === 429 || res.status === 503)) {
    const bodyRetryAfter = payload?.retry_after ?? payload?.error?.retry_after;
    if (bodyRetryAfter !== undefined && bodyRetryAfter !== null) {
      const sec = typeof bodyRetryAfter === "string" ? parseFloat(bodyRetryAfter) : Number(bodyRetryAfter);
      if (Number.isFinite(sec) && sec > 0) {
        headers["retry-after"] = String(Math.ceil(sec));
      }
    }
  }
  return new Response(JSON.stringify(payload), { status: res.status, headers });
}

/**
 * The account a client session is pinned to, when that account is still in the
 * eligible list and has not been tried in this request. Eligibility (cooldown,
 * model lock, quota, serving the model) was already decided by listAvailableConnections,
 * so a pin never bypasses a parked account.
 */

export {
  classifyModelLevelDenial,
  reasoningUnsupported,
  isReasoningRejected,
  buildErrorPayload,
  kiroProfileUnavailableResponse,
  accountBusyResponse,
  freeTierModelIds,
  MAX_SOFT_RATE_LIMIT_RETRIES,
  isSoftRateLimitResponse,
  parsedErrorPayload,
  isNousFairShareRateLimit,
};

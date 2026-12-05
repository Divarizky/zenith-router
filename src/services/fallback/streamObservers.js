import { setConnectionCooldown, MODEL_LOCK_MAX_MS } from "../../db/index.js";
import { captureLine } from "../logger.js";
import { syncProviderQuota } from "../quota.js";
import { beginProxyStream, dispatchProxyFailureSignal, noteProxyPoolSuccess, extractWarpNode } from "../proxyPools.js";
import { setVirtualCooldown, VIRTUAL_COOLDOWN_DEFAULT_MS } from "../accountCooldown.js";
import { extractQuotaCooldownMs, extractRetryHint } from "./retryHints.js";
import { freeTierModelIds, isNousFairShareRateLimit, parsedErrorPayload } from "./errorResponses.js";

function attachProxyStreamTracker(res, proxyEntry, onComplete = null) {
  if (!res?.body) return res;
  const release = beginProxyStream(proxyEntry);
  const tracker = new TransformStream({
    flush() {
      onComplete?.();
      release();
    },
    cancel() {
      release();
    },
  });
  return new Response(res.body.pipeThrough(tracker), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

function attachSlotRelease(res, releaseSlot) {
  if (!res || !releaseSlot) return res;
  if (!res.body) {
    releaseSlot();
    return res;
  }
  let released = false;
  const safeRelease = () => {
    if (!released) {
      released = true;
      releaseSlot();
    }
  };
  const releaseTransform = new TransformStream({
    flush() {
      safeRelease();
    },
    cancel() {
      safeRelease();
    },
  });
  const wrappedBody = res.body.pipeThrough(releaseTransform);
  return new Response(wrappedBody, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * Failures tied to this model or this request, not to the account. Waiting
 * never fixes them, and cooling the account down would also block every other
 * model on it, so callers skip the cooldown. Upstreams report them as:
 * - 429 with a 0 requests/minute or tokens/minute limit: model is outside the tier.
 * - 429 with the token budget still untouched (remaining == limit): the request
 *   alone is larger than the model's tokens/minute limit.
 * - 403 tier_not_allowed or labs_not_enabled.
 * Returns null for ordinary failures, `{}` to relay the upstream error as is, or
 * `{ status, code, message }` to replace it with a non-retryable error.
 */

const MIDSTREAM_ROTATE_RE = /FreeTierError|FreeUsageLimitError|"type"\s*:\s*"error"/i;

function attachMidstreamRotateObserver(res, proxyEntry, modelId = "", onFailure = null) {
  if (!res?.body || (!proxyEntry?.rotate_url && !extractWarpNode(proxyEntry))) return res;
  const decoder = new TextDecoder();
  let triggered = false;
  const observer = new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      if (!triggered) {
        const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
        if (MIDSTREAM_ROTATE_RE.test(text)) {
          triggered = true;
          onFailure?.();
          dispatchProxyFailureSignal(proxyEntry, {
            model: modelId,
            status: 429,
            reason: "midstream_error",
          });
        }
      }
    },
  });
  return new Response(res.body.pipeThrough(observer), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

function applyRateLimitCooldown(connection, provider, res, errText, modelId, defaultMs, { skipVirtualCooldown = false } = {}) {
  const hint = extractRetryHint(res, errText);
  const waitMs = hint ? hint.ms : defaultMs;
  const until = Date.now() + waitMs;
  // Only a 429 can be a quota window (daily, weekly, free budget). An authoritative reset
  // longer than the transient cap keeps its full duration up to 30 days. Any other status,
  // including 5xx with a large Retry-After, is transient and stays within the one-hour cap.
  const isQuotaStatus = res.status === 429;
  const lockClass = isQuotaStatus && hint?.authoritative && waitMs > MODEL_LOCK_MAX_MS ? "quota" : "transient";
  // Only a 429 reset may shorten a model lock (opt-in flag, see setConnectionCooldown).
  const authoritative = isQuotaStatus && Boolean(hint?.authoritative);
  // A non-429 failure (5xx, transport) is transient: its deadline never exceeds the one-hour cap,
  // even on the account-wide path where no model id is available to pick the lock class.
  const transientUntil = !isQuotaStatus ? Math.min(until, Date.now() + MODEL_LOCK_MAX_MS) : until;
  if (!connection?.id) {
    if (skipVirtualCooldown) return;
    // Virtual / anonymous connection: apply virtual cooldown at model/provider level (5-15 min, default extracted)
    const virtualMs = Math.max(5 * 60 * 1000, Math.min(15 * 60 * 1000, until - Date.now() || VIRTUAL_COOLDOWN_DEFAULT_MS));
    setVirtualCooldown(provider.id, modelId, Date.now() + virtualMs);
    return;
  }
  if (res.status === 429 && res.headers?.get?.("x-ratelimit-scope") === "free") {
    for (const id of freeTierModelIds(provider, modelId)) {
      setConnectionCooldown(connection.id, until, id, {
        lockClass: "quota",
        authoritative,
        reason: provider?.id === "nous" && isNousFairShareRateLimit(provider, res, errText) ? "fair_share" : null,
      });
    }
    syncProviderQuota(connection, { quiet: true }).catch(() => {});
    return;
  }
  setConnectionCooldown(connection.id, transientUntil, modelId, {
    lockClass,
    authoritative,
    reason: provider?.id === "nous" && isNousFairShareRateLimit(provider, res, errText) ? "fair_share" : null,
  });
}

export function recordStreamRateLimitCooldown(connection, provider, modelId, event) {
  if (!connection?.id || provider?.id !== "nous" || !event || typeof event !== "object") return false;
  const bodyText = JSON.stringify(event);
  const status = event.status === 429 || event.reason === "rate_limited" || event.error?.reason === "rate_limited" ? 429 : 502;
  const res = new Response(bodyText, { status });
  if (!isNousFairShareRateLimit(provider, res, bodyText)) return false;
  applyRateLimitCooldown(connection, provider, res, bodyText, modelId, 60000);
  return true;
}

// The executor's 502 for a failed upstream fetch, see src/executors/base.js.

export {
  attachProxyStreamTracker,
  attachSlotRelease,
  attachMidstreamRotateObserver,
  applyRateLimitCooldown,
};

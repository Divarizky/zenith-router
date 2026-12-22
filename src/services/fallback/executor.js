import {
  getConnectionById,
  getConnections,
  getModelLockUntil,
  getModelLockDetails,
  setConnectionCooldown,
  updateConnectionLastUsed,
} from "../../db/index.js";
import { getProvider, getProviderModels } from "../../providers/index.js";
import { adaptPayloadForProvider, MODEL_ACCESS_DENIED_403 } from "../../providers/params.js";
import { disableModel } from "../modelOverrides.js";
import { isQuotaBlocking, isQuotaProbeDue, syncProviderQuota } from "../quota.js";
import { applyConnectionAuth } from "../auth.js";
import { extractClaudeSessionId } from "../claudeIdentity.js";
import { applyClaudeOAuthCloaking, isClaudeOAuthToken } from "../claudeCloaking.js";
import { applyClaudePromptCache } from "../claudePromptCache.js";
import { canRefresh, needsTokenRefresh, refreshOAuthToken } from "../tokenRefresh.js";
import { captureLine } from "../logger.js";
import { readErrorText } from "../../utils/errorBody.js";
import { sessionPins, PIN_SCOPE_CLIENT } from "../sessionPin.js";
import { acquireAccountSlot, applyReactiveJitter } from "../trafficGuard.js";
import {
  resolveConnectionProxy,
  requireResolvedProxy,
  getProxyRotationStrategy,
  planProxyRotationEntries,
  getOpencodeEgressPolicy,
  getOpencodeScopedPoolIds,
  maskProxyUrl,
  validateProxyAddress,
  notifyProxyRotate,
  signalProxy429,
  dispatchProxyFailureSignal,
  noteProxyPoolSuccess,
  extractWarpNode,
} from "../proxyPools.js";
import { isOpencodePolicyAccessRefusal } from "../opencodeGate.js";
import { probeStreamError } from "../streamProbe.js";
import { ensureKiroProfileArn } from "../kiroProfile.js";
import {
  ACCOUNT_PARK_MS,
  clearStrikes,
  parkThresholdReached,
  setVirtualCooldown,
  getVirtualCooldownUntil,
  VIRTUAL_COOLDOWN_DEFAULT_MS,
} from "../accountCooldown.js";
import {
  extractQuotaCooldownMs,
  extractRetryHint,
  isTransportFailure,
  parseRetryAfterMs,
} from "./retryHints.js";
import {
  classifyModelLevelDenial,
  reasoningUnsupported,
  isReasoningRejected,
  buildErrorPayload,
  kiroProfileUnavailableResponse,
  accountBusyResponse,
  freeTierModelIds,
  MAX_SOFT_RATE_LIMIT_RETRIES,
  isSoftRateLimitResponse,
  isNousFairShareRateLimit,
  captureKiro400Diagnostic,
  buildErrorResponse,
} from "./errorResponses.js";
import {
  listAvailableConnections,
  getNextConnection,
  pickPinnedConnection,
  pinnedAccountIsFull,
  pickIdleSibling,
} from "./connectionSelection.js";
import {
  attachProxyStreamTracker,
  attachSlotRelease,
  attachMidstreamRotateObserver,
  applyRateLimitCooldown,
} from "./streamObservers.js";

let fallbackRequestSeq = 0;
function nextFallbackRequestId() {
  fallbackRequestSeq += 1;
  return `fallback-${fallbackRequestSeq}`;
}

// Success clears both strikes: sporadic failures never accumulate into a park.

export const MAX_REQUEST_DISPATCHES = 3;
export const REQUEST_DEADLINE_MS = 300000;
export const OPENCODE_WARP_ROTATE_WAIT_MS = 12000;

function abortableSleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(signal.reason || new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

/** Penghitung kiriman bersama; `spend` mencatat, `remaining` menyisakan kuota. */
export function createDispatchBudget(limit, deadlineAt = Date.now() + REQUEST_DEADLINE_MS) {
  let used = 0;
  let maxDispatches = limit;
  return {
    get limit() { return maxDispatches; },
    deadlineAt,
    spend() { used++; return used; },
    remaining() { return Math.max(0, maxDispatches - used); },
    remainingTimeMs(now = Date.now()) { return Math.max(0, deadlineAt - now); },
    raiseLimit(nextLimit) {
      if (typeof nextLimit === "number" && Number.isFinite(nextLimit) && nextLimit > maxDispatches) {
        maxDispatches = nextLimit;
      }
      return maxDispatches;
    },
    get used() { return used; },
  };
}

function dispatchDeadlineResponse() {
  return new Response(JSON.stringify({ error: {
    message: "Upstream request deadline exceeded before another dispatch",
    type: "timeout_error",
    code: "gateway_timeout",
  } }), { status: 504, headers: { "Content-Type": "application/json" } });
}

function clientAbortedResponse() {
  return new Response(JSON.stringify({ error: {
    message: "Client closed the request before upstream responded",
    type: "client_closed",
    code: "client_closed_request",
  } }), { status: 499, headers: { "Content-Type": "application/json" } });
}

const POLICY_REFUSAL_RE = /policy|restricted|not\s+(?:allowed|permitted)|forbidden|blocked|tier_not_allowed|labs_not_enabled|subscription\s+tier|not\s+in\s+your\s+tier|content.?filter|safety/i;
const QUOTA_REFUSAL_RE = /quota|usage\s+limit|limit\s+reached|insufficient\s+(?:quota|credit|balance|funds)|out\s+of\s+credit|credit[s]?\s+exhausted|balance\s+too\s+low|billing/i;

function isPolicyOrQuotaRefusal(res, errText) {
  if (res.status === 402) return true;
  if (res.status === 403) return POLICY_REFUSAL_RE.test(errText || "");
  if (res.status === 429) return QUOTA_REFUSAL_RE.test(errText || "");
  return false;
}

async function pauseForJitter(signal) {
  if (signal?.aborted) return false;
  try {
    await applyReactiveJitter(signal);
    return !signal?.aborted;
  } catch {
    return false;
  }
}

/**
 * Try one or more connections for the provider.
 * Returns { ok: true, upstreamRes, connection } or { ok: false, response }.
 */
export async function executeWithFallback({
  provider,
  targetFormat,
  upstreamPayload,
  baseHeaders,
  executor,
  signal,
  resolveUrl,
  stream = false,
  targetModel = "",
  sessionKey = null,
  sessionSource = null,
  sessionApiKeyId = null,
  sessionPromptCacheKey = false,
  effort = undefined,
  adaptiveThinking = false,
  requestId = null,
  noFailover = false,
  dispatchBudget: providedDispatchBudget = null,
  requireProxyChain = false,
  onStatus = null,
  warpRotateWaitMs = OPENCODE_WARP_ROTATE_WAIT_MS,
}) {
  const modelId = targetModel || upstreamPayload?.model || "";
  // One client request = one attempt budget. Retries inside it reuse the id.
  const attemptId = requestId || nextFallbackRequestId();
  const reasoningKey = `${provider.id}/${modelId}`;
  const withoutReasoning = (p) => {
    const { reasoning_effort, ...rest } = p;
    return rest;
  };
  let payload = adaptPayloadForProvider(provider, upstreamPayload);
  // Breakpoints go on before serialization so the cloaking header lands in front of them.
  if (provider.id === "claude") payload = applyClaudePromptCache(payload);
  if (reasoningUnsupported.has(reasoningKey) && payload && "reasoning_effort" in payload) {
    payload = withoutReasoning(payload);
  }
  let bodyText = JSON.stringify(payload);
  // Requests carrying tools belong to the agent loop; everything else is an
  // auxiliary call (session title, memory job) that must not take a slot a
  // conversation is waiting for.
  const purpose = Array.isArray(payload?.tools) && payload.tools.length > 0 ? "main" : "aux";
  let reasoningRetried = false;
  // Accounts that refused the model itself (tier), as opposed to other failures.
  let tierDenials = 0;
  // Connection of the first attempt. Encrypted reasoning items are bound to
  // the account that produced them, so a retry that lands on another
  // connection cannot verify them upstream — they are stripped instead of
  // risking a 400 that failover would not retry.
  let primaryConnectionId;

  function stripEncryptedReasoning(text) {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.input)) return text;
      const input = parsed.input.filter(
        (item) => !(item?.type === "reasoning" && typeof item.encrypted_content === "string" && item.encrypted_content)
      );
      if (input.length === parsed.input.length) return text;
      parsed.input = input;
      return JSON.stringify(parsed);
    } catch {
      return text;
    }
  }

  function bodyForConnection(connection) {
    if (provider.id === "claude" && isClaudeOAuthToken(connection?.credentials?.access_token)) {
      return JSON.stringify(applyClaudeOAuthCloaking(JSON.parse(bodyText)));
    }
    const format = String(targetFormat || "").toLowerCase();
    if (format === "openai-responses" || format === "responses") {
      if (connection?.id) {
        if (primaryConnectionId === undefined) primaryConnectionId = connection.id;
        else if (connection.id !== primaryConnectionId) {
          bodyText = stripEncryptedReasoning(bodyText);
        }
      }
      return bodyText;
    }
    if (format !== "kiro" && format !== "codewhisperer") return bodyText;
    const profileArn = connection?.credentials?.profile_arn || connection?.credentials?.profileArn;
    try {
      const parsed = JSON.parse(bodyText);
      if (!profileArn) {
        delete parsed.profileArn;
        return JSON.stringify(parsed);
      }
      // Never trust a profileArn supplied by the client; the selected
      // connection's account-owned value is authoritative.
      parsed.profileArn = profileArn;
      return JSON.stringify(parsed);
    } catch {
      return bodyText;
    }
  }

  const triedIds = [];
  const available = listAvailableConnections(provider.id, { model: modelId, effort });
  // Pin only a real client session. A gateway API key is shared by a team, so pinning
  // it would stick unrelated clients to one account (issue #5 acceptance criteria).
  // A failover-free probe never pins: it must measure the account it was asked about, not the session's.
  const pinnable = Boolean(sessionKey) && !noFailover && sessionSource !== "apikey" && !String(sessionKey).startsWith("apikey:");
  // Local namespace only: the gateway key id separates the pins of two keys that send the same
  // x-session-id. It is never sent upstream and never reaches the executor.
  const pinScope = sessionApiKeyId ? `${PIN_SCOPE_CLIENT}:${sessionApiKeyId}` : PIN_SCOPE_CLIENT;
  const pin = pinnable ? { providerId: provider.id, sessionKey, model: modelId, scope: pinScope } : null;
  const rotationOptions = pinnable
    ? { sessionKey, sessionScope: pinScope, model: modelId }
    : null;
  const rememberProxyLane = (entry) => {
    if (!pinnable || !entry) return;
    const laneKey = entry.id !== null && entry.id !== undefined ? entry.id : entry.url;
    if (laneKey !== null && laneKey !== undefined) {
      sessionPins.setLane(provider.id, sessionKey, laneKey, modelId, pinScope);
    }
  };
  // provider tanpa akun atau provider noAuth dilayani koneksi virtual / rotasi pool.
  // Saat strategi rotasi aktif dan ada proxy aktif, satu request mencoba sampai
  // tiga proxy berbeda; proxy yang gagal dilewati ke berikutnya dalam request
  // yang sama. Tanpa proxy aktif, koneksi virtual tetap memakai koneksi
  // langsung seperti sebelumnya.
  const hasRotation = getProxyRotationStrategy(provider.id) !== "off";
  const virtualOnly = available.length === 1 && available[0].id === null;
  const shouldUseRotation = (virtualOnly || Boolean(provider.noAuth)) && hasRotation;
  const egressPolicy = provider.id === "opencode" ? getOpencodeEgressPolicy() : "legacy";
  const requireProxy = requireProxyChain || egressPolicy === "require";
  const scopedPolicy = provider.id === "opencode" && (requireProxy || egressPolicy === "prefer");
  const rotationStrategy = getProxyRotationStrategy(provider.id);
  const rotationEntries = scopedPolicy
    ? planProxyRotationEntries(
        provider.id,
        rotationStrategy === "random" ? "random" : "round_robin",
        getOpencodeScopedPoolIds(),
        Date.now(),
        rotationOptions
      )
    : egressPolicy !== "direct" && shouldUseRotation
      ? planProxyRotationEntries(provider.id, rotationStrategy, null, Date.now(), rotationOptions)
      : [];
  if (egressPolicy === "prefer" && rotationEntries.length === 0) captureLine("[EGRESS] provider=opencode policy=prefer fallback=direct");
  if (scopedPolicy && requireProxy && rotationEntries.length === 0) {
    return { ok: false, response: new Response(JSON.stringify({ error: { code: "proxy_required", message: "OpenCode requires an active scoped proxy." } }), { status: 503, headers: { "content-type": "application/json" } }) };
  }
  let currentEntries = rotationEntries;
  let lastFailureResponse = null;
  // Same-account retries spent on a soft 429.
  let softRateLimitRetries = 0;
  // The account a same-account retry goes back to.
  let retryConnection = null;
  // Anggaran dispatch bersama: setiap kiriman nyata ke upstream (akun, retry
  // transport di executor) menghitung ke sini. Mencegah ledakan 2 x akun.
  // OpenCode sweeps all eligible proxy pools and may re-plan once after WARP wait.
  const initialBudgetLimit =
    provider.id === "opencode" && rotationEntries.length > 0
      ? Math.max(MAX_REQUEST_DISPATCHES, rotationEntries.length * 2 + 4)
      : MAX_REQUEST_DISPATCHES;
  const dispatchBudget = providedDispatchBudget ?? createDispatchBudget(initialBudgetLimit);
  dispatchBudget.raiseLimit?.(initialBudgetLimit);
  let hasDoneWarpWait = false;

  for (let pass = 0; pass < 2; pass++) {
    const passProxies = currentEntries.map((e) => e.url);
    const maxAttempts =
      currentEntries.length > 0 ? currentEntries.length : Math.max(1, available.length);
    let warpPoolsTried = 0;
    let warp429Count = 0;
    let warpSignalTriggered = false;
    let attemptsInPass = 0;

    const emitRotationStatus = (attempt, proxyEntry, status) => {
      if (provider.id !== "opencode" || currentEntries.length === 0 || attempt >= maxAttempts) return;
      const nextEntry = currentEntries[attempt];
      const curLabel = proxyEntry?.name || proxyEntry?.url || `node-${attempt}`;
      const nextLabel = nextEntry?.name || nextEntry?.url || `node-${attempt + 1}`;
      const reasonLabel = status === 429 ? "429" : `HTTP ${status || "error"}`;
      onStatus?.(`[zenith] oc/${modelId}: ${curLabel} ${reasonLabel} -> rotating to ${nextLabel} (${attempt + 1}/${maxAttempts})`);
    };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attemptsInPass = attempt;
    if (signal?.aborted) {
      return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
    }
    if (dispatchBudget.remaining() <= 0 || dispatchBudget.remainingTimeMs() <= 0) {
      lastFailureResponse = dispatchDeadlineResponse();
      captureLine(`[DISPATCH] request_id=${attemptId} provider=${provider.id} budget_or_deadline=exhausted; berhenti`);
      break;
    }
    let connection;
    // An account held back for a same-account retry, so the retry does not
    // depend on the order accounts are picked in.
    if (retryConnection) {
      connection = retryConnection;
      retryConnection = null;
    } else if (passProxies.length > 0) {
      // Koneksi virtual dipakai ulang; yang berganti per percobaan hanya proxy.
      connection = available[0] || { id: null, provider: provider.id, auth_type: "none", is_active: 1 };
    } else {
      const pinCandidates = available;
      const pinned = pickPinnedConnection(pinCandidates, triedIds, pin);
      // A pin that points at an eligible but full account hands the turn to an idle sibling.
      const pinnedFull = !pinned && pin ? pinnedAccountIsFull(pinCandidates, pin) : false;
      connection = pinned || (pinnedFull ? pickIdleSibling(pinCandidates, triedIds, pin) : null) || getNextConnection(provider.id, triedIds, modelId, effort);
      if (!connection) break;
      triedIds.push(connection.id);
    }

    // Proactive token refresh if near expiry
    if (needsTokenRefresh(connection)) {
      try {
        const refreshed = await refreshOAuthToken(connection);
        if (refreshed) connection = refreshed;
      } catch (err) {
        console.error(`[zenith] Proactive refresh error for ${connection.id}:`, err.message);
      }
      if (signal?.aborted) {
        return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
      }
    }

    const proxyEntry = currentEntries.length > 0 ? currentEntries[attempt - 1] ?? null : null;
    const proxyUrl = proxyEntry ? proxyEntry.url : egressPolicy === "direct" || scopedPolicy ? null : requireResolvedProxy(connection);
    if (requireProxy && (!proxyUrl || validateProxyAddress(proxyUrl))) {
      return { ok: false, response: new Response(JSON.stringify({ error: { code: "proxy_required", message: "This fallback requires a valid proxy." } }), { status: 503, headers: { "content-type": "application/json" } }) };
    }

    // Kiro's profile is account-owned metadata, not client input. Resolve it
    // after refresh and before the account slot or executor can dispatch chat.
    if (provider.id === "kiro") {
      const profile = await ensureKiroProfileArn(connection, { proxyUrl });
      if (!profile.ok) {
        captureLine(
          `[KIRO_PROFILE] request_id=${attemptId} provider=kiro account="${connection.name || connection.id || "unknown"}" reason=${profile.reason || "unknown"}`,
          "warn"
        );
        lastFailureResponse = kiroProfileUnavailableResponse(targetFormat);
        continue;
      }
      connection = profile.connection;
      if (signal?.aborted) {
        return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
      }
    }

    const headers = { ...baseHeaders };
    // The upstream checks the session id against metadata.user_id, so both
    // have to come from the same request body.
    const claudeSessionId =
      provider.id === "claude" ? extractClaudeSessionId(payload?.metadata?.user_id) : null;
    applyConnectionAuth(headers, connection, { claudeSessionId, adaptiveThinking });
    const url = resolveUrl(connection);

    let releaseSlot = null;
    try {
      releaseSlot = await acquireAccountSlot(connection, signal, { purpose });
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
      }
      lastFailureResponse = accountBusyResponse(targetFormat, connection);
      captureLine(`[TRAFFIC] request_id=${attemptId} provider=${provider.id} account="${connection.name || connection.id}" ${err.message}`);
      continue;
    }
    if (signal?.aborted) {
      if (releaseSlot) releaseSlot();
      return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
    }
    if (dispatchBudget.remaining() <= 0 || dispatchBudget.remainingTimeMs() <= 0) {
      if (releaseSlot) releaseSlot();
      return { ok: false, response: lastFailureResponse || dispatchDeadlineResponse() };
    }

    let res;
    const requestStartedAt = Date.now();
    // Console log hanya menyebut proxy saat request benar-benar lewat proxy.
    // Provider yang berjalan langsung tidak memunculkan baris [PROXY].
    if (proxyUrl) {
      const proxyLabel = proxyEntry?.name || maskProxyUrl(proxyUrl) || "proxy";
      const proxyMode = proxyEntry ? "rotation" : resolveConnectionProxy(connection).source;
      captureLine(
        `[PROXY] request_id=${attemptId} provider=${provider.id} model=${modelId || "unknown"} via=${proxyLabel} mode=${proxyMode}`
      );
    }
    try {
      dispatchBudget.spend();
      res = await executor.execute({
        url,
        method: "POST",
        headers,
        body: bodyForConnection(connection),
        signal,
        dispatchBudget,
        dispatchAlreadyCounted: true,
        timeoutMs: Math.max(1, Math.min(REQUEST_DEADLINE_MS, dispatchBudget.remainingTimeMs())),
        proxyUrl,
        proxyMeta: proxyEntry,
        requireProxy,
        connection,
        stream,
        targetModel,
        targetFormat,
        sessionKey,
        sessionSource,
        sessionPromptCacheKey,
        effort,
      });
      // An HTTP 200 stream whose first event is an error (rate limit, quota)
      // must fail here, or the error reaches the client as a success.
      res = await probeStreamError(res, signal);
    } catch (err) {
      if (releaseSlot) releaseSlot();
      throw err;
    }

    // Success: this connection can serve the request
    if (res.ok) {
      clearStrikes(connection, modelId);
      if (pinnable && connection?.id) sessionPins.set(provider.id, sessionKey, connection.id, modelId, pinScope);
      rememberProxyLane(proxyEntry);
      let midstreamFailed = false;
      const observedRes =
        stream && provider.id === "opencode" && (proxyEntry?.rotate_url || extractWarpNode(proxyEntry))
          ? attachMidstreamRotateObserver(res, proxyEntry, modelId || targetModel, () => {
              midstreamFailed = true;
            })
          : res;
      const markVerifiedProxySuccess = () => {
        if (!midstreamFailed) noteProxyPoolSuccess(proxyEntry, requestStartedAt);
      };
      const trackedRes =
        stream && (proxyEntry?.rotate_url || extractWarpNode(proxyEntry))
          ? attachProxyStreamTracker(observedRes, proxyEntry, markVerifiedProxySuccess)
          : observedRes;
      if (!stream || !trackedRes.body) markVerifiedProxySuccess();
      return { ok: true, upstreamRes: attachSlotRelease(trackedRes, releaseSlot), connection, proxyEntry };
    }

    // Attempt failed: release slot before processing failover or next attempt
    if (releaseSlot) {
      releaseSlot();
      releaseSlot = null;
    }

    // Capture response for error relaying
    const errText = await readErrorText(res);
    captureKiro400Diagnostic({
      response: res,
      bodyText: errText,
      requestId: attemptId,
      model: targetModel || modelId,
      phase: "request",
    });
    lastFailureResponse = buildErrorResponse(res, errText, targetFormat, { provider, model: targetModel });

    // The client hung up mid-attempt: nothing is waiting for this answer, so it is
    // neither a failover nor a reason to park an account.
    if (signal?.aborted) return { ok: false, response: lastFailureResponse };

    captureLine(
      `[FAILOVER] request_id=${attemptId} phase=${stream ? "before_first_token" : "request"} provider=${provider.id} account="${connection.name || connection.id}" model=${modelId} HTTP ${res.status} error=${errText.slice(0, 140).replace(/\s+/g, " ")}`
    );

    // Probing murni (x-zenith-no-failover): satu upstream call, tanpa rotasi akun
    // dan tanpa mem-park akun. Respons gagal diteruskan apa adanya.
    if (noFailover) return { ok: false, response: lastFailureResponse };

    // Model has no reasoning mode: drop reasoning_effort and retry the same account once.
    if (isReasoningRejected(res, errText) && !reasoningRetried && payload && "reasoning_effort" in payload) {
      reasoningRetried = true;
      reasoningUnsupported.add(reasoningKey);
      payload = withoutReasoning(payload);
      bodyText = JSON.stringify(payload);
      captureLine(`[PARAMS] request_id=${attemptId} provider=${provider.id} model=${modelId} rejects reasoning_effort; retrying without it`);
      triedIds.pop();
      attempt--;
      continue;
    }

    // Model- or request-level denial: no cooldown, other models stay usable.
    // Another account may have a higher tier, so still try the next one.
    const denial = classifyModelLevelDenial(
      res,
      errText,
      targetModel || upstreamPayload?.model || "",
      provider.name || provider.id
    );
    if (denial) {
      if (denial.code !== "request_too_large") tierDenials++;
      if (denial.code) {
        // Not a 429 any more, so clients stop retrying something that never clears.
        const type = denial.status === 413 ? "invalid_request_error" : "permission_error";
        lastFailureResponse = new Response(
          JSON.stringify(buildErrorPayload(targetFormat, type, denial.message, denial.code)),
          { status: denial.status, headers: { "Content-Type": "application/json" } }
        );
      }
      if (provider.id !== "opencode" && currentEntries.length > 0) {
        // Do not use a different egress node to retry a model/tier refusal.
        return { ok: false, response: lastFailureResponse };
      }
      continue;
    }

    // OpenCode access/policy refusals are authoritative: preserve them for the
    // caller without sweeping proxies, rotating accounts, or signaling WARP.
    if (provider.id === "opencode" && isOpencodePolicyAccessRefusal(res.status, errText)) {
      return { ok: false, response: lastFailureResponse };
    }

    // Transient failure: cool down, apply jitter, and try next account before any bytes are sent to client
    if (res.status === 429 || res.status >= 500) {
      // Nous fair-share is an authoritative account x model cooldown. Do not
      // retry the same account after the local throttle gap; let the next
      // eligible account or configured fallback take the request instead.
      if (isNousFairShareRateLimit(provider, res, errText)) {
        applyRateLimitCooldown(connection, provider, res, errText, modelId, 60000);
        const hint = extractRetryHint(res, errText);
        captureLine(
          `[RATE_LIMIT] request_id=${attemptId} provider=${provider.id} model=${modelId} account="${connection.name || connection.id}" fair-share cooldown=${hint ? Math.ceil(hint.ms / 1000) : "default"}s; same account not retried`
        );
        continue;
      }

      // Contention on another serialised provider: the slot was released above,
      // so re-acquiring it applies the throttle gap and the turn is retried on
      // the same account. No lock, no park, no strike. An explicit Retry-After
      // from upstream is authoritative: wait for it instead of retrying early.
      if (connection.id && isSoftRateLimitResponse(provider, res)) {
        const softHint = extractRetryHint(res, errText);
        if (softHint && softHint.ms > 0) {
          applyRateLimitCooldown(connection, provider, res, errText, modelId, softHint.ms);
        } else if (softRateLimitRetries < MAX_SOFT_RATE_LIMIT_RETRIES) {
          softRateLimitRetries++;
          captureLine(
            `[RETRY] request_id=${attemptId} provider=${provider.id} account="${connection.name || connection.id}" soft 429 upstream, mengulang ke akun yang sama setelah jeda throttle`
          );
          retryConnection = connection;
          attempt--;
        }
        // Either the retry round above or the next account; never a lock.
        continue;
      }

      // A transport failure means the path to upstream dropped, not that the
      // account is unusable. Parking the account for a network blip would push
      // every request onto the other connections for a minute.
      if (proxyEntry && extractWarpNode(proxyEntry) !== null) {
        warpPoolsTried += 1;
        if (res.status === 429) {
          warp429Count += 1;
          if (provider.id === "opencode" && errText.includes("FreeUsageLimit")) warpSignalTriggered = true;
        }
      }
      const refusal = isPolicyOrQuotaRefusal(res, errText);
      if (!(refusal && provider.id !== "opencode")) {
        dispatchProxyFailureSignal(proxyEntry, {
          model: modelId || targetModel,
          status: res.status,
          reason: errText,
          retryAfterMs: parseRetryAfterMs(res.headers?.get?.("retry-after")),
        });
      }
      if (!isTransportFailure(res, errText)) {
        const skipVirtual = !connection?.id && currentEntries.length > 0 && attempt < maxAttempts;
        if (!skipVirtual && parkThresholdReached(connection, { modelId, requestId: attemptId })) {
          applyRateLimitCooldown(connection, provider, res, errText, modelId, 60000 * attempt);
        }
      }
      if (refusal && provider.id !== "opencode" && currentEntries.length > 0) {
        // A policy/quota refusal is not a broken egress path. Keep the result
        // and never rotate proxies to evade the restriction.
        return { ok: false, response: lastFailureResponse };
      }
      emitRotationStatus(attempt, proxyEntry, res.status);
      if (!(await pauseForJitter(signal))) {
        return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
      }
      continue;
    }

    // Auth failure: refresh once on this account, then decide
    if ((res.status === 401 || res.status === 403) && canRefresh(connection)) {
      try {
        const refreshed = await refreshOAuthToken(connection, { force: true });
        if (signal?.aborted) {
          return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
        }
        if (!refreshed) {
          if (connection.id && parkThresholdReached(connection, { requestId: attemptId })) {
            setConnectionCooldown(connection.id, Date.now() + ACCOUNT_PARK_MS);
          }
          if (attempt < maxAttempts) continue;
          return { ok: false, response: lastFailureResponse };
        }
        connection = refreshed;
        const retryProxyUrl = proxyEntry
          ? proxyEntry.url
          : egressPolicy === "direct" || scopedPolicy
            ? null
            : requireResolvedProxy(connection);
        if (provider.id === "kiro") {
          const profile = await ensureKiroProfileArn(connection, { proxyUrl: retryProxyUrl });
          if (!profile.ok) {
            captureLine(
              `[KIRO_PROFILE] request_id=${attemptId} provider=kiro account="${connection.name || connection.id || "unknown"}" reason=${profile.reason || "unknown"} phase=refresh_retry`,
              "warn"
            );
            lastFailureResponse = kiroProfileUnavailableResponse(targetFormat);
            if (attempt < maxAttempts) continue;
            return { ok: false, response: lastFailureResponse };
          }
          connection = profile.connection;
        }
        applyConnectionAuth(headers, connection, { adaptiveThinking });

        try {
          releaseSlot = await acquireAccountSlot(connection, signal, { purpose });
        } catch (err) {
          if (signal?.aborted) return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
          lastFailureResponse = accountBusyResponse(targetFormat, connection);
          continue;
        }
        if (signal?.aborted) {
          if (releaseSlot) releaseSlot();
          return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
        }

        if (dispatchBudget.remaining() <= 0 || dispatchBudget.remainingTimeMs() <= 0) {
          if (releaseSlot) releaseSlot();
          releaseSlot = null;
          return { ok: false, response: lastFailureResponse || dispatchDeadlineResponse() };
        }
        try {
          dispatchBudget.spend();
          res = await executor.execute({
            url,
            method: "POST",
            headers,
            body: bodyForConnection(connection),
            signal,
            dispatchBudget,
            dispatchAlreadyCounted: true,
            timeoutMs: Math.max(1, Math.min(REQUEST_DEADLINE_MS, dispatchBudget.remainingTimeMs())),
            proxyUrl: retryProxyUrl,
            proxyMeta: proxyEntry,
            requireProxy,
            connection,
            stream,
            targetModel,
            targetFormat,
            sessionKey,
            sessionSource,
            sessionPromptCacheKey,
            effort,
          });
          res = await probeStreamError(res, signal);
        } catch (err) {
          if (releaseSlot) releaseSlot();
          throw err;
        }

        if (res.ok) {
          // Same pin rule as the main path: the session follows the account that served it,
          // including an account that only answered after an OAuth refresh.
          if (pinnable && connection?.id) sessionPins.set(provider.id, sessionKey, connection.id, modelId, pinScope);
          rememberProxyLane(proxyEntry);
          return { ok: true, upstreamRes: attachSlotRelease(res, releaseSlot), connection, proxyEntry };
        }
        if (releaseSlot) {
          releaseSlot();
          releaseSlot = null;
        }
        const retryErrText = await readErrorText(res);
        captureKiro400Diagnostic({
          response: res,
          bodyText: retryErrText,
          requestId: attemptId,
          model: targetModel || modelId,
          phase: "refresh_retry",
        });
        lastFailureResponse = buildErrorResponse(res, retryErrText, targetFormat, { provider, model: targetModel });
        if (res.status === 429 || res.status >= 500) {
          if (signal?.aborted) return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
          const refusal = isPolicyOrQuotaRefusal(res, retryErrText);
          if (isNousFairShareRateLimit(provider, res, retryErrText)) {
            applyRateLimitCooldown(connection, provider, res, retryErrText, modelId, 60000);
          } else if (isSoftRateLimitResponse(provider, res)) {
            const softHint = extractRetryHint(res, retryErrText);
            if (softHint && softHint.ms > 0) {
              applyRateLimitCooldown(connection, provider, res, retryErrText, modelId, softHint.ms);
            }
          } else if (!isTransportFailure(res, retryErrText)) {
            // Same rule as the main branch: a soft 429 is contention, so it never
            // locks the account and never counts as a park strike.
            if (parkThresholdReached(connection, { modelId, requestId: attemptId })) {
              applyRateLimitCooldown(connection, provider, res, retryErrText, modelId, 60000);
            }
          }
          if (refusal && provider.id !== "opencode" && currentEntries.length > 0) {
            return { ok: false, response: lastFailureResponse };
          }
          if (!(await pauseForJitter(signal))) {
            return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
          }
          continue;
        }
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          if (connection.id && parkThresholdReached(connection, { requestId: attemptId })) {
            setConnectionCooldown(connection.id, Date.now() + ACCOUNT_PARK_MS);
          }
          if (attempt < maxAttempts) continue;
        }
        return { ok: false, response: lastFailureResponse };
      } catch (err) {
        if (releaseSlot) releaseSlot();
        if (signal?.aborted) return { ok: false, response: lastFailureResponse || clientAbortedResponse() };
        console.error(`[zenith] Reactive refresh error for ${connection.id}:`, err.message);
        if (connection.id && parkThresholdReached(connection, { requestId: attemptId })) {
          setConnectionCooldown(connection.id, Date.now() + ACCOUNT_PARK_MS);
        }
        if (attempt < maxAttempts) continue;
        return { ok: false, response: lastFailureResponse };
      }
    }

    // Account-level failures can be isolated to this credential; try the next one.
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      if (provider.id === "opencode" && isOpencodePolicyAccessRefusal(res.status, errText)) {
        // OpenCode access policy is not a credential failure. Do not rotate
        // sessions/accounts/proxies to evade it; outer routing may still use an
        // explicitly authorized fallback provider.
        return { ok: false, response: lastFailureResponse };
      }
      const refusal = isPolicyOrQuotaRefusal(res, errText);
      if (provider.id !== "opencode" && !refusal && res.status === 403 && proxyEntry?.rotate_url) {
        notifyProxyRotate(proxyEntry, { status: res.status, reason: errText.slice(0, 120) }).catch(() => {});
      }
      if (proxyEntry && extractWarpNode(proxyEntry) !== null) warpPoolsTried += 1;
      if (connection.id && parkThresholdReached(connection, { requestId: attemptId })) {
        setConnectionCooldown(connection.id, Date.now() + ACCOUNT_PARK_MS);
      }
      if (refusal && provider.id !== "opencode" && currentEntries.length > 0) {
        return { ok: false, response: lastFailureResponse };
      }
      if (attempt < maxAttempts) {
        emitRotationStatus(attempt, proxyEntry, res.status);
        continue;
      }
    }

    // Other non-ok status (400, 422, etc.) — return immediately
    return { ok: false, response: lastFailureResponse };
  }

    if (provider.id === "opencode" && currentEntries.length > 0 && lastFailureResponse) {
      const shouldWarpWait =
        !hasDoneWarpWait &&
        warpPoolsTried > 0 &&
        warp429Count === warpPoolsTried &&
        warpSignalTriggered &&
        !signal?.aborted &&
        !noFailover &&
        dispatchBudget.remaining() > 0 &&
        dispatchBudget.remainingTimeMs() > 0;

      if (shouldWarpWait) {
        hasDoneWarpWait = true;
        const waitMs = Math.min(warpRotateWaitMs, dispatchBudget.remainingTimeMs());
        if (waitMs > 0) {
          onStatus?.(`[zenith] oc/${modelId}: waiting ~${Math.max(1, Math.round(waitMs / 1000))}s for WARP IP rotation...`);
          captureLine(`[PROXY] request_id=${attemptId} provider=opencode model=${modelId} waiting ${waitMs}ms for WARP IP rotation`);
          try {
            await abortableSleep(waitMs, signal);
          } catch {
            return { ok: false, response: lastFailureResponse };
          }
          if (signal?.aborted) return { ok: false, response: lastFailureResponse };
          const replanned = scopedPolicy
            ? planProxyRotationEntries(
                provider.id,
                rotationStrategy === "random" ? "random" : "round_robin",
                getOpencodeScopedPoolIds(),
                Date.now(),
                rotationOptions
              )
            : planProxyRotationEntries(provider.id, rotationStrategy, null, Date.now(), rotationOptions);
          if (replanned.length > 0 && dispatchBudget.remaining() > 0 && dispatchBudget.remainingTimeMs() > 0) {
            currentEntries = replanned;
            continue;
          }
        }
      }

      onStatus?.(`[zenith] oc/${modelId}: all proxy nodes exhausted (${attemptsInPass}/${maxAttempts})`);
    }
    break;
  }

  // Every account refused the model for its tier: hide it from routing and
  // /v1/models so clients stop picking it. It can be re-enabled on the provider page.
  if (lastFailureResponse && tierDenials > 0 && tierDenials === triedIds.length && modelId) {
    disableModel(provider.id, modelId);
    captureLine(`[ROUTING] request_id=${attemptId} Disabled ${provider.id}/${modelId}: not available on any account tier`);
  }

  if (lastFailureResponse) {
    return { ok: false, response: lastFailureResponse };
  }

  captureLine(`[ROUTING] request_id=${attemptId} No available connection for provider '${provider.id}'`);

  // Tell the client how long the cooldown lasts instead of a bare 503. Only the
  // locks that actually block this model count: the account-wide one and this
  // model's own lock. A per-model lock for a different model stays invisible.
  const now = Date.now();
  const connections = getConnections(provider.id);
  const eligibleForFairShare = provider.id === "nous"
    ? connections.filter(
        (c) =>
          c.is_active === 1 &&
          !c.credentials?.needs_login &&
          !(Number(c.cooldown_until) > now) &&
          !isQuotaBlocking(c) &&
          !resolveConnectionProxy(c).blocked
      )
    : [];
  const fairShareLocks = eligibleForFairShare
    .map((c) => ({ connection: c, lock: modelId ? getModelLockDetails(c.id, modelId) : null }))
    .filter(({ lock }) => lock?.reason === "fair_share");
  const fairShareOnly =
    provider.id === "nous" &&
    Boolean(modelId) &&
    eligibleForFairShare.length > 0 &&
    fairShareLocks.length === eligibleForFairShare.length;
  const cooldownEnds = [];
  for (const c of connections) {
    if (c.is_active !== 1) continue;
    if (Number(c.cooldown_until) > now) cooldownEnds.push(Number(c.cooldown_until));
    if (modelId) {
      const lock = getModelLockUntil(c.id, modelId);
      if (lock) cooldownEnds.push(lock);
    }
  }
  const virtualUntil = getVirtualCooldownUntil(provider.id, modelId) || getVirtualCooldownUntil(provider.id, null);
  if (virtualUntil && virtualUntil > now) cooldownEnds.push(virtualUntil);
  const retryAfterSec = cooldownEnds.length ? Math.ceil((Math.min(...cooldownEnds) - now) / 1000) : 0;
  if (fairShareOnly) {
    const retryAt = Math.min(...fairShareLocks.map(({ lock }) => lock.until));
    const retryAfterSec = Math.max(1, Math.ceil((retryAt - now) / 1000));
    const message = `Nous membatasi model '${modelId}'. Coba lagi dalam ${retryAfterSec} detik.`;
    return {
      ok: false,
      response: new Response(
        JSON.stringify(buildErrorPayload(targetFormat, "rate_limit_error", message, "fair_share_rate_limited")),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(retryAfterSec),
            "X-Zenith-Error": "fair_share_rate_limited",
          },
        }
      ),
    };
  }

  let message = `No available connection for provider '${provider.id}'.`;
  const needLogin = connections.filter((c) => c.is_active === 1 && c.credentials?.needs_login).length;
  if (needLogin) {
    message += ` ${needLogin} account${needLogin === 1 ? "" : "s"} need a new login in the dashboard.`;
  }
  if (retryAfterSec) {
    message += ` All accounts are cooling down after upstream errors; retry in ${retryAfterSec}s.`;
  }
  const shape = buildErrorPayload(
    targetFormat,
    targetFormat === "claude" ? "overloaded_error" : "service_unavailable",
    message,
    "no_available_connection"
  );
  const headers = { "Content-Type": "application/json" };
  if (retryAfterSec) headers["Retry-After"] = String(retryAfterSec);
  return { ok: false, response: new Response(JSON.stringify(shape), { status: 503, headers }) };
}

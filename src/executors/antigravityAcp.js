import path from "node:path";
import { randomUUID } from "node:crypto";
import pkg from "../../package.json" with { type: "json" };
import { createAntigravityAcpClient } from "../services/antigravityAcp/client.js";
import { createAntigravityAcpTransport } from "../services/antigravityAcp/transport.js";
import { parseAntigravityQuotaMessage } from "../services/antigravityAcp/quota.js";
import { normalizeAcpChatRequest } from "../services/antigravityAcp/request.js";
import {
  parseSessionModelCatalog,
  recordAntigravityAcpAccountCatalog,
  resolveAntigravityAcpModelRequest,
  learnAntigravityAcpModelThinking,
  flattenSelectOptions,
} from "../services/antigravityAcp/catalog.js";
import { normalizeEffort } from "../services/antigravityAcp/thinking.js";
import { bucketForModel } from "../services/antigravityAcp/buckets.js";
import { maybeAutoSwitchOnLimit, getActiveAntigravityAcpAccountId } from "../services/antigravityAcp/policy.js";
import { getAntigravityAcpBucketLimits, acquireAntigravityAcpAccountSlot } from "../services/antigravityAcp/profiles.js";
import { registerExecutor } from "./base.js";
import {
  snapshotAntigravityAcpActiveCandidate,
  isAntigravityAcpBindingCurrent,
  setAntigravityAcpProfileStatus,
  acquireAntigravityAcpAccountUse,
  markAntigravityAcpAccountLimited,
} from "../services/antigravityAcp/profiles.js";
import { getProvider } from "../providers/index.js";
import { resolveProviderConcurrency } from "../services/trafficGuard.js";

const MAX_STREAM_TEXT_BYTES = 1_048_576;
const warnedSuffixAliases = new Set();
let transportFactory = null;
const createTrustedClient = (workerId, options) => createAntigravityAcpClient(workerId, createAntigravityAcpTransport, options);

/** Install a trusted server-side worker adapter; never populated from HTTP input. */
export function setAntigravityAcpTransportFactory(factory) {
  transportFactory = typeof factory === "function" ? factory : null;
}

export function getAntigravityAcpTransportFactory() {
  return transportFactory;
}

function openAiError(message, type, code, status, extra = {}, headers = {}) {
  return new Response(JSON.stringify({ error: { message, type, code, ...extra } }), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function quotaError(accountId, bucket, resetAt) {
  const reset = Number.isFinite(resetAt) ? resetAt : null;
  const retry = reset ? Math.max(1, Math.ceil((reset - Date.now()) / 1000)) : 300;
  return openAiError("Antigravity account usage limit reached; no automatic replay was attempted", "rate_limit_error", "acp_usage_limit", 429,
    { bucket, reset_at: reset ? new Date(reset).toISOString() : null }, { "Retry-After": String(retry) });
}
function appendTextFromUpdate(params) {
  const update = params?.update;
  if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && typeof update.content.text === "string") {
    return update.content.text;
  }
  return "";
}

async function notifyCancel(client, sessionId) {
  try { await client.cancel({ sessionId }); } catch {}
}

function sseFrame(value) {
  return `data: ${JSON.stringify(value)}\n\n`;
}

function errorFrame(code, message) {
  return sseFrame({ error: { message, type: "upstream_error", code } });
}

function createStreamingResponse({ client, sessionId, body, signal, accountId, accountName, bucket, release, thinkingLevel = "none" }) {
  const id = `chatcmpl-acp-${randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  let controller;
  let outputBytes = 0;
  let quotaPrefixBuffer = "";
  const quotaPrefix = "Usage Limit Reached";
  let settled = false;
  let consumerCancelled = false;
  let unsubscribe = () => {};
  let cleanupPromise = null;
  let abortCleanupPromise = null;

  const enqueue = (data) => {
    if (consumerCancelled || settled || !controller) return false;
    try { controller.enqueue(new TextEncoder().encode(data)); return true; }
    catch { consumerCancelled = true; return false; }
  };
  const finish = (tail) => {
    if (settled || consumerCancelled) return;
    if (tail && controller) {
      try { controller.enqueue(new TextEncoder().encode(tail)); } catch { consumerCancelled = true; }
    }
    settled = true;
    try { controller.close(); } catch {}
  };
  const finishError = (code, message) => finish(`${errorFrame(code, message)}data: [DONE]\n\n`);
  const closeClient = () => {
    if (!cleanupPromise) cleanupPromise = Promise.resolve().then(() => client.close?.()).catch(() => {});
    return cleanupPromise;
  };
  const abortTurn = (emitError) => {
    if (emitError) finishError("acp_turn_cancelled", "ACP turn was cancelled");
    if (!abortCleanupPromise) {
      abortCleanupPromise = Promise.resolve()
        .then(() => notifyCancel(client, sessionId))
        .then(() => closeClient())
        .catch(() => closeClient());
    }
    return abortCleanupPromise;
  };
  const cancelOnAbort = () => { void abortTurn(true); };

  const stream = new ReadableStream({
    start(streamController) {
      controller = streamController;
      if (signal?.aborted) {
        void abortTurn(true);
        return;
      }
      enqueue(sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] }));
      const emitQuotaError = (quota) => {
        markAntigravityAcpAccountLimited(accountId, quota.resetAt, bucket);
        maybeAutoSwitchOnLimit({ accountId, bucket, resetAt: quota.resetAt });
        const reset = Number.isFinite(quota.resetAt) ? quota.resetAt : null;
        const retryAfter = reset ? Math.max(1, Math.ceil((reset - Date.now()) / 1000)) : 300;
        finish(`${sseFrame({ error: { message: "Antigravity account usage limit reached; no automatic replay was attempted", type: "rate_limit_error", code: "acp_usage_limit", bucket, reset_at: reset ? new Date(reset).toISOString() : null, retry_after: retryAfter } })}data: [DONE]\n\n`);
        void abortTurn(false);
      };

      unsubscribe = typeof client.onUpdate === "function" ? client.onUpdate((params) => {
        if (params?.sessionId !== sessionId || settled || consumerCancelled) return;
        let text = appendTextFromUpdate(params);
        if (!text) return;
        if (quotaPrefixBuffer || quotaPrefix.startsWith(text) || text.startsWith(quotaPrefix)) {
          quotaPrefixBuffer += text;
          const bufferedQuota = parseAntigravityQuotaMessage(quotaPrefixBuffer);
          if (bufferedQuota) {
            emitQuotaError(bufferedQuota);
            return;
          }
          if (quotaPrefix.startsWith(quotaPrefixBuffer) || (quotaPrefixBuffer.startsWith(quotaPrefix) && Buffer.byteLength(quotaPrefixBuffer) <= 4096)) return;
          text = quotaPrefixBuffer;
          quotaPrefixBuffer = "";
        }
        const quota = parseAntigravityQuotaMessage(text);
        if (quota) {
          emitQuotaError(quota);
          return;
        }
        outputBytes += Buffer.byteLength(text);
        if (outputBytes > MAX_STREAM_TEXT_BYTES) {
          finishError("acp_output_limit", "ACP response exceeded the supported output limit");
          void abortTurn(false);
          return;
        }
        enqueue(sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }));
      }) : () => {};
      signal?.addEventListener("abort", cancelOnAbort, { once: true });
      if (signal?.aborted) {
        cancelOnAbort();
        return;
      }
      void (async () => {
        try {
          const result = await client.prompt({ sessionId, prompt: [{ type: "text", text: body.promptText }] });
          if (consumerCancelled || settled) return;
          if (signal?.aborted || result?.stopReason === "cancelled") {
            finishError("acp_turn_cancelled", "ACP turn was cancelled");
            return;
          }
          const stopReason = result?.stopReason;
          if (!["end_turn", "max_tokens", "max_turn_requests", "refusal"].includes(stopReason)) {
            finishError("acp_protocol_error", "ACP worker returned an invalid turn result");
            return;
          }
          if (quotaPrefixBuffer) {
            const bufferedQuota = parseAntigravityQuotaMessage(quotaPrefixBuffer);
            if (bufferedQuota) {
              emitQuotaError(bufferedQuota);
              return;
            }
            const pendingText = quotaPrefixBuffer;
            quotaPrefixBuffer = "";
            outputBytes += Buffer.byteLength(pendingText);
            if (outputBytes > MAX_STREAM_TEXT_BYTES) {
              finishError("acp_output_limit", "ACP response exceeded the supported output limit");
              return;
            }
            enqueue(sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta: { content: pendingText }, finish_reason: null }] }));
          }
          const finishReason = ["max_tokens", "max_turn_requests"].includes(stopReason) ? "length" : "stop";
          finish(`${sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}data: [DONE]\n\n`);
        } catch {
          if (!consumerCancelled && !settled) {
            finishError(signal?.aborted ? "acp_turn_cancelled" : "acp_outcome_unknown", signal?.aborted ? "ACP turn was cancelled" : "ACP worker request failed; no replay was attempted");
          }
        } finally {
          signal?.removeEventListener("abort", cancelOnAbort);
          unsubscribe?.();
          await closeClient();
          release?.();
        }
      })();
    },
    async cancel() {
      consumerCancelled = true;
      signal?.removeEventListener("abort", cancelOnAbort);
      unsubscribe?.();
      await abortTurn(false);
      release?.();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      "x-zenith-thinking-level": thinkingLevel,
      "x-zenith-acp-account": accountName || "",
    },
  });
}

function errorStatus(error, stage) {
  if (stage === "prompt") return "acp_outcome_unknown";
  return `acp_${stage}_failed`;
}

/**
 * Runs the one supported OpenAI-shaped ACP model. Worker failover is only
 * possible before session/prompt for a local preflight failure or coded -32000.
 */
export async function executeAntigravityAcp({ body, signal, createClient = transportFactory || createTrustedClient }) {
  if (!createClient) return openAiError("No trusted Antigravity ACP worker adapter is configured", "configuration_error", "acp_unavailable", 503);

  const normalized = normalizeAcpChatRequest(body);
  if (!normalized.ok) return openAiError(normalized.message, normalized.type, normalized.code, normalized.status);
  const { promptText, ignoredParams } = normalized;

  if (body?.reasoning_effort !== undefined) {
    const norm = normalizeEffort(body.reasoning_effort);
    if (norm === undefined) {
      return openAiError("Invalid reasoning effort", "invalid_request_error", "acp_invalid_reasoning_effort", 400);
    }
  }
  if (body?.reasoning !== undefined) {
    if (!body.reasoning || typeof body.reasoning !== "object" || Array.isArray(body.reasoning)) {
      return openAiError("Invalid reasoning", "invalid_request_error", "acp_invalid_reasoning_effort", 400);
    }
    if (Object.keys(body.reasoning).some((k) => k !== "effort")) {
      return openAiError("ACP accepts only effort in reasoning", "invalid_request_error", "acp_unsupported_request", 400);
    }
    if (body.reasoning.effort !== undefined) {
      const norm = normalizeEffort(body.reasoning.effort);
      if (norm === undefined) {
        return openAiError("Invalid reasoning effort", "invalid_request_error", "acp_invalid_reasoning_effort", 400);
      }
    }
  }

  const requestedModel = String(body.model || "").replace(/^(?:antigravity|agy|antigravity-acp|agy-acp)\//i, "");
  if (!requestedModel) return openAiError("ACP requires a model", "invalid_request_error", "model_not_found", 404);

  const requestedEffort = (body?.reasoning_effort !== undefined ? normalizeEffort(body.reasoning_effort) : null)
    ?? (body?.reasoning?.effort !== undefined ? normalizeEffort(body.reasoning.effort) : null);

  const activeId = getActiveAntigravityAcpAccountId();
  const snapshot = snapshotAntigravityAcpActiveCandidate(requestedModel);
  const activeCatalog = resolveAntigravityAcpModelRequest(activeId, requestedModel, requestedEffort);
  const inferredBucket = activeCatalog?.entry?.bucket || bucketForModel(requestedModel);
  const knownLimit = getAntigravityAcpBucketLimits(activeId)[inferredBucket];
  if (knownLimit && knownLimit > Date.now()) return quotaError(activeId, inferredBucket, knownLimit);
  const candidate = snapshot.candidate;
  if (!candidate) {
    if (snapshot.reason === "model_missing") return openAiError(`Model '${requestedModel}' is not available on the active ACP account`, "invalid_request_error", "model_not_found", 404);
    if (snapshot.reason === "needs_login") return openAiError("The active Antigravity ACP account needs login", "authentication_error", "acp_active_account_needs_login", 401);
    if (snapshot.reason === "bucket_limited") {
      const accountId = getActiveAntigravityAcpAccountId();
      const bucket = snapshot.bucket || bucketForModel(requestedModel);
      const resetAt = snapshot.resetAt || getAntigravityAcpBucketLimits(accountId)[bucket];
      return quotaError(accountId, bucket, resetAt);
    }
    return openAiError("No enabled Antigravity ACP active account is configured", "configuration_error", "acp_active_account_unavailable", 503);
  }
  const candidates = [candidate];
  let modelMissing = false;
  let ready = null;
  for (const { profile, binding } of candidates) {
    if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
    if (!isAntigravityAcpBindingCurrent(binding)) continue;
    let client;
    let releaseSlot = null;
    try {
      const provider = getProvider("antigravity") || getProvider("antigravity-acp");
      releaseSlot = await acquireAntigravityAcpAccountSlot(profile.id, { cap: resolveProviderConcurrency("antigravity") ?? resolveProviderConcurrency("antigravity-acp") ?? provider?.concurrency ?? 1, timeoutMs: provider?.queueTimeoutMs || 120000, signal });
    } catch (error) {
      if (error?.code === "ABORT_ERR") return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      return openAiError("Antigravity ACP account concurrency limit reached", "rate_limit_error", "acp_concurrency_limit", 429, {}, { "Retry-After": "120" });
    }
    const setStatus = (status) => setAntigravityAcpProfileStatus(profile.id, status, binding);
    let keepClient = false;
    let stage = "preflight";
    try {
      client = await createClient(profile.workerId, { signal });
      if (!client || typeof client.initialize !== "function" || typeof client.newSession !== "function" || typeof client.prompt !== "function" || typeof client.cancel !== "function" || typeof client.cwd !== "string" || !path.isAbsolute(client.cwd)) {
        throw Object.assign(new Error("Worker adapter unavailable"), { code: "ACP_LOCAL_UNAVAILABLE" });
      }
      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      const initialized = await client.initialize({
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "zenith-router", version: pkg.version },
      });
      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      if (initialized?.protocolVersion !== 1) {
        setStatus("unavailable");
        return openAiError("ACP worker did not negotiate protocol version 1", "upstream_error", "acp_protocol_version", 502);
      }
      stage = "session";
      const session = await client.newSession({ cwd: client.cwd, mcpServers: [] });
      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      if (!session || typeof session.sessionId !== "string" || !session.sessionId) {
        setStatus("unavailable");
        return openAiError("ACP worker returned an invalid session", "upstream_error", "acp_protocol_error", 502);
      }
      // Refresh this account's catalog from the live session, then require the requested model. No silent default.
      const catalog = recordAntigravityAcpAccountCatalog(profile.id, session) || parseSessionModelCatalog(session);
      if (!catalog || (catalog.method !== "config_option" && !catalog.models.length)) {
        setStatus("ready");
        return openAiError("ACP worker did not report a model catalog; the requested model cannot be selected", "upstream_error", "acp_model_catalog_unavailable", 502);
      }

      const resolved = resolveAntigravityAcpModelRequest(catalog, requestedModel, requestedEffort);
      if (!resolved) {
        const dynamicModel = catalog.models.some((entry) => entry.id === requestedModel);
        modelMissing = true;
        setStatus("ready");
        if (!dynamicModel) return openAiError(`Model '${requestedModel}' is not available on the active ACP account`, "invalid_request_error", "model_not_found", 404);
        // The active session can be newer than its persisted discovery catalog; resolve against it below.
        catalog.models.push({ id: requestedModel, name: requestedModel, selectValue: requestedModel, variants: null, bucket: bucketForModel(requestedModel), thinkingLevels: [] });
      }

      const resolvedLive = resolveAntigravityAcpModelRequest(catalog, requestedModel, requestedEffort);
      const { entry, level, viaAlias } = resolvedLive;
      if (viaAlias && !warnedSuffixAliases.has(requestedModel)) {
        warnedSuffixAliases.add(requestedModel);
        console.warn(`[acp] deprecated thinking suffix in model ID '${requestedModel}', use reasoning_effort instead`);
      }

      // Check if requestedModel or base model is directly in configOption select options
      const configOption = Array.isArray(session.configOptions)
        ? session.configOptions.find((o) => o?.id === catalog.configId)
        : null;
      const flatOptions = configOption ? flattenSelectOptions(configOption.options) : [];

      const variantId = level && entry.variants?.[level];
      const modelSelectVal = entry.selectValue || variantId || entry.id;
      const isDirectConfigOption = flatOptions.some((o) => o?.value === modelSelectVal);

      let selected = null;
      if (catalog.method === "config_option" && isDirectConfigOption && typeof client.setConfigOption === "function") {
        selected = (async () => {
          const res1 = await client.setConfigOption({ sessionId: session.sessionId, configId: catalog.configId, value: modelSelectVal });
          let finalRes = res1;
          if (level) {
            const opts = res1?.configOptions || session.configOptions;
            const thoughtOpt = Array.isArray(opts) ? opts.find((o) => o && (o.category === "thought_level" || o.category === "thinking_level" || o.id === "thought_level" || o.id === "thinking_level")) : null;
            const thinkingId = thoughtOpt?.id || catalog.thinkingConfigId || "thinking_level";
            const res2 = await client.setConfigOption({ sessionId: session.sessionId, configId: thinkingId, value: level });
            finalRes = res2 || res1;
          }
          return finalRes;
        })();
      } else if (level && entry.variants?.[level]) {
        const variantId = entry.variants[level];
        if (typeof client.setModel === "function" && catalog.method === "legacy") {
          selected = client.setModel({ sessionId: session.sessionId, modelId: variantId });
        } else if (typeof client.setConfigOption === "function" && catalog.configId) {
          selected = client.setConfigOption({ sessionId: session.sessionId, configId: catalog.configId, value: variantId });
        } else if (typeof client.setModel === "function") {
          selected = client.setModel({ sessionId: session.sessionId, modelId: variantId });
        }
      } else {
        if (typeof client.setModel === "function" && catalog.method === "legacy") {
          selected = client.setModel({ sessionId: session.sessionId, modelId: entry.id });
        } else if (catalog.method === "config_option" && typeof client.setConfigOption === "function") {
          selected = client.setConfigOption({ sessionId: session.sessionId, configId: catalog.configId, value: entry.id });
        } else if (typeof client.setModel === "function") {
          selected = client.setModel({ sessionId: session.sessionId, modelId: entry.id });
        }
      }

      if (!selected) throw Object.assign(new Error("model selection unsupported"), { code: "ACP_MODEL_SELECT_UNSUPPORTED" });
      const selectResult = await selected;
      if (catalog.method === "config_option" && Array.isArray(selectResult?.configOptions)) {
        const opt = selectResult.configOptions.find((o) => o?.id === catalog.configId);
        const expectedVal = isDirectConfigOption ? modelSelectVal : (level && entry.variants?.[level] ? entry.variants[level] : modelSelectVal);
        if (opt && opt.currentValue !== undefined && opt.currentValue !== expectedVal) {
          throw Object.assign(new Error("model selection not applied"), { code: "ACP_MODEL_SELECT_REJECTED" });
        }
        if (level) {
          const thoughtOpt = selectResult.configOptions.find((o) => o && (o.category === "thought_level" || o.category === "thinking_level" || o.id === "thought_level" || o.id === "thinking_level"));
          if (thoughtOpt && thoughtOpt.currentValue !== undefined && thoughtOpt.currentValue !== level) {
            throw Object.assign(new Error("thinking level selection not applied"), { code: "ACP_MODEL_SELECT_REJECTED" });
          }
        }
      }

      if (selectResult?.configOptions) {
        learnAntigravityAcpModelThinking(profile.id, entry.id, selectResult.configOptions);
      }

      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      setStatus("ready");
      ready = {
        client,
        sessionId: session.sessionId,
        accountId: profile.id,
        release: (() => { const releaseUse = acquireAntigravityAcpAccountUse(profile.id); return () => { releaseUse(); releaseSlot?.(); }; })(),
        accountName: profile.name,
        bucket: entry.bucket || bucketForModel(entry.id),
        thinkingLevel: level || "none",
      };
      keepClient = true;
      break;
    } catch (error) {
      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      const preDispatchAuthRequired = stage !== "prompt" && error?.code === -32000;
      const localUnavailable = stage === "preflight" && error?.code === "ACP_LOCAL_UNAVAILABLE";
      if (preDispatchAuthRequired) {
        setStatus("needs_login");
        releaseSlot?.();
        return openAiError("The active Antigravity ACP account needs login", "authentication_error", "acp_active_account_needs_login", 401);
      }
      if (localUnavailable) {
        setStatus("unavailable");
        releaseSlot?.();
        return openAiError("The active Antigravity ACP account is unavailable", "upstream_error", "acp_active_account_unavailable", 503);
      }
      setStatus(error?.code === -32000 ? "needs_login" : "unavailable");
      return openAiError("ACP worker request failed; no automatic replay was attempted", "upstream_error", errorStatus(error, stage), 502);
    } finally {
      if (!keepClient) {
        try { await client?.close?.(); } catch {}
        releaseSlot?.();
      }
    }
  }
  if (!ready && modelMissing) return openAiError(`Model '${requestedModel}' is not available on any ACP account`, "invalid_request_error", "model_not_found", 404);
  if (!ready) return openAiError("No configured Antigravity ACP worker is currently available", "upstream_error", "acp_workers_unavailable", 503);
  if (signal?.aborted) {
    try { await ready.client.close?.(); } catch {}
    ready.release();
    return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
  }

  if (body.stream === true) {
    const response = createStreamingResponse({
      client: ready.client,
      sessionId: ready.sessionId,
      body: { ...body, promptText },
      signal,
      accountId: ready.accountId,
      accountName: ready.accountName,
      bucket: ready.bucket,
      release: ready.release,
      thinkingLevel: ready.thinkingLevel,
    });
    if (ignoredParams.length) response.headers.set("x-zenith-acp-ignored-params", ignoredParams.join(", "));
    return response;
  }

  const output = [];
  const onUpdate = (params) => {
    if (params?.sessionId === ready.sessionId) {
      const text = appendTextFromUpdate(params);
      if (text) output.push(text);
    }
  };
  const unsubscribe = typeof ready.client.onUpdate === "function" ? ready.client.onUpdate(onUpdate) : () => {};
  const cancelOnAbort = () => { void notifyCancel(ready.client, ready.sessionId).finally(() => ready.client.close?.()).catch(() => {}); };
  signal?.addEventListener("abort", cancelOnAbort, { once: true });
  try {
    if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
    const result = await ready.client.prompt({ sessionId: ready.sessionId, prompt: [{ type: "text", text: promptText }] });
    if (signal?.aborted || result?.stopReason === "cancelled") return openAiError("ACP turn was cancelled", "request_cancelled", "acp_turn_cancelled", 499);
    const stopReason = result?.stopReason;
    if (!["end_turn", "max_tokens", "max_turn_requests", "refusal"].includes(stopReason)) {
      return openAiError("ACP worker returned an invalid turn result", "upstream_error", "acp_protocol_error", 502);
    }
    const quota = parseAntigravityQuotaMessage(output.join(""));
    if (quota) {
      // The prompt was already dispatched: report the limit, never replay on another account.
      markAntigravityAcpAccountLimited(ready.accountId, quota.resetAt, ready.bucket);
      maybeAutoSwitchOnLimit({ accountId: ready.accountId, bucket: ready.bucket, resetAt: quota.resetAt });
      return quotaError(ready.accountId, ready.bucket, quota.resetAt);
    }
    return new Response(JSON.stringify({
      id: `chatcmpl-acp-${randomUUID()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [{ index: 0, message: { role: "assistant", content: output.join("") }, finish_reason: ["max_tokens", "max_turn_requests"].includes(stopReason) ? "length" : "stop" }],
    }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-zenith-thinking-level": ready.thinkingLevel,
        "x-zenith-acp-account": ready.accountName,
        ...(ignoredParams.length ? { "x-zenith-acp-ignored-params": ignoredParams.join(", ") } : {}),
      },
    });
  } catch {
    if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
    return openAiError("ACP worker request failed; no automatic replay was attempted", "upstream_error", "acp_outcome_unknown", 502);
  } finally {
    signal?.removeEventListener("abort", cancelOnAbort);
    unsubscribe?.();
    try { await ready.client.close?.(); } catch {}
    ready.release();
  }
}

const executor = { execute: executeAntigravityAcp };
registerExecutor("antigravity", executor);
registerExecutor("antigravity-acp", executor);
export default executor;

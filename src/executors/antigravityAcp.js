import path from "node:path";
import { randomUUID } from "node:crypto";
import { createAntigravityAcpClient } from "../services/antigravityAcp/client.js";
import { createAntigravityAcpTransport } from "../services/antigravityAcp/transport.js";
import { parseAntigravityQuotaMessage } from "../services/antigravityAcp/quota.js";
import { normalizeAcpChatRequest } from "../services/antigravityAcp/request.js";
import {
  parseSessionModelCatalog,
  recordAntigravityAcpAccountCatalog,
  resolveAntigravityAcpModelRequest,
  learnAntigravityAcpModelThinking,
} from "../services/antigravityAcp/catalog.js";
import { normalizeEffort } from "../services/antigravityAcp/thinking.js";
import { openAcpSession, resumeAcpSession, selectModel } from "../services/antigravityAcp/session.js";
import { mapStopReason, createTurnCollector, parseZenithToolCalls, createToolCallStreamParser, stripLeakedToolResults, mapAcpUsage } from "../services/antigravityAcp/response.js";
import { bucketForModel } from "../services/antigravityAcp/buckets.js";
import { maybeAutoSwitchOnLimit, getActiveAntigravityAcpAccountId } from "../services/antigravityAcp/policy.js";
import { getAntigravityAcpBucketLimits, acquireAntigravityAcpAccountSlot } from "../services/antigravityAcp/profiles.js";
import { registerExecutor } from "./base.js";
import {
  snapshotAntigravityAcpActiveCandidate,
  isAntigravityAcpBindingCurrent,
  acquireAntigravityAcpAccountUse,
  markAntigravityAcpAccountLimited,
  setAntigravityAcpProfileStatus,
} from "../services/antigravityAcp/profiles.js";
import { getProvider } from "../providers/index.js";
import { enterProviderSlot } from "../services/trafficGuard.js";
import { estimateTokens, recordUsage } from "../services/usage.js";
import {
  acquirePooledAcpClient,
  isAntigravityAcpPoolEnabled,
  releasePooledAcpClient,
  findPooledAcpSession,
  rememberPooledAcpSession,
  invalidatePooledAcpSession,
  hashPooledAcpValue,
} from "../services/antigravityAcp/pool.js";

const MAX_STREAM_TEXT_BYTES = 1_048_576;
const SUSPENSION_ERROR = /suspend(?:ed|sion)?|account\s+disabled|terms?\s+of\s+service\s+violation|appeal/i;
function isSuspensionError(error) {
  return SUSPENSION_ERROR.test(String(error?.message || error || ""));
}
const warnedSuffixAliases = new Set();
let transportFactory = null;
const createTrustedClient = (workerId, options) => createAntigravityAcpClient(workerId, createAntigravityAcpTransport, options);

/** Install a trusted server-side worker adapter; never populated from HTTP input. */
export function setAntigravityAcpTransportFactory(factory) {
  transportFactory = typeof factory === "function" ? factory : null;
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
  if ((update?.sessionUpdate === "agent_message_chunk" || update?.sessionUpdate === "agent_thought_chunk") && update.content?.type === "text" && typeof update.content.text === "string") return update.content.text;
  return "";
}

function mergeAcpUsage(current, next) {
  if (!next) return current;
  return {
    inputTokens: Math.max(current?.inputTokens || 0, next.inputTokens || 0),
    outputTokens: Math.max(current?.outputTokens || 0, next.outputTokens || 0),
    reasoningTokens: Math.max(current?.reasoningTokens || 0, next.reasoningTokens || 0),
    cacheReadTokens: Math.max(current?.cacheReadTokens || 0, next.cacheReadTokens || 0),
    cacheWriteTokens: Math.max(current?.cacheWriteTokens || 0, next.cacheWriteTokens || 0),
  };
}

function extractLatestUserDirective(messages) {
  if (!Array.isArray(messages)) return "";
  const latest = [...messages].reverse().find((message) => message?.role === "user" || message?.role === "tool");
  if (!latest) return "";
  let text = typeof latest.content === "string" ? latest.content
    : Array.isArray(latest.content) ? latest.content.filter((part) => part && ["text", "input_text"].includes(part.type) && typeof part.text === "string").map((part) => part.text).join("\n")
      : "";
  text = text.replace(/<zenith_tool_result\b[^>]*>[\s\S]*?<\/zenith_tool_result>/gi, " ").replace(/\s+/g, " ").trim();
  if (text.length > 1800) text = `${text.slice(0, 900)} … [truncated] … ${text.slice(-700)}`;
  return text;
}

function buildCorrectivePrompt(messages) {
  const directive = extractLatestUserDirective(messages);
  return `Built-in ACP tools are disabled and will always fail. Do not call any native tools. Output exactly one valid tool call using <zenith_tool_call>{"name":"...","arguments":{...}}</zenith_tool_call> or answer in plain text. Do not emit malformed or unclosed tool-call tags.${directive ? ` Fulfill the latest request directly: ${directive}` : ""}`;
}

function needsToolCorrection({ hasTools, stopReason, malformed, sawNativeToolCall, toolCallCount, text }) {
  return hasTools && stopReason === "end_turn" && toolCallCount === 0 && (malformed || (sawNativeToolCall && !String(text || "").trim()));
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

export function formatOpenAiUsage({ inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, reasoningTokens = 0 } = {}) {
  const promptTokens = inputTokens;
  const completionTokens = outputTokens;
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    ...(cacheReadTokens > 0 ? { prompt_tokens_details: { cached_tokens: cacheReadTokens } } : {}),
    ...(reasoningTokens > 0 ? { completion_tokens_details: { reasoning_tokens: reasoningTokens } } : {}),
  };
}

function createStreamingResponse({ client, sessionId, body, signal, accountId, accountName, bucket, release, releaseTopology, inputTokens = 0, startTime = Date.now(), pooled = false, thinkingLevel = "none", hasTools = false, sessionCache = null }) {
  const id = `chatcmpl-acp-${randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  let controller;
  let outputBytes = 0;
  let quotaPrefixBuffer = "";
  const quotaPrefix = "Usage Limit Reached";
  let settled = false;
  let overflowed = false;
  let toolCallCount = 0;
  let malformedToolCall = false;
  let emittedMessageText = false;
  let sawNativeToolCall = false;
  let outputText = "";
  let emittedToolCalls = [];
  let reasoningText = "";
  let toolCallText = "";
  let usageRecorded = false;
  let acpUsage = null;
  const correctivePrompt = buildCorrectivePrompt(body.messages);
  let consumerCancelled = false;
  let promptDispatched = false;
  let turnError = null;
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
  let releaseCalled = false;
  const computeStreamUsage = () => {
    const output = `${outputText}\n${reasoningText}\n${toolCallText}`;
    const usage = acpUsage;
    return {
      inputTokens: usage?.inputTokens || inputTokens,
      outputTokens: usage?.outputTokens || estimateTokens(output),
      cacheReadTokens: usage?.cacheReadTokens || 0,
      cacheWriteTokens: usage?.cacheWriteTokens || 0,
      reasoningTokens: usage?.reasoningTokens || estimateTokens(reasoningText),
      estimated: !usage,
    };
  };
  const recordStreamUsage = () => {
    if (usageRecorded) return;
    usageRecorded = true;
    const output = `${outputText}\n${reasoningText}\n${toolCallText}`;
    if (!promptDispatched && !output) return;
    const usage = computeStreamUsage();
    recordUsage({ provider: "antigravity", model: body.model, ...usage, durationMs: Date.now() - startTime });
  };
  const releaseOnce = (options) => {
    if (releaseCalled) return;
    releaseCalled = true;
    recordStreamUsage();
    releaseTopology?.();
    release?.(options);
  };
  const closeClient = () => {
    if (!cleanupPromise) cleanupPromise = pooled ? Promise.resolve() : Promise.resolve().then(() => client.close?.()).catch(() => {});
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

  const triggerOutputLimit = () => {
    if (overflowed || settled || consumerCancelled) return;
    overflowed = true;
    finishError("acp_output_limit", "ACP response exceeded the supported output limit");
    turnError = Object.assign(new Error("ACP output limit exceeded"), { code: "acp_output_limit" });
    void abortTurn(false);
  };

  const emitDeltaWithLimit = (delta, byteCount) => {
    if (overflowed || settled || consumerCancelled) return false;
    if (typeof delta?.content === "string") outputText += delta.content;
    if (typeof delta?.reasoning_content === "string") reasoningText += delta.reasoning_content;
    for (const call of delta?.tool_calls || []) toolCallText += `${call?.function?.name || ""}${call?.function?.arguments || ""}`;
    outputBytes += byteCount;
    if (outputBytes > MAX_STREAM_TEXT_BYTES) {
      triggerOutputLimit();
      return false;
    }
    enqueue(sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta, finish_reason: null }] }));
    return true;
  };

  const toolParser = createToolCallStreamParser({
        parseToolCalls: hasTools,
        maxBufferedBytes: MAX_STREAM_TEXT_BYTES,
        onText(text) {
          if (text) emitDeltaWithLimit({ content: text }, Buffer.byteLength(text, "utf8"));
        },
        onMalformed() {
          malformedToolCall = true;
        },
        onToolCall(toolCall) {
          emittedToolCalls.push({ name: toolCall.function.name, arguments: (() => { try { return JSON.parse(toolCall.function.arguments); } catch { return toolCall.function.arguments; } })() });
          const idx = toolCallCount++;
          const delta = {
            tool_calls: [{
              index: idx,
              id: toolCall.id,
              type: "function",
              function: {
                name: toolCall.function.name,
                arguments: toolCall.function.arguments,
              },
            }],
          };
          const bytes = Buffer.byteLength(toolCall.function.name, "utf8") + Buffer.byteLength(toolCall.function.arguments, "utf8");
          emitDeltaWithLimit(delta, bytes);
        },
        onBufferOverflow: triggerOutputLimit,
      });

  const emitChunkText = (chunkText) => {
    if (!chunkText || overflowed || settled || consumerCancelled) return;
    if (toolParser) toolParser.push(chunkText);
    else emitDeltaWithLimit({ content: chunkText }, Buffer.byteLength(chunkText, "utf8"));
  };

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
        if (params?.sessionId !== sessionId || settled || consumerCancelled || overflowed) return;
        const update = params?.update;
        if (update?.sessionUpdate === "usage_update") acpUsage = mergeAcpUsage(acpUsage, mapAcpUsage(update.usage));
        if (update?.sessionUpdate === "tool_call" || update?.sessionUpdate === "tool_call_update") sawNativeToolCall = true;
        if (update?.sessionUpdate === "agent_thought_chunk" && update.content?.type === "text" && typeof update.content.text === "string") {
          const thoughtText = update.content.text;
          if (thoughtText) emitDeltaWithLimit({ reasoning_content: thoughtText }, Buffer.byteLength(thoughtText, "utf8"));
          return;
        }
        let text = appendTextFromUpdate(params);
        if (!text) return;
        if (update?.sessionUpdate === "agent_message_chunk" && text.trim()) emittedMessageText = true;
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
        emitChunkText(text);
      }) : () => {};
      signal?.addEventListener("abort", cancelOnAbort, { once: true });
      if (signal?.aborted) {
        cancelOnAbort();
        return;
      }
      void (async () => {
        try {
          promptDispatched = true;
          let result = await client.prompt({ sessionId, prompt: body.promptBlocks });
          acpUsage = mergeAcpUsage(acpUsage, mapAcpUsage(result?.usage));
          if (consumerCancelled || settled || overflowed) return;
          if (toolParser) {
            toolParser.flush();
            if (overflowed || settled || consumerCancelled) return;
          }
          if (needsToolCorrection({ hasTools, stopReason: result?.stopReason, malformed: malformedToolCall, sawNativeToolCall, toolCallCount, text: outputText }) && !signal?.aborted) {
            outputText = "";
            malformedToolCall = false;
            emittedMessageText = false;
            sawNativeToolCall = false;
            result = await client.prompt({ sessionId, prompt: [{ type: "text", text: correctivePrompt }] });
            acpUsage = mergeAcpUsage(acpUsage, mapAcpUsage(result?.usage));
            if (consumerCancelled || settled || overflowed) return;
            if (toolParser) {
              toolParser.flush();
              if (overflowed || settled || consumerCancelled) return;
            }
            const truncated = ["max_tokens", "max_turn_requests"].includes(result?.stopReason);
            if (!truncated && toolCallCount === 0 && (malformedToolCall || (sawNativeToolCall && !emittedMessageText))) {
              if (malformedToolCall) console.warn(`[acp] malformed tool call after corrective prompt (stream, model=${body.model})`);
              if (sessionCache) invalidatePooledAcpSession(sessionCache.entry, sessionCache.key);
              finishError(malformedToolCall ? "acp_malformed_tool_call" : "acp_empty_tool_turn", malformedToolCall ? "ACP returned a malformed tool call after the corrective prompt" : "ACP returned an empty native-tool turn after the corrective prompt");
              return;
            }
          }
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
            emitChunkText(pendingText);
            if (overflowed || settled || consumerCancelled) return;
          }
          const finishReason = toolCallCount > 0
            ? "tool_calls"
            : (["max_tokens", "max_turn_requests"].includes(stopReason) ? "length" : "stop");
          if (sessionCache) {
            rememberPooledAcpSession(sessionCache.entry, {
              ...sessionCache,
              matchedPrefixLen: null,
              messageHashes: sessionCache.baseMessages.map(hashPooledAcpValue),
              assistantText: outputText,
              assistantToolCalls: emittedToolCalls,
              assistantHash: hashPooledAcpValue({ role: "assistant", content: outputText }),
            });
          }
          const usageChunk = body.stream_options?.include_usage === true
            ? sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [], usage: formatOpenAiUsage(computeStreamUsage()) })
            : "";
          finish(`${sseFrame({ id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}${usageChunk}data: [DONE]\n\n`);
        } catch (error) {
          turnError = error;
          const errCode = typeof error?.code === "string" && error.code ? error.code : "unknown";
          const errName = typeof error?.name === "string" && error.name ? error.name : "Error";
          console.warn(`[acp] stream worker error (model=${body.model}, code=${errCode}, name=${errName}, promptDispatched=${promptDispatched}, aborted=${Boolean(signal?.aborted || consumerCancelled)})`);
          if (!consumerCancelled && !settled) {
            finishError(signal?.aborted ? "acp_turn_cancelled" : "acp_outcome_unknown", signal?.aborted ? "ACP turn was cancelled" : "ACP worker request failed; no replay was attempted");
          }
        } finally {
          signal?.removeEventListener("abort", cancelOnAbort);
          unsubscribe?.();
          await closeClient();
          releaseOnce({ error: turnError, promptDispatched, aborted: signal?.aborted || consumerCancelled });
        }
      })();
    },
    async cancel() {
      consumerCancelled = true;
      signal?.removeEventListener("abort", cancelOnAbort);
      unsubscribe?.();
      await abortTurn(false);
      releaseOnce({ error: turnError, promptDispatched, aborted: true });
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

/**
 * Runs the one supported OpenAI-shaped ACP model. Worker failover is only
 * possible before session/prompt for a local preflight failure or coded -32000.
 */
export async function executeAntigravityAcp({ body, signal, clientSession = null, createClient: suppliedCreateClient = undefined }) {
  const startTime = Date.now();
  const createClient = suppliedCreateClient || transportFactory || createTrustedClient;
  const usePool = !suppliedCreateClient || Boolean(clientSession?.key && ["header", "body"].includes(clientSession.source));
  if (!createClient) return openAiError("No trusted Antigravity ACP worker adapter is configured", "configuration_error", "acp_unavailable", 503);

  const normalized = normalizeAcpChatRequest(body);
  if (!normalized.ok) return openAiError(normalized.message, normalized.type, normalized.code, normalized.status);
  const { promptText, promptBlocks, hasImages, ignoredParams, hasTools, systemPromptAppend, clientSystemPromptAppend } = normalized;
  const inputTokens = estimateTokens(body?.messages) || estimateTokens(promptText);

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
  const releaseTopologySlot = enterProviderSlot("antigravity");
  let topologyReleased = false;
  const releaseTopologyOnce = () => {
    if (topologyReleased) return;
    topologyReleased = true;
    releaseTopologySlot();
  };
  let modelMissing = false;
  let ready = null;
  for (const { profile, binding } of [candidate]) {
    if (signal?.aborted) {
      releaseTopologyOnce();
      return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
    }
    if (!isAntigravityAcpBindingCurrent(binding)) continue;
    let client;
    let poolLease = null;
    let releaseSlot = null;
    let cachedSession = null;
    let sessionCacheKey = null;
    const sessionReuseAllowed = Boolean(clientSession && (clientSession.source === "header" || clientSession.source === "body" || clientSession.source === "apikey" || clientSession.source == null));
    const systemPromptHash = hashPooledAcpValue({ systemPromptAppend, clientSystemPromptAppend });
    try {
      const provider = getProvider("antigravity") || getProvider("antigravity-acp");
      // ACP is deliberately serialized per account. The worker pool has one
      // leased process per account/generation, and Antigravity must not receive
      // overlapping turns even if a stale DB setting raises provider concurrency.
      releaseSlot = await acquireAntigravityAcpAccountSlot(profile.id, { cap: 1, timeoutMs: provider?.queueTimeoutMs || 120000, signal });
    } catch (error) {
      releaseTopologyOnce();
      if (error?.code === "ABORT_ERR") return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      return openAiError("Antigravity ACP account concurrency limit reached", "rate_limit_error", "acp_concurrency_limit", 429, {}, { "Retry-After": "120" });
    }
    const setStatus = (status) => setAntigravityAcpProfileStatus(profile.id, status, binding);
    let keepClient = false;
    let stage = "preflight";
    try {
      if (usePool && isAntigravityAcpPoolEnabled()) {
        poolLease = await acquirePooledAcpClient(profile, binding, { createClient });
        client = poolLease.client;
      } else {
        client = await createClient(profile.workerId, { signal });
      }
      if (!client || typeof client.initialize !== "function" || typeof client.newSession !== "function" || typeof client.prompt !== "function" || typeof client.cancel !== "function" || typeof client.cwd !== "string" || !path.isAbsolute(client.cwd)) {
        throw Object.assign(new Error("Worker adapter unavailable"), { code: "ACP_LOCAL_UNAVAILABLE" });
      }
      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      stage = "session";
      let systemPromptAppliedViaMeta = false;
      cachedSession = sessionReuseAllowed && poolLease
        ? findPooledAcpSession(poolLease.entry, { clientSession, requestedModel, requestedEffort, systemPromptHash, messages: body.messages })
        : null;
      let session = cachedSession?.session;
      let resumedFromDetached = false;
      if (cachedSession?.needsResume && (poolLease?.supportsSessionResume || poolLease?.supportsSessionLoad)) {
        try {
          session = await resumeAcpSession(client, {
            sessionId: cachedSession.sessionId || cachedSession.session?.sessionId,
            signal,
            binding,
            isBindingCurrent: isAntigravityAcpBindingCurrent,
            supportsSessionResume: Boolean(poolLease?.supportsSessionResume),
            supportsSessionLoad: Boolean(poolLease?.supportsSessionLoad),
            promptCapabilities: poolLease?.promptCapabilities,
          });
          resumedFromDetached = true;
        } catch (resumeErr) {
          if (resumeErr?.code === "ABORT_ERR" || resumeErr?.code === "ACP_BINDING_CHANGED") throw resumeErr;
          console.warn(`[acp] session resume failed (model=${requestedModel}, code=${resumeErr?.code || "unknown"}); falling back to session/new`);
          invalidatePooledAcpSession(poolLease.entry, cachedSession.key);
          cachedSession = null;
          session = null;
        }
      } else if (cachedSession?.needsResume) {
        invalidatePooledAcpSession(poolLease.entry, cachedSession.key);
        cachedSession = null;
        session = null;
      }
      if (!session) session = await openAcpSession(client, {
        signal,
        binding,
        isBindingCurrent: isAntigravityAcpBindingCurrent,
        initialized: Boolean(poolLease),
        supportsSystemPromptAppend: Boolean(poolLease?.supportsSystemPromptAppend),
        promptCapabilities: poolLease?.promptCapabilities,
        systemPromptAppend,
        onSystemPromptApplied: (applied) => { systemPromptAppliedViaMeta = applied; },
      });
      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      if (!session || typeof session.sessionId !== "string" || !session.sessionId) {
        setStatus("unavailable");
        return openAiError("ACP worker returned an invalid session", "upstream_error", "acp_protocol_error", 502);
      }
      // Refresh this account's catalog from the live session, then require the requested model. No silent default.
      const catalog = (!resumedFromDetached && cachedSession?.catalog) || recordAntigravityAcpAccountCatalog(profile.id, session) || parseSessionModelCatalog(session);
      if (!catalog || (catalog.method !== "config_option" && !catalog.models.length)) {
        setStatus("ready");
        return openAiError("ACP worker did not report a model catalog; the requested model cannot be selected", "upstream_error", "acp_model_catalog_unavailable", 502);
      }

      const resolved = resolveAntigravityAcpModelRequest(catalog, requestedModel, requestedEffort);
      if (!resolved) {
        modelMissing = true;
        setStatus("ready");
        return openAiError(`Model '${requestedModel}' is not available on the active ACP account`, "invalid_request_error", "model_not_found", 404);
      }

      const resolvedLive = resolved;
      const { entry, level, viaAlias } = resolvedLive;
      if (viaAlias && !warnedSuffixAliases.has(requestedModel)) {
        warnedSuffixAliases.add(requestedModel);
        console.warn(`[acp] deprecated thinking suffix in model ID '${requestedModel}', use reasoning_effort instead`);
      }

      let selectResult = null;
      const needsModelSelect = !cachedSession || resumedFromDetached;
      if (needsModelSelect) selectResult = await selectModel(client, session, catalog, resolvedLive);
      if (needsModelSelect && catalog.method === "config_option" && Array.isArray(selectResult?.configOptions)) {
        const opt = selectResult.configOptions.find((o) => o?.id === catalog.configId);
        const expectedVal = selectResult.selectedModelValue || (level && entry.variants?.[level]) || entry.id;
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
      if (poolLease && sessionReuseAllowed) {
        const clientSessionKey = clientSession.key || "anonymous";
        sessionCacheKey = `${profile.id}:${profile.workerId}:${binding?.generation ?? ""}:${clientSessionKey}:${entry.id}:${level || entry.defaultLevel || "none"}:${systemPromptHash}:${session.sessionId}`;
      }

      if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
      if (!isAntigravityAcpBindingCurrent(binding)) continue;
      setStatus("ready");
      ready = {
        client,
        poolLease,
        sessionId: session.sessionId,
        accountId: profile.id,
        release: (() => {
          const releaseUse = acquireAntigravityAcpAccountUse(profile.id);
          return async (options = {}) => {
            releaseUse();
            // Return the pool lease before handing the account slot to the next
            // waiter. Reversing this order lets the waiter acquire the slot
            // while the one-client pool is still busy, causing ACP_POOL_BUSY ->
            // acp_preflight_failed (502).
            if (poolLease) await releasePooledAcpClient(poolLease, options);
            releaseSlot?.();
          };
        })(),
        accountName: profile.name,
        bucket: entry.bucket || bucketForModel(entry.id),
        thinkingLevel: level || "none",
        systemPromptAppliedViaMeta,
        promptCapabilities: session.promptCapabilities || poolLease?.promptCapabilities,
        sessionCache: sessionReuseAllowed && poolLease ? { entry: poolLease.entry, key: sessionCacheKey, session, catalog, clientSessionKey: clientSession.key || "anonymous", clientSessionSource: clientSession.source ?? null, requestedModel, requestedEffort, systemPromptHash, matchedPrefixLen: cachedSession?.matchedPrefixLen ?? null, messageHashes: cachedSession?.messageHashes || [], assistantHash: cachedSession?.assistantHash || null, assistantText: cachedSession?.assistantText ?? null, assistantToolCalls: cachedSession?.assistantToolCalls || [] } : null,
        reusedSession: Boolean(cachedSession),
      };
      keepClient = true;
      break;
    } catch (error) {
      if (isSuspensionError(error)) {
        setStatus("suspended");
        releaseSlot?.();
        return openAiError("Antigravity account access is suspended; use Google's official appeal path", "authentication_error", "antigravity_account_suspended", 403);
      }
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
      if (error?.code !== "ACP_MODEL_SELECT_REJECTED") {
        setStatus(error?.code === -32000 ? "needs_login" : "unavailable");
      }
      const errorCode = error?.code === "ACP_PROTOCOL_VERSION" ? "acp_protocol_version" : stage === "prompt" ? "acp_outcome_unknown" : `acp_${stage}_failed`;
      return openAiError("ACP worker request failed; no automatic replay was attempted", "upstream_error", errorCode, 502);
    } finally {
      if (!keepClient) {
        try { if (!poolLease) await client?.close?.(); } catch {}
        if (poolLease) await releasePooledAcpClient(poolLease, { error: true });
        releaseSlot?.();
        releaseTopologyOnce?.();
      }
    }
  }
  if (!ready && modelMissing) {
    releaseTopologyOnce();
    return openAiError(`Model '${requestedModel}' is not available on any ACP account`, "invalid_request_error", "model_not_found", 404);
  }
  if (!ready) {
    releaseTopologyOnce();
    return openAiError("No configured Antigravity ACP worker is currently available", "upstream_error", "acp_workers_unavailable", 503);
  }
  if (signal?.aborted) {
    try { await ready.client.close?.(); } catch {}
    ready.release();
    releaseTopologyOnce();
    return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
  }

  if (hasImages && ready.promptCapabilities?.image === false) {
    await ready.release({ error: true });
    releaseTopologyOnce();
    return openAiError("ACP worker does not support image content", "invalid_request_error", "acp_unsupported_content", 400);
  }
  let turnPromptBlocks = promptBlocks;
  let turnPromptText = promptText;
  if (ready.reusedSession && ready.sessionCache) {
    const deltaBody = { ...body, messages: body.messages.slice(ready.sessionCache.matchedPrefixLen ?? ready.sessionCache.messageHashes.length) };
    const delta = normalizeAcpChatRequest(deltaBody);
    if (!delta.ok) {
      invalidatePooledAcpSession(ready.poolLease.entry, ready.sessionCache.key);
      await ready.release({ error: null });
      releaseTopologyOnce();
      return openAiError(delta.message, delta.type, delta.code, delta.status);
    }
    turnPromptBlocks = delta.promptBlocks;
    turnPromptText = delta.promptText;
  }
  const correctivePrompt = buildCorrectivePrompt(body.messages);
  const effectivePromptBlocks = turnPromptBlocks.map((block) => ({ ...block }));
  if (!ready.reusedSession && systemPromptAppend && !ready.systemPromptAppliedViaMeta) {
    const firstText = effectivePromptBlocks.find((block) => block.type === "text");
    if (firstText) firstText.text = `${systemPromptAppend}\n\n${firstText.text}`;
    else effectivePromptBlocks.unshift({ type: "text", text: systemPromptAppend });
  }
  const effectivePromptText = !ready.reusedSession && systemPromptAppend && !ready.systemPromptAppliedViaMeta
    ? `${systemPromptAppend}\n\n${turnPromptText}`
    : turnPromptText;

  if (body.stream === true) {
    const response = createStreamingResponse({
      client: ready.client,
      pooled: Boolean(ready.poolLease),
      sessionId: ready.sessionId,
      body: { ...body, promptText: effectivePromptText, promptBlocks: effectivePromptBlocks },
      signal,
      accountId: ready.accountId,
      accountName: ready.accountName,
      bucket: ready.bucket,
      release: ready.release,
      releaseTopology: releaseTopologyOnce,
      inputTokens,
      startTime,
      thinkingLevel: ready.thinkingLevel,
      hasTools,
      sessionCache: ready.sessionCache ? { ...ready.sessionCache, baseMessages: body.messages } : null,
    });
    if (ignoredParams.length) response.headers.set("x-zenith-acp-ignored-params", ignoredParams.join(", "));
    return response;
  }

  const collector = createTurnCollector(ready.sessionId);
  const unsubscribe = typeof ready.client.onUpdate === "function" ? ready.client.onUpdate(collector.onUpdate) : () => {};
  let promptDispatched = false;
  let promptError = null;
  const cancelOnAbort = () => { void notifyCancel(ready.client, ready.sessionId).finally(() => ready.poolLease ? ready.release({ aborted: true, promptDispatched }) : ready.client.close?.()).catch(() => {}); };
  signal?.addEventListener("abort", cancelOnAbort, { once: true });
  try {
    if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
    promptDispatched = true;
    let result = await ready.client.prompt({ sessionId: ready.sessionId, prompt: effectivePromptBlocks });
    if (signal?.aborted || result?.stopReason === "cancelled") return openAiError("ACP turn was cancelled", "request_cancelled", "acp_turn_cancelled", 499);
    let stopReason = result?.stopReason;
    let text = collector.text();
    let parsed = hasTools ? parseZenithToolCalls(text) : { text: stripLeakedToolResults(text), toolCalls: [] };
    if (parseAntigravityQuotaMessage(text)) {
      const quota = parseAntigravityQuotaMessage(text);
      markAntigravityAcpAccountLimited(ready.accountId, quota.resetAt, ready.bucket);
      maybeAutoSwitchOnLimit({ accountId: ready.accountId, bucket: ready.bucket, resetAt: quota.resetAt });
      return quotaError(ready.accountId, ready.bucket, quota.resetAt);
    }
    if (needsToolCorrection({ hasTools, stopReason, malformed: parsed.malformed, sawNativeToolCall: collector.sawNativeToolCall(), toolCallCount: parsed.toolCalls.length, text }) && !signal?.aborted) {
      collector.resetText();
      collector.resetNativeToolCall();
      result = await ready.client.prompt({ sessionId: ready.sessionId, prompt: [{ type: "text", text: correctivePrompt }] });
      if (signal?.aborted || result?.stopReason === "cancelled") return openAiError("ACP turn was cancelled", "request_cancelled", "acp_turn_cancelled", 499);
      stopReason = result?.stopReason;
      text = collector.text();
      parsed = parseZenithToolCalls(text);
      const truncated = ["max_tokens", "max_turn_requests"].includes(stopReason);
      if (!truncated && parsed.malformed && parsed.toolCalls.length === 0) {
        console.warn(`[acp] malformed tool call after corrective prompt (non-stream, model=${body.model}, len=${text.length})`);
        return openAiError("ACP returned a malformed tool call after the corrective prompt", "upstream_error", "acp_malformed_tool_call", 502);
      }
      if (collector.sawNativeToolCall() && !text && parsed.toolCalls.length === 0) return openAiError("ACP returned an empty native-tool turn after the corrective prompt", "upstream_error", "acp_empty_tool_turn", 502);
    }
    const finishReason = mapStopReason(stopReason);
    if (!finishReason) {
      return openAiError("ACP worker returned an invalid turn result", "upstream_error", "acp_protocol_error", 502);
    }
    text = collector.text();
    parsed = hasTools ? parseZenithToolCalls(text) : { text: stripLeakedToolResults(text), toolCalls: [] };
    const quota = parseAntigravityQuotaMessage(text);
    if (quota) {
      // The prompt was already dispatched: report the limit, never replay on another account.
      markAntigravityAcpAccountLimited(ready.accountId, quota.resetAt, ready.bucket);
      maybeAutoSwitchOnLimit({ accountId: ready.accountId, bucket: ready.bucket, resetAt: quota.resetAt });
      return quotaError(ready.accountId, ready.bucket, quota.resetAt);
    }
    if (hasTools) text = parsed.text;
    let message = { role: "assistant", content: text };
    let finalFinishReason = finishReason;
    if (hasTools) {
      if (parsed.toolCalls.length > 0) {
        message = { role: "assistant", content: parsed.text || null, tool_calls: parsed.toolCalls };
        finalFinishReason = "tool_calls";
      }
    }
    const acpUsage = mergeAcpUsage(collector.usage(), mapAcpUsage(result?.usage));
    if (ready.sessionCache) {
      rememberPooledAcpSession(ready.poolLease.entry, {
        ...ready.sessionCache,
        matchedPrefixLen: null,
        baseMessages: body.messages,
        messageHashes: body.messages.map(hashPooledAcpValue),
        assistantText: typeof message.content === "string" ? message.content : "",
        assistantToolCalls: message.tool_calls || [],
        assistantHash: hashPooledAcpValue(message),
      });
    }
    const usageNumbers = {
      inputTokens: acpUsage?.inputTokens || inputTokens,
      outputTokens: acpUsage?.outputTokens || estimateTokens(`${text}\n${collector.reasoning()}\n${JSON.stringify(parsed.toolCalls || [])}`),
      cacheReadTokens: acpUsage?.cacheReadTokens || 0,
      cacheWriteTokens: acpUsage?.cacheWriteTokens || 0,
      reasoningTokens: acpUsage?.reasoningTokens || estimateTokens(collector.reasoning()),
      estimated: !acpUsage,
    };
    recordUsage({
      provider: "antigravity",
      model: body.model,
      ...usageNumbers,
      durationMs: Date.now() - startTime,
    });
    return new Response(JSON.stringify({
      id: `chatcmpl-acp-${randomUUID()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [{ index: 0, message: { ...message, ...(collector.reasoning() ? { reasoning_content: collector.reasoning() } : {}) }, finish_reason: finalFinishReason }],
      usage: formatOpenAiUsage(usageNumbers),
    }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-zenith-thinking-level": ready.thinkingLevel,
        "x-zenith-acp-account": ready.accountName,
        ...(ignoredParams.length ? { "x-zenith-acp-ignored-params": ignoredParams.join(", ") } : {}),
      },
    });
  } catch (error) {
    promptError = error;
    if (ready.sessionCache) invalidatePooledAcpSession(ready.poolLease.entry, ready.sessionCache.key);
    if (signal?.aborted) return openAiError("Request cancelled", "client_closed", "client_closed_request", 499);
    return openAiError("ACP worker request failed; no automatic replay was attempted", "upstream_error", "acp_outcome_unknown", 502);
  } finally {
    signal?.removeEventListener("abort", cancelOnAbort);
    unsubscribe?.();
    if (!ready.poolLease) { try { await ready.client.close?.(); } catch {} }
    await ready.release({ error: promptError, promptDispatched, aborted: signal?.aborted });
    releaseTopologyOnce();
  }
}

const executor = { execute: executeAntigravityAcp };
registerExecutor("antigravity", executor);
registerExecutor("antigravity-acp", executor);
export default executor;

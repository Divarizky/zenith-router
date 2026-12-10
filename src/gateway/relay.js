/**
 * One client request relayed to an upstream in the client's own format.
 *
 * The three client endpoints (/v1/chat/completions, /v1/messages,
 * /v1/responses) share one skeleton: read the body, validate it, route it,
 * stream it back through the transform + usage tap + guard, or record usage for
 * a non-streaming answer. Only the wire shapes differ. That skeleton lives
 * here so the endpoints declare their format instead of repeating it.
 *
 * What an endpoint supplies:
 * - sourceFormat / defaultFormat / baseUrlFor, and whether it needs the OpenAI
 *   usage chunk in the upstream stream.
 * - envelope: the client's own error shape (OpenAI or Claude).
 * - validate + missingFieldMessage: the endpoint's required fields.
 * - transformOptions + estimateInputTokens: how the pivot and the usage tap see
 *   this request.
 * - finalize: turn a non-streaming upstream response into the client payload
 *   plus the usage to record.
 * - beforeRoute (optional): intercept the request before routing, e.g. the
 *   Claude Code warmup probe.
 */

import { routeRequest } from "./route.js";
import { clientSession } from "./session.js";
import { createTransformStream } from "../translator/index.js";
import { recordUsage, createUsageTapStream } from "../services/usage.js";
import { guardStream, streamErrorFrame } from "../services/streamGuard.js";
import { recordStreamRateLimitCooldown } from "../services/fallback.js";
import { extractRetryHint } from "../services/fallback/retryHints.js";
import { readErrorText } from "../utils/errorBody.js";
import { getSetting } from "../services/settings.js";
import { dlpModeFrom, scanForSecrets, redactSecrets } from "../services/dlp.js";
import { captureLine } from "../services/logger.js";
import { hasValidAdminToken, isAdminProtected } from "../services/adminAuth.js";
import { isLoopbackAddress } from "../security.js";

// Header HTTP hanya boleh berisi ByteString (Latin1). Nama akun non-Latin1
// di-percent-encode agar header tidak melempar error dan respons tetap terkirim.
let relayRequestSeq = 0;

function nextRequestId() {
  relayRequestSeq += 1;
  return `zenith-${relayRequestSeq}`;
}

function withRequestId(response, requestId) {
  if (!response || !requestId) return response;
  const headers = new Headers(response.headers);
  headers.set("X-Zenith-Request-Id", requestId);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function encodeAccountHeader(name) {
  const text = String(name);
  // ASCII printable tetap apa adanya (email tidak berubah); hanya karakter
  // di luar rentang itu, termasuk '%', yang di-percent-encode.
  return text.replace(/[^\x20-\x7e]|%/gu, (ch) => encodeURIComponent(ch));
}

const sseEncoder = new TextEncoder();

function reasoningSseFrame(requestId, model, line) {
  const chunk = {
    id: requestId,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta: { reasoning_content: `${line}\n` },
        finish_reason: null,
      },
    ],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

function recordFailedOpencodeUsage(routed, { body, spec, c }) {
  if (routed.provider?.id === "opencode" || (typeof body?.model === "string" && body.model.startsWith("opencode/"))) {
    const estTokens = spec.estimateInputTokens ? spec.estimateInputTokens(body) : 0;
    queueMicrotask(() => {
      recordUsage({
        connectionId: routed.connection?.id || null,
        apiKeyId: c.get("apiKeyId") || null,
        provider: "opencode",
        comboName: routed.comboName || null,
        fallbackFrom: routed.fallbackFrom || null,
        model: routed.targetModel || body?.model || "unknown",
        inputTokens: estTokens,
        outputTokens: 0,
        durationMs: Date.now() - (routed.startTime || Date.now()),
      });
    });
  }
}

function buildGuardedStreamResponse(routed, { c, spec, body, session, apiKeyId, requestId }) {
  const { provider, targetModel, targetFormat, upstreamRes, connection, startTime, comboName, fallbackFrom, toolNames } = routed;
  let responseStream = upstreamRes.body;
  // Same format means the body passed through untouched, so the stream is
  // already the client's protocol and only needs the usage tap.
  if (targetFormat !== spec.sourceFormat) {
    responseStream = responseStream.pipeThrough(
      createTransformStream(targetFormat, spec.sourceFormat, targetModel, { ...spec.transformOptions(body), toolNames })
    );
  }

  responseStream = responseStream.pipeThrough(
    createUsageTapStream({
      connectionId: connection?.id,
      apiKeyId,
      provider: provider?.id,
      comboName,
      fallbackFrom,
      model: targetModel,
      startTime,
      estimatedInputTokens: spec.estimateInputTokens(body),
      promptCacheKey:
        upstreamRes?.headers?.get?.("x-zenith-prompt-cache-key") ||
        upstreamRes?._promptCacheKey ||
        body?.prompt_cache_key ||
        (session.source === "header" ? session.key : null) ||
        null,
    })
  );

  const streamHeaders = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Zenith-Request-Id": requestId,
  };
  if (connection?.name) {
    streamHeaders["X-Zenith-Account"] = encodeAccountHeader(connection.name);
  }
  return guardStream(
    new Response(responseStream, { status: 200, headers: streamHeaders }),
    {
      signal: c.req.raw.signal,
      label: `${provider?.id || "upstream"} ${targetModel}`,
      format: spec.streamFormat,
      onError: ({ event }) => recordStreamRateLimitCooldown(connection, provider, targetModel, event),
    }
  );
}

/** Error envelope for the OpenAI-shaped clients. */
export const openAIEnvelope = {
  invalidJson: () => ({
    error: {
      message: "Invalid JSON in request body",
      type: "invalid_request_error",
      code: "bad_request",
    },
  }),
  missingField: (message) => ({
    error: { message, type: "invalid_request_error", code: "bad_request" },
  }),
  notFound: (model) => ({
    error: {
      message: `Model '${model}' not found in registry`,
      type: "invalid_request_error",
      code: "model_not_found",
    },
  }),
  internal: (err) => ({
    error: {
      message: `Internal gateway error: ${err.message}`,
      type: "gateway_error",
      code: "internal_error",
    },
  }),
  securityBlocked: (types = []) => ({
    error: {
      message: `Request blocked by security policy: detected secret(s) (${types.join(", ")})`,
      type: "security_policy_error",
      code: "security_policy_error",
    },
  }),
};

/** Error envelope for the Anthropic-shaped client. */
export const claudeEnvelope = {
  invalidJson: () => ({
    type: "error",
    error: { type: "invalid_request_error", message: "Invalid JSON in request body" },
  }),
  missingField: (message) => ({
    type: "error",
    error: { type: "invalid_request_error", message },
  }),
  notFound: (model) => ({
    type: "error",
    error: { type: "not_found_error", message: `Model '${model}' not found in registry` },
  }),
  internal: (err) => ({
    type: "error",
    error: { type: "api_error", message: `Internal gateway error: ${err.message}` },
  }),
  securityBlocked: (types = []) => ({
    type: "error",
    error: {
      type: "security_policy_error",
      message: `Request blocked by security policy: detected secret(s) (${types.join(", ")})`,
    },
  }),
};

/**
 * Header `x-zenith-no-failover: 1` untuk probing model murni: combo dan fallback
 * dimatikan. Hanya dihormati dari loopback atau request yang membawa token admin sah.
 */
export function wantsNoFailover(c) {
  if (c.req.header("x-zenith-no-failover") !== "1") return false;
  const remote = c.env?.incoming?.socket?.remoteAddress;
  if (remote && isLoopbackAddress(remote)) return true;
  // hasValidAdminToken bernilai true saat proteksi admin nonaktif, jadi tidak boleh
  // dipakai sebagai syarat otorisasi di sini. Harus ada token admin yang benar-benar dikirim.
  return isAdminProtected() && hasValidAdminToken(c);
}

export async function relayClientRequest(c, spec) {
  const requestId = nextRequestId();
  c.header("X-Zenith-Request-Id", requestId);
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json(spec.envelope.invalidJson(), 400);
  }

  if (!spec.validate(body)) {
    return c.json(spec.envelope.missingField(spec.missingFieldMessage), 400);
  }

  const dlpMode = dlpModeFrom(getSetting("dlp_mode", "off"));
  if (dlpMode !== "off") {
    try {
      if (dlpMode === "block") {
        const scan = scanForSecrets(body);
        if (scan.found) {
          return c.json(spec.envelope.securityBlocked(scan.types), 422);
        }
      } else if (dlpMode === "redact") {
        const redacted = redactSecrets(body);
        if (redacted.value === null) {
          return c.json(spec.envelope.securityBlocked(redacted.types), 422);
        }
        if (redacted.count > 0) {
          captureLine(`[zenith] DLP redacted ${redacted.count} secret(s): ${redacted.types.join(", ")}`);
          body = redacted.value;
        }
      }
    } catch (err) {
      return c.json(spec.envelope.internal(err), 500);
    }
  }

  try {
    const intercepted = spec.beforeRoute ? await spec.beforeRoute(body, c) : null;
    if (intercepted) return intercepted;

    const session = clientSession({ header: (n) => c.req.header(n), body, apiKeyId: c.get("apiKeyId") });
    const canEmitSseStatus = Boolean(body.stream && spec.streamFormat === "openai");
    let streamOpened = false;
    let streamClosed = false;
    let streamController = null;
    let resolveLazyResponse = null;
    const lazyResponsePromise = canEmitSseStatus
      ? new Promise((resolve) => {
          resolveLazyResponse = resolve;
        })
      : null;

    const safeEnqueue = (text) => {
      if (streamClosed || !streamController) return;
      try {
        streamController.enqueue(sseEncoder.encode(text));
      } catch {}
    };

    const closeLazyStream = () => {
      if (streamClosed || !streamController) return;
      streamClosed = true;
      try {
        streamController.close();
      } catch {}
    };

    const onStatus = canEmitSseStatus
      ? (line) => {
          if (!line || streamClosed) return;
          if (!streamOpened) {
            streamOpened = true;
            const sseBody = new ReadableStream({
              start(controller) {
                streamController = controller;
              },
              cancel() {
                streamClosed = true;
              },
            });
            resolveLazyResponse(
              new Response(sseBody, {
                status: 200,
                headers: {
                  "Content-Type": "text/event-stream; charset=utf-8",
                  "Cache-Control": "no-cache",
                  "Connection": "keep-alive",
                  "X-Zenith-Request-Id": requestId,
                },
              })
            );
          }
          safeEnqueue(reasoningSseFrame(requestId, body.model, line));
        }
      : undefined;

    const routePromise = routeRequest({
      model: body.model,
      body,
      noFailover: wantsNoFailover(c),
      signal: c.req.raw.signal,
      sourceFormat: spec.sourceFormat,
      defaultFormat: spec.defaultFormat,
      tokenSaverHeader: c.req.header("x-zenith-token-saver"),
      extraHeaders: spec.extraHeaders ? spec.extraHeaders(c) : null,
      withUsageChunk: Boolean(spec.withUsageChunk),
      streamOptions: spec.withUsageChunk ? body.stream_options : undefined,
      baseUrlFor: spec.baseUrlFor,
      sessionKey: session.key,
      sessionSource: session.source,
      sessionApiKeyId: c.get("apiKeyId") ?? null,
      sessionPromptCacheKey: session.promptCacheKey === true,
      requestId,
      onStatus,
    });

    let routed;
    if (canEmitSseStatus) {
      const first = await Promise.race([
        lazyResponsePromise.then((response) => ({ type: "lazy_sse", response })),
        routePromise.then((result) => ({ type: "routed", routed: result })),
      ]);

      if (first.type === "lazy_sse") {
        routePromise.then(
          async (settled) => {
            if (streamClosed) return;
            if (settled.notFound) {
              safeEnqueue(`data: ${JSON.stringify(spec.envelope.notFound(body.model))}\n\n`);
              closeLazyStream();
              return;
            }
            if (!settled.ok) {
              recordFailedOpencodeUsage(settled, { body, spec, c });
              let detail = "";
              let raw = "";
              try {
                raw = await readErrorText(settled.response);
                if (raw) {
                  try {
                    const parsed = JSON.parse(raw);
                    detail = parsed?.error?.message || parsed?.message || raw.slice(0, 300);
                  } catch {
                    detail = raw.slice(0, 300);
                  }
                }
              } catch {}
              const msg = detail
                ? `All OpenCode proxy nodes and fallbacks were exhausted. ${detail}`
                : "All OpenCode proxy nodes and fallbacks were exhausted.";
              // The HTTP status was latched to 200 when the status stream opened,
              // so the retry evidence has to travel inside the error event. Hermes
              // reads error.retry_after and error.status_code from exactly here.
              const upstreamStatus = Number(settled.response?.status) || 503;
              const hint = extractRetryHint(settled.response, raw);
              const retryAfterSec = hint
                ? Math.max(1, Math.ceil(hint.ms / 1000))
                : upstreamStatus === 429
                  ? 60
                  : null;
              const error = {
                message: msg,
                type: upstreamStatus === 429 ? "rate_limit_error" : "upstream_error",
                code: "upstream_exhausted",
                status_code: upstreamStatus,
              };
              if (retryAfterSec) error.retry_after = retryAfterSec;
              safeEnqueue(`data: ${JSON.stringify({ error })}\n\n`);
              closeLazyStream();
              return;
            }

            const via = settled.proxyEntry?.name || settled.proxyEntry?.url || `${settled.provider?.id || "upstream"}/${settled.targetModel}`;
            safeEnqueue(reasoningSseFrame(requestId, body.model, `[zenith] connected via ${via}, streaming response...`));
            const guarded = buildGuardedStreamResponse(settled, {
              c,
              spec,
              body,
              session,
              apiKeyId: c.get("apiKeyId") || null,
              requestId,
            });
            const reader = guarded.body.getReader();
            try {
              while (!streamClosed) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  try {
                    streamController.enqueue(value);
                  } catch {
                    break;
                  }
                }
              }
            } catch (err) {
              if (!c.req.raw.signal?.aborted) {
                safeEnqueue(streamErrorFrame(spec.streamFormat, err));
              }
            } finally {
              await reader.cancel().catch(() => {});
              closeLazyStream();
            }
          },
          (err) => {
            if (!streamClosed) {
              safeEnqueue(streamErrorFrame(spec.streamFormat, err));
              closeLazyStream();
            }
          }
        );
        return first.response;
      }

      routed = first.routed;
    } else {
      routed = await routePromise;
    }

    if (routed.notFound) {
      return c.json(spec.envelope.notFound(body.model), 404);
    }

    if (!routed.ok) {
      recordFailedOpencodeUsage(routed, { body, spec, c });
      return withRequestId(routed.response, requestId);
    }

    const { provider, targetModel, targetFormat, upstreamRes, connection, startTime, comboName, fallbackFrom, toolNames } = routed;
    const apiKeyId = c.get("apiKeyId") || null;

    if (body.stream) {
      return buildGuardedStreamResponse(routed, { c, spec, body, session, apiKeyId, requestId });
    }

    const { data, usage } = await spec.finalize({ upstreamRes, targetFormat, targetModel, body, toolNames });

    const durationMs = Date.now() - startTime;
    queueMicrotask(() => {
      recordUsage({
        connectionId: connection?.id,
        apiKeyId,
        provider: provider?.id,
        comboName,
        fallbackFrom,
        model: targetModel,
        ...usage,
        durationMs,
      });
    });

    if (connection?.name) {
      c.header("X-Zenith-Account", encodeAccountHeader(connection.name));
    }
    return c.json(data, 200);
  } catch (err) {
    return c.json(spec.envelope.internal(err), 500);
  }
}

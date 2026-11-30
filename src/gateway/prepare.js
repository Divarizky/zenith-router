import { getExecutor } from "../executors/base.js";
import { opencodePathForModel } from "../executors/opencode.js";
import { translateRequest, FORMATS } from "../translator/index.js";
import { repairClaudeToolPairing } from "../translator/toolPairing.js";
import { applyTokenSaver, tokenSaverOptions } from "../services/tokenSaver.js";
import { captureLine } from "../services/logger.js";
import { getTokenSaverSettings } from "../services/settings.js";

const ANTHROPIC_VERSION = "2023-06-01";

/**
 * All upstream shaping lived inline in each gateway and the three copies drifted.
 * Everything the three endpoints actually agree on lives here; they only supply
 * their source format, which url to call, and their own header divergences.
 * Response-side behavior (error envelopes, response translation, warmup
 * interception) deliberately stays in the gateways.
 */
export function prepareUpstreamRequest({
  provider,
  targetModel,
  body,
  sourceFormat,
  defaultFormat = sourceFormat,
  baseUrlFor,
  tokenSaverHeader,
  withUsageChunk = false,
  streamOptions,
  extraHeaders,
}) {
  const startTime = Date.now();

  let targetFormat = provider.format || provider.transport?.format || defaultFormat;
  if (provider.id === "opencode") {
    const path = opencodePathForModel(targetModel);
    if (path.endsWith("/responses")) targetFormat = FORMATS.OPENAI_RESPONSES;
    else if (path.endsWith("/messages")) targetFormat = FORMATS.CLAUDE;
  }

  const upstreamStream = Boolean(body.stream) || Boolean(provider.transport?.forceStream);
  const translatedPayload = translateRequest(
    sourceFormat,
    targetFormat,
    { ...body, stream: upstreamStream },
    targetModel,
    {
      adaptiveThinking: provider.id === "claude" && sourceFormat !== FORMATS.CLAUDE,
      codex: provider.id === "codex",
    }
  );

  // Anthropic rejects a history whose tool_use/tool_result pairs do not line up
  // (HTTP 400). Clients and the pivot translation can both produce such gaps.
  // translatedPayload is always a fresh object, so reassigning messages is safe.
  if (targetFormat === FORMATS.CLAUDE && Array.isArray(translatedPayload?.messages)) {
    const repaired = repairClaudeToolPairing(translatedPayload.messages);
    if (repaired.messages !== translatedPayload.messages) {
      translatedPayload.messages = repaired.messages;
      captureLine(
        `[zenith] repaired Claude tool pairing: dropped=${repaired.droppedResults} added=${repaired.addedResults} merged=${repaired.mergedMessages} droppedMessages=${repaired.droppedMessages} removedEntries=${repaired.removedEntries}`
      );
    }
  }

  const tokenSaverResult = applyTokenSaver(
    translatedPayload,
    targetFormat,
    { ...tokenSaverOptions(getTokenSaverSettings(), tokenSaverHeader), stats: true }
  );
  const upstreamPayload = tokenSaverResult.body;
  const tokenSaverStats = tokenSaverResult.stats || { savedChars: 0, savedTokens: 0, rtkApplied: false, cavemanApplied: false };
  if (tokenSaverStats.savedChars > 0) {
    captureLine(`[TOKEN-SAVER] saved_chars=${tokenSaverStats.savedChars} estimated_tokens=${tokenSaverStats.savedTokens}`);
  }

  // metadata.user_id carries the client's account/session identity. Only Claude
  // upstream needs it, and it must stay consistent with the session id header.
  // Other metadata fields belong to the client and stay untouched.
  if (upstreamPayload && typeof upstreamPayload === "object" && upstreamPayload.metadata) {
    if (provider.id !== "claude") delete upstreamPayload.metadata.user_id;
  }

  if (withUsageChunk && upstreamStream && targetFormat === FORMATS.OPENAI) {
    upstreamPayload.stream_options = { include_usage: true, ...(streamOptions || {}) };
  }

  const baseHeaders = {
    "Content-Type": "application/json",
    ...(provider.transport?.headers || {}),
  };

  if (targetFormat === FORMATS.CLAUDE && !baseHeaders["Anthropic-Version"]) {
    baseHeaders["Anthropic-Version"] = ANTHROPIC_VERSION;
  }

  if (extraHeaders) Object.assign(baseHeaders, extraHeaders);

  const upstreamUrl = baseUrlFor(provider, targetFormat);

  return {
    targetFormat,
    upstreamStream,
    upstreamPayload,
    tokenSaverStats,
    // Set only when the translator built the adaptive body (non-Claude source).
    // A native Claude passthrough keeps its own headers.
    adaptiveThinking: provider.id === "claude" && sourceFormat !== FORMATS.CLAUDE && upstreamPayload?.thinking?.type === "adaptive",
    // Tool-name map of this request only (see translator/gemini.js).
    toolNames: translatedPayload?.__toolNames,
    baseHeaders,
    executor: getExecutor(provider),
    startTime,
    resolveUrl: (conn) => {
      let url = upstreamUrl;
      if (url.includes("{accountId}") && conn?.credentials) {
        const acc =
          conn.credentials.account_id ||
          conn.credentials.accountId ||
          (typeof conn.credentials.api_key === "string" && conn.credentials.api_key.includes(":")
            ? conn.credentials.api_key.split(":")[0]
            : "");
        url = url.replace("{accountId}", acc);
      }
      return url;
    },
  };
}

import { randomUUID } from "node:crypto";

export const ZENITH_TOOL_CALL_OPEN = "<zenith_tool_call>";
export const ZENITH_TOOL_CALL_CLOSE = "</zenith_tool_call>";

export function mapStopReason(reason) {
  if (!["end_turn", "max_tokens", "max_turn_requests", "refusal"].includes(reason)) return null;
  return ["max_tokens", "max_turn_requests"].includes(reason) ? "length" : "stop";
}

export function chunkFrame(value) { return `data: ${JSON.stringify(value)}\n\n`; }

export function quotaErrorPayload(bucket, resetAt, now = Date.now()) {
  const reset = Number.isFinite(resetAt) ? resetAt : null;
  return { bucket, reset_at: reset ? new Date(reset).toISOString() : null, retry_after: reset ? Math.max(1, Math.ceil((reset - now) / 1000)) : 300 };
}

function usageNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Map ACP usage fields and usage_update notifications into Zenith's usage shape. */
export function mapAcpUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const fields = ["inputTokens", "outputTokens", "thoughtTokens", "cachedReadTokens", "cachedWriteTokens"];
  if (!fields.some((key) => typeof usage[key] === "number")) return null;
  const rawInput = usageNumber(usage.inputTokens);
  const cacheReadTokens = usageNumber(usage.cachedReadTokens);
  const cacheWriteTokens = usageNumber(usage.cachedWriteTokens);
  return {
    inputTokens: rawInput + cacheReadTokens + cacheWriteTokens,
    outputTokens: usageNumber(usage.outputTokens),
    reasoningTokens: usageNumber(usage.thoughtTokens),
    cacheReadTokens,
    cacheWriteTokens,
  };
}

function mergeUsage(current, next) {
  if (!next) return current;
  return {
    inputTokens: Math.max(current?.inputTokens || 0, next.inputTokens || 0),
    outputTokens: Math.max(current?.outputTokens || 0, next.outputTokens || 0),
    reasoningTokens: Math.max(current?.reasoningTokens || 0, next.reasoningTokens || 0),
    cacheReadTokens: Math.max(current?.cacheReadTokens || 0, next.cacheReadTokens || 0),
    cacheWriteTokens: Math.max(current?.cacheWriteTokens || 0, next.cacheWriteTokens || 0),
  };
}

export function createTurnCollector(sessionId) {
  const chunks = [];
  const thoughts = [];
  let nativeToolCall = false;
  let usage = null;
  return { onUpdate(params) {
    const update = params?.update;
    if (params?.sessionId !== sessionId) return;
    if (update?.sessionUpdate === "tool_call" || update?.sessionUpdate === "tool_call_update") nativeToolCall = true;
    if (update?.sessionUpdate === "usage_update") usage = mergeUsage(usage, mapAcpUsage(update.usage));
    if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && typeof update.content.text === "string") chunks.push(update.content.text);
    if (update?.sessionUpdate === "agent_thought_chunk" && update.content?.type === "text" && typeof update.content.text === "string") thoughts.push(update.content.text);
  }, addUsage(value) { usage = mergeUsage(usage, mapAcpUsage(value)); }, resetText() { chunks.length = 0; }, resetNativeToolCall() { nativeToolCall = false; }, text() { return chunks.join(""); }, reasoning() { return thoughts.join(""); }, usage() { return usage; }, sawNativeToolCall() { return nativeToolCall; } };
}

/**
 * Extracts the first balanced JSON object from a tool-call body. Agy can append
 * non-JSON bytes after the object, so parsing the whole XML body is too strict.
 */
export function extractBalancedJsonObject(value) {
  if (typeof value !== "string") return null;
  const start = value.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < value.length; i++) {
    const char = value[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) return value.slice(start, i + 1);
      if (depth < 0) return null;
    }
  }
  return null;
}

/** Escapes literal JSON control characters that Agy sometimes places in strings. */
export function sanitizeJsonControlCharacters(value) {
  if (typeof value !== "string") return value;
  let out = "";
  let inString = false;
  let escaped = false;
  for (const char of value) {
    if (inString) {
      if (escaped) {
        out += char;
        escaped = false;
      } else if (char === "\\") {
        out += char;
        escaped = true;
      } else if (char === '"') {
        out += char;
        inString = false;
      } else if (char === "\n" || char === "\r") {
        out += "\\n";
      } else if (char.charCodeAt(0) < 0x20) {
        out += JSON.stringify(char).slice(1, -1);
      } else {
        out += char;
      }
    } else {
      out += char;
      if (char === '"') inString = true;
    }
  }
  return out;
}

/** Parses one JSON body inside `<zenith_tool_call>...</zenith_tool_call>` into an OpenAI tool_call object, or null if invalid. */
export function parseToolCallPayload(rawJson) {
  const objectJson = extractBalancedJsonObject(rawJson);
  if (!objectJson) return null;
  let parsed;
  try {
    parsed = JSON.parse(sanitizeJsonControlCharacters(objectJson));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
  if (!name) return null;
  const rawArgs = parsed.arguments;
  const argumentsStr = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs ?? {});
  return {
    id: `call_${randomUUID()}`,
    type: "function",
    function: {
      name,
      arguments: argumentsStr,
    },
  };
}

/** Extracts tool-call blocks and reports malformed blocks without returning them as text. */
export function parseZenithToolCalls(rawText) {
  if (typeof rawText !== "string" || !rawText) return { text: "", toolCalls: [], malformed: false };
  const toolCalls = [];
  let malformed = false;
  let out = "";
  let cursor = 0;
  while (cursor < rawText.length) {
    const openIdx = rawText.indexOf(ZENITH_TOOL_CALL_OPEN, cursor);
    if (openIdx === -1) {
      out += rawText.slice(cursor);
      break;
    }
    out += rawText.slice(cursor, openIdx);
    const closeIdx = rawText.indexOf(ZENITH_TOOL_CALL_CLOSE, openIdx + ZENITH_TOOL_CALL_OPEN.length);
    if (closeIdx === -1) {
      malformed = true;
      break;
    }
    const inner = rawText.slice(openIdx + ZENITH_TOOL_CALL_OPEN.length, closeIdx);
    const toolCall = parseToolCallPayload(inner);
    if (toolCall) toolCalls.push(toolCall);
    else malformed = true;
    cursor = closeIdx + ZENITH_TOOL_CALL_CLOSE.length;
  }
  return {
    text: toolCalls.length > 0 ? out.trim() : out,
    toolCalls,
    malformed,
  };
}

/**
 * Streaming parser that holds partial `<zenith_tool_call>` prefixes across chunks
 * so raw XML sentinel tags never leak into `delta.content`.
 */
export function createToolCallStreamParser({ onText, onToolCall, onMalformed, onBufferOverflow, maxBufferedBytes = 1_048_576 } = {}) {
  let buf = "";
  let inTag = false;

  const holdPrefixLength = (value) => {
    const maxLen = Math.min(value.length, ZENITH_TOOL_CALL_OPEN.length - 1);
    for (let len = maxLen; len >= 1; len--) {
      if (ZENITH_TOOL_CALL_OPEN.startsWith(value.slice(-len))) return len;
    }
    return 0;
  };

  return {
    push(chunk) {
      if (typeof chunk !== "string" || !chunk) return;
      buf += chunk;
      while (buf.length > 0) {
        if (!inTag) {
          const openIdx = buf.indexOf(ZENITH_TOOL_CALL_OPEN);
          if (openIdx !== -1) {
            if (openIdx > 0) onText?.(buf.slice(0, openIdx));
            buf = buf.slice(openIdx + ZENITH_TOOL_CALL_OPEN.length);
            inTag = true;
            continue;
          }
          const holdLen = holdPrefixLength(buf);
          const safeLen = buf.length - holdLen;
          if (safeLen > 0) {
            onText?.(buf.slice(0, safeLen));
            buf = buf.slice(safeLen);
          }
          break;
        }
        const closeIdx = buf.indexOf(ZENITH_TOOL_CALL_CLOSE);
        if (closeIdx !== -1) {
          const inner = buf.slice(0, closeIdx);
          buf = buf.slice(closeIdx + ZENITH_TOOL_CALL_CLOSE.length);
          inTag = false;
          const toolCall = parseToolCallPayload(inner);
          if (toolCall) onToolCall?.(toolCall);
          else onMalformed?.();
          continue;
        }
        if (maxBufferedBytes && Buffer.byteLength(buf, "utf8") > maxBufferedBytes) {
          buf = "";
          inTag = false;
          onBufferOverflow?.();
        }
        break;
      }
    },
    flush() {
      if (!buf) {
        if (inTag) onMalformed?.();
        inTag = false;
        return;
      }
      if (inTag) onMalformed?.();
      else onText?.(buf);
      buf = "";
      inTag = false;
    },
  };
}

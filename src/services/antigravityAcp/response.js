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

export function createTurnCollector(sessionId) {
  const chunks = [];
  const thoughts = [];
  let nativeToolCall = false;
  return { onUpdate(params) {
    const update = params?.update;
    if (params?.sessionId !== sessionId) return;
    if (update?.sessionUpdate === "tool_call" || update?.sessionUpdate === "tool_call_update") nativeToolCall = true;
    if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && typeof update.content.text === "string") chunks.push(update.content.text);
    if (update?.sessionUpdate === "agent_thought_chunk" && update.content?.type === "text" && typeof update.content.text === "string") thoughts.push(update.content.text);
  }, text() { return chunks.join(""); }, reasoning() { return thoughts.join(""); }, sawNativeToolCall() { return nativeToolCall; } };
}

/** Parses one JSON body inside `<zenith_tool_call>...</zenith_tool_call>` into an OpenAI tool_call object, or null if invalid. */
export function parseToolCallPayload(rawJson) {
  if (typeof rawJson !== "string") return null;
  const trimmed = rawJson.trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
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

/** Extracts all valid `<zenith_tool_call>...</zenith_tool_call>` blocks and returns remaining plain text. */
export function parseZenithToolCalls(rawText) {
  if (typeof rawText !== "string" || !rawText) return { text: "", toolCalls: [] };
  const toolCalls = [];
  let out = "";
  let cursor = 0;
  while (cursor < rawText.length) {
    const openIdx = rawText.indexOf(ZENITH_TOOL_CALL_OPEN, cursor);
    if (openIdx === -1) {
      out += rawText.slice(cursor);
      break;
    }
    const closeIdx = rawText.indexOf(ZENITH_TOOL_CALL_CLOSE, openIdx + ZENITH_TOOL_CALL_OPEN.length);
    if (closeIdx === -1) {
      out += rawText.slice(cursor);
      break;
    }
    out += rawText.slice(cursor, openIdx);
    const inner = rawText.slice(openIdx + ZENITH_TOOL_CALL_OPEN.length, closeIdx);
    const toolCall = parseToolCallPayload(inner);
    if (toolCall) {
      toolCalls.push(toolCall);
    } else {
      out += rawText.slice(openIdx, closeIdx + ZENITH_TOOL_CALL_CLOSE.length);
    }
    cursor = closeIdx + ZENITH_TOOL_CALL_CLOSE.length;
  }
  return {
    text: toolCalls.length > 0 ? out.trim() : out,
    toolCalls,
  };
}

/**
 * Streaming parser that holds partial `<zenith_tool_call>` prefixes across chunks
 * so raw XML sentinel tags never leak into `delta.content`.
 */
export function createToolCallStreamParser({ onText, onToolCall, onBufferOverflow, maxBufferedBytes = 1_048_576 } = {}) {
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
          else onText?.(`${ZENITH_TOOL_CALL_OPEN}${inner}${ZENITH_TOOL_CALL_CLOSE}`);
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
        inTag = false;
        return;
      }
      const remaining = inTag ? `${ZENITH_TOOL_CALL_OPEN}${buf}` : buf;
      buf = "";
      inTag = false;
      onText?.(remaining);
    },
  };
}

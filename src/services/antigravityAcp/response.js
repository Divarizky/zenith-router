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

/** Escapes literal JSON control characters and invalid single backslashes inside strings. */
export function sanitizeJsonControlCharacters(value) {
  if (typeof value !== "string") return value;
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (inString) {
      if (escaped) {
        out += char;
        escaped = false;
      } else if (char === "\\") {
        const next = value[i + 1];
        if (next && (`"\\/bfnrt`.includes(next) || (next === "u" && /^[0-9a-fA-F]{4}$/.test(value.slice(i + 2, i + 6))))) {
          out += char;
          escaped = true;
        } else {
          out += "\\\\";
        }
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

/** Removes trailing commas before } or ] outside JSON string literals. */
function stripTrailingCommas(value) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === ",") {
      let j = i + 1;
      while (j < value.length && /\s/.test(value[j])) j++;
      if (value[j] === "}" || value[j] === "]") continue;
    }
    out += char;
  }
  return out;
}

/** Parses one JSON body inside `<zenith_tool_call>...</zenith_tool_call>` into an OpenAI tool_call object, or null if invalid. */
export function parseToolCallPayload(rawJson) {
  const objectJson = extractBalancedJsonObject(rawJson);
  if (!objectJson) return null;
  const sanitized = sanitizeJsonControlCharacters(objectJson);
  let parsed;
  try {
    parsed = JSON.parse(sanitized);
  } catch {
    try {
      parsed = JSON.parse(stripTrailingCommas(sanitized));
    } catch {
      return null;
    }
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
    const remaining = rawText.slice(cursor);
    const openMatch = remaining.match(/<zenith_tool_call\s*>/i);
    if (!openMatch) {
      out += remaining;
      break;
    }
    const openIdx = cursor + openMatch.index;
    const bodyStart = openIdx + openMatch[0].length;
    out += rawText.slice(cursor, openIdx).replace(ASSISTANT_BEFORE_TAG_RE, "");
    const closeMatch = rawText.slice(bodyStart).match(/<\/zenith_tool_call\s*>/i);
    if (!closeMatch) {
      malformed = true;
      break;
    }
    const closeIdx = bodyStart + closeMatch.index;
    const inner = rawText.slice(bodyStart, closeIdx);
    const toolCall = parseToolCallPayload(inner);
    if (toolCall) toolCalls.push(toolCall);
    else malformed = true;
    cursor = closeIdx + closeMatch[0].length;
  }
  const cleaned = stripLeakedRolePrefixes(stripLeakedToolResults(out));
  return {
    text: toolCalls.length > 0 ? cleaned.trim() : cleaned,
    toolCalls,
    malformed,
  };
}

const ZENITH_TOOL_RESULT_OPEN_RE = /<zenith_tool_result(?:\s+[^>]*)?>/i;
const ZENITH_TOOL_RESULT_CANDIDATE_RE = /<zenith_tool_result/i;
const ZENITH_TOOL_RESULT_CLOSE_RE = /<\/zenith_tool_(?:result|call)\s*>/i;
const TOOL_RESULT_PREFIX_RE = /(?:^|\n)[ \t]*tool_result:[ \t]*\r?\n?[ \t]*$/i;
const TOOL_RESULT_LABEL_TAIL_RE = /tool_result:[ \t]*\r?\n?[ \t]*$/i;

const ASSISTANT_LEADING_RE = /^(?:[ \t]*assistant:[ \t]*(?:\r?\n)*)+/i;
const ASSISTANT_STANDALONE_LINE_RE = /(?:^|\r?\n)[ \t]*assistant:[ \t]*(?=\r?\n|$)/gi;
const ASSISTANT_BEFORE_TAG_RE = /(?:^|\r?\n)[ \t]*assistant:[ \t]*$/i;

/** Remove model-echoed `assistant:` role prefixes from complete or partial response text. */
export function stripLeakedRolePrefixes(value) {
  if (typeof value !== "string" || !value) return value || "";
  return value
    .replace(ASSISTANT_LEADING_RE, "")
    .replace(ASSISTANT_STANDALONE_LINE_RE, "");
}

/** Remove model-echoed tool results from complete or partial response text. */
export function stripLeakedToolResults(value) {
  if (typeof value !== "string" || !value) return value || "";
  const withLabel = /(?:^|\n)[ \t]*tool_result:[ \t]*\r?\n?[ \t]*<zenith_tool_result(?:\s+[^>]*)?>[\s\S]*?(?:<\/zenith_tool_result\s*>|<\/zenith_tool_call\s*>|$)/gi;
  const withoutLabel = /<zenith_tool_result(?:\s+[^>]*)?>[\s\S]*?(?:<\/zenith_tool_result\s*>|<\/zenith_tool_call\s*>|$)/gi;
  return stripLeakedRolePrefixes(value.replace(withLabel, "").replace(withoutLabel, ""));
}

/**
 * Streaming parser for native tool calls and model-echoed tool results. It holds
 * every incomplete sentinel (including opening attributes and closing tags) so
 * chunk boundaries can never leak protocol markup to the caller.
 */
export function createToolCallStreamParser({ onText, onToolCall, onMalformed, onBufferOverflow, maxBufferedBytes = 1_048_576, parseToolCalls = true } = {}) {
  let buf = "";
  let inTag = false;
  let inLeakedResult = false;
  let hasEmittedText = false;
  let atLineStart = true;
  // Text before the first tool tag may be an Agy planning monologue. Keep it
  // reversible until we know whether this turn is a tool turn; otherwise it
  // would already have leaked through the streaming content delta.
  let pendingBeforeTool = "";
  let sawToolCall = false;
  const emitText = (chunk) => {
    if (!chunk) return;
    hasEmittedText = true;
    atLineStart = chunk.endsWith("\n");
    onText?.(chunk);
  };
  const emitOrHoldBeforeTool = (chunk) => {
    if (!chunk) return;
    if (parseToolCalls && !hasEmittedText) pendingBeforeTool += chunk;
    else emitText(chunk);
  };
  const stripBeforeTag = (segment) => (
    atLineStart
      ? segment.replace(ASSISTANT_BEFORE_TAG_RE, "")
      : segment.replace(/\r?\n[ \t]*assistant:[ \t]*$/i, "")
  );
  const assistantHoldStart = (value) => {
    const lastNl = value.lastIndexOf("\n");
    if (lastNl < 0 && !atLineStart) return value.length;
    const lineStart = lastNl >= 0 ? lastNl + 1 : 0;
    const trimmed = value.slice(lineStart).replace(/^[ \t]+/, "");
    if (!trimmed) return lastNl >= 0 ? lastNl : 0;
    if (
      "assistant:".startsWith(trimmed.toLowerCase())
      || /^assistant:[ \t]*$/i.test(trimmed)
      || (/^assistant:[ \t]*<[^>]*$/i.test(trimmed) && holdPartialPrefix(value) > 0)
    ) {
      return lastNl >= 0 ? lastNl : 0;
    }
    return value.length;
  };
  const callOpenRe = /<zenith_tool_call\s*>/i;
  const callCloseRe = /<\/zenith_tool_call\s*>/i;
  const maxCloseLength = Math.max("</zenith_tool_result>".length, "</zenith_tool_call>".length);

  const suffixPrefixLength = (value, prefix) => {
    const maxLen = Math.min(value.length, prefix.length - 1);
    for (let len = maxLen; len >= 1; len--) {
      if (prefix.slice(0, len).toLowerCase() === value.slice(-len).toLowerCase()) return len;
    }
    return 0;
  };
  const holdPartialPrefix = (value) => Math.max(
    suffixPrefixLength(value, ZENITH_TOOL_CALL_OPEN),
    suffixPrefixLength(value, "<zenith_tool_result"),
    suffixPrefixLength(value, "tool_result:"),
  );
  const resultPrefixStart = (value, candidateIdx) => {
    const before = value.slice(0, candidateIdx);
    const match = before.match(TOOL_RESULT_PREFIX_RE);
    return match ? match.index : candidateIdx;
  };
  const overflow = () => {
    if (maxBufferedBytes && Buffer.byteLength(buf, "utf8") > maxBufferedBytes) {
      buf = "";
      inTag = false;
      inLeakedResult = false;
      onBufferOverflow?.();
      return true;
    }
    return false;
  };

  return {
    push(chunk) {
      if (typeof chunk !== "string" || !chunk) return;
      buf += chunk;
      while (buf.length > 0) {
        if (inLeakedResult) {
          const close = buf.match(ZENITH_TOOL_RESULT_CLOSE_RE);
          if (close) {
            buf = buf.slice(close.index + close[0].length);
            inLeakedResult = false;
            continue;
          }
          if (overflow()) break;
          // Retain only a closing-tag-sized tail; everything before it is leaked.
          if (buf.length > maxCloseLength) buf = buf.slice(-maxCloseLength);
          break;
        }
        if (inTag) {
          const close = buf.match(callCloseRe);
          if (close) {
            const inner = buf.slice(0, close.index);
            buf = buf.slice(close.index + close[0].length);
            inTag = false;
            const toolCall = parseToolCallPayload(inner);
            if (toolCall) {
              sawToolCall = true;
              pendingBeforeTool = "";
              // Subsequent text belongs to the next model segment, not the
              // discarded pre-tool planning prefix.
              hasEmittedText = true;
              onToolCall?.(toolCall);
            }
            else onMalformed?.();
            continue;
          }
          if (overflow()) break;
          break;
        }

        if (!hasEmittedText) {
          const stripped = buf.replace(/^(?:[ \t\r\n]*assistant:[ \t]*(?:\r?\n)+)+/i, "");
          if (stripped.length !== buf.length) {
            buf = stripped;
            atLineStart = true;
            continue;
          }
          if (/^[ \t\r\n]*assistant:[ \t]*$/i.test(buf)) {
            if (overflow()) break;
            break;
          }
          if (/^[ \t]*assistant:[ \t]+\S/i.test(buf)) {
            buf = buf.replace(/^[ \t]*assistant:[ \t]*/i, "");
            continue;
          }
        } else {
          const stripped = atLineStart ? buf.replace(/^[ \t]*assistant:[ \t]*\r?\n/i, "") : buf;
          if (stripped.length !== buf.length) {
            buf = stripped;
            atLineStart = true;
            continue;
          }
        }
        const midStripped = buf.replace(/\r?\n[ \t]*assistant:[ \t]*(?=\r?\n)/gi, "");
        if (midStripped.length !== buf.length) {
          buf = midStripped;
          continue;
        }

        const callMatch = parseToolCalls ? buf.match(callOpenRe) : null;
        const resultCandidate = buf.search(ZENITH_TOOL_RESULT_CANDIDATE_RE);
        const resultMatch = buf.match(ZENITH_TOOL_RESULT_OPEN_RE);
        const callIdx = callMatch ? callMatch.index : -1;
        const resultIdx = resultCandidate >= 0 ? resultCandidate : -1;

        // A result candidate that precedes a call must be held until its `>` arrives.
        if (resultIdx >= 0 && (callIdx < 0 || resultIdx < callIdx) && !resultMatch) {
          const holdFrom = resultPrefixStart(buf, resultIdx);
          if (holdFrom > 0) emitText(stripBeforeTag(buf.slice(0, holdFrom)));
          buf = buf.slice(holdFrom);
          if (overflow()) break;
          break;
        }
        if (resultMatch && (callIdx < 0 || resultMatch.index < callIdx)) {
          const prefixStart = resultPrefixStart(buf, resultMatch.index);
          if (prefixStart > 0) emitText(stripBeforeTag(buf.slice(0, prefixStart)));
          buf = buf.slice(resultMatch.index + resultMatch[0].length);
          inLeakedResult = true;
          continue;
        }
        if (callMatch) {
          if (callIdx > 0) emitOrHoldBeforeTool(stripBeforeTag(buf.slice(0, callIdx)));
          buf = buf.slice(callIdx + callMatch[0].length);
          inTag = true;
          continue;
        }

        const prefixHold = holdPartialPrefix(buf);
        const labelMatch = buf.match(TOOL_RESULT_LABEL_TAIL_RE);
        let labelHoldFrom = labelMatch ? labelMatch.index : buf.length - prefixHold;
        const labelCandidate = buf.search(/(?:^|\n)[ \t]*tool_result:[ \t]*\r?\n?[ \t]*<[^>]*$/i);
        if (labelCandidate >= 0) {
          const marker = buf.indexOf("<", labelCandidate);
          if (marker >= 0 && suffixPrefixLength(buf.slice(marker), "<zenith_tool_result") > 0) labelHoldFrom = labelCandidate;
        }
        const holdFrom = Math.max(0, Math.min(labelHoldFrom, buf.length - prefixHold, assistantHoldStart(buf)));
        const safeLen = holdFrom;
        if (safeLen > 0) {
          emitOrHoldBeforeTool(buf.slice(0, safeLen));
          buf = buf.slice(safeLen);
        }
        if (overflow()) break;
        break;
      }
    },
    flush() {
      if (inLeakedResult) {
        buf = "";
        inLeakedResult = false;
      } else if (inTag) {
        onMalformed?.();
        const prefix = pendingBeforeTool;
        pendingBeforeTool = "";
        buf = "";
        if (prefix) emitText(prefix);
      } else if (buf) {
        const candidate = buf.search(ZENITH_TOOL_RESULT_CANDIDATE_RE);
        if (candidate >= 0) {
          const prefixStart = resultPrefixStart(buf, candidate);
          const safePrefix = stripBeforeTag(buf.slice(0, prefixStart));
          const finalPrefix = hasEmittedText ? safePrefix : stripLeakedRolePrefixes(safePrefix);
          if (finalPrefix) emitText(pendingBeforeTool + finalPrefix);
          pendingBeforeTool = "";
        } else {
          const safe = stripLeakedToolResults(buf);
          const finalSafe = hasEmittedText
            ? safe.replace(atLineStart ? ASSISTANT_BEFORE_TAG_RE : /\r?\n[ \t]*assistant:[ \t]*$/i, "")
            : stripLeakedRolePrefixes(safe);
          if (finalSafe) {
            if (sawToolCall) {
              // A tool turn has no user-facing prose; the pending prefix is
              // internal planning text and must not become content.
              pendingBeforeTool = "";
            } else {
              emitText(pendingBeforeTool + finalSafe);
              pendingBeforeTool = "";
            }
          }
        }
        buf = "";
      } else if (pendingBeforeTool && !sawToolCall) {
        emitText(pendingBeforeTool);
        pendingBeforeTool = "";
      }
      inTag = false;
    },
  };
}

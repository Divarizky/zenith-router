import { randomUUID } from "node:crypto";
import { parseSSEEvents } from "../../utils/sse.js";
import { responsesText } from "./shared.js";

/**
 * Aggregate Responses API SSE stream into single OpenAI Chat Completion response (non-streaming)
 */
// Aggregate a Responses SSE stream into one response object. Providers on the
// Responses protocol always stream (Codex forces it), so a non-streaming
// client must get the events folded back into a single JSON body.
function emptyResponsesAggregation(model) {
  return {
    id: "",
    model,
    status: "completed",
    texts: new Map(),
    calls: [],
    callByItemId: new Map(),
    reasoning: new Map(),
    usage: null,
  };
}

export function aggregateResponsesStream(sseText, model = "codex") {
  const agg = emptyResponsesAggregation(model);

  for (const parsed of parseSSEEvents(sseText)) {
    const type = parsed.type;

    if ((type === "response.created" || type === "response.in_progress") && parsed.response?.id) {
      if (!agg.id) agg.id = parsed.response.id;
    } else if (type === "response.output_text.delta" && typeof parsed.delta === "string") {
      const idx = parsed.output_index ?? 0;
      agg.texts.set(idx, (agg.texts.get(idx) || "") + parsed.delta);
    } else if (type === "response.refusal.delta" && typeof parsed.delta === "string") {
      // Refusal text is client-visible content; dropping it would silently
      // lose the model's refusal.
      const idx = parsed.output_index ?? 0;
      agg.texts.set(idx, (agg.texts.get(idx) || "") + parsed.delta);
    } else if (type === "response.reasoning_summary_text.delta" && typeof parsed.delta === "string") {
      const idx = parsed.output_index ?? 0;
      agg.reasoning.set(idx, (agg.reasoning.get(idx) || "") + parsed.delta);
    } else if (type === "response.output_item.added" && parsed.item && typeof parsed.item === "object") {
      const item = parsed.item;
      if (item.type === "function_call" || item.type === "custom_tool_call") {
        const entry = {
          type: item.type,
          call_id: item.call_id || item.id || `call_${randomUUID().slice(0, 8)}`,
          name: item.name || "",
          args: "",
          rawInput: "",
        };
        agg.calls.push(entry);
        if (item.id) agg.callByItemId.set(item.id, entry);
      }
    } else if (type === "response.function_call_arguments.delta" && typeof parsed.delta === "string") {
      const entry = agg.callByItemId.get(parsed.item_id) || agg.calls[agg.calls.length - 1];
      if (entry && entry.type === "function_call") entry.args += parsed.delta;
    } else if (type === "response.custom_tool_call_input.delta" && typeof parsed.delta === "string") {
      const entry = agg.callByItemId.get(parsed.item_id) || agg.calls[agg.calls.length - 1];
      if (entry && entry.type === "custom_tool_call") entry.rawInput += parsed.delta;
    } else if (type === "response.output_item.done" && parsed.item && typeof parsed.item === "object") {
      const item = parsed.item;
      const entry = (item.id && agg.callByItemId.get(item.id)) || agg.calls[agg.calls.length - 1];
      if (entry && (item.type === "function_call" || item.type === "custom_tool_call")) {
        if (typeof item.arguments === "string") entry.args = item.arguments;
        if (typeof item.input === "string") entry.rawInput = item.input;
        if (item.name) entry.name = item.name;
      }
    } else if (type === "response.completed" && parsed.response && typeof parsed.response === "object") {
      const resp = parsed.response;
      if (resp.id && !agg.id) agg.id = resp.id;
      if (resp.status) agg.status = resp.status;
      if (resp.usage) agg.usage = resp.usage;
    }
  }

  const output = [];
  for (const [, text] of [...agg.texts.entries()].sort((a, b) => a[0] - b[0])) {
    if (!text) continue;
    output.push({
      type: "message",
      id: `msg_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text, annotations: [] }],
    });
  }
  for (const [, summary] of [...agg.reasoning.entries()].sort((a, b) => a[0] - b[0])) {
    if (!summary) continue;
    output.push({ type: "reasoning", summary: [{ type: "summary_text", text: summary }] });
  }
  for (const call of agg.calls) {
    if (call.type === "custom_tool_call") {
      output.push({ type: "custom_tool_call", call_id: call.call_id, name: call.name, input: call.rawInput });
    } else {
      output.push({ type: "function_call", call_id: call.call_id, name: call.name, arguments: call.args });
    }
  }

  const inTok = agg.usage?.input_tokens ?? 0;
  const outTok = agg.usage?.output_tokens ?? 0;
  return {
    id: agg.id || `resp_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: agg.status,
    model,
    output,
    usage: {
      input_tokens: inTok,
      output_tokens: outTok,
      total_tokens: inTok + outTok,
      ...(agg.usage?.input_tokens_details ? { input_tokens_details: agg.usage.input_tokens_details } : {}),
    },
  };
}

export async function responsesToOpenAIResponse(streamOrData, model = "codex") {
  // Non-streaming Responses JSON: aggregate the output array into one chat
  // message and map the usage field names.
  if (typeof streamOrData === "object" && !streamOrData.getReader && !streamOrData[Symbol.asyncIterator]) {
    const data = streamOrData || {};
    let fullContent = "";
    const toolCalls = [];
    const items = Array.isArray(data.output) ? data.output : [];

    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      if (item.type === "message") {
        const t = responsesText(item.content);
        if (t) fullContent += t;
      } else if (item.type === "function_call") {
        toolCalls.push({
          id: item.call_id || item.id || `call_${randomUUID().slice(0, 8)}`,
          type: "function",
          function: { name: item.name || "", arguments: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments || {}) },
        });
      } else if (item.type === "custom_tool_call") {
        toolCalls.push({
          id: item.call_id || item.id || `call_${randomUUID().slice(0, 8)}`,
          type: "function",
          function: { name: item.name || "", arguments: JSON.stringify({ input: typeof item.input === "string" ? item.input : JSON.stringify(item.input ?? "") }) },
        });
      }
    }

    const inTok = data.usage?.input_tokens ?? data.usage?.prompt_tokens ?? 0;
    const outTok = data.usage?.output_tokens ?? data.usage?.completion_tokens ?? 0;
    const cached = data.usage?.input_tokens_details?.cached_tokens;

    const message = { role: "assistant", content: fullContent || (toolCalls.length > 0 ? null : "") };
    if (toolCalls.length > 0) message.tool_calls = toolCalls;

    return {
      id: data.id || `chatcmpl-${randomUUID().replace(/-/g, "").slice(0, 24)}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: data.model || model,
      choices: [{ index: 0, message, finish_reason: toolCalls.length > 0 ? "tool_calls" : (data.status === "incomplete" ? "length" : "stop") }],
      usage: {
        prompt_tokens: inTok,
        completion_tokens: outTok,
        total_tokens: inTok + outTok,
        ...(typeof cached === "number" ? { prompt_tokens_details: { cached_tokens: cached } } : {}),
      },
    };
  }

  // A stream handed in directly: fold it with the same aggregation the
  // non-streaming path uses, then reuse the object branch above. Keeping one
  // interpretation of Responses events means a refusal or a custom tool call
  // cannot be understood here and lost there.
  const text = typeof streamOrData?.getReader === "function"
    ? await new Response(streamOrData).text()
    : String(streamOrData ?? "");
  const aggregated = aggregateResponsesStream(text, model);
  // The streamed shape has always answered with a chatcmpl id, not the
  // upstream response id.
  return responsesToOpenAIResponse({ ...aggregated, id: null }, model);
}

import { randomUUID } from "node:crypto";
import { codexReasoningEffort } from "../../providers/codexTiers.js";
import { customToolNamesFromBody, customToolInputFromArguments, shouldEmitCustom, responsesText } from "./shared.js";

// Chat Completions names a forced tool under `function`; the Responses API
// expects the name at the top level. Strings ("auto", "none", "required") and
// choices already in Responses shape pass through.
function toResponsesToolChoice(choice) {
  if (!choice) return undefined;
  if (typeof choice === "object" && choice.type === "function" && typeof choice.function?.name === "string") {
    return { type: "function", name: choice.function.name };
  }
  return choice;
}

// Chat `reasoning_effort` -> Responses `reasoning.effort`. Pemetaannya berasal dari
// codexTiers (single source bersama katalog). Dispatch tidak memfilter tier per model.
function responsesReasoning(body) {
  const raw = body.reasoning_effort ?? body.reasoning?.effort;
  const effort = codexReasoningEffort(raw);
  if (!effort) return undefined;
  if (effort === "none") return { effort };
  const summary = body.reasoning?.summary;
  return { effort, summary: typeof summary === "string" ? summary : "auto" };
}

/**
 * Translate OpenAI Chat Completions request to OpenAI Responses API format (Codex).
 * `reasoning` and `prompt_cache_*` are emitted only when `opts.codex` is true: other
 * Responses upstreams (github, opencode) have not been verified to accept them.
 */
export function openaiToResponsesRequest(body, targetModel, opts = {}) {
  if (!body) return {};
  // The client's own declarations are authoritative: a chat/Claude client can
  // never receive custom_tool_call items, so its set is empty even when the
  // global registry knows a same-named custom tool from another client.
  const explicitCustomNames = customToolNamesFromBody(body);

  const input = [];
  let instructions = "";
  // Call ids whose chat function is a Responses custom tool; their outputs
  // must come back as custom_tool_call_output.
  const customCallIds = new Set();

  const messages = Array.isArray(body.messages) ? body.messages : [];

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;

    if (msg.role === "system") {
      const contentText = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((c) => c.text || "").join("\n") : "";
      if (contentText) {
        if (instructions) instructions += "\n\n" + contentText;
        else instructions = contentText;
      }
      continue;
    }

    if (msg.role === "user") {
      let content = msg.content;
      if (Array.isArray(msg.content)) {
        content = msg.content.map((part) => {
          if (typeof part === "string") return { type: "input_text", text: part };
          if (part.type === "text") return { type: "input_text", text: part.text || "" };
          if (part.type === "image_url") {
            return {
              type: "input_image",
              image_url: part.image_url?.url || part.image_url || "",
            };
          }
          return part;
        });
      }
      input.push({
        type: "message",
        role: "user",
        content: content || "",
      });
      continue;
    }

    if (msg.role === "assistant") {
      if (msg.content) {
        input.push({
          type: "message",
          role: "assistant",
          content: msg.content,
        });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const call of msg.tool_calls) {
          const name = call.function?.name || "unknown";
          // Responses API pairs calls and outputs by `call_id`; `id` is optional and
          // must start with "fc", so the chat tool_call id goes into call_id only.
          const callId = call.id || `call_${randomUUID().slice(0, 8)}`;
          if (shouldEmitCustom(name, explicitCustomNames)) {
            customCallIds.add(callId);
            input.push({
              type: "custom_tool_call",
              call_id: callId,
              name,
              input: customToolInputFromArguments(
                typeof call.function?.arguments === "string" ? call.function.arguments : JSON.stringify(call.function?.arguments || {})
              ),
            });
            continue;
          }
          input.push({
            type: "function_call",
            call_id: callId,
            name,
            arguments: typeof call.function?.arguments === "string" ? call.function.arguments : JSON.stringify(call.function?.arguments || {}),
          });
        }
      }
      continue;
    }

    if (msg.role === "tool") {
      const output = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content || "");
      if (customCallIds.has(msg.tool_call_id)) {
        input.push({ type: "custom_tool_call_output", call_id: msg.tool_call_id || "", output });
        continue;
      }
      input.push({
        type: "function_call_output",
        call_id: msg.tool_call_id || "",
        output,
      });
    }
  }

  // Tools mapping
  let tools = undefined;
  if (Array.isArray(body.tools) && body.tools.length > 0) {
    tools = body.tools.map((t) => {
      if (t.type === "function" && t.function) {
        return {
          type: "function",
          name: t.function.name,
          description: t.function.description || undefined,
          parameters: t.function.parameters || undefined,
          strict: t.function.strict || undefined,
        };
      }
      return t;
    });
  }

  // The chat budget becomes the Responses field. Providers that refuse it (the
  // Codex backend) strip it in their executor; OpenCode clamps it there.
  const rawTokens = body.max_output_tokens ?? body.max_tokens;
  const max_output_tokens = typeof rawTokens === "number" && !Number.isNaN(rawTokens) ? rawTokens : undefined;

  return {
    model: targetModel || body.model,
    input,
    instructions: instructions || undefined,
    tools,
    tool_choice: toResponsesToolChoice(body.tool_choice),
    stream: true, // Codex requires stream
    store: false,
    parallel_tool_calls: body.parallel_tool_calls,
    ...(max_output_tokens !== undefined ? { max_output_tokens } : {}),
    ...(opts.codex && responsesReasoning(body) ? { reasoning: responsesReasoning(body) } : {}),
    ...(opts.codex && body.prompt_cache_key !== undefined ? { prompt_cache_key: body.prompt_cache_key } : {}),
    ...(opts.codex && body.prompt_cache_retention !== undefined ? { prompt_cache_retention: body.prompt_cache_retention } : {}),
  };
}

function responsesPartToChat(part) {
  if (typeof part === "string") return { type: "text", text: part };
  if (!part || typeof part !== "object") return null;
  if (part.type === "input_text" || part.type === "output_text" || part.type === "text") {
    return { type: "text", text: part.text || "" };
  }
  if (part.type === "input_image") {
    const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
    if (!url) return null;
    return { type: "image_url", image_url: part.detail ? { url, detail: part.detail } : { url } };
  }
  if (part.type === "image_url") return part;
  return null;
}

// User content keeps its parts only when an image needs them; plain text is
// sent as a string, which every Chat Completions upstream accepts.
function responsesUserContent(content) {
  if (!Array.isArray(content)) return typeof content === "string" ? content : "";
  const parts = content.map(responsesPartToChat).filter(Boolean);
  if (parts.some((p) => p.type === "image_url")) return parts;
  return parts.map((p) => p.text).join("\n");
}

function responsesToolToChat(tool) {
  if (tool?.type === "custom" && typeof tool.name === "string") {
    const fn = { name: tool.name };
    if (tool.description) fn.description = tool.description;
    // Chat Completions has no custom tools; the raw input rides a single
    // string parameter so the round trip stays lossless.
    fn.parameters = {
      type: "object",
      properties: { input: { type: "string", description: "Raw custom tool input" } },
      required: ["input"],
    };
    return { type: "function", function: fn };
  }
  if (tool?.type === "function" && !tool.function && typeof tool.name === "string") {
    const fn = { name: tool.name };
    if (tool.description) fn.description = tool.description;
    if (tool.parameters) fn.parameters = tool.parameters;
    if (tool.strict !== undefined) fn.strict = tool.strict;
    return { type: "function", function: fn };
  }
  return tool;
}

function responsesToolChoiceToChat(choice) {
  if (choice && typeof choice === "object" && choice.type === "function" && typeof choice.name === "string") {
    return { type: "function", function: { name: choice.name } };
  }
  return choice;
}

/**
 * Translate an OpenAI Responses API request into Chat Completions, the pivot
 * format. The inverse of openaiToResponsesRequest: function_call items become
 * assistant tool_calls, function_call_output items become tool messages, and
 * input_image parts become image_url parts. Reasoning items are dropped, since
 * Chat Completions has no place for them.
 */
export function responsesToOpenAIRequest(body) {
  if (!body) return {};
  const messages = [];

  if (body.instructions) {
    messages.push({ role: "system", content: body.instructions });
  }

  let pendingReasoning = "";
  const flushReasoningInto = (msg) => {
    if (pendingReasoning && msg && typeof msg === "object" && msg.role === "assistant" && msg.reasoning_content === undefined) {
      msg.reasoning_content = pendingReasoning;
    }
    pendingReasoning = "";
  };

  const items = typeof body.input === "string" ? [body.input] : Array.isArray(body.input) ? body.input : [];
  for (const item of items) {
    if (!item) continue;
    if (typeof item === "string") {
      messages.push({ role: "user", content: item });
      continue;
    }
    if (typeof item !== "object") continue;

    // Reasoning items ride with the assistant turn that follows them;
    // reasoning-replay models require reasoning_content on every assistant
    // message, so the summary text is carried instead of dropped.
    if (item.type === "reasoning") {
      const parts = [];
      if (Array.isArray(item.summary)) parts.push(...item.summary.map((s) => s?.text || ""));
      if (Array.isArray(item.content)) parts.push(...item.content.map((c) => c?.text || ""));
      const text = parts.filter(Boolean).join("\n");
      if (text) pendingReasoning = pendingReasoning ? `${pendingReasoning}\n${text}` : text;
      continue;
    }

    if (item.type === "function_call") {
      const call = {
        id: item.call_id || item.id || `call_${randomUUID().slice(0, 8)}`,
        type: "function",
        function: {
          name: item.name || "unknown",
          arguments: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments || {}),
        },
      };
      // Parallel calls arrive as consecutive items; they share one assistant turn.
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && Array.isArray(last.tool_calls)) last.tool_calls.push(call);
      else if (last?.role === "assistant" && !last.tool_calls) {
        flushReasoningInto(last);
        last.tool_calls = [call];
      }
      else {
        const turn = { role: "assistant", content: null, tool_calls: [call] };
        flushReasoningInto(turn);
        messages.push(turn);
      }
      continue;
    }

    if (item.type === "function_call_output") {
      messages.push({
        role: "tool",
        tool_call_id: item.call_id || "",
        content: typeof item.output === "string" ? item.output : responsesText(item.output) || JSON.stringify(item.output ?? ""),
      });
      continue;
    }

    if (item.type === "custom_tool_call") {
      const rawInput = typeof item.input === "string" ? item.input : JSON.stringify(item.input ?? "");
      const call = {
        id: item.call_id || item.id || `call_${randomUUID().slice(0, 8)}`,
        type: "function",
        function: { name: item.name || "unknown", arguments: JSON.stringify({ input: rawInput }) },
      };
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && Array.isArray(last.tool_calls)) last.tool_calls.push(call);
      else {
        const turn = last?.role === "assistant" ? last : { role: "assistant", content: null, tool_calls: [call] };
        flushReasoningInto(turn);
        if (turn !== last) messages.push(turn);
      }
      continue;
    }

    if (item.type === "custom_tool_call_output") {
      messages.push({
        role: "tool",
        tool_call_id: item.call_id || "",
        content: typeof item.output === "string" ? item.output : responsesText(item.output) || JSON.stringify(item.output ?? ""),
      });
      continue;
    }

    if (item.type && item.type !== "message") continue; // non-message items (reasoning handled above)

    const role = item.role === "developer" ? "system" : item.role || "user";
    if (role === "user") {
      pendingReasoning = ""; // reasoning milik turn lain tidak menempel ke user
      messages.push({ role, content: responsesUserContent(item.content) });
    } else {
      const msg = { role, content: responsesText(item.content) };
      flushReasoningInto(msg);
      messages.push(msg);
    }
  }

  if (messages.length === 0) {
    messages.push({ role: "user", content: " " });
  }

  const tools = Array.isArray(body.tools) && body.tools.length > 0 ? body.tools.map(responsesToolToChat) : undefined;

  return {
    model: body.model,
    messages,
    stream: Boolean(body.stream),
    tools,
    tool_choice: responsesToolChoiceToChat(body.tool_choice),
    parallel_tool_calls: tools ? body.parallel_tool_calls : undefined,
    temperature: body.temperature,
    top_p: body.top_p,
    max_tokens: body.max_tokens ?? body.max_output_tokens,
    ...(body.prompt_cache_key !== undefined ? { prompt_cache_key: body.prompt_cache_key } : {}),
    ...(body.prompt_cache_retention !== undefined ? { prompt_cache_retention: body.prompt_cache_retention } : {}),
  };
}

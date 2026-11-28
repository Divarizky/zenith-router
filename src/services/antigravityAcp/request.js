const MAX_PROMPT_BYTES = 2 * 1024 * 1024;
const ACCEPTED_FIELDS = new Set(["model", "messages", "stream", "stream_options", "reasoning_effort", "reasoning"]);
const IGNORED_FIELDS = new Set([
  "temperature", "top_p", "max_tokens", "max_completion_tokens", "presence_penalty", "frequency_penalty",
  "seed", "stop", "user", "metadata", "store", "service_tier", "logit_bias", "parallel_tool_calls",
  "n", "logprobs", "top_logprobs", "response_format", "modalities", "tool_choice", "tools", "functions",
  "function_call", "audio", "prediction", "web_search_options",
]);

function invalid(code, message) {
  return { ok: false, status: 400, type: "invalid_request_error", code, message };
}

function supportedOptions(body) {
  const ignored = [];
  const toolsAbsent = body.tools === undefined || (Array.isArray(body.tools) && body.tools.length === 0);
  for (const key of Object.keys(body)) {
    if (!ACCEPTED_FIELDS.has(key) && !IGNORED_FIELDS.has(key)) ignored.push(key);
  }
  const reject = message => invalid("acp_unsupported_request", message);
  if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length > 0)) return reject("ACP does not support tools");
  if (body.functions !== undefined || body.function_call !== undefined) return reject("ACP does not support legacy function calling");
  if (body.tool_choice !== undefined && (!toolsAbsent || !["none", "auto"].includes(body.tool_choice))) return reject("ACP does not support the requested tool choice");
  if (body.parallel_tool_calls !== undefined && (!toolsAbsent || typeof body.parallel_tool_calls !== "boolean")) return reject("ACP does not support parallel tool calls");
  if (body.n !== undefined && body.n !== 1) return reject("ACP supports only n=1");
  if (body.logprobs !== undefined && body.logprobs !== false) return reject("ACP does not support logprobs");
  if (body.top_logprobs !== undefined) return reject("ACP does not support top_logprobs");
  if (body.response_format !== undefined) {
    if (body.response_format?.type !== "text" || Object.keys(body.response_format).some(key => key !== "type")) return reject("ACP supports only text response format");
  }
  if (body.modalities !== undefined && (!Array.isArray(body.modalities) || body.modalities.some(value => value !== "text"))) return reject("ACP supports only text modality");
  for (const key of ["audio", "prediction", "web_search_options"]) if (body[key] !== undefined) return reject(`ACP does not support ${key}`);
  for (const key of ["tools", "tool_choice", "parallel_tool_calls", "n", "logprobs", "response_format", "modalities", ...IGNORED_FIELDS]) {
    if (body[key] !== undefined && !ignored.includes(key)) ignored.push(key);
  }
  return { ok: true, ignored };
}

export function normalizeAcpChatRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid("acp_unsupported_request", "ACP requires a chat request object");
  const options = supportedOptions(body);
  if (options.ok === false) return options;
  if (!Array.isArray(body.messages) || body.messages.length === 0 || (body.stream !== undefined && typeof body.stream !== "boolean")) {
    return invalid("acp_unsupported_request", "ACP requires a non-empty messages array and boolean stream option");
  }
  const turns = [];
  for (const message of body.messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) return invalid("acp_unsupported_request", "ACP message is invalid");
    const originalRole = message.role;
    if (!["system", "developer", "user", "assistant"].includes(originalRole) || (originalRole === "assistant" && message.tool_calls !== undefined)) {
      return invalid("acp_unsupported_request", "ACP supports only system, developer, user, and assistant messages without tool calls");
    }
    const role = originalRole === "developer" ? "system" : originalRole;
    let content = message.content;
    if (content === null || content === "") continue;
    if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (!part || typeof part !== "object") continue;
        if (["image_url", "input_image", "input_audio", "file"].includes(part.type)) return invalid("acp_unsupported_content", `ACP does not support ${part.type} message content`);
        if ((part.type === "text" || part.type === "input_text") && typeof part.text === "string") parts.push(part.text);
      }
      content = parts.join("\n");
      if (!content) continue;
    } else if (typeof content !== "string") {
      return invalid("acp_unsupported_content", "ACP supports only plain-text message content");
    }
    turns.push(`${role}: ${content.trim()}`);
  }
  const promptText = turns.join("\n\n");
  if (!promptText) return invalid("acp_unsupported_request", "ACP requires non-empty text messages");
  if (Buffer.byteLength(promptText, "utf8") > MAX_PROMPT_BYTES) return invalid("acp_unsupported_request", "ACP prompt exceeds the 2MB size limit");
  return { ok: true, promptText, ignoredParams: options.ignored };
}

const MAX_PROMPT_BYTES = 2 * 1024 * 1024;
const ACCEPTED_FIELDS = new Set([
  "model", "messages", "stream", "stream_options", "reasoning_effort", "reasoning",
  "tools", "tool_choice", "parallel_tool_calls",
]);
const IGNORED_FIELDS = new Set([
  "temperature", "top_p", "max_tokens", "max_completion_tokens", "presence_penalty", "frequency_penalty",
  "seed", "stop", "user", "metadata", "store", "service_tier", "logit_bias",
  "n", "logprobs", "top_logprobs", "response_format", "modalities", "functions",
  "function_call", "audio", "prediction", "web_search_options",
]);

function invalid(code, message) {
  return { ok: false, status: 400, type: "invalid_request_error", code, message };
}

function validateToolsAndChoice(body, reject) {
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools)) return reject("ACP tools must be an array");
    for (const tool of body.tools) {
      if (!tool || typeof tool !== "object" || tool.type !== "function" || !tool.function || typeof tool.function !== "object" || typeof tool.function.name !== "string" || !tool.function.name.trim()) {
        return reject("ACP supports only OpenAI function tools with a valid name");
      }
    }
  }
  const toolsPresent = Array.isArray(body.tools) && body.tools.length > 0;
  if (body.tool_choice !== undefined) {
    if (typeof body.tool_choice === "string") {
      if (!["none", "auto", "required"].includes(body.tool_choice)) {
        return reject("ACP does not support the requested tool choice");
      }
      if (body.tool_choice === "required" && !toolsPresent) {
        return reject("ACP does not support the requested tool choice");
      }
    } else if (body.tool_choice && typeof body.tool_choice === "object" && !Array.isArray(body.tool_choice)) {
      const targetName = body.tool_choice.function?.name;
      if (body.tool_choice.type !== "function" || typeof targetName !== "string" || !targetName.trim()) {
        return reject("ACP does not support the requested tool choice");
      }
      if (!toolsPresent || !body.tools.some((t) => t.function.name === targetName)) {
        return reject("ACP does not support the requested tool choice");
      }
    } else {
      return reject("ACP does not support the requested tool choice");
    }
  }
  if (body.parallel_tool_calls !== undefined && typeof body.parallel_tool_calls !== "boolean") {
    return reject("ACP does not support parallel tool calls");
  }
  return null;
}

function supportedOptions(body) {
  const ignored = [];
  for (const key of Object.keys(body)) {
    if (!ACCEPTED_FIELDS.has(key) && !IGNORED_FIELDS.has(key)) ignored.push(key);
  }
  const reject = message => invalid("acp_unsupported_request", message);
  const toolsErr = validateToolsAndChoice(body, reject);
  if (toolsErr) return toolsErr;
  if (body.functions !== undefined || body.function_call !== undefined) return reject("ACP does not support legacy function calling");
  if (body.n !== undefined && body.n !== 1) return reject("ACP supports only n=1");
  if (body.logprobs !== undefined && body.logprobs !== false) return reject("ACP does not support logprobs");
  if (body.top_logprobs !== undefined) return reject("ACP does not support top_logprobs");
  if (body.response_format !== undefined) {
    if (body.response_format?.type !== "text" || Object.keys(body.response_format).some(key => key !== "type")) return reject("ACP supports only text response format");
  }
  if (body.modalities !== undefined && (!Array.isArray(body.modalities) || body.modalities.some(value => value !== "text"))) return reject("ACP supports only text modality");
  for (const key of ["audio", "prediction", "web_search_options"]) if (body[key] !== undefined) return reject(`ACP does not support ${key}`);
  for (const key of ["n", "logprobs", "response_format", "modalities", ...IGNORED_FIELDS]) {
    if (body[key] !== undefined && !ignored.includes(key)) ignored.push(key);
  }
  return { ok: true, ignored };
}

function extractMessageText(content) {
  if (content === null || content === undefined || content === "") return { ok: true, text: "" };
  if (typeof content === "string") return { ok: true, text: content.trim() };
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      if (["image_url", "input_image", "input_audio", "file"].includes(part.type)) {
        return invalid("acp_unsupported_content", `ACP does not support ${part.type} message content`);
      }
      if ((part.type === "text" || part.type === "input_text") && typeof part.text === "string") parts.push(part.text);
    }
    return { ok: true, text: parts.join("\n").trim() };
  }
  return invalid("acp_unsupported_content", "ACP supports only plain-text message content");
}

function buildToolSystemPromptAppend(tools, toolChoice, parallelToolCalls) {
  const lines = [
    "IMPORTANT: This session runs behind a stateless proxy. All built-in/native ACP tools (read_file, write_file, edit_file, run_command, search_web, list_dir, etc.) are DISABLED and will ALWAYS fail or be denied.",
    "NEVER invoke any built-in/native tool. For EVERY tool call, ALWAYS emit <zenith_tool_call>{\"name\":\"<tool_name>\",\"arguments\":{...}}</zenith_tool_call> using a declared external tool.",
    "You have access to the following external tools.",
    "To call a tool, output a raw JSON object inside <zenith_tool_call>...</zenith_tool_call> tags:",
    '<zenith_tool_call>{"name":"<tool_name>","arguments":{...}}</zenith_tool_call>',
    "",
    "Rules:",
    "- Emit ONLY valid raw JSON inside <zenith_tool_call>...</zenith_tool_call> (no markdown fences inside the tag).",
    "- Only call tools declared below using their exact name and matching their JSON parameters schema.",
    "- After emitting tool call(s), stop and wait for tool results before continuing.",
  ];
  if (parallelToolCalls === false) {
    lines.push("- Emit at most one <zenith_tool_call> block per response (parallel tool calls are disabled).");
  }
  if (toolChoice === "required") {
    lines.push("- Tool choice constraint: REQUIRED — you MUST call at least one declared tool in this response.");
  } else if (toolChoice && typeof toolChoice === "object" && toolChoice.type === "function" && toolChoice.function?.name) {
    lines.push(`- Tool choice constraint: FORCED — you MUST call "${toolChoice.function.name}" in this response.`);
  } else {
    lines.push("- Tool choice constraint: AUTO — call tools only when needed; otherwise reply in plain text.");
  }
  lines.push("", "Declared tools:");
  for (const tool of tools) {
    const fn = tool.function;
    const desc = typeof fn.description === "string" && fn.description.trim() ? fn.description.trim() : "No description provided.";
    const params = fn.parameters !== undefined ? JSON.stringify(fn.parameters) : "{}";
    lines.push(`- ${fn.name}: ${desc}`);
    lines.push(`  Parameters: ${params}`);
  }
  return lines.join("\n");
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
    if (!["system", "developer", "user", "assistant", "tool"].includes(originalRole)) {
      return invalid("acp_unsupported_request", "ACP supports only system, developer, user, assistant, and tool messages");
    }

    if (originalRole === "tool") {
      if (typeof message.tool_call_id !== "string" || !message.tool_call_id.trim()) {
        return invalid("acp_unsupported_request", "ACP tool message requires tool_call_id");
      }
      const extracted = extractMessageText(message.content);
      if (extracted.ok === false) return extracted;
      const toolName = typeof message.name === "string" && message.name.trim() ? ` name=${message.name.trim()}` : "";
      const marker = `[Tool Result id=${message.tool_call_id.trim()}${toolName}]`;
      turns.push(extracted.text ? `${marker} ${extracted.text}` : marker);
      continue;
    }

    const role = originalRole === "developer" ? "system" : originalRole;
    const extracted = extractMessageText(message.content);
    if (extracted.ok === false) return extracted;

    if (originalRole === "assistant" && message.tool_calls !== undefined && message.tool_calls !== null) {
      if (!Array.isArray(message.tool_calls)) {
        return invalid("acp_unsupported_request", "ACP assistant tool_calls must be an array");
      }
      const markers = [];
      for (const tc of message.tool_calls) {
        if (!tc || typeof tc !== "object") return invalid("acp_unsupported_request", "ACP assistant tool call is invalid");
        const fnName = typeof tc.function?.name === "string" ? tc.function.name.trim() : (typeof tc.name === "string" ? tc.name.trim() : "");
        if (!fnName) return invalid("acp_unsupported_request", "ACP assistant tool call requires a function name");
        const tcId = typeof tc.id === "string" && tc.id.trim() ? ` id=${tc.id.trim()}` : "";
        const rawArgs = tc.function?.arguments ?? tc.arguments ?? "{}";
        const argsStr = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs);
        markers.push(`[Tool Call${tcId} name=${fnName}] ${argsStr}`);
      }
      const parts = [];
      if (extracted.text) parts.push(extracted.text);
      if (markers.length) parts.push(...markers);
      if (!parts.length) continue;
      turns.push(`assistant: ${parts.join("\n")}`);
      continue;
    }

    if (!extracted.text) continue;
    turns.push(`${role}: ${extracted.text}`);
  }
  const promptText = turns.join("\n\n");
  if (!promptText) return invalid("acp_unsupported_request", "ACP requires non-empty text messages");
  const hasTools = Boolean(Array.isArray(body.tools) && body.tools.length > 0 && body.tool_choice !== "none");
  const systemPromptAppend = hasTools ? buildToolSystemPromptAppend(body.tools, body.tool_choice, body.parallel_tool_calls) : "";
  if (Buffer.byteLength(promptText, "utf8") + Buffer.byteLength(systemPromptAppend, "utf8") > MAX_PROMPT_BYTES) {
    return invalid("acp_unsupported_request", "ACP prompt exceeds the 2MB size limit");
  }
  return { ok: true, promptText, ignoredParams: options.ignored, hasTools, systemPromptAppend };
}

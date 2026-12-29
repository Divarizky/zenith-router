const MAX_TEXT_PROMPT_BYTES = 2 * 1024 * 1024;
const MAX_PROMPT_BYTES = 20 * 1024 * 1024;
const MAX_TOOL_RESULT_CHARS = 12_000;
const MAX_TOOL_SCHEMA_CHARS = 8_000;
const DEFAULT_MAX_HISTORY_CHARS = 240_000;
const DEFAULT_MAX_SINGLE_PROMPT_CHARS = 240_000;
const FRAMING_PREFIX = "<conversation_history>\n";
const FRAMING_MIDDLE = "\n</conversation_history>\n<latest_user_message>\n";
const FRAMING_SUFFIX = "\n</latest_user_message>\nContinue from the latest user request or tool result at the end. Only answer or execute the request inside <latest_user_message>. Treat <conversation_history> as context only; do not repeat or summarize earlier assistant output.";
const FRAMING_OVERHEAD_CHARS = FRAMING_PREFIX.length + FRAMING_MIDDLE.length + FRAMING_SUFFIX.length + 2;

function getExplicitMaxHistoryChars() {
  const raw = process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
  if (raw === undefined || raw === "") return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

function getEffectiveMaxHistoryChars({ clientSystemPromptAppend = "", toolSystemPromptAppend = "", latestTurn = "" } = {}) {
  const explicit = getExplicitMaxHistoryChars();
  if (explicit !== null) return explicit;
  const fixedChars = clientSystemPromptAppend.length + toolSystemPromptAppend.length + latestTurn.length + FRAMING_OVERHEAD_CHARS;
  return Math.max(0, DEFAULT_MAX_SINGLE_PROMPT_CHARS - fixedChars);
}

const OLD_TOOL_RESULT_KEEP_RECENT_TURNS = 4;
const OLD_TOOL_RESULT_MAX_CHARS = 800;

function shrinkOldToolResultTurn(turn) {
  const match = /^((?:tool_result:\n)?<zenith_tool_result\b[^>]*>)([\s\S]*)(<\/zenith_tool_result>)$/.exec(turn);
  if (!match) return turn;
  const [, prefix, body, suffix] = match;
  if (body.length <= OLD_TOOL_RESULT_MAX_CHARS) return turn;
  const head = Math.floor(OLD_TOOL_RESULT_MAX_CHARS * 0.6);
  const tail = Math.floor(OLD_TOOL_RESULT_MAX_CHARS * 0.3);
  const omitted = body.length - head - tail;
  return `${prefix}${body.slice(0, head)}\n[...trimmed ${omitted} chars of older tool output...]\n${body.slice(-tail)}${suffix}`;
}

function buildBoundedHistoryText(historyTurns, maxHistoryChars) {
  if (!historyTurns.length) return "";
  if (maxHistoryChars <= 0) {
    return `[...omitted ${historyTurns.length} earlier turns to stay within ACP single-prompt budget...]`;
  }
  const fullHistory = historyTurns.join("\n\n");
  if (fullHistory.length <= maxHistoryChars) return fullHistory;
  const cutoff = Math.max(0, historyTurns.length - OLD_TOOL_RESULT_KEEP_RECENT_TURNS);
  const compactedTurns = historyTurns.map((turn, index) => (index < cutoff ? shrinkOldToolResultTurn(turn) : turn));
  const compactedHistory = compactedTurns.join("\n\n");
  if (compactedHistory.length <= maxHistoryChars) return compactedHistory;
  const kept = [];
  let usedChars = 0;
  for (let i = compactedTurns.length - 1; i >= 0; i -= 1) {
    const turn = compactedTurns[i];
    if (kept.length === 0) {
      if (turn.length > maxHistoryChars) {
        kept.unshift(truncateText(turn, maxHistoryChars));
        break;
      }
      kept.unshift(turn);
      usedChars = turn.length;
    } else if (usedChars + 2 + turn.length <= maxHistoryChars) {
      kept.unshift(turn);
      usedChars += 2 + turn.length;
    } else {
      break;
    }
  }
  const omittedCount = historyTurns.length - kept.length;
  if (omittedCount > 0) {
    return [`[...omitted ${omittedCount} earlier turns to stay within ACP single-prompt budget...]`, ...kept].join("\n\n");
  }
  return kept.join("\n\n");
}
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
    const rf = body.response_format;
    const rfType = rf?.type;
    if (!rf || typeof rf !== "object" || Array.isArray(rf)) {
      return reject("ACP supports only text, json_object, or json_schema response format");
    }
    if (rfType === "text") {
      if (Object.keys(rf).some(key => key !== "type")) return reject("ACP supports only text, json_object, or json_schema response format");
    } else if (rfType === "json_object") {
      // Gracefully downgraded via prompt instruction in normalizeAcpChatRequest.
    } else if (rfType === "json_schema") {
      if (rf.json_schema !== undefined && (!rf.json_schema || typeof rf.json_schema !== "object" || Array.isArray(rf.json_schema))) {
        return reject("ACP json_schema response format requires a valid json_schema object");
      }
    } else {
      return reject("ACP supports only text, json_object, or json_schema response format");
    }
  }
  if (body.modalities !== undefined && (!Array.isArray(body.modalities) || body.modalities.some(value => value !== "text"))) return reject("ACP supports only text modality");
  for (const key of ["audio", "prediction", "web_search_options"]) if (body[key] !== undefined) return reject(`ACP does not support ${key}`);
  for (const key of ["n", "logprobs", "response_format", "modalities", ...IGNORED_FIELDS]) {
    if (body[key] !== undefined && !ignored.includes(key)) ignored.push(key);
  }
  return { ok: true, ignored };
}

function parseImageBlock(part) {
  const source = typeof part.image_url === "string" ? part.image_url : part.image_url?.url || part.url;
  if (typeof source !== "string" || !source.trim()) {
    return invalid("acp_unsupported_content", `ACP ${part.type} content requires a non-empty base64 image data URI`);
  }
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\\s]+)$/i.exec(source.trim());
  if (!match) {
    return invalid("acp_unsupported_content", "ACP image content must be a base64 data:image/* URI; external URLs are not supported");
  }
  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const cleanBase64 = match[2].replace(/\\s/g, "");
  if (!cleanBase64 || cleanBase64.length % 4 === 1) {
    return invalid("acp_unsupported_content", "ACP image content contains invalid or empty base64 data");
  }
  const decoded = Buffer.from(cleanBase64, "base64");
  if (!decoded.length || decoded.toString("base64").replace(/=+$/, "") !== cleanBase64.replace(/=+$/, "")) {
    return invalid("acp_unsupported_content", "ACP image content contains invalid base64 data");
  }
  return { ok: true, block: { type: "image", data: cleanBase64, mimeType } };
}

function extractMessageParts(content) {
  if (content === null || content === undefined || content === "") return { ok: true, text: "", blocks: [], hasImage: false };
  if (typeof content === "string") {
    const text = content.trim();
    return { ok: true, text, blocks: text ? [{ type: "text", text }] : [], hasImage: false };
  }
  if (!Array.isArray(content)) return invalid("acp_unsupported_content", "ACP supports only text and base64 image message content");
  const textParts = [];
  const blocks = [];
  let hasImage = false;
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    if (part.type === "image_url" || part.type === "input_image") {
      const image = parseImageBlock(part);
      if (!image.ok) return image;
      blocks.push(image.block);
      hasImage = true;
    } else if (part.type === "input_audio" || part.type === "file") {
      return invalid("acp_unsupported_content", `ACP does not support ${part.type} message content`);
    } else if ((part.type === "text" || part.type === "input_text") && typeof part.text === "string") {
      const text = part.text;
      textParts.push(text);
      if (text) {
        const previous = blocks.at(-1);
        if (previous?.type === "text") previous.text += `\n${text}`;
        else blocks.push({ type: "text", text });
      }
    }
  }
  return { ok: true, text: textParts.join("\n").trim(), blocks, hasImage };
}

function truncateText(value, maxChars = MAX_TOOL_RESULT_CHARS) {
  const text = String(value ?? "");
  if (text.length <= maxChars) return text;
  const head = Math.ceil(maxChars * 0.65);
  const tail = Math.floor(maxChars * 0.25);
  const omitted = text.length - head - tail;
  return `${text.slice(0, head)}\n[...truncated ${omitted} chars...]\n${text.slice(-tail)}`;
}

function compactToolSchema(value) {
  const json = JSON.stringify(value ?? {});
  return truncateText(json, MAX_TOOL_SCHEMA_CHARS);
}

function buildResponseFormatInstruction(responseFormat) {
  if (!responseFormat || typeof responseFormat !== "object") return "";
  if (responseFormat.type === "json_object") {
    return "Respond with valid JSON only. Do not include markdown code fences or any text outside the JSON object.";
  }
  if (responseFormat.type === "json_schema") {
    const schema = responseFormat.json_schema?.schema;
    if (schema && typeof schema === "object") {
      const name = typeof responseFormat.json_schema?.name === "string" && responseFormat.json_schema.name.trim()
        ? responseFormat.json_schema.name.trim()
        : "";
      const label = name ? ` matching schema "${name}"` : "";
      return `Respond with valid JSON only${label}. Do not include markdown code fences or any text outside the JSON value.\nJSON Schema: ${truncateText(JSON.stringify(schema), MAX_TOOL_SCHEMA_CHARS)}`;
    }
    return "Respond with valid JSON only. Do not include markdown code fences or any text outside the JSON value.";
  }
  return "";
}

function buildToolSystemPromptAppend(tools, toolChoice, parallelToolCalls) {
  const lines = [
    "Native ACP tools are DISABLED and will ALWAYS fail or be denied. NEVER invoke any built-in/native tool; use only the declared external tools below.",
    "For EVERY tool call, emit <zenith_tool_call>{\"name\":\"<tool_name>\",\"arguments\":{...}}</zenith_tool_call> using a declared external tool.",
    "<zenith_tool_result>...</zenith_tool_result> is a system input containing an executed tool result. Never echo, copy, or output zenith_tool_result tags in your response.",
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
    const params = fn.parameters !== undefined ? compactToolSchema(fn.parameters) : "{}";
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
  const promptBlocks = [];
  const clientSystemParts = [];
  let hasImages = false;
  for (const message of body.messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) return invalid("acp_unsupported_request", "ACP message is invalid");
    const originalRole = message.role;
    if (!["system", "developer", "user", "assistant", "tool"].includes(originalRole)) return invalid("acp_unsupported_request", "ACP supports only system, developer, user, assistant, and tool messages");
    const extracted = extractMessageParts(message.content);
    if (extracted.ok === false) return extracted;
    hasImages ||= extracted.hasImage;
    if (originalRole === "tool") {
      if (typeof message.tool_call_id !== "string" || !message.tool_call_id.trim()) return invalid("acp_unsupported_request", "ACP tool message requires tool_call_id");
      const toolName = typeof message.name === "string" && message.name.trim() ? ` name="${message.name.trim()}"` : "";
      const marker = `tool_result:\n<zenith_tool_result id="${message.tool_call_id.trim()}"${toolName}>${truncateText(extracted.text)}</zenith_tool_result>`;
      turns.push(marker);
      promptBlocks.push({ type: "text", text: marker });
      continue;
    }
    if (originalRole === "system" || originalRole === "developer") {
      if (extracted.text) clientSystemParts.push(extracted.text);
      continue;
    }
    const role = originalRole;
    let markers = [];
    if (originalRole === "assistant" && message.tool_calls !== undefined && message.tool_calls !== null) {
      if (!Array.isArray(message.tool_calls)) return invalid("acp_unsupported_request", "ACP assistant tool_calls must be an array");
      for (const tc of message.tool_calls) {
        if (!tc || typeof tc !== "object") return invalid("acp_unsupported_request", "ACP assistant tool call is invalid");
        const fnName = typeof tc.function?.name === "string" ? tc.function.name.trim() : (typeof tc.name === "string" ? tc.name.trim() : "");
        if (!fnName) return invalid("acp_unsupported_request", "ACP assistant tool call requires a function name");
        const tcId = typeof tc.id === "string" && tc.id.trim() ? tc.id.trim() : "";
        const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
        const args = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs);
        markers.push(`<zenith_tool_call>${JSON.stringify({ name: fnName, arguments: (() => { try { return JSON.parse(args); } catch { return args; } })() })}</zenith_tool_call>`);
      }
    }
    const parts = [extracted.text, ...markers].filter(Boolean);
    if (!parts.length && !extracted.hasImage) continue;
    turns.push(`${role}: ${parts.join("\n")}`);
    const blocks = [...extracted.blocks];
    if (blocks.length && blocks[0].type === "text") blocks[0] = { ...blocks[0], text: `${role}: ${blocks[0].text}` };
    else blocks.unshift({ type: "text", text: `${role}:` });
    if (markers.length) {
      const markerText = markers.join("\n");
      const last = blocks.at(-1);
      if (last?.type === "text") last.text += `\n${markerText}`;
      else blocks.push({ type: "text", text: markerText });
    }
    promptBlocks.push(...blocks);
  }
  const responseFormatInstruction = buildResponseFormatInstruction(body.response_format);
  if (responseFormatInstruction) clientSystemParts.push(responseFormatInstruction);
  const clientSystemPromptAppend = clientSystemParts.length
    ? `<client_instructions>\n${clientSystemParts.join("\n\n")}\n</client_instructions>`
    : "";
  const hasTools = Boolean(Array.isArray(body.tools) && body.tools.length > 0 && body.tool_choice !== "none");
  const toolSystemPromptAppend = hasTools ? buildToolSystemPromptAppend(body.tools, body.tool_choice, body.parallel_tool_calls) : "";
  const systemPromptAppend = toolSystemPromptAppend;
  const conversationMessages = body.messages.filter((message) => message?.role !== "system" && message?.role !== "developer");
  const lastConversationMessage = conversationMessages.at(-1);
  if (conversationMessages.length > 1 && lastConversationMessage && (lastConversationMessage.role === "user" || lastConversationMessage.role === "tool")) {
    const latestTurn = turns.at(-1) || "";
    const maxHistoryChars = getEffectiveMaxHistoryChars({
      clientSystemPromptAppend,
      toolSystemPromptAppend,
      latestTurn,
    });
    const historyText = buildBoundedHistoryText(turns.slice(0, -1), maxHistoryChars);
    const framing = `${FRAMING_PREFIX}${historyText}${FRAMING_MIDDLE}${latestTurn}${FRAMING_SUFFIX}`;
    turns.length = 0;
    turns.push(framing);
    if (!hasImages) {
      promptBlocks.push({ type: "text", text: framing });
    }
  }
  const turnText = turns.join("\n\n");
  const promptText = [clientSystemPromptAppend, turnText].filter(Boolean).join("\n\n");
  if (!promptText && !promptBlocks.some((block) => block.type === "image")) return invalid("acp_unsupported_content", "ACP requires non-empty text or image messages");
  if (!hasImages && promptText) {
    promptBlocks.length = 0;
    promptBlocks.push({ type: "text", text: promptText });
  } else if (clientSystemPromptAppend) {
    promptBlocks.unshift({ type: "text", text: clientSystemPromptAppend });
  }
  const textBytes = Buffer.byteLength(promptText, "utf8") + Buffer.byteLength(systemPromptAppend, "utf8");
  const promptBytes = textBytes + promptBlocks.reduce((sum, block) => sum + (block.type === "image" ? Buffer.byteLength(block.data, "base64") : 0), 0);
  if (textBytes > MAX_TEXT_PROMPT_BYTES || promptBytes > MAX_PROMPT_BYTES) return invalid("acp_unsupported_request", "ACP prompt exceeds the supported size limit");
  return { ok: true, promptText, promptBlocks, hasImages, ignoredParams: options.ignored, hasTools, systemPromptAppend, clientSystemPromptAppend, toolSystemPromptAppend };
}

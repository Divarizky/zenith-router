import { randomUUID } from "node:crypto";
import { decodeEventStreamBuffer } from "../utils/eventstream.js";
import { captureLine } from "../services/logger.js";

// GenerateAssistantResponse validates that every message content is a
// non-empty string. Keep placeholders explicit rather than fabricating a
// conversational greeting when an agent turn contains only tool metadata.
const EMPTY_USER_CONTENT = "[no user text]";
const EMPTY_ASSISTANT_CONTENT = "[no assistant text]";
const TOOL_ONLY_ASSISTANT_CONTENT = "[tool call]";
const EMPTY_TOOL_RESULT_CONTENT = "[empty tool result]";
const OMITTED_IMAGE_CONTENT = "[image omitted]";

function nonEmptyText(value, fallback) {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function joinTurnText(left, right) {
  return [left, right].filter((value) => typeof value === "string" && value.trim()).join("\n");
}

function mergeUserContexts(left, right) {
  const toolResults = [...(left?.toolResults || []), ...(right?.toolResults || [])];
  return toolResults.length > 0 ? { toolResults } : undefined;
}

function sanitizeKiroToolName(rawName, usedNames = null) {
  let base = typeof rawName === "string" ? rawName.trim() : "";
  base = base.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (!base) base = "unnamed_tool";
  base = base.slice(0, 64);

  if (!usedNames) return base;
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }

  let counter = 2;
  while (true) {
    const suffix = `_${counter}`;
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
    counter += 1;
  }
}

export function normalizeKiroToolSpecs(rawTools) {
  const tools = [];
  const usedNames = new Set();
  const originalToSanitized = new Map();

  if (!Array.isArray(rawTools)) {
    return { tools, originalToSanitized };
  }

  for (const t of rawTools) {
    if (t?.type !== "function" || !t.function) continue;
    const originalName = typeof t.function.name === "string" ? t.function.name : "";
    const sanitizedName = sanitizeKiroToolName(originalName, usedNames);
    if (originalName) {
      originalToSanitized.set(originalName, sanitizedName);
    }

    const rawParams = t.function.parameters;
    const schema = rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
      ? { ...rawParams }
      : {};
    if (!schema.type) {
      schema.type = "object";
    }
    if (
      schema.type === "object"
      && (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties))
    ) {
      schema.properties = {};
    }

    tools.push({
      toolSpecification: {
        name: sanitizedName,
        description: nonEmptyText(t.function.description, "Tool provided by the client."),
        inputSchema: {
          json: schema,
        },
      },
    });
  }

  return { tools, originalToSanitized };
}

// Kiro history is a strict user/assistant sequence. Normalize malformed client
// histories after translation so consecutive user turns are folded together
// and an assistant-first history has an explicit empty user turn.
function normalizeHistoryTurns(history) {
  const normalized = [];
  for (const entry of history) {
    const isUser = Boolean(entry?.userInputMessage);
    const previous = normalized[normalized.length - 1];
    if (isUser) {
      if (previous?.userInputMessage) {
        previous.userInputMessage.content = joinTurnText(previous.userInputMessage.content, entry.userInputMessage.content);
        const context = mergeUserContexts(previous.userInputMessage.userInputMessageContext, entry.userInputMessage.userInputMessageContext);
        if (context) previous.userInputMessage.userInputMessageContext = context;
      } else {
        normalized.push(entry);
      }
      continue;
    }

    if (previous?.assistantResponseMessage) {
      previous.assistantResponseMessage.content = joinTurnText(previous.assistantResponseMessage.content, entry.assistantResponseMessage.content);
      if (entry.assistantResponseMessage.toolUses?.length) {
        previous.assistantResponseMessage.toolUses = [
          ...(previous.assistantResponseMessage.toolUses || []),
          ...entry.assistantResponseMessage.toolUses,
        ];
      }
      continue;
    }
    if (normalized.length === 0) normalized.push({ userInputMessage: { content: EMPTY_USER_CONTENT } });
    normalized.push(entry);
  }
  return normalized;
}

// Concatenate every system message (usually just one preamble) so the Kiro
// first user turn keeps the full agent instructions.
function textFromContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text" || typeof part?.text === "string")
    .map((part) => part.text || "")
    .filter(Boolean)
    .join("\n");
}

function collectSystemText(messages) {
  const parts = [];
  for (const msg of messages) {
    const text = msg?.role === "system" ? textFromContent(msg.content) : "";
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

/**
 * Translate OpenAI Chat Completions request to AWS CodeWhisperer (Kiro) format
 */
export function openaiToKiroRequest(body, targetModel, profileArn = "") {
  if (!body) return {};

  const messages = Array.isArray(body.messages) ? body.messages : [];
  const resolvedModelId = targetModel || body.model || "claude-3-7-sonnet";
  const history = [];
  let currentUserText = "";
  let currentUserContext = null;
  const { tools, originalToSanitized } = normalizeKiroToolSpecs(body.tools);

  // Tool results belong to the user turn that answers the assistant which
  // issued the calls, so they ride the next user entry (or the current
  // message when nothing follows). Entries strictly alternate user and
  // assistant; consecutive assistant turns are merged.
  let pendingToolResults = [];
  let sawFirstUserTurn = false;

  const attachResults = (userInputMessage) => {
    if (pendingToolResults.length === 0) return;
    userInputMessage.userInputMessageContext = { toolResults: pendingToolResults };
    pendingToolResults = [];
  };

  const pushAssistantTurn = (text, toolCalls) => {
    const toolUses = [];
    if (Array.isArray(toolCalls)) {
      for (const tc of toolCalls) {
        let args = {};
        try {
          args = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : tc.function?.arguments || {};
        } catch {
          captureLine(
            `[KIRO_TRANSLATOR] invalid tool arguments tool_id=${tc.id || "unknown"} tool=${tc.function?.name || "unknown"}; using empty object`,
            "warn"
          );
          args = {};
        }
        const rawName = tc.function?.name || "";
        const sanitizedName = originalToSanitized.get(rawName) || sanitizeKiroToolName(rawName);
        toolUses.push({
          toolUseId: tc.id || "",
          name: sanitizedName,
          input: args,
        });
      }
    }
    const last = history[history.length - 1];
    if (last?.assistantResponseMessage && !toolUses.length && !text) return;
    if (last?.assistantResponseMessage) {
      // Merge back-to-back assistant turns so history keeps alternating.
      if (text) last.assistantResponseMessage.content = [last.assistantResponseMessage.content, text].filter(Boolean).join("\n");
      if (toolUses.length > 0) {
        last.assistantResponseMessage.toolUses = [...(last.assistantResponseMessage.toolUses || []), ...toolUses];
      }
      return;
    }
    history.push({
      assistantResponseMessage: {
        content: nonEmptyText(text, toolUses.length > 0 ? TOOL_ONLY_ASSISTANT_CONTENT : EMPTY_ASSISTANT_CONTENT),
        ...(toolUses.length > 0 ? { toolUses } : {}),
      },
    });
  };

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") continue;

    const isLast = i === messages.length - 1;

    if (msg.role === "system") {
      // System prompt joins the first user turn, mirroring how Kiro CLI folds
      // the agent preamble into the opening message rather than a separate role.
      continue;
    }

    if (msg.role === "tool") {
      let content = "";
      try {
        content = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content);
      } catch {
        content = String(msg.content);
      }
      pendingToolResults.push({
        toolUseId: msg.tool_call_id || "",
        content: [{ text: nonEmptyText(content, EMPTY_TOOL_RESULT_CONTENT) }],
        status: "success",
      });
      continue;
    }

    if (msg.role === "user") {
      const text = textFromContent(msg.content);
      const hasImage = Array.isArray(msg.content) && msg.content.some((part) => part?.type === "image_url" || part?.type === "image");
      // Prepend the system preamble to the very first user turn only.
      let content = nonEmptyText(text, hasImage ? OMITTED_IMAGE_CONTENT : EMPTY_USER_CONTENT);
      if (!sawFirstUserTurn) {
        sawFirstUserTurn = true;
        const sysText = collectSystemText(messages);
        if (sysText) content = `${sysText}\n\n${text}`;
      }
      // Images have no verified Kiro field; their text survives, the bytes do
      // not (documented limitation, not silent corruption).
      const userInputMessage = {
        content,
        modelId: resolvedModelId,
        origin: "KIRO_CLI",
      };
      attachResults(userInputMessage);
      if (isLast) {
        currentUserText = content;
        if (userInputMessage.userInputMessageContext) {
          currentUserContext = userInputMessage.userInputMessageContext;
        }
      } else {
        history.push({ userInputMessage });
      }
      continue;
    }

    if (msg.role === "assistant") {
      if (pendingToolResults.length > 0) {
        history.push({
          userInputMessage: {
            content: "[tool result]",
            modelId: resolvedModelId,
            origin: "KIRO_CLI",
            userInputMessageContext: { toolResults: pendingToolResults },
          },
        });
        pendingToolResults = [];
      }
      const text = typeof msg.content === "string" ? msg.content : "";
      pushAssistantTurn(text, msg.tool_calls);
    }
  }

  // Trailing tool results (no user text after them) sit on the current turn.
  const currentToolResults = pendingToolResults;
  pendingToolResults = [];

  const normalizedHistory = normalizeHistoryTurns(history);
  if (normalizedHistory[normalizedHistory.length - 1]?.userInputMessage) {
    const previousUser = normalizedHistory.pop().userInputMessage;
    currentUserText = joinTurnText(previousUser.content, currentUserText);
    const mergedContext = mergeUserContexts(previousUser.userInputMessageContext, currentUserContext);
    currentUserContext = mergedContext || currentUserContext;
  }

  const combinedToolResults = [...(currentUserContext?.toolResults || []), ...currentToolResults];

  // Drop orphan toolResults whose toolUseId does not match the immediately
  // preceding assistant turn's toolUses, preventing TOOL_USE_RESULT_MISMATCH.
  for (let idx = 0; idx < normalizedHistory.length; idx++) {
    const entry = normalizedHistory[idx];
    const results = entry?.userInputMessage?.userInputMessageContext?.toolResults;
    if (!Array.isArray(results) || results.length === 0) continue;
    const prevAssistant = idx > 0 ? normalizedHistory[idx - 1]?.assistantResponseMessage : null;
    const validIds = new Set((prevAssistant?.toolUses || []).map((tu) => tu.toolUseId).filter(Boolean));
    const filtered = results.filter((tr) => tr?.toolUseId && validIds.has(tr.toolUseId));
    if (filtered.length > 0) {
      entry.userInputMessage.userInputMessageContext.toolResults = filtered;
    } else {
      delete entry.userInputMessage.userInputMessageContext;
    }
  }

  const lastHistoryAssistant = normalizedHistory[normalizedHistory.length - 1]?.assistantResponseMessage;
  const lastValidToolUseIds = new Set((lastHistoryAssistant?.toolUses || []).map((tu) => tu.toolUseId).filter(Boolean));
  const validCurrentToolResults = combinedToolResults.filter(
    (tr) => tr?.toolUseId && lastValidToolUseIds.has(tr.toolUseId)
  );

  // If history contains toolUses but client omitted body.tools, synthesize
  // minimal toolSpecifications so Kiro does not reject with TOOL_CONFIG_MISSING.
  if (tools.length === 0) {
    const seenToolNames = new Set();
    for (const entry of normalizedHistory) {
      const toolUses = entry?.assistantResponseMessage?.toolUses;
      if (!Array.isArray(toolUses)) continue;
      for (const tu of toolUses) {
        if (!tu?.name || seenToolNames.has(tu.name)) continue;
        seenToolNames.add(tu.name);
        tools.push({
          toolSpecification: {
            name: tu.name,
            description: "Tool provided by the client.",
            inputSchema: { json: { type: "object", properties: {} } },
          },
        });
      }
    }
  }

  const currentMessageContext = {};
  if (tools.length > 0) currentMessageContext.tools = tools;
  if (validCurrentToolResults.length > 0) currentMessageContext.toolResults = validCurrentToolResults;

  const conversationState = {
    conversationId: randomUUID(),
    currentMessage: {
      userInputMessage: {
        // Do not fabricate a conversational greeting. The explicit marker
        // keeps Kiro's required content field valid while preserving the fact
        // that this turn had no user text.
        content: nonEmptyText(currentUserText, validCurrentToolResults.length > 0 ? "[tool result]" : EMPTY_USER_CONTENT),
        modelId: resolvedModelId,
        origin: "KIRO_CLI",
        ...(Object.keys(currentMessageContext).length > 0 ? { userInputMessageContext: currentMessageContext } : {}),
      },
    },
    chatTriggerType: "MANUAL",
  };

  if (normalizedHistory.length > 0) {
    conversationState.history = normalizedHistory;
  }

  const payload = { conversationState };
  if (profileArn) {
    payload.profileArn = profileArn;
  }

  return payload;
}

/**
 * Buffer leading assistant text just enough to strip the synthetic `[tool call]`
 * placeholder when the model mimics it from conversation history, without
 * altering normal prose or mid-sentence occurrences.
 */
function createLeadingMarkerFilter(marker = TOOL_ONLY_ASSISTANT_CONTENT) {
  let buffer = "";
  let settled = false;

  const isExactMarkerOnly = (text) => text.trim() === marker;

  return {
    push(chunkText) {
      if (settled) return chunkText;
      buffer += chunkText;
      const trimmedStart = buffer.replace(/^\s+/, "");
      if (!trimmedStart) return "";
      if (marker.startsWith(trimmedStart)) return "";
      if (trimmedStart.startsWith(marker)) {
        const nextChar = trimmedStart[marker.length];
        if (/\s/.test(nextChar)) {
          const rest = trimmedStart.slice(marker.length).replace(/^\s+/, "");
          buffer = "";
          settled = true;
          return rest;
        }
      }
      const out = buffer;
      buffer = "";
      settled = true;
      return out;
    },
    flushOnToolUse() {
      const pending = isExactMarkerOnly(buffer) ? "" : buffer;
      buffer = "";
      settled = false;
      return pending;
    },
    flushEnd() {
      const pending = isExactMarkerOnly(buffer) ? "" : buffer;
      buffer = "";
      settled = true;
      return pending;
    },
  };
}

/**
 * Transform binary AWS EventStream from Kiro into OpenAI SSE chunks
 */
export function createKiroToOpenAITransformStream(model = "kiro", opts = {}) {
  let pendingBuffer = new Uint8Array(0);
  const textEncoder = new TextEncoder();
  const responseId = `chatcmpl-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const created = Math.floor(Date.now() / 1000);
  const nameMap = opts?.nameMap instanceof Map ? opts.nameMap : null;
  const markerFilter = createLeadingMarkerFilter();

  let currentToolIndex = 0;
  const toolCallById = new Map();

  const enqueueContent = (controller, text) => {
    if (!text) return;
    const openAIChunk = {
      id: responseId,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [
        {
          index: 0,
          delta: { content: text },
          finish_reason: null,
        },
      ],
    };
    controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(openAIChunk)}\n\n`));
  };

  return new TransformStream({
    transform(chunk, controller) {
      let combined;
      if (chunk instanceof Uint8Array) {
        combined = new Uint8Array(pendingBuffer.length + chunk.length);
        combined.set(pendingBuffer, 0);
        combined.set(chunk, pendingBuffer.length);
      } else {
        const bytes = new Uint8Array(chunk);
        combined = new Uint8Array(pendingBuffer.length + bytes.length);
        combined.set(pendingBuffer, 0);
        combined.set(bytes, pendingBuffer.length);
      }

      const { events, remainder } = decodeEventStreamBuffer(combined);
      pendingBuffer = remainder;

      for (const ev of events) {
        const payload = ev.payload;
        if (!payload) continue;

        // assistantResponseEvent
        const content = payload.assistantResponseEvent?.content
          ?? (ev.eventType === "assistantResponseEvent" ? payload.content : undefined);
        if (typeof content === "string" && content.length > 0) {
          enqueueContent(controller, markerFilter.push(content));
        }

        // reasoningContentEvent
        const reasoning = payload.reasoningContentEvent?.text
          ?? (ev.eventType === "reasoningContentEvent" ? payload.text : undefined);
        if (typeof reasoning === "string" && reasoning.length > 0) {
          const reasoningChunk = {
            id: responseId,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [
              {
                index: 0,
                delta: { reasoning_content: reasoning },
                finish_reason: null,
              },
            ],
          };
          controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(reasoningChunk)}\n\n`));
        }

        // toolUseEvent: Kiro streams one tool call across several fragments that
        // share a toolUseId. Fragments are merged by id into a single OpenAI
        // tool call: the first fragment opens it, later ones append arguments.
        const t = payload.toolUseEvent ?? (ev.eventType === "toolUseEvent" ? payload : null);
        if (t) {
          enqueueContent(controller, markerFilter.flushOnToolUse());
          const toolCallId = t.toolUseId || `call_${randomUUID().slice(0, 8)}`;
          const rawName = t.name || "";
          const restoredName = nameMap?.get(rawName) || rawName;
          // Stop/intermediate fragments can omit `input`; only fragments that
          // carry one append to the argument buffer.
          const fragment = t.input === undefined ? "" : typeof t.input === "string" ? t.input : JSON.stringify(t.input);
          let entry = toolCallById.get(toolCallId);
          if (!entry) {
            entry = { index: currentToolIndex++, args: "" };
            toolCallById.set(toolCallId, entry);
            const openAIChunk = {
              id: responseId,
              object: "chat.completion.chunk",
              created,
              model,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: entry.index,
                        id: toolCallId,
                        type: "function",
                        function: { name: restoredName, arguments: "" },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            };
            controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(openAIChunk)}\n\n`));
          }
          if (fragment) {
            entry.args += fragment;
            const deltaChunk = {
              id: responseId,
              object: "chat.completion.chunk",
              created,
              model,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [{ index: entry.index, function: { arguments: fragment } }],
                  },
                  finish_reason: null,
                },
              ],
            };
            controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(deltaChunk)}\n\n`));
          }
        }
      }
    },
    flush(controller) {
      enqueueContent(controller, markerFilter.flushEnd());
      const finalChunk = {
        id: responseId,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [
          {
            index: 0,
            delta: {},
            finish_reason: currentToolIndex > 0 ? "tool_calls" : "stop",
          },
        ],
      };
      controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(finalChunk)}\n\ndata: [DONE]\n\n`));
    },
  });
}

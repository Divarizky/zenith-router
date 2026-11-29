/**
 * Caveman System Prompt Compaction Injector.
 *
 * Exported surface here exists for the unit tests of this pure function. The
 * pipeline entry point is `applyTokenSaver` in tokenSaver.js: production opts
 * into Caveman through `tokenSaverOptions(settings).caveman`, never by calling
 * these functions directly.
 */

import { FORMATS } from "../translator/formats.js";

export const CAVEMAN_PROMPT =
  "Respond with high technical density and minimal filler. Omit conversational pleasantries, repetition, and preamble. State facts, solutions, code, and direct answers plainly.";

/** True when the complete Caveman prompt is already present. */
export function hasCaveman(text) {
  return typeof text === "string" && text.includes(CAVEMAN_PROMPT);
}

function appendPrompt(content) {
  if (typeof content === "string") return `${content}\n\n${CAVEMAN_PROMPT}`;
  if (Array.isArray(content)) return [...content, { type: "text", text: CAVEMAN_PROMPT }];
  return CAVEMAN_PROMPT;
}

function contentHasCaveman(content) {
  if (typeof content === "string") return hasCaveman(content);
  if (Array.isArray(content)) {
    return content.some((part) => hasCaveman(typeof part === "string" ? part : part?.text));
  }
  return false;
}

function isInstructionMessage(message) {
  return message?.role === "system" || message?.role === "developer";
}

function injectOpenAI(body) {
  if (!Array.isArray(body.messages)) return body;

  const messages = [...body.messages];
  const instructionMessages = messages.filter(isInstructionMessage);
  if (instructionMessages.some((message) => contentHasCaveman(message.content))) return body;

  const instructionIdx = messages.findIndex(isInstructionMessage);
  if (instructionIdx === -1) {
    messages.unshift({ role: "system", content: CAVEMAN_PROMPT });
  } else {
    const message = messages[instructionIdx];
    messages[instructionIdx] = {
      ...message,
      content: appendPrompt(message.content),
    };
  }

  return { ...body, messages };
}

function injectClaude(body) {
  if (typeof body.system === "string") {
    if (hasCaveman(body.system)) return body;
    return { ...body, system: appendPrompt(body.system) };
  }

  if (Array.isArray(body.system)) {
    if (body.system.some((block) => contentHasCaveman(block?.text))) return body;
    return {
      ...body,
      system: [...body.system, { type: "text", text: CAVEMAN_PROMPT }],
    };
  }

  return { ...body, system: CAVEMAN_PROMPT };
}

function injectResponses(body) {
  if (typeof body.instructions === "string") {
    if (hasCaveman(body.instructions)) return body;
    return { ...body, instructions: appendPrompt(body.instructions) };
  }

  // Responses requests commonly carry the user turn in `input` and omit
  // instructions altogether. Add the system-level instruction without
  // rewriting input.
  if (Object.prototype.hasOwnProperty.call(body, "input")) {
    return { ...body, instructions: CAVEMAN_PROMPT };
  }

  return { ...body, instructions: CAVEMAN_PROMPT };
}

function geminiValueHasCaveman(value) {
  if (typeof value === "string") return hasCaveman(value);
  return contentHasCaveman(value?.parts);
}

function appendGeminiPrompt(value) {
  if (typeof value === "string") return appendPrompt(value);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const parts = Array.isArray(value.parts) ? value.parts : [];
    return { ...value, parts: [...parts, { text: CAVEMAN_PROMPT }] };
  }
  return { parts: [{ text: CAVEMAN_PROMPT }] };
}

function injectGemini(body) {
  const hasCamelCase = Object.prototype.hasOwnProperty.call(body, "systemInstruction");
  const hasSnakeCase = Object.prototype.hasOwnProperty.call(body, "system_instruction");
  const key = hasCamelCase ? "systemInstruction" : hasSnakeCase ? "system_instruction" : "systemInstruction";

  if (geminiValueHasCaveman(body.systemInstruction) || geminiValueHasCaveman(body.system_instruction)) {
    return body;
  }

  return { ...body, [key]: appendGeminiPrompt(body[key]) };
}

/** Inject Caveman prompt into a supported request body without mutating it. */
export function injectCaveman(body, format = FORMATS.OPENAI) {
  if (!body || typeof body !== "object") return body;

  switch (format) {
    case FORMATS.CLAUDE:
      return injectClaude(body);
    case FORMATS.OPENAI:
      return injectOpenAI(body);
    case FORMATS.OPENAI_RESPONSES:
      return injectResponses(body);
    case FORMATS.GEMINI:
      return injectGemini(body);
    default:
      return body;
  }
}

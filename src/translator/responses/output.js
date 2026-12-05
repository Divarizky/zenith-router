import { randomUUID } from "node:crypto";
import { customToolInputFromArguments, shouldEmitCustom, responsesText } from "./shared.js";

/**
 * The `output` array of a non-streaming Responses API reply, built from a Chat
 * Completions message: its text as a message item, each tool call as a
 * function_call item.
 */
export function openAIMessageToResponsesOutput(message, opts = {}) {
  const output = [];
  const explicitSet = opts.customToolNames instanceof Set ? opts.customToolNames : null;
  const text = typeof message?.content === "string" ? message.content : responsesText(message?.content);
  const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];

  if (text || toolCalls.length === 0) {
    output.push({
      type: "message",
      id: `msg_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text: text || "", annotations: [] }],
    });
  }
  for (const call of toolCalls) {
    const args = call.function?.arguments;
    const name = call.function?.name || "unknown";
    const callId = call.id || `call_${randomUUID().slice(0, 8)}`;
    if (shouldEmitCustom(name, explicitSet)) {
      output.push({
        type: "custom_tool_call",
        id: `ctc_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
        call_id: callId,
        name,
        input: customToolInputFromArguments(typeof args === "string" ? args : JSON.stringify(args || {})),
        status: "completed",
      });
      continue;
    }
    output.push({
      type: "function_call",
      id: `fc_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
      call_id: callId,
      name,
      arguments: typeof args === "string" ? args : JSON.stringify(args || {}),
      status: "completed",
    });
  }
  return output;
}

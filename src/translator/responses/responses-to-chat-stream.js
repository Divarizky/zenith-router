import { randomUUID } from "node:crypto";

/**
 * Transform Responses API SSE events to standard OpenAI Chat Completion chunks
 */
export function createResponsesToOpenAITransformStream(model = "codex") {
  let buffer = "";
  const textDecoder = new TextDecoder();
  const textEncoder = new TextEncoder();
  const responseId = `chatcmpl-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const created = Math.floor(Date.now() / 1000);

  let currentToolCallIndex = 0;
  let activeToolCallId = null;

  return new TransformStream({
    transform(chunk, controller) {
      buffer += textDecoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      consumeLines(lines, controller);
    },
    flush(controller) {
      // Sisa buffer tanpa newline di akhir stream ikut diproses.
      buffer += textDecoder.decode();
      const rest = buffer;
      buffer = "";
      if (rest) consumeLines([rest], controller);
      controller.enqueue(textEncoder.encode("data: [DONE]\n\n"));
    },
  });

  function consumeLines(lines, controller) {
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed.startsWith("data:")) {
          const dataStr = trimmed.slice(5).trim();
          if (!dataStr || dataStr === "[DONE]") {
            continue;
          }

          try {
            const parsed = JSON.parse(dataStr);
            const type = parsed.type;

            // Output text delta. Only the explicit text event becomes content;
            // the untyped fallback exists for providers that omit the type.
            // Reasoning and custom tool input deltas never become content.
            if (
              type === "response.output_text.delta" ||
              (typeof type === "undefined" && typeof parsed.delta === "string")
            ) {
              const textDelta = parsed.delta || parsed.text || "";
              const openAIChunk = {
                id: responseId,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [
                  {
                    index: 0,
                    delta: { content: textDelta },
                    finish_reason: null,
                  },
                ],
              };
              controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(openAIChunk)}\n\n`));
            }

            // Reasoning summary text reaches chat clients as reasoning_content.
            if (type === "response.reasoning_summary_text.delta" && typeof parsed.delta === "string") {
              const reasoningChunk = {
                id: responseId,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [{ index: 0, delta: { reasoning_content: parsed.delta }, finish_reason: null }],
              };
              controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(reasoningChunk)}\n\n`));
            }

            // Function call or custom tool call item added (name + call_id)
            if (
              type === "response.output_item.added" &&
              (parsed.item?.type === "function_call" || parsed.item?.type === "custom_tool_call")
            ) {
              activeToolCallId = parsed.item.call_id || parsed.item.id || `call_${randomUUID().slice(0, 8)}`;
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
                          index: currentToolCallIndex,
                          id: activeToolCallId,
                          type: "function",
                          function: {
                            name: parsed.item.name || "",
                            arguments: "",
                          },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              };
              controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(openAIChunk)}\n\n`));
            }

            // Function call arguments delta and custom tool input delta both
            // feed the chat tool_call arguments stream.
            if (type === "response.function_call_arguments.delta" || type === "response.custom_tool_call_input.delta") {
              const argDelta = parsed.delta || "";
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
                          index: currentToolCallIndex,
                          function: {
                            arguments: argDelta,
                          },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              };
              controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(openAIChunk)}\n\n`));
            }

            if (
              type === "response.output_item.done" &&
              (parsed.item?.type === "function_call" || parsed.item?.type === "custom_tool_call")
            ) {
              currentToolCallIndex++;
              activeToolCallId = null;
            }

            // Completed response
            if (type === "response.completed" || type === "response.done") {
              const resp = parsed.response || parsed;
              const usage = resp.usage || {};
              const inputTokens = usage.input_tokens || usage.prompt_tokens || 0;
              const outputTokens = usage.output_tokens || usage.completion_tokens || 0;
              const cached = usage.input_tokens_details?.cached_tokens;
              const reasoning = usage.output_tokens_details?.reasoning_tokens;

              const openAIChunk = {
                id: responseId,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [
                  {
                    index: 0,
                    delta: {},
                    finish_reason: currentToolCallIndex > 0 ? "tool_calls" : "stop",
                  },
                ],
                usage: {
                  prompt_tokens: inputTokens,
                  completion_tokens: outputTokens,
                  total_tokens: inputTokens + outputTokens,
                  ...(typeof cached === "number" ? { prompt_tokens_details: { cached_tokens: cached } } : {}),
                  ...(typeof reasoning === "number" ? { completion_tokens_details: { reasoning_tokens: reasoning } } : {}),
                },
              };
              controller.enqueue(textEncoder.encode(`data: ${JSON.stringify(openAIChunk)}\n\n`));
            }
          } catch {}
        }
      }
  }
}

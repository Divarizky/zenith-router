import test from "node:test";
import assert from "node:assert/strict";
import {
  openaiToKiroRequest,
  normalizeKiroToolSpecs,
  createKiroToOpenAITransformStream,
} from "../src/translator/kiro.js";

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeEventStreamFrame(eventType, payloadObj) {
  const enc = new TextEncoder();
  const typeBytes = enc.encode(eventType);
  const headerNameBytes = enc.encode(":event-type");
  // Header format: nameLen(1) + name + type(7 = string) + strLen(2) + value
  const headers = new Uint8Array(1 + headerNameBytes.length + 1 + 2 + typeBytes.length);
  let offset = 0;
  headers[offset++] = headerNameBytes.length;
  headers.set(headerNameBytes, offset);
  offset += headerNameBytes.length;
  headers[offset++] = 7;
  headers[offset++] = (typeBytes.length >> 8) & 0xff;
  headers[offset++] = typeBytes.length & 0xff;
  headers.set(typeBytes, offset);

  const payloadBytes = enc.encode(JSON.stringify(payloadObj));
  const totalLen = 12 + headers.length + payloadBytes.length + 4;
  const frame = new Uint8Array(totalLen);
  const view = new DataView(frame.buffer);

  view.setUint32(0, totalLen, false);
  view.setUint32(4, headers.length, false);
  view.setUint32(8, crc32(frame.subarray(0, 8)), false);
  frame.set(headers, 12);
  frame.set(payloadBytes, 12 + headers.length);
  view.setUint32(totalLen - 4, crc32(frame.subarray(0, totalLen - 4)), false);
  return frame;
}

async function runStream(frames, model = "kiro-test", opts = {}) {
  const stream = createKiroToOpenAITransformStream(model, opts);
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  const chunks = [];
  const readAll = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(new TextDecoder().decode(value));
    }
  })();

  for (const frame of frames) {
    await writer.write(frame);
  }
  await writer.close();
  await readAll;

  return chunks
    .join("")
    .split("\n\n")
    .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.slice(6)));
}

test("Kiro stream parser decodes flat assistantResponseEvent, reasoningContentEvent, and toolUseEvent", async () => {
  const nameMap = new Map([["fs_read_file", "fs.read_file"]]);
  const frames = [
    encodeEventStreamFrame("reasoningContentEvent", { text: "Thinking..." }),
    encodeEventStreamFrame("assistantResponseEvent", { content: "Let me check." }),
    encodeEventStreamFrame("toolUseEvent", { toolUseId: "call_1", name: "fs_read_file", input: "{\"path\":" }),
    encodeEventStreamFrame("toolUseEvent", { toolUseId: "call_1", input: "\"README.md\"}", stop: true }),
  ];

  const events = await runStream(frames, "kiro-test", { nameMap });
  assert.equal(events[0].choices[0].delta.reasoning_content, "Thinking...");
  assert.equal(events[1].choices[0].delta.content, "Let me check.");
  assert.equal(events[2].choices[0].delta.tool_calls[0].function.name, "fs.read_file");
  assert.equal(events[2].choices[0].delta.tool_calls[0].id, "call_1");
  assert.equal(events[3].choices[0].delta.tool_calls[0].function.arguments, "{\"path\":");
  assert.equal(events[4].choices[0].delta.tool_calls[0].function.arguments, "\"README.md\"}");
  assert.equal(events[5].choices[0].finish_reason, "tool_calls");
});

test("normalizeKiroToolSpecs sanitizes >64 char names, dots, duplicates, and empty schemas", () => {
  const longName = "a".repeat(70);
  const { tools, originalToSanitized } = normalizeKiroToolSpecs([
    { type: "function", function: { name: "fs.read_file", description: " ", parameters: {} } },
    { type: "function", function: { name: "fs_read_file", description: "Duplicate sanitized name" } },
    { type: "function", function: { name: longName, description: "Long name" } },
  ]);

  assert.equal(tools.length, 3);
  assert.equal(tools[0].toolSpecification.name, "fs_read_file");
  assert.equal(tools[0].toolSpecification.description, "Tool provided by the client.");
  assert.deepEqual(tools[0].toolSpecification.inputSchema.json, { type: "object", properties: {} });

  assert.equal(tools[1].toolSpecification.name, "fs_read_file_2");
  assert.equal(tools[2].toolSpecification.name.length, 64);
  assert.equal(originalToSanitized.get("fs.read_file"), "fs_read_file");
  assert.equal(originalToSanitized.get("fs_read_file"), "fs_read_file_2");
});

test("openaiToKiroRequest preserves multi-step tool loop alternation without merging assistant turns", () => {
  const req = openaiToKiroRequest({
    model: "claude-sonnet-4",
    tools: [{ type: "function", function: { name: "fs.read", description: "Read", parameters: {} } }],
    messages: [
      { role: "user", content: "Check files" },
      { role: "assistant", content: "", tool_calls: [{ id: "tc_1", type: "function", function: { name: "fs.read", arguments: "{\"p\":\"a\"}" } }] },
      { role: "tool", tool_call_id: "tc_1", content: "file a" },
      { role: "assistant", content: "", tool_calls: [{ id: "tc_2", type: "function", function: { name: "fs.read", arguments: "{\"p\":\"b\"}" } }] },
      { role: "tool", tool_call_id: "tc_2", content: "file b" },
    ],
  }, "claude-sonnet-4");

  const history = req.conversationState.history;
  assert.equal(history.length, 4);
  assert.ok(history[0].userInputMessage);
  assert.equal(history[1].assistantResponseMessage.toolUses[0].name, "fs_read");
  assert.equal(history[2].userInputMessage.userInputMessageContext.toolResults[0].toolUseId, "tc_1");
  assert.equal(history[3].assistantResponseMessage.toolUses[0].toolUseId, "tc_2");

  const current = req.conversationState.currentMessage.userInputMessage;
  assert.equal(current.userInputMessageContext.toolResults[0].toolUseId, "tc_2");
});

test("openaiToKiroRequest merges currentUserContext.toolResults with trailing tool results", () => {
  const req = openaiToKiroRequest({
    model: "claude-sonnet-4",
    messages: [
      { role: "user", content: "Start" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "tc_1", type: "function", function: { name: "t1", arguments: "{}" } },
          { id: "tc_2", type: "function", function: { name: "t2", arguments: "{}" } },
        ],
      },
      { role: "tool", tool_call_id: "tc_1", content: "res1" },
      { role: "user", content: "Continue" },
      { role: "tool", tool_call_id: "tc_2", content: "res2" },
    ],
  }, "claude-sonnet-4");

  const current = req.conversationState.currentMessage.userInputMessage;
  const ids = current.userInputMessageContext.toolResults.map((r) => r.toolUseId);
  assert.deepEqual(ids, ["tc_1", "tc_2"]);
  assert.equal(current.userInputMessageContext.tools.length, 2);
});

test("Kiro stream strips leaked [tool call] placeholder before tool calls (including split chunks)", async () => {
  const frames = [
    encodeEventStreamFrame("assistantResponseEvent", { content: " [tool" }),
    encodeEventStreamFrame("assistantResponseEvent", { content: " call]\n\n" }),
    encodeEventStreamFrame("toolUseEvent", { toolUseId: "call_1", name: "bash", input: "{\"cmd\":\"ls\"}" }),
    encodeEventStreamFrame("assistantResponseEvent", { content: "[tool call]" }),
    encodeEventStreamFrame("toolUseEvent", { toolUseId: "call_2", name: "bash", input: "{\"cmd\":\"pwd\"}" }),
  ];

  const events = await runStream(frames, "kiro-test");
  const textContent = events
    .map((e) => e.choices?.[0]?.delta?.content || "")
    .join("");
  assert.equal(textContent, "");

  const toolCalls = events.flatMap((e) => e.choices?.[0]?.delta?.tool_calls || []);
  assert.equal(toolCalls.filter((tc) => tc.id).length, 2);
  assert.equal(events.at(-1).choices[0].finish_reason, "tool_calls");
});

test("Kiro stream strips leading [tool call] before prose but preserves mid-sentence [tool call] and partial prefixes", async () => {
  const leadingThenProse = await runStream([
    encodeEventStreamFrame("assistantResponseEvent", { content: "[tool call]\n\nChecking now." }),
  ]);
  assert.equal(
    leadingThenProse.map((e) => e.choices?.[0]?.delta?.content || "").join(""),
    "Checking now."
  );

  const midSentence = await runStream([
    encodeEventStreamFrame("assistantResponseEvent", { content: "The literal [tool call] token stays." }),
  ]);
  assert.equal(
    midSentence.map((e) => e.choices?.[0]?.delta?.content || "").join(""),
    "The literal [tool call] token stays."
  );

  const partialPrefix = await runStream([
    encodeEventStreamFrame("assistantResponseEvent", { content: "[tool" }),
  ]);
  assert.equal(
    partialPrefix.map((e) => e.choices?.[0]?.delta?.content || "").join(""),
    "[tool"
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import { parseToolCallPayload, parseZenithToolCalls, createToolCallStreamParser, createTurnCollector, mapAcpUsage } from "../src/services/antigravityAcp/response.js";

test("ACP tool payload tolerates literal newlines in strings and trailing garbage", () => {
  const call = parseToolCallPayload('{"name":"read","arguments":{"path":"/tmp/project/src/\n  main.kt"}}濾');
  assert.equal(call.function.name, "read");
  assert.equal(call.function.arguments, '{"path":"/tmp/project/src/\\n  main.kt"}');
});

test("non-stream Zenith parser extracts balanced JSON and reports malformed blocks", () => {
  const parsed = parseZenithToolCalls('before <zenith_tool_call>{"name":"read","arguments":{"limit":100}}濾</zenith_tool_call> after');
  assert.equal(parsed.text, "before  after");
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].function.name, "read");
  assert.equal(parsed.malformed, false);

  const malformed = parseZenithToolCalls('before <zenith_tool_call>{"name":"read"}');
  assert.equal(malformed.malformed, true);
  assert.equal(malformed.text, "before ");
});

test("maps ACP usage and usage_update notifications", () => {
  assert.deepEqual(mapAcpUsage({ inputTokens: 10, outputTokens: 4, thoughtTokens: 2, cachedReadTokens: 3, cachedWriteTokens: 1 }), { inputTokens: 10, outputTokens: 4, reasoningTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1 });
  const collector = createTurnCollector("s");
  collector.onUpdate({ sessionId: "s", update: { sessionUpdate: "usage_update", usage: { inputTokens: 20, outputTokens: 5, cachedReadTokens: 7 } } });
  collector.addUsage({ inputTokens: 15, outputTokens: 8, cachedWriteTokens: 2 });
  assert.deepEqual(collector.usage(), { inputTokens: 20, outputTokens: 8, reasoningTokens: 0, cacheReadTokens: 7, cacheWriteTokens: 2 });
});

test("stream parser reports unclosed and invalid tool-call tags without leaking XML", () => {
  const text = [];
  const malformed = [];
  const calls = [];
  const parser = createToolCallStreamParser({ onText: value => text.push(value), onToolCall: value => calls.push(value), onMalformed: () => malformed.push(true) });
  parser.push('answer <zenith_tool_call>{"name":"read","arguments":{"path":"a\n b"}}濾</zenith_tool_call>');
  parser.flush();
  assert.equal(text.join(""), "answer ");
  assert.equal(calls.length, 1);
  assert.equal(malformed.length, 0);

  const unclosedText = [];
  const unclosed = createToolCallStreamParser({ onText: value => unclosedText.push(value), onMalformed: () => malformed.push(true) });
  unclosed.push('answer <zenith_tool_call>{"name":"read"}');
  unclosed.flush();
  assert.equal(unclosedText.join(""), "answer ");
  assert.equal(malformed.length, 1);
});

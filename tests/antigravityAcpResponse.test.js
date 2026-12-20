import test from "node:test";
import assert from "node:assert/strict";
import { parseToolCallPayload, parseZenithToolCalls, createToolCallStreamParser, createTurnCollector, mapAcpUsage, stripLeakedToolResults } from "../src/services/antigravityAcp/response.js";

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
  assert.deepEqual(mapAcpUsage({ inputTokens: 10, outputTokens: 4, thoughtTokens: 2, cachedReadTokens: 3, cachedWriteTokens: 1 }), { inputTokens: 14, outputTokens: 4, reasoningTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1 });
  const collector = createTurnCollector("s");
  collector.onUpdate({ sessionId: "s", update: { sessionUpdate: "usage_update", usage: { inputTokens: 20, outputTokens: 5, cachedReadTokens: 7 } } });
  collector.addUsage({ inputTokens: 15, outputTokens: 8, cachedWriteTokens: 2 });
  assert.deepEqual(collector.usage(), { inputTokens: 27, outputTokens: 8, reasoningTokens: 0, cacheReadTokens: 7, cacheWriteTokens: 2 });
});

test("strips leaked tool results in chunk-split streams, including typo closing tags", () => {
  for (const closing of ["</zenith_tool_result>", "</zenith_tool_call>"]) {
    const text = [];
    const parser = createToolCallStreamParser({ onText: value => text.push(value) });
    const input = `before\ntool_result:\n<zenith_tool_result id="call_abc">output${closing}after`;
    for (let i = 0; i < input.length; i += 2) parser.push(input.slice(i, i + 2));
    parser.flush();
    assert.equal(text.join(""), "before\nafter");
  }
  const normal = [];
  const parser = createToolCallStreamParser({ onText: value => normal.push(value) });
  for (const chunk of ["tool_result", ": just text"]) parser.push(chunk);
  parser.flush();
  assert.equal(normal.join(""), "tool_result: just text");
  assert.equal(stripLeakedToolResults('x\ntool_result:\n<zenith_tool_result id="x">bad</zenith_tool_result>after'), "xafter");
});

test("parses tool calls before stripping subsequent leaked results", () => {
  const text = [];
  const calls = [];
  const parser = createToolCallStreamParser({ onText: value => text.push(value), onToolCall: value => calls.push(value) });
  const input = '<zenith_tool_call>{"name":"read","arguments":{}}</zenith_tool_call><zenith_tool_result id="x">bad</zenith_tool_result>after';
  for (let i = 0; i < input.length; i += 3) parser.push(input.slice(i, i + 3));
  parser.flush();
  assert.equal(calls.length, 1);
  assert.equal(text.join(""), "after");
});

test("stream parser suppresses monologue before tool calls", () => {
  const text = [];
  const calls = [];
  const parser = createToolCallStreamParser({ onText: value => text.push(value), onToolCall: value => calls.push(value) });
  const input = "assistant: Let me inspect this first. <zenith_tool_call>{\"name\":\"read\",\"arguments\":{}}</zenith_tool_call>";
  for (let i = 0; i < input.length; i += 2) parser.push(input.slice(i, i + 2));
  parser.flush();
  assert.equal(calls.length, 1);
  assert.equal(text.join(""), "");
  assert.equal(parseZenithToolCalls(input).text, "Let me inspect this first.");
});

test("stream parser reports unclosed and invalid tool-call tags without leaking XML", () => {
  const text = [];
  const malformed = [];
  const calls = [];
  const parser = createToolCallStreamParser({ onText: value => text.push(value), onToolCall: value => calls.push(value), onMalformed: () => malformed.push(true) });
  parser.push('answer <zenith_tool_call>{"name":"read","arguments":{"path":"a\n b"}}濾</zenith_tool_call>');
  parser.flush();
  assert.equal(text.join(""), "");
  assert.equal(calls.length, 1);
  assert.equal(malformed.length, 0);

  const unclosedText = [];
  const unclosed = createToolCallStreamParser({ onText: value => unclosedText.push(value), onMalformed: () => malformed.push(true) });
  unclosed.push('answer <zenith_tool_call>{"name":"read"}');
  unclosed.flush();
  assert.equal(unclosedText.join(""), "answer ");
  assert.equal(malformed.length, 1);
});

test("non-stream Zenith parser strips leaked assistant role prefixes without breaking prose", () => {
  const open = String.fromCharCode(60) + "zenith_tool_call";
  const close = String.fromCharCode(60) + "/zenith_tool_call>";
  const onlyRole = parseZenithToolCalls("assistant: \n\n\nassistant: \n\nassistant: " + open + ">{\"name\":\"read\",\"arguments\":{}}" + close);
  assert.equal(onlyRole.text, "");
  assert.equal(onlyRole.toolCalls.length, 1);

  const withProse = parseZenithToolCalls("assistant: Here is the result.\nThe label assistant: mid-line stays intact.");
  assert.equal(withProse.text, "Here is the result.\nThe label assistant: mid-line stays intact.");
});

test("stream parser strips chunk-split assistant role prefixes around tool calls", () => {
  const open = String.fromCharCode(60) + "zenith_tool_call>";
  const close = String.fromCharCode(60) + "/zenith_tool_call>";
  const text = [];
  const calls = [];
  const parser = createToolCallStreamParser({ onText: value => text.push(value), onToolCall: value => calls.push(value) });
  const input = "assistant: \n\n\nassistant: " + open + "{\"name\":\"read\",\"arguments\":{}}" + close + "\nassistant: \n" + open + "{\"name\":\"bash\",\"arguments\":{}}" + close;
  for (let i = 0; i < input.length; i += 2) parser.push(input.slice(i, i + 2));
  parser.flush();
  assert.equal(calls.length, 2);
  assert.equal(text.join("").trim(), "");

  const prose = [];
  const proseParser = createToolCallStreamParser({ onText: value => prose.push(value) });
  const proseInput = "assistant: Answer with assistant: mid-line intact.";
  for (let i = 0; i < proseInput.length; i += 3) proseParser.push(proseInput.slice(i, i + 3));
  proseParser.flush();
  assert.equal(prose.join(""), "Answer with assistant: mid-line intact.");
});

test("ACP tool payload repairs invalid single backslashes and trailing commas", () => {
  const regexCall = parseToolCallPayload('{"name":"grep","arguments":{"pattern":"foo\\d+\\s+bar",},}');
  assert.ok(regexCall);
  assert.equal(regexCall.function.name, "grep");
  assert.deepEqual(JSON.parse(regexCall.function.arguments), { pattern: "foo\\d+\\s+bar" });
});

test("non-stream Zenith parser matches tags case-insensitively", () => {
  const parsed = parseZenithToolCalls('before <ZENITH_TOOL_CALL>{"name":"read","arguments":{"limit":10}}</ZENITH_TOOL_CALL> after');
  assert.equal(parsed.malformed, false);
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].function.name, "read");
});

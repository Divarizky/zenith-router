import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAcpChatRequest } from "../src/services/antigravityAcp/request.js";

const base = { model: "test", messages: [{ role: "user", content: "hello" }] };

test("normalizes supported roles, text parts, reasoning and safe ignored fields", () => {
  assert.deepEqual(normalizeAcpChatRequest({
    ...base,
    temperature: 0.2,
    reasoning: { effort: "high" },
    messages: [
      { role: "developer", content: "guide", name: "ignored" },
      { role: "user", content: [{ type: "text", text: "one" }, { type: "input_text", text: "two" }] },
    ],
  }), {
    ok: true,
    promptText: "<client_instructions>\nguide\n</client_instructions>\n\nuser: one\ntwo",
    promptBlocks: [{ type: "text", text: "<client_instructions>\nguide\n</client_instructions>\n\nuser: one\ntwo" }],
    hasImages: false,
    ignoredParams: ["temperature"],
    hasTools: false,
    systemPromptAppend: "",
    clientSystemPromptAppend: "<client_instructions>\nguide\n</client_instructions>",
    toolSystemPromptAppend: "",
  });
});

test("rejects unsupported request options and multimodal content with distinct codes", () => {
  for (const body of [
    { ...base, tools: [{ type: "function" }] },
    { ...base, tools: [{ type: "function", function: { name: "ping" } }], tool_choice: { type: "function", function: { name: "missing" } } },
    { ...base, n: 2 },
    { ...base, response_format: { type: "invalid_format" } },
    { ...base, messages: [{ role: "tool", content: "x" }] },
  ]) assert.equal(normalizeAcpChatRequest(body).code, "acp_unsupported_request");
  for (const type of ["input_audio", "file"]) {
    assert.equal(normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: [{ type }] }] }).code, "acp_unsupported_content");
  }
  assert.equal(normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.test/image.png" } }] }] }).code, "acp_unsupported_content");
});

test("normalizes image_url and input_image blocks, including image-only messages", () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const result = normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: [{ type: "text", text: "describe" }, { type: "image_url", image_url: { url: image } }] }] });
  assert.equal(result.ok, true);
  assert.equal(result.hasImages, true);
  assert.deepEqual(result.promptBlocks, [
    { type: "text", text: "user: describe" },
    { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
  ]);
  const input = normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: [{ type: "input_image", url: "data:image/jpeg;base64,/9j/4AAQ" }] }] });
  assert.equal(input.ok, true);
  assert.deepEqual(input.promptBlocks, [{ type: "text", text: "user:" }, { type: "image", data: "/9j/4AAQ", mimeType: "image/jpeg" }]);
});

test("skips empty messages, permits text-only OpenAI options, and enforces prompt byte limit", () => {
  const accepted = normalizeAcpChatRequest({ ...base, response_format: { type: "text" }, modalities: ["text"], n: 1, logprobs: false, messages: [{ role: "system", content: null }, ...base.messages] });
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.ignoredParams, ["n", "logprobs", "response_format", "modalities"]);
  assert.equal(normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: "x".repeat(2 * 1024 * 1024 + 1) }] }).code, "acp_unsupported_request");
});

test("gracefully downgrades json_object and json_schema response_format to prompt instructions", () => {
  const jsonObjectRes = normalizeAcpChatRequest({
    ...base,
    response_format: { type: "json_object" },
  });
  assert.equal(jsonObjectRes.ok, true);
  assert.match(jsonObjectRes.clientSystemPromptAppend, /valid JSON only/i);
  assert.match(jsonObjectRes.clientSystemPromptAppend, /markdown code fences/i);
  assert.match(jsonObjectRes.promptText, /valid JSON only/i);

  const schema = {
    type: "object",
    properties: { title: { type: "string" } },
    required: ["title"],
  };
  const jsonSchemaRes = normalizeAcpChatRequest({
    ...base,
    response_format: {
      type: "json_schema",
      json_schema: { name: "title_response", schema },
    },
  });
  assert.equal(jsonSchemaRes.ok, true);
  assert.match(jsonSchemaRes.clientSystemPromptAppend, /valid JSON only/i);
  assert.match(jsonSchemaRes.clientSystemPromptAppend, /title_response/);
  assert.ok(jsonSchemaRes.clientSystemPromptAppend.includes(JSON.stringify(schema)));
  assert.ok(jsonSchemaRes.promptText.includes(JSON.stringify(schema)));

  const textRes = normalizeAcpChatRequest({
    ...base,
    response_format: { type: "text" },
  });
  assert.equal(textRes.ok, true);
  assert.equal(textRes.clientSystemPromptAppend, "");
});

test("accepts OpenAI tools, tool_choice, parallel_tool_calls, and serializes assistant tool_calls and tool results", () => {
  const tools = [
    {
      type: "function",
      function: {
        name: "get_weather",
        description: "Get weather for a city",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    },
  ];
  const res = normalizeAcpChatRequest({
    model: "agy/gemini-4-neon",
    tools,
    tool_choice: { type: "function", function: { name: "get_weather" } },
    parallel_tool_calls: false,
    messages: [
      { role: "user", content: "Weather in Jakarta?" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "call_1", type: "function", function: { name: "get_weather", arguments: '{"city":"Jakarta"}' } }],
      },
      { role: "tool", tool_call_id: "call_1", name: "get_weather", content: '{"tempC":31}' },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.hasTools, true);
  assert.deepEqual(res.ignoredParams, []);
  assert.equal(res.systemPromptAppend, res.toolSystemPromptAppend);
  assert.match(res.systemPromptAppend, /DISABLED and will ALWAYS fail or be denied/);
  assert.match(res.systemPromptAppend, /NEVER invoke any built-in\/native tool/);
  assert.match(res.systemPromptAppend, /<zenith_tool_call>/);
  assert.match(res.systemPromptAppend, /get_weather/);
  assert.match(res.systemPromptAppend, /FORCED/);
  assert.match(res.systemPromptAppend, /At most one|at most one/i);
  assert.match(res.promptText, /<zenith_tool_call>\{"name":"get_weather","arguments":\{"city":"Jakarta"\}\}<\/zenith_tool_call>/);
  assert.match(res.promptText, /<zenith_tool_result id="call_1" name="get_weather">\{"tempC":31\}<\/zenith_tool_result>/);

  const disabledTools = normalizeAcpChatRequest({
    ...base,
    tools,
    tool_choice: "none",
  });
  assert.equal(disabledTools.ok, true);
  assert.equal(disabledTools.hasTools, false);
  assert.equal(disabledTools.systemPromptAppend, "");
});

test("frames multi-turn transcript to focus on the latest user/tool turn", () => {
  const userTurn = normalizeAcpChatRequest({ ...base, messages: [
    { role: "user", content: "first" },
    { role: "assistant", content: "previous answer" },
    { role: "user", content: "latest request" },
  ] });
  assert.equal(userTurn.ok, true);
  assert.match(userTurn.promptText, /latest request[\s\S]*Continue from the latest user request or tool result[\s\S]*do not repeat or summarize earlier assistant output/);

  const toolTurn = normalizeAcpChatRequest({ ...base, messages: [
    { role: "user", content: "do work" },
    { role: "assistant", content: null, tool_calls: [{ function: { name: "run", arguments: {} } }] },
    { role: "tool", tool_call_id: "call_1", content: "done" },
  ] });
  assert.equal(toolTurn.ok, true);
  assert.match(toolTurn.promptText, /tool_result:[\s\S]*Continue from the latest user request or tool result/);
});

test("serializes client system messages in prompt blocks and bounds tool history", () => {
  const result = normalizeAcpChatRequest({
    ...base,
    tools: [{ type: "function", function: { name: "x", parameters: { type: "object", properties: { value: { type: "string" } } } } }],
    messages: [
      { role: "system", content: "Use concise output." },
      { role: "user", content: "go" },
      { role: "assistant", content: null, tool_calls: [{ id: "c", function: { name: "x", arguments: { value: "a" } } }] },
      { role: "tool", tool_call_id: "c", name: "x", content: "z".repeat(20_000) },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.systemPromptAppend, result.toolSystemPromptAppend);
  assert.match(result.clientSystemPromptAppend, /^<client_instructions>\nUse concise output\.\n<\/client_instructions>$/);
  assert.match(result.promptText, /^<client_instructions>[\s\S]*<\/client_instructions>\n\n<conversation_history>[\s\S]*user: go/);
  assert.match(result.promptText, /<zenith_tool_call>/);
  assert.match(result.promptText, /truncated/);
  assert.ok(result.promptText.length < 15_000);
});

test("enforces ZENITH_AGY_MAX_HISTORY_CHARS budget without truncating latest_user_message", () => {
  const prev = process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
  try {
    process.env.ZENITH_AGY_MAX_HISTORY_CHARS = "120";
    const result = normalizeAcpChatRequest({
      model: "gemini-3.8-flash",
      messages: [
        { role: "user", content: "first-turn-alpha-" + "x".repeat(50) },
        { role: "assistant", content: "second-turn-beta-" + "y".repeat(50) },
        { role: "user", content: "recent-history-gamma" },
        { role: "assistant", content: "recent-history-delta" },
        { role: "user", content: "LATEST_USER_MESSAGE_" + "z".repeat(300) },
      ],
    });
    assert.equal(result.ok, true);
    assert.match(result.promptText, /\[\.\.\.omitted 2 earlier turns to stay within ACP single-prompt budget\.\.\.\]/);
    assert.doesNotMatch(result.promptText, /first-turn-alpha/);
    assert.doesNotMatch(result.promptText, /second-turn-beta/);
    assert.match(result.promptText, /recent-history-gamma/);
    assert.match(result.promptText, /recent-history-delta/);
    assert.match(result.promptText, new RegExp(`LATEST_USER_MESSAGE_${"z".repeat(300)}`));

    process.env.ZENITH_AGY_MAX_HISTORY_CHARS = "40";
    const singleLong = normalizeAcpChatRequest({
      model: "gemini-3.8-flash",
      messages: [
        { role: "user", content: "H".repeat(200) },
        { role: "user", content: "KEEP_ME_" + "L".repeat(200) },
      ],
    });
    assert.equal(singleLong.ok, true);
    assert.match(singleLong.promptText, /\[\.\.\.truncated \d+ chars\.\.\.\]/);
    assert.match(singleLong.promptText, new RegExp(`KEEP_ME_${"L".repeat(200)}`));

    process.env.ZENITH_AGY_MAX_HISTORY_CHARS = "-10";
    const fallback = normalizeAcpChatRequest({
      model: "gemini-3.8-flash",
      messages: [
        { role: "user", content: "A".repeat(100) },
        { role: "user", content: "B".repeat(50) },
      ],
    });
    assert.equal(fallback.ok, true);
    assert.doesNotMatch(fallback.promptText, /omitted/);
  } finally {
    if (prev === undefined) delete process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
    else process.env.ZENITH_AGY_MAX_HISTORY_CHARS = prev;
  }
});

test("does not duplicate prior text blocks when hasImages is true in multi-turn framing", () => {
  const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const result = normalizeAcpChatRequest({
    model: "gemini-3.8-flash",
    messages: [
      { role: "user", content: "Earlier unique text" },
      { role: "assistant", content: "Earlier reply" },
      { role: "user", content: [{ type: "text", text: "What is in this image?" }, { type: "image_url", image_url: { url: tinyPng } }] },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.hasImages, true);
  const textBlocks = result.promptBlocks.filter((b) => b.type === "text").map((b) => b.text);
  assert.equal(textBlocks.some((t) => t.includes("<conversation_history>")), false);
  assert.equal(textBlocks.filter((t) => t.includes("Earlier unique text")).length, 1);
  assert.equal(result.promptBlocks.some((b) => b.type === "image"), true);
});

test("shrinks older tool_result turns before omitting earlier conversation turns", () => {
  const prev = process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
  try {
    process.env.ZENITH_AGY_MAX_HISTORY_CHARS = "2000";
    const bigOldTool = "OLD_TOOL_HEAD_" + "x".repeat(3000) + "_OLD_TOOL_TAIL";
    const recentTool = "RECENT_TOOL_" + "y".repeat(400);
    const result = normalizeAcpChatRequest({
      model: "gemini-3.8-flash",
      messages: [
        { role: "user", content: "EARLIER_USER_ANCHOR" },
        { role: "assistant", content: "", tool_calls: [{ id: "tc1", type: "function", function: { name: "shell", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "tc1", content: bigOldTool },
        { role: "assistant", content: "turn-2" },
        { role: "user", content: "turn-3" },
        { role: "assistant", content: "turn-4" },
        { role: "user", content: "turn-5" },
        { role: "tool", tool_call_id: "tc2", content: recentTool },
        { role: "user", content: "FINAL_ASK" },
      ],
    });
    assert.equal(result.ok, true);
    assert.doesNotMatch(result.promptText, /omitted \d+ earlier turns/);
    assert.match(result.promptText, /EARLIER_USER_ANCHOR/);
    assert.match(result.promptText, /\[\.\.\.trimmed \d+ chars of older tool output\.\.\.\]/);
    assert.match(result.promptText, /OLD_TOOL_HEAD_/);
    assert.match(result.promptText, /_OLD_TOOL_TAIL/);
    assert.match(result.promptText, new RegExp(recentTool));
    assert.match(result.promptText, /FINAL_ASK/);
  } finally {
    if (prev === undefined) delete process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
    else process.env.ZENITH_AGY_MAX_HISTORY_CHARS = prev;
  }
});

test("dynamically shrinks history budget when system and tool prompts are large, preserving latest_user_message", () => {
  const prev = process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
  try {
    delete process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
    const hugeSystem = "S".repeat(140_000);
    const tools = Array.from({ length: 10 }, (_, i) => ({
      type: "function",
      function: {
        name: `tool_${i}`,
        description: "D".repeat(2_000),
        parameters: { type: "object", properties: { arg: { type: "string" } } },
      },
    }));
    const latestMarker = "LATEST_DISCORD_MESSAGE_MUST_SURVIVE";
    const result = normalizeAcpChatRequest({
      model: "agy/gemini-helium",
      tools,
      messages: [
        { role: "system", content: hugeSystem },
        { role: "user", content: "EARLY_TURN_1_" + "a".repeat(50_000) },
        { role: "assistant", content: "EARLY_REPLY_1_" + "b".repeat(50_000) },
        { role: "user", content: "EARLY_TURN_2_" + "c".repeat(50_000) },
        { role: "assistant", content: "RECENT_REPLY_" + "d".repeat(10_000) },
        { role: "user", content: latestMarker },
      ],
    });
    assert.equal(result.ok, true);
    const totalChars = result.promptText.length + result.toolSystemPromptAppend.length;
    assert.ok(totalChars <= 240_500, `expected totalChars <= 240500, got ${totalChars}`);
    assert.match(result.promptText, /\[\.\.\.omitted \d+ earlier turns to stay within ACP single-prompt budget\.\.\.\]/);
    assert.doesNotMatch(result.promptText, /EARLY_TURN_1_/);
    assert.ok(result.promptText.includes(latestMarker));
    assert.match(result.promptText, new RegExp(`<latest_user_message>\\nuser: ${latestMarker}\\n<\\/latest_user_message>`));
  } finally {
    if (prev === undefined) delete process.env.ZENITH_AGY_MAX_HISTORY_CHARS;
    else process.env.ZENITH_AGY_MAX_HISTORY_CHARS = prev;
  }
});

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
  }), { ok: true, promptText: "system: guide\n\nuser: one\ntwo", ignoredParams: ["temperature"] });
});

test("rejects unsupported request options and multimodal content with distinct codes", () => {
  for (const body of [
    { ...base, tools: [{ type: "function" }] },
    { ...base, n: 2 },
    { ...base, response_format: { type: "json_object" } },
    { ...base, messages: [{ role: "tool", content: "x" }] },
  ]) assert.equal(normalizeAcpChatRequest(body).code, "acp_unsupported_request");
  for (const type of ["image_url", "input_image", "input_audio", "file"]) {
    assert.equal(normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: [{ type }] }] }).code, "acp_unsupported_content");
  }
});

test("skips empty messages, permits text-only OpenAI options, and enforces prompt byte limit", () => {
  const accepted = normalizeAcpChatRequest({ ...base, response_format: { type: "text" }, modalities: ["text"], n: 1, logprobs: false, messages: [{ role: "system", content: null }, ...base.messages] });
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.ignoredParams, ["n", "logprobs", "response_format", "modalities"]);
  assert.equal(normalizeAcpChatRequest({ ...base, messages: [{ role: "user", content: "x".repeat(2 * 1024 * 1024 + 1) }] }).code, "acp_unsupported_request");
});

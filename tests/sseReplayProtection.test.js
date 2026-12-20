import test from "node:test";
import assert from "node:assert/strict";
import { probeStreamError } from "../src/services/streamProbe.js";

const encoder = new TextEncoder();

function sseResponse(chunks, { status = 200, headers = {} } = {}) {
  let i = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (i >= chunks.length) {
        controller.close();
        return;
      }
      const next = chunks[i++];
      if (next instanceof Error) {
        controller.error(next);
        return;
      }
      controller.enqueue(typeof next === "string" ? encoder.encode(next) : next);
    },
  });
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/event-stream; charset=utf-8", ...headers },
  });
}

test("sseReplayProtection - no replay after partial data chunk (content)", async () => {
  const partialChunk = 'data: {"choices":[{"index":0,"delta":{"content":"Hello"}}]}\n\n';
  const laterError = 'data: {"error":{"message":"rate limit midstream","type":"rate_limit_error"}}\n\n';
  const doneChunk = "data: [DONE]\n\n";

  const res = await probeStreamError(sseResponse([partialChunk, laterError, doneChunk]));
  assert.equal(res.ok, true);
  assert.equal(res.status, 200);

  const text = await res.text();
  assert.equal(text, partialChunk + laterError + doneChunk);
  assert.equal(text.split("Hello").length - 1, 1);
});

test("sseReplayProtection - no replay after tool call chunk", async () => {
  const toolChunk =
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.js\\"}"}}]}}]}\n\n';
  const laterError = 'event: error\ndata: {"error":{"message":"upstream reset"}}\n\n';

  const res = await probeStreamError(sseResponse([toolChunk, laterError]));
  assert.equal(res.ok, true);
  assert.equal(res.status, 200);

  const text = await res.text();
  assert.equal(text, toolChunk + laterError);
  assert.equal(text.split("call_1").length - 1, 1);
});

test("sseReplayProtection - normal completion preserves valid termination variants", async () => {
  const variants = [
    [
      'data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ],
    [
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_2","type":"function","function":{"name":"ls","arguments":"{}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      "data: [DONE]\n\n",
    ],
    ["data: [DONE]\n\n"],
  ];

  for (const chunks of variants) {
    const res = await probeStreamError(sseResponse(chunks));
    assert.equal(res.ok, true);
    assert.equal(await res.text(), chunks.join(""));
  }
});

test("sseReplayProtection - client cancellation (abort) is rethrown, not turned into 502", async () => {
  const ac = new AbortController();
  const abortErr = new DOMException("Client aborted", "AbortError");
  const res = sseResponse([abortErr]);
  ac.abort(abortErr);

  await assert.rejects(
    () => probeStreamError(res, ac.signal),
    (err) => err === abortErr
  );
});

test("sseReplayProtection - early pre-output error allows retry via non-ok status", async () => {
  const roleOnly = 'data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n\n';
  const rateLimit = 'data: {"error":{"message":"Too many requests","type":"rate_limit_error"}}\n\n';

  const errRes = await probeStreamError(sseResponse([roleOnly, rateLimit]));
  assert.equal(errRes.ok, false);
  assert.equal(errRes.status, 429);

  const breakRes = await probeStreamError(sseResponse([new Error("ECONNRESET")]));
  assert.equal(breakRes.ok, false);
  assert.equal(breakRes.status, 502);
});

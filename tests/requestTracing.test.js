import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  TRACE_SCHEMA_FIELDS,
  buildTraceRecord,
  createRequestTracer,
  sanitizeProxyNode,
} from "../src/services/requestTracing.js";

describe("requestTracing", () => {
  it("projects strictly onto the 15 required schema fields", () => {
    const record = buildTraceRecord(
      {
        request_id: "req-123",
        instance: "gw-1",
        provider: "openai",
        model: "gpt-4.1",
        proxy_node: "warp-01",
        transport: "https",
        stream: true,
        http_status: 200,
        connect_ms: 12.345,
        ttft_ms: 45.678,
        duration_ms: 120.999,
        stream_completed: true,
        error_class: null,
        error_stage: null,
        ts: "2026-12-20T06:00:00.000Z",
        // Forbidden extras must be dropped
        prompt: "secret user prompt",
        messages: [{ role: "user", content: "hi" }],
        response: "secret assistant reply",
        authorization: "Bearer sk-super-secret",
        headers: { authorization: "Bearer sk-super-secret" },
        proxy_credentials: "user:pass",
      },
      { now: () => Date.UTC(2026, 11, 20, 6, 0, 0) },
    );

    assert.deepEqual(Object.keys(record), [...TRACE_SCHEMA_FIELDS]);
    assert.equal(TRACE_SCHEMA_FIELDS.length, 15);
    assert.equal(record.request_id, "req-123");
    assert.equal(record.connect_ms, 12.35);
    assert.equal(record.ttft_ms, 45.68);
    assert.equal(record.duration_ms, 121);
    assert.equal(record.stream, true);
    assert.equal(record.stream_completed, true);
    assert.equal(record.http_status, 200);

    const serialized = JSON.stringify(record);
    assert.equal(serialized.includes("secret user prompt"), false);
    assert.equal(serialized.includes("secret assistant reply"), false);
    assert.equal(serialized.includes("sk-super-secret"), false);
    assert.equal(serialized.includes("user:pass"), false);
  });

  it("sanitizes proxy_node credentials and bearer tokens", () => {
    assert.equal(sanitizeProxyNode("http://alice:hunter2@proxy.internal:8080/path"), "proxy.internal:8080");
    assert.equal(sanitizeProxyNode("socks5://user:pass@127.0.0.1:1080"), "127.0.0.1:1080");
    assert.equal(sanitizeProxyNode("bob:secret@node-2:3128"), "node-2:3128");
    assert.equal(sanitizeProxyNode("warp-sg-01"), "warp-sg-01");
    assert.equal(sanitizeProxyNode(""), null);
    assert.equal(sanitizeProxyNode(null), null);

    const record = buildTraceRecord({
      proxy_node: "http://alice:hunter2@proxy.internal:8080",
      error_class: "AuthError Bearer sk-live-123456",
      error_stage: "connect http://u:p@example.com",
    });
    assert.equal(record.proxy_node, "proxy.internal:8080");
    assert.equal(JSON.stringify(record).includes("hunter2"), false);
    assert.equal(JSON.stringify(record).includes("sk-live-123456"), false);
    assert.equal(JSON.stringify(record).includes("u:p@"), false);
    assert.equal(record.error_class, "AuthError Bearer [redacted]");
    assert.equal(record.error_stage, "connect http://example.com");
  });

  it("normalizes invalid numbers and defaults missing fields cleanly", () => {
    const record = buildTraceRecord(
      {
        http_status: "502.9",
        connect_ms: -10,
        ttft_ms: "not-a-number",
        duration_ms: true,
        stream: 0,
      },
      { now: () => 1700000000000, instance: "default-inst" },
    );
    assert.equal(typeof record.request_id, "string");
    assert.ok(record.request_id.length > 0);
    assert.equal(record.instance, "default-inst");
    assert.equal(record.http_status, 502);
    assert.equal(record.connect_ms, 0);
    assert.equal(record.ttft_ms, null);
    assert.equal(record.duration_ms, null);
    assert.equal(record.stream, false);
    assert.equal(record.stream_completed, null);
    assert.equal(record.ts, new Date(1700000000000).toISOString());
  });

  it("writes valid JSONL lines to disk asynchronously and creates parent dirs", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "zenith-req-trace-"));
    try {
      const filePath = path.join(tmpDir, "nested", "traces.jsonl");
      const tracer = createRequestTracer({ filePath, instance: "inst-a" });

      const r1 = tracer.record({
        request_id: "r1",
        provider: "anthropic",
        model: "claude-sonnet-4",
        http_status: 200,
        stream: true,
        stream_completed: true,
        duration_ms: 250,
      });
      const r2 = tracer.record({
        request_id: "r2",
        provider: "openai",
        model: "gpt-4.1",
        http_status: 429,
        stream: false,
        error_class: "RateLimitError",
        error_stage: "upstream_response",
        duration_ms: 90,
      });

      assert.ok(r1);
      assert.ok(r2);
      await tracer.flush();

      const raw = await readFile(filePath, "utf8");
      const lines = raw.trim().split("\n").map((line) => JSON.parse(line));
      assert.equal(lines.length, 2);
      assert.deepEqual(Object.keys(lines[0]), [...TRACE_SCHEMA_FIELDS]);
      assert.equal(lines[0].request_id, "r1");
      assert.equal(lines[0].instance, "inst-a");
      assert.equal(lines[1].request_id, "r2");
      assert.equal(lines[1].error_class, "RateLimitError");
      assert.equal(lines[1].error_stage, "upstream_response");
      assert.equal(tracer.dropped, 0);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("never throws or crashes request path on write errors", async () => {
    const errors = [];
    const tracer = createRequestTracer({
      enabled: true,
      appendLine: async () => {
        throw new Error("disk full");
      },
      onError: (err) => {
        errors.push(err);
        throw new Error("onError boom");
      },
    });

    const record = tracer.record({ request_id: "err-1", provider: "openai" });
    assert.ok(record);
    await tracer.flush();
    assert.equal(tracer.dropped, 1);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, "disk full");

    // Unwritable file path (parent is a regular file)
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "zenith-req-trace-err-"));
    try {
      const blockingFile = path.join(tmpDir, "not-a-dir");
      await writeFile(blockingFile, "block", "utf8");
      const fsTracer = createRequestTracer({
        filePath: path.join(blockingFile, "trace.jsonl"),
      });
      assert.ok(fsTracer.record({ request_id: "fs-err-1" }));
      await fsTracer.flush();
      assert.equal(fsTracer.dropped, 1);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("does nothing when disabled", async () => {
    let calls = 0;
    const tracer = createRequestTracer({
      enabled: false,
      appendLine: async () => {
        calls += 1;
      },
    });
    assert.equal(tracer.record({ request_id: "skip-1" }), null);
    await tracer.flush();
    assert.equal(calls, 0);
  });

  it("tracks connect_ms, ttft_ms, and duration_ms via startTrace and is idempotent", async () => {
    let t = 1000;
    const written = [];
    const tracer = createRequestTracer({
      enabled: true,
      instance: "gw-test",
      now: () => t,
      appendLine: async (line) => {
        written.push(JSON.parse(line));
      },
    });

    const trace = tracer.startTrace({
      request_id: "t-1",
      provider: "gemini",
      model: "gemini-2.5-pro",
      proxy_node: "http://u:p@warp-1:40000",
      transport: "https",
      stream: true,
    });

    t = 1030;
    assert.equal(trace.markConnect(), 30);
    t = 1050;
    assert.equal(trace.markConnect(), 30); // first mark wins

    t = 1120;
    assert.equal(trace.markTtft(), 120);
    t = 1200;
    assert.equal(trace.markTtft(), 120); // first mark wins

    t = 1450;
    const finished = trace.finish({ http_status: 200, stream_completed: true });
    assert.ok(finished);
    assert.equal(trace.finish({ http_status: 500 }), null); // idempotent

    await tracer.flush();
    assert.equal(written.length, 1);
    assert.equal(written[0].request_id, "t-1");
    assert.equal(written[0].proxy_node, "warp-1:40000");
    assert.equal(written[0].connect_ms, 30);
    assert.equal(written[0].ttft_ms, 120);
    assert.equal(written[0].duration_ms, 450);
    assert.equal(written[0].http_status, 200);
    assert.equal(written[0].stream_completed, true);
  });
});

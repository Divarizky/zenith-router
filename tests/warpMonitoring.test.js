import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_RECENT_EVENT_LIMIT,
  DEFAULT_STALE_AFTER_SECONDS,
  INSTANCE_SCOPES,
  MAX_RECENT_EVENT_LIMIT,
  WARP_NODE_STATES,
  PROVIDER_HEALTH_CONDITIONS,
  aggregateTraceMetrics,
  buildDashboardViewModel,
  buildProviderHealthSummary,
  buildRecentEvents,
  buildWarpMonitoringViewModel,
  classifyHealthCondition,
  classifyTraceOutcome,
  filterTraceRecords,
  normalizeFilters,
  normalizeTraceRecord,
  normalizeWarpSnapshot,
  resolveErrorClass,
} from "../src/services/warpMonitoring.js";

function trace(overrides = {}) {
  return {
    request_id: "req-1",
    instance: "office",
    provider: "openai",
    model: "gpt-4.1",
    proxy_node: "warp-1:40001",
    transport: "https",
    stream: false,
    http_status: 200,
    connect_ms: 10,
    ttft_ms: null,
    duration_ms: 100,
    stream_completed: null,
    error_class: null,
    error_stage: null,
    ts: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("warpMonitoring: record normalization", () => {
  it("normalizes numeric, boolean, string, and timestamp fields defensively", () => {
    const record = normalizeTraceRecord({
      request_id: "  r1  ",
      instance: "Office",
      provider: "OpenAI",
      model: "gpt-4.1",
      proxy_node: "socks5://u:p@127.0.0.1:1080",
      transport: "https",
      stream: "false",
      http_status: "429.9",
      connect_ms: -10,
      ttft_ms: "12.345",
      duration_ms: true,
      stream_completed: "no",
      error_class: "RateLimitError",
      error_stage: " upstream_response ",
      ts: 1700000000000,
    });

    assert.equal(record.request_id, "r1");
    assert.equal(record.instance, "Office");
    assert.equal(record.provider, "OpenAI");
    assert.equal(record.proxy_node, "127.0.0.1:1080");
    assert.equal(record.stream, false);
    assert.equal(record.http_status, 429);
    assert.equal(record.connect_ms, 0);
    assert.equal(record.ttft_ms, 12.35);
    assert.equal(record.duration_ms, null);
    assert.equal(record.stream_completed, false);
    assert.equal(record.error_class, "RateLimitError");
    assert.equal(record.error_stage, "upstream_response");
    assert.equal(record.ts, new Date(1700000000000).toISOString());
    assert.equal(record.ts_ms, 1700000000000);
  });

  it("keeps records with partial data and nulls invalid timestamps", () => {
    const record = normalizeTraceRecord({ request_id: "partial", ts: "not-a-date" });
    assert.ok(record);
    assert.equal(record.request_id, "partial");
    assert.equal(record.ts, null);
    assert.equal(record.ts_ms, null);
    assert.equal(record.http_status, null);
    assert.equal(record.stream, null);
  });

  it("discards non-objects, arrays, empty objects, and prompt-only objects", () => {
    for (const bad of [null, undefined, "text", 42, [], {}, { prompt: "secret" }, { ts: "bad" }]) {
      assert.equal(normalizeTraceRecord(bad), null, `expected ${JSON.stringify(bad)} to be discarded`);
    }
  });
});

describe("warpMonitoring: filtering", () => {
  const records = [
    trace({ request_id: "a", instance: "office", provider: "openai", model: "gpt-4.1", ts: 1000 }),
    trace({ request_id: "b", instance: "homelab", provider: "anthropic", model: "claude-sonnet-4", ts: 2000 }),
    trace({ request_id: "c", instance: "office", provider: "anthropic", model: "claude-sonnet-4", ts: 3000 }),
    trace({ request_id: "d", instance: null, provider: "openai", model: "gpt-4.1", ts: 4000 }),
  ];

  it("filters by instance scope, provider, model, and inclusive time window", () => {
    assert.deepEqual(
      filterTraceRecords(records, { instance: "office" }).map((r) => r.request_id),
      ["a", "c"],
    );
    assert.deepEqual(
      filterTraceRecords(records, { provider: "OpenAI" }).map((r) => r.request_id),
      ["a", "d"],
    );
    assert.deepEqual(
      filterTraceRecords(records, { model: "claude-sonnet-4" }).map((r) => r.request_id),
      ["b", "c"],
    );
    assert.deepEqual(
      filterTraceRecords(records, { sinceMs: 2000, untilMs: 3000 }).map((r) => r.request_id),
      ["b", "c"],
    );
    assert.deepEqual(
      filterTraceRecords(records, { sinceMs: 3000 }).map((r) => r.request_id),
      ["c", "d"],
    );
    assert.deepEqual(
      filterTraceRecords(records, { sinceMs: 4000, untilMs: 2000 }),
      [],
    );
  });

  it("combines multiple filters and accepts provider/model arrays", () => {
    const matched = filterTraceRecords(records, {
      instance: "office",
      provider: ["anthropic", "openai"],
      model: ["claude-sonnet-4"],
      sinceMs: 0,
      untilMs: 5000,
    });
    assert.deepEqual(matched.map((r) => r.request_id), ["c"]);
  });

  it("treats unknown instance scopes as all and excludes unknown records from specific scopes", () => {
    assert.equal(normalizeFilters({ instance: "garage" }).instance, "all");
    assert.equal(filterTraceRecords(records, { instance: "garage" }).length, 4);
    assert.equal(
      filterTraceRecords(records, { instance: "office" }).some((r) => r.request_id === "d"),
      false,
    );
  });

  it("excludes records without a timestamp when a time window is active", () => {
    const input = [
      trace({ request_id: "no-ts", ts: null }),
      trace({ request_id: "bad-ts", ts: "garbage" }),
      trace({ request_id: "ok", ts: 1000 }),
    ];
    assert.deepEqual(
      filterTraceRecords(input, { sinceMs: 0 }).map((r) => r.request_id),
      ["ok"],
    );
  });

  it("normalizes filter inputs including ISO-ish strings", () => {
    assert.deepEqual(
      normalizeFilters({
        instance: "OFFICE",
        provider: " OpenAI ",
        model: ["Claude", "claude"],
        sinceMs: "1000",
        untilMs: "1970-01-01T00:00:05.000Z",
        extra: "ignored",
      }),
      {
        instance: "office",
        providers: ["openai"],
        models: ["claude"],
        sinceMs: 1000,
        untilMs: 5000,
      },
    );
    assert.deepEqual(normalizeFilters({ provider: [null, "", "   "] }).providers, []);
    assert.equal(normalizeFilters({ sinceMs: "bad", untilMs: {} }).sinceMs, null);
    assert.equal(normalizeFilters({ sinceMs: "bad", untilMs: {} }).untilMs, null);
    assert.equal(normalizeFilters(null).instance, "all");
    assert.deepEqual([...INSTANCE_SCOPES], ["all", "office", "homelab"]);
    assert.deepEqual([...WARP_NODE_STATES], ["healthy", "degraded", "maintenance", "unknown"]);
  });

  it("handles malformed record collections and JSONL input without throwing", () => {
    const valid = trace({ request_id: "j1", ts: 1000 });
    const jsonl = `${JSON.stringify(valid)}\nnot json\n${JSON.stringify({})}\n\n`;
    assert.deepEqual(filterTraceRecords(jsonl).map((r) => r.request_id), ["j1"]);
    assert.deepEqual(
      filterTraceRecords([null, "nope", 7, [], {}, { prompt: "secret" }, valid]).map((r) => r.request_id),
      ["j1"],
    );
    assert.equal(filterTraceRecords(valid).length, 1);
    assert.equal(filterTraceRecords(undefined).length, 0);
    assert.equal(filterTraceRecords(null).length, 0);
  });
});

describe("warpMonitoring: error classes and outcomes", () => {
  it("resolves canonical classes, aliases, classifier codes, and status fallbacks", () => {
    assert.equal(resolveErrorClass(trace({ error_class: "rate_limit" })), "rate_limit");
    assert.equal(resolveErrorClass(trace({ error_class: "RateLimitError" })), "rate_limit");
    assert.equal(resolveErrorClass(trace({ error_class: "http_429" })), "rate_limit");
    assert.equal(resolveErrorClass(trace({ error_class: "ClientAbortError" })), "client_abort");
    assert.equal(resolveErrorClass(trace({ error_class: "ECONNREFUSED" })), "transport_refused");
    assert.equal(resolveErrorClass(trace({ error_class: "ECONNRESET" })), "transport_reset");
    assert.equal(resolveErrorClass(trace({ error_class: "ENOTFOUND" })), "dns_error");
    assert.equal(resolveErrorClass(trace({ error_class: "timeout" })), "timeout");
    assert.equal(resolveErrorClass(trace({ error_class: "stream_interrupted" })), "stream_interrupted");
    assert.equal(resolveErrorClass(trace({ http_status: 429 })), "rate_limit");
    assert.equal(resolveErrorClass(trace({ http_status: 503 })), "upstream_unavailable");
    assert.equal(resolveErrorClass(trace({ http_status: 401 })), "auth_error");
    assert.equal(resolveErrorClass(trace({ http_status: 403 })), "access_denied");
    assert.equal(resolveErrorClass(trace({ error_class: "429" })), "rate_limit");
    assert.equal(resolveErrorClass(trace({ http_status: 200 })), null);
  });

  it("classifies outcomes with canonical precedence", () => {
    assert.equal(classifyTraceOutcome(trace({ error_class: "rate_limit", http_status: 500 })), "rate_limited");
    assert.equal(classifyTraceOutcome(trace({ error_class: "client_abort", stream_completed: false })), "client_abort");
    assert.equal(classifyTraceOutcome(trace({ error_class: "dns_error" })), "dns_error");
    assert.equal(classifyTraceOutcome(trace({ error_class: "ECONNRESET" })), "transport_error");
    assert.equal(classifyTraceOutcome(trace({ error_class: "timeout" })), "transport_error");
    assert.equal(classifyTraceOutcome(trace({ error_class: "stream_interrupted" })), "interrupted");
    assert.equal(classifyTraceOutcome(trace({ error_class: "auth_error" })), "error");
    assert.equal(classifyTraceOutcome(trace({ http_status: 500 })), "error");
    assert.equal(classifyTraceOutcome(trace({ http_status: 200, stream: true, stream_completed: false })), "interrupted");
    assert.equal(classifyTraceOutcome(trace({ http_status: 200, stream: true, stream_completed: true })), "success");
    assert.equal(classifyTraceOutcome(trace({ http_status: null, stream: false })), "success");
    assert.equal(classifyTraceOutcome(trace({ http_status: 200, stream: false, stream_completed: false })), "success");
  });
});

describe("warpMonitoring: metrics", () => {
  it("aggregates counts, rates, TTFT percentiles, and error breakdown", () => {
    const records = [
      trace({ request_id: "s1", stream: false, http_status: 200 }),
      trace({ request_id: "s2", stream: true, stream_completed: true, http_status: 200, ttft_ms: 100 }),
      trace({ request_id: "i1", stream: true, stream_completed: false, http_status: 200, ttft_ms: 200, error_stage: "stream" }),
      trace({ request_id: "i2", stream: true, stream_completed: false, http_status: 200, ttft_ms: 300, error_class: "stream_interrupted", error_stage: "stream" }),
      trace({ request_id: "r1", http_status: 429, error_stage: "upstream_response" }),
      trace({ request_id: "c1", stream: true, stream_completed: false, error_class: "client_abort", error_stage: "stream" }),
      trace({ request_id: "t1", http_status: null, error_class: "ECONNRESET", error_stage: "connect" }),
      trace({ request_id: "d1", http_status: null, error_class: "ENOTFOUND", error_stage: "dns" }),
      trace({ request_id: "e1", http_status: 500, error_stage: "upstream_response" }),
    ];

    const metrics = aggregateTraceMetrics(records);

    assert.equal(metrics.totalRequests, 9);
    assert.equal(metrics.successCount, 2);
    assert.equal(metrics.interruptedCount, 2);
    assert.equal(metrics.rateLimited429Count, 1);
    assert.equal(metrics.clientAbortCount, 1);
    assert.equal(metrics.transportErrorCount, 1);
    assert.equal(metrics.dnsErrorCount, 1);
    assert.equal(metrics.errorCount, 7);
    assert.equal(metrics.streamingRequests, 4);
    assert.equal(metrics.streamCompletionRate, 0.25);
    assert.equal(metrics.inferenceSuccessRate, 0.25); // 2 / (9 - 1 client abort)
    assert.equal(metrics.ttftP50Ms, 200);
    assert.equal(metrics.ttftP95Ms, 300);
    assert.deepEqual(metrics.errorBreakdown, {
      byClass: {
        client_abort: 1,
        dns_error: 1,
        rate_limit: 1,
        stream_interrupted: 2,
        transport_reset: 1,
        unknown: 1,
      },
      byStage: {
        connect: 1,
        dns: 1,
        stream: 3,
        upstream_response: 2,
      },
    });
  });

  it("keeps client aborts out of the inference success denominator", () => {
    const metrics = aggregateTraceMetrics([
      trace({ request_id: "ok", http_status: 200 }),
      trace({ request_id: "abort", http_status: 200, error_class: "client_abort" }),
    ]);
    assert.equal(metrics.totalRequests, 2);
    assert.equal(metrics.successCount, 1);
    assert.equal(metrics.clientAbortCount, 1);
    assert.equal(metrics.inferenceSuccessRate, 1);
  });

  it("computes nearest-rank TTFT percentiles from successful and interrupted requests only", () => {
    const metrics = aggregateTraceMetrics([
      trace({ request_id: "a", ttft_ms: 100, http_status: 200 }),
      trace({ request_id: "b", ttft_ms: 200, http_status: 200 }),
      trace({ request_id: "c", ttft_ms: 300, http_status: 200 }),
      trace({ request_id: "d", ttft_ms: 400, http_status: 200 }),
      trace({ request_id: "failed", ttft_ms: 999, http_status: 429 }),
      trace({ request_id: "aborted", ttft_ms: 888, http_status: 200, error_class: "client_abort" }),
    ]);
    assert.equal(metrics.ttftP50Ms, 200);
    assert.equal(metrics.ttftP95Ms, 400);

    const single = aggregateTraceMetrics([trace({ ttft_ms: 50 })]);
    assert.equal(single.ttftP50Ms, 50);
    assert.equal(single.ttftP95Ms, 50);

    const interrupted = aggregateTraceMetrics([
      trace({ stream: true, stream_completed: false, http_status: 200, ttft_ms: 75 }),
    ]);
    assert.equal(interrupted.ttftP50Ms, 75);
    assert.equal(interrupted.ttftP95Ms, 75);
  });

  it("returns safe zero/null metrics for empty or malformed input", () => {
    for (const input of [undefined, null, [], "", "not json", [null, {}, "bad"]]) {
      const metrics = aggregateTraceMetrics(input);
      assert.equal(metrics.totalRequests, 0);
      assert.equal(metrics.successCount, 0);
      assert.equal(metrics.interruptedCount, 0);
      assert.equal(metrics.rateLimited429Count, 0);
      assert.equal(metrics.clientAbortCount, 0);
      assert.equal(metrics.transportErrorCount, 0);
      assert.equal(metrics.dnsErrorCount, 0);
      assert.equal(metrics.errorCount, 0);
      assert.equal(metrics.streamingRequests, 0);
      assert.equal(metrics.streamCompletionRate, 0);
      assert.equal(metrics.inferenceSuccessRate, 0);
      assert.equal(metrics.ttftP50Ms, null);
      assert.equal(metrics.ttftP95Ms, null);
      assert.deepEqual(metrics.errorBreakdown, { byClass: {}, byStage: {} });
    }
  });

  it("reports zero stream completion rate when there are no streaming requests", () => {
    const metrics = aggregateTraceMetrics([
      trace({ request_id: "a", stream: false, stream_completed: false, http_status: 200 }),
      trace({ request_id: "b", stream: null, stream_completed: false, http_status: 200 }),
    ]);
    assert.equal(metrics.streamingRequests, 0);
    assert.equal(metrics.streamCompletionRate, 0);
    assert.equal(metrics.interruptedCount, 1);
    assert.equal(metrics.successCount, 1);
  });

  it("breaks down 429s and incomplete streams without raw error classes", () => {
    const metrics = aggregateTraceMetrics([
      trace({ request_id: "a", http_status: 429 }),
      trace({ request_id: "b", stream: true, stream_completed: false, http_status: 200 }),
    ]);
    assert.deepEqual(metrics.errorBreakdown.byClass, {
      rate_limit: 1,
      stream_interrupted: 1,
    });
    assert.deepEqual(metrics.errorBreakdown.byStage, { unknown: 2 });
  });
});

describe("warpMonitoring: WARP pool snapshot", () => {
  it("normalizes nodes, derives pool counts, and skips malformed nodes", () => {
    const { pool, nodes } = normalizeWarpSnapshot({
      nodes: [
        {
          id: "warp-1",
          port: 40001,
          state: "ready",
          active_sessions: 3,
          latency_ms: 12.345,
          dns_ok: true,
          https_ok: true,
          generation: 2,
          health_age_seconds: 10,
        },
        {
          id: "warp-2",
          port: 40002,
          state: "recovering",
          active_sessions: "2",
          latency_ms: 20,
          dns_ok: false,
          https_ok: true,
          generation: 3,
          health_age_seconds: 90,
        },
        { id: "warp-3", port: 40003, state: "maintenance", active_sessions: 0, health_age_seconds: 5 },
        { id: "warp-4", port: 40004, state: "weird", active_sessions: 1, health_age_seconds: null },
        null,
        "bad",
        [],
        {},
        { port: 40005, state: "healthy" },
      ],
    });

    assert.equal(nodes.length, 4);
    assert.deepEqual(nodes[0], {
      id: "warp-1",
      port: 40001,
      state: "healthy",
      activeSessions: 3,
      latencyMs: 12.35,
      dnsOk: true,
      httpsOk: true,
      generation: 2,
      healthAgeSeconds: 10,
      stale: false,
    });
    assert.equal(nodes[1].state, "degraded");
    assert.equal(nodes[1].activeSessions, 2);
    assert.equal(nodes[1].dnsOk, false);
    assert.equal(nodes[2].state, "maintenance");
    assert.equal(nodes[2].dnsOk, null);
    assert.equal(nodes[3].state, "unknown");

    assert.deepEqual(pool, {
      healthy: 1,
      degraded: 1,
      maintenance: 1,
      unknown: 1,
      total: 4,
      activeSessions: 6,
      healthAgeSeconds: 90,
      stale: false,
    });
  });

  it("prefers explicit snapshot counts and falls back on invalid counts", () => {
    const explicit = normalizeWarpSnapshot({
      healthy: 5,
      degraded: 0,
      maintenance: 1,
      unknown: 2,
      total: 8,
      nodes: [{ id: "warp-1", state: "healthy", active_sessions: 4 }],
    });
    assert.equal(explicit.pool.healthy, 5);
    assert.equal(explicit.pool.total, 8);
    assert.equal(explicit.pool.activeSessions, 4);

    const fallback = normalizeWarpSnapshot({
      healthy: "nope",
      degraded: -1,
      total: null,
      nodes: [{ id: "warp-1", state: "healthy" }, { id: "warp-2", state: "healthy" }],
    });
    assert.equal(fallback.pool.healthy, 2);
    assert.equal(fallback.pool.degraded, 0);
    assert.equal(fallback.pool.total, 2);
  });

  it("marks pool stale based on max health age, threshold, or snapshot.stale", () => {
    const atBoundary = normalizeWarpSnapshot(
      {
        nodes: [
          { id: "a", state: "healthy", health_age_seconds: 120 },
          { id: "b", state: "healthy", health_age_seconds: 30 },
        ],
      },
      { staleAfterSeconds: DEFAULT_STALE_AFTER_SECONDS },
    );
    assert.equal(atBoundary.pool.healthAgeSeconds, 120);
    assert.equal(atBoundary.pool.stale, false);
    assert.equal(atBoundary.nodes[0].stale, false);

    const overThreshold = normalizeWarpSnapshot({
      nodes: [{ id: "a", state: "healthy", health_age_seconds: 121 }],
    });
    assert.equal(overThreshold.pool.stale, true);
    assert.equal(overThreshold.nodes[0].stale, true);

    const customThreshold = normalizeWarpSnapshot(
      { nodes: [{ id: "a", state: "healthy", health_age_seconds: 31 }] },
      { staleAfterSeconds: 30 },
    );
    assert.equal(customThreshold.pool.stale, true);
    assert.equal(customThreshold.nodes[0].stale, true);

    const forced = normalizeWarpSnapshot({
      stale: true,
      nodes: [{ id: "a", state: "healthy", health_age_seconds: 0 }],
    });
    assert.equal(forced.pool.stale, true);

    const noAges = normalizeWarpSnapshot({
      nodes: [{ id: "a", state: "healthy" }],
    });
    assert.equal(noAges.pool.healthAgeSeconds, null);
    assert.equal(noAges.pool.stale, false);
  });

  it("handles empty and malformed snapshots gracefully", () => {
    const expectedPool = {
      healthy: 0,
      degraded: 0,
      maintenance: 0,
      unknown: 0,
      total: 0,
      activeSessions: 0,
      healthAgeSeconds: null,
      stale: false,
    };
    for (const snapshot of [undefined, null, "bad", [], {}, { nodes: "nope" }, { nodes: [null, {}] }]) {
      const result = normalizeWarpSnapshot(snapshot);
      assert.deepEqual(result.pool, expectedPool);
      assert.deepEqual(result.nodes, []);
    }
  });
});

describe("warpMonitoring: recent events", () => {
  it("sorts newest first, caps the result, and puts invalid timestamps last", () => {
    const records = [
      trace({ request_id: "a", ts: 1000 }),
      trace({ request_id: "b", ts: 3000 }),
      trace({ request_id: "c", ts: 2000 }),
      trace({ request_id: "d", ts: null }),
      trace({ request_id: "e", ts: 3000 }),
    ];

    assert.deepEqual(
      buildRecentEvents(records, 3).map((event) => event.requestId),
      ["b", "e", "c"],
    );
    assert.deepEqual(
      buildRecentEvents(records).map((event) => event.requestId),
      ["b", "e", "c", "a", "d"],
    );
    assert.deepEqual(buildRecentEvents(records, 0), []);
    assert.equal(buildRecentEvents(records, -5).length, 0);
    assert.equal(buildRecentEvents(records, "bad").length, 5);
    assert.equal(buildRecentEvents(records, 9999).length, 5);
    assert.equal(DEFAULT_RECENT_EVENT_LIMIT, 50);
    assert.ok(MAX_RECENT_EVENT_LIMIT >= DEFAULT_RECENT_EVENT_LIMIT);
  });

  it("projects events onto the strict allowlist", () => {
    const [event] = buildRecentEvents([
      trace({
        request_id: "r1",
        ts: 1000,
        http_status: 200,
        error_class: "stream_interrupted",
        error_stage: "stream",
      }),
    ]);
    assert.deepEqual(event, {
      requestId: "r1",
      ts: new Date(1000).toISOString(),
      tsMs: 1000,
      instance: "office",
      provider: "openai",
      model: "gpt-4.1",
      proxyNode: "warp-1:40001",
      transport: "https",
      stream: false,
      httpStatus: 200,
      ttftMs: null,
      durationMs: 100,
      outcome: "interrupted",
      errorClass: "stream_interrupted",
      errorStage: "stream",
    });
  });
});

describe("warpMonitoring: dashboard view model", () => {
  const snapshot = {
    nodes: [
      { id: "warp-1", port: 40001, state: "ready", active_sessions: 1, latency_ms: 15, dns_ok: true, https_ok: true, generation: 1, health_age_seconds: 8 },
      { id: "warp-2", port: 40002, state: "degraded", active_sessions: 2, latency_ms: 120, dns_ok: false, https_ok: true, generation: 2, health_age_seconds: 200 },
    ],
  };
  const traces = [
    trace({ request_id: "o1", instance: "office", provider: "openai", model: "gpt-4.1", ts: 1000, ttft_ms: 40 }),
    trace({ request_id: "o2", instance: "office", provider: "openai", model: "gpt-4.1", ts: 2000, ttft_ms: 60 }),
    trace({ request_id: "o3", instance: "office", provider: "anthropic", model: "claude-sonnet-4", ts: 3000, http_status: 429, error_stage: "upstream_response" }),
    trace({ request_id: "h1", instance: "homelab", provider: "openai", model: "gpt-4.1", ts: 4000 }),
  ];

  it("combines pool, nodes, filtered OpenCode metrics, and recent events", () => {
    const view = buildWarpMonitoringViewModel({
      traces,
      snapshot,
      filters: { instance: "office", provider: "openai", model: "gpt-4.1" },
      recentEventLimit: 2,
      now: () => 1766200000000,
    });

    assert.equal(view.generatedAt, new Date(1766200000000).toISOString());
    assert.deepEqual(view.filters, {
      instance: "office",
      providers: ["openai"],
      models: ["gpt-4.1"],
      sinceMs: null,
      untilMs: null,
    });

    assert.equal(view.pool.healthy, 1);
    assert.equal(view.pool.degraded, 1);
    assert.equal(view.pool.total, 2);
    assert.equal(view.pool.activeSessions, 3);
    assert.equal(view.pool.healthAgeSeconds, 200);
    assert.equal(view.pool.stale, true);
    assert.equal(view.nodes.length, 2);
    assert.equal(view.nodes[1].id, "warp-2");

    assert.equal(view.opencode.totalRequests, 2);
    assert.equal(view.opencode.successCount, 2);
    assert.equal(view.opencode.inferenceSuccessRate, 1);
    assert.equal(view.opencode.ttftP50Ms, 40);
    assert.equal(view.opencode.ttftP95Ms, 60);

    assert.deepEqual(
      view.recentEvents.map((event) => event.requestId),
      ["o2", "o1"],
    );
    assert.equal(view.recentEvents[0].outcome, "success");
  });

  it("keeps the pool independent of trace filters and caps recent events", () => {
    const view = buildWarpMonitoringViewModel({
      traces,
      snapshot,
      filters: { instance: "homelab" },
      recentEventLimit: 1,
      now: 1766200000000,
    });
    assert.equal(view.opencode.totalRequests, 1);
    assert.equal(view.recentEvents.length, 1);
    assert.equal(view.recentEvents[0].requestId, "h1");
    assert.equal(view.pool.total, 2);
    assert.equal(buildDashboardViewModel, buildWarpMonitoringViewModel);
  });

  it("returns a safe empty view model for missing or malformed input", () => {
    const empty = buildWarpMonitoringViewModel();
    assert.equal(empty.opencode.totalRequests, 0);
    assert.equal(empty.opencode.ttftP50Ms, null);
    assert.deepEqual(empty.recentEvents, []);
    assert.deepEqual(empty.nodes, []);
    assert.equal(empty.filters.instance, "all");
    assert.equal(empty.pool.stale, false);
    assert.ok(!Number.isNaN(Date.parse(empty.generatedAt)));

    const malformed = buildWarpMonitoringViewModel({
      traces: [null, {}, "bad", { prompt: "secret" }],
      snapshot: { nodes: "nope" },
      filters: { instance: "garage", sinceMs: "bad" },
      now: () => "not-a-number",
    });
    assert.equal(malformed.opencode.totalRequests, 0);
    assert.equal(malformed.filters.instance, "all");
    assert.equal(malformed.filters.sinceMs, null);
    assert.ok(!Number.isNaN(Date.parse(malformed.generatedAt)));

    const nullInput = buildWarpMonitoringViewModel(null);
    assert.equal(nullInput.opencode.totalRequests, 0);
  });
});

describe("warpMonitoring: secret safety", () => {
  it("never exposes prompts, responses, tokens, credentials, or raw error text", () => {
    const sensitive = {
      request_id: "req-secret",
      instance: "office",
      provider: "openai",
      model: "gpt-4.1",
      proxy_node: "http://alice:hunter2@warp.internal:40001",
      transport: "https",
      stream: true,
      stream_completed: false,
      http_status: 401,
      error_class: "AuthError Bearer sk-live-123456789",
      error_stage: "connect http://bob:swordfish@example.com",
      ts: 1000,
      // Everything below is forbidden data that must never leak.
      prompt: "TOP SECRET PROMPT",
      messages: [{ role: "user", content: "TOP SECRET PROMPT" }],
      response: "TOP SECRET RESPONSE",
      body: "TOP SECRET RESPONSE",
      authorization: "Bearer sk-live-123456789",
      headers: { authorization: "Bearer sk-live-123456789" },
      proxy_credentials: "alice:hunter2",
      apiKey: "sk-live-123456789",
    };

    const view = buildWarpMonitoringViewModel({
      traces: [sensitive],
      snapshot: {
        nodes: [
          { id: "http://u:p@warp-1:40001", state: "healthy", health_age_seconds: 1 },
        ],
      },
      now: () => 5000,
    });

    const serialized = JSON.stringify(view);
    for (const secret of [
      "TOP SECRET PROMPT",
      "TOP SECRET RESPONSE",
      "sk-live-123456789",
      "hunter2",
      "swordfish",
      "alice:",
      "bob:",
      "u:p@",
      "proxy_credentials",
      "authorization",
    ]) {
      assert.equal(serialized.includes(secret), false, `view model leaked ${secret}`);
    }

    const [event] = view.recentEvents;
    const allowedKeys = [
      "requestId",
      "ts",
      "tsMs",
      "instance",
      "provider",
      "model",
      "proxyNode",
      "transport",
      "stream",
      "httpStatus",
      "ttftMs",
      "durationMs",
      "outcome",
      "errorClass",
      "errorStage",
    ];
    assert.deepEqual(Object.keys(event), allowedKeys);
    assert.equal(event.proxyNode, "warp.internal:40001");
    assert.equal(event.errorStage, "connect http://example.com");
    assert.equal(event.outcome, "error");
    assert.equal(event.errorClass, "auth_error");
    assert.equal(view.nodes[0].id.includes("p@"), false);
  });
});

describe("warpMonitoring: provider health summary", () => {
  const records = [
    trace({ request_id: "ok", provider: "openai", connect_ms: 10, ttft_ms: 100, duration_ms: 200 }),
    trace({ request_id: "gone", provider: "opencode", model: "retired", http_status: 410, error_class: "model_deprecated", error_stage: "upstream_response" }),
    trace({ request_id: "quota", provider: "opencode", http_status: 429, error_class: "FreeUsageLimitError", error_stage: "upstream_response", retry_after_ms: 45000 }),
    trace({ request_id: "policy", provider: "anthropic", model: "claude-sonnet-4", http_status: 403, error_stage: "upstream_response" }),
    trace({ request_id: "stream", provider: "openai", stream: true, stream_completed: false, http_status: 200, ttft_ms: 300, error_stage: "stream" }),
    trace({ request_id: "net", provider: "openai", http_status: null, error_class: "ECONNRESET", error_stage: "connect" }),
  ];

  it("classifies distinct provider health conditions", () => {
    assert.equal(classifyHealthCondition(records[0]), PROVIDER_HEALTH_CONDITIONS.OK);
    assert.equal(classifyHealthCondition(records[1]), PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE);
    assert.equal(classifyHealthCondition(records[2]), PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED);
    assert.equal(classifyHealthCondition(records[3]), PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED);
    assert.equal(classifyHealthCondition(records[4]), PROVIDER_HEALTH_CONDITIONS.STREAM_FAILURE);
    assert.equal(classifyHealthCondition(records[5]), PROVIDER_HEALTH_CONDITIONS.TRANSPORT_ERROR);
    assert.equal(classifyHealthCondition(trace({ http_status: 410 })), PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE);
    assert.equal(classifyHealthCondition(trace({ http_status: 403 })), PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED);
  });

  it("aggregates conditions, quota hints, latency, streams, and per-provider buckets", () => {
    const summary = buildProviderHealthSummary(records);

    assert.equal(summary.totals.requests, 6);
    assert.equal(summary.totals.successCount, 1);
    assert.equal(summary.totals.failureCount, 5);
    assert.equal(summary.totals.modelUnavailableCount, 1);
    assert.equal(summary.totals.quotaExhaustedCount, 1);
    assert.equal(summary.totals.policyRefusedCount, 1);
    assert.equal(summary.totals.streamFailureCount, 1);
    assert.equal(summary.totals.transportErrorCount, 1);
    assert.equal(summary.conditions[PROVIDER_HEALTH_CONDITIONS.MODEL_UNAVAILABLE], 1);
    assert.equal(summary.conditions[PROVIDER_HEALTH_CONDITIONS.QUOTA_EXHAUSTED], 1);
    assert.equal(summary.conditions[PROVIDER_HEALTH_CONDITIONS.POLICY_REFUSED], 1);

    assert.deepEqual(summary.quota, {
      exhaustedCount: 1,
      rateLimited429Count: 0,
      quotaClassCount: 1,
      policyRefusedCount: 1,
      retryAfterPresentCount: 1,
      maxRetryAfterMs: 45000,
    });
    assert.equal(summary.modelAvailability.unavailableCount, 1);
    assert.deepEqual(summary.streams, {
      requests: 1,
      completed: 0,
      incomplete: 1,
      completionRate: 0,
      failureCount: 1,
    });
    assert.deepEqual(summary.latency, {
      connect: { p50Ms: 10, p95Ms: 10, samples: 2 },
      ttft: { p50Ms: 100, p95Ms: 300, samples: 2 },
      duration: { p50Ms: 100, p95Ms: 200, samples: 2 },
    });

    assert.deepEqual(Object.keys(summary.byProvider), ["anthropic", "openai", "opencode"]);
    assert.equal(summary.byProvider.openai.totals.requests, 3);
    assert.equal(summary.byProvider.openai.conditions.ok, 1);
    assert.equal(summary.byProvider.openai.conditions.stream_failure, 1);
    assert.equal(summary.byProvider.openai.conditions.transport_error, 1);
    assert.equal(summary.byProvider.opencode.conditions.model_unavailable, 1);
    assert.equal(summary.byProvider.opencode.conditions.quota_exhausted, 1);
    assert.equal(summary.byProvider.anthropic.conditions.policy_refused, 1);
  });

  it("is exposed on the dashboard view model without removing existing keys", () => {
    const view = buildWarpMonitoringViewModel({ traces: records, now: () => 5000 });
    assert.deepEqual(view.providerHealth, buildProviderHealthSummary(records));
    assert.equal(view.opencode.totalRequests, 6);
    assert.equal(view.opencode.modelUnavailableCount, 1);
    assert.equal(view.opencode.quotaExhaustedCount, 1);
    assert.equal(view.opencode.policyRefusedCount, 1);
    assert.equal(view.opencode.streamFailureCount, 1);
    assert.equal(view.opencode.latency.ttftP50Ms, 100);
    assert.equal(view.opencode.streams.incomplete, 1);
    assert.ok(Array.isArray(view.recentEvents));
    assert.ok(view.pool);
    assert.ok(Array.isArray(view.nodes));
  });

  it("returns safe empty provider health for malformed input and never leaks raw errors", () => {
    const empty = buildProviderHealthSummary([null, {}, "bad", { prompt: "secret" }]);
    assert.equal(empty.totals.requests, 0);
    assert.equal(empty.latency.ttft.p50Ms, null);
    assert.deepEqual(empty.byProvider, {});

    const sensitive = buildProviderHealthSummary([
      trace({
        request_id: "secret",
        provider: "Bearer sk-live-provider",
        error_class: "Forbidden Bearer sk-live-error",
        http_status: 403,
        prompt: "TOP SECRET PROMPT",
        authorization: "Bearer sk-live-auth",
      }),
    ]);
    const serialized = JSON.stringify(sensitive);
    for (const secret of ["TOP SECRET PROMPT", "sk-live-provider", "sk-live-error", "sk-live-auth", "authorization"]) {
      assert.equal(serialized.includes(secret), false, `health summary leaked ${secret}`);
    }
  });
});

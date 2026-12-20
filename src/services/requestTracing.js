/**
 * Lightweight structured request tracing (JSONL).
 *
 * Strictly allowlists schema fields so prompts, responses, authorization
 * headers, and proxy credentials are never written to disk.
 * All writes are best-effort, non-blocking, and never throw on the request path.
 */
import { randomUUID } from "node:crypto";
import { mkdir, appendFile } from "node:fs/promises";
import path from "node:path";

export const TRACE_SCHEMA_FIELDS = Object.freeze([
  "request_id",
  "instance",
  "provider",
  "model",
  "proxy_node",
  "transport",
  "stream",
  "http_status",
  "connect_ms",
  "ttft_ms",
  "duration_ms",
  "stream_completed",
  "error_class",
  "error_stage",
  "ts",
]);

const MAX_STRING_LENGTH = 160;
const URL_CREDENTIAL_RE = /([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/gi;
const BEARER_RE = /\b(bearer)\s+[a-z0-9._~+/-]+=*/gi;

function scrubString(value, maxLen = MAX_STRING_LENGTH) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  return raw
    .replace(URL_CREDENTIAL_RE, "$1")
    .replace(BEARER_RE, "$1 [redacted]")
    .slice(0, maxLen);
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toNullableBoolean(value) {
  if (value === null || value === undefined) return null;
  return Boolean(value);
}

function toDurationMs(value) {
  const num = toFiniteNumber(value);
  if (num === null) return null;
  return Math.max(0, Math.round(num * 100) / 100);
}

function toHttpStatus(value) {
  const num = toFiniteNumber(value);
  if (num === null) return null;
  return Math.trunc(num);
}

/**
 * Strips any embedded URL credentials (`user:pass@`) from a proxy node identifier.
 * Keeps safe host/port or node label only.
 */
export function sanitizeProxyNode(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (raw.includes("://")) {
    try {
      const parsed = new URL(raw);
      return scrubString(parsed.host || parsed.hostname || null);
    } catch {
      return scrubString(raw.replace(URL_CREDENTIAL_RE, "$1").split("@").pop());
    }
  }
  if (raw.includes("@")) {
    return scrubString(raw.split("@").pop());
  }
  return scrubString(raw);
}

function resolveTimestamp(inputTs, now) {
  if (typeof inputTs === "string" && inputTs.trim()) return inputTs.trim();
  if (inputTs instanceof Date && Number.isFinite(inputTs.getTime())) return inputTs.toISOString();
  const num = typeof inputTs === "number" && Number.isFinite(inputTs) ? inputTs : now();
  return new Date(num).toISOString();
}

/**
 * Projects an arbitrary input object onto the strict request-tracing schema.
 * Unknown fields (prompts, responses, headers, secrets) are always discarded.
 */
export function buildTraceRecord(input = {}, { now = Date.now, instance = null } = {}) {
  const src = input && typeof input === "object" ? input : {};
  const requestId = scrubString(src.request_id) || randomUUID();
  return {
    request_id: requestId,
    instance: scrubString(src.instance ?? instance),
    provider: scrubString(src.provider),
    model: scrubString(src.model),
    proxy_node: sanitizeProxyNode(src.proxy_node),
    transport: scrubString(src.transport),
    stream: toNullableBoolean(src.stream),
    http_status: toHttpStatus(src.http_status),
    connect_ms: toDurationMs(src.connect_ms),
    ttft_ms: toDurationMs(src.ttft_ms),
    duration_ms: toDurationMs(src.duration_ms),
    stream_completed: toNullableBoolean(src.stream_completed),
    error_class: scrubString(src.error_class),
    error_stage: scrubString(src.error_stage),
    ts: resolveTimestamp(src.ts, now),
  };
}

/**
 * Creates a non-blocking, best-effort JSONL request tracer.
 */
export function createRequestTracer({
  filePath = null,
  enabled = Boolean(filePath),
  instance = null,
  appendLine = null,
  onError = () => {},
  now = Date.now,
} = {}) {
  const targetPath = typeof filePath === "string" && filePath.trim() ? filePath.trim() : null;
  let dirReady = null;
  let writeQueue = Promise.resolve();
  let droppedCount = 0;

  const notifyError = (err) => {
    droppedCount += 1;
    try {
      onError(err);
    } catch {
      // Never throw from error callback on request path.
    }
  };

  const defaultAppendLine = async (line) => {
    if (!targetPath) return;
    if (!dirReady) {
      dirReady = mkdir(path.dirname(targetPath), { recursive: true }).catch((err) => {
        dirReady = null;
        throw err;
      });
    }
    await dirReady;
    await appendFile(targetPath, line, "utf8");
  };

  const writer = typeof appendLine === "function" ? appendLine : defaultAppendLine;

  const enqueue = (line) => {
    writeQueue = writeQueue
      .then(() => writer(line))
      .catch((err) => {
        notifyError(err);
      });
  };

  const record = (input) => {
    if (!enabled || (!targetPath && typeof appendLine !== "function")) return null;
    try {
      const entry = buildTraceRecord(input, { now, instance });
      const line = JSON.stringify(entry) + "\n";
      enqueue(line);
      return entry;
    } catch (err) {
      notifyError(err);
      return null;
    }
  };

  return {
    record,

    startTrace(defaults = {}) {
      const base = defaults && typeof defaults === "object" ? { ...defaults } : {};
      const requestId = scrubString(base.request_id) || randomUUID();
      const startedAt = now();
      let connectMs = toDurationMs(base.connect_ms);
      let ttftMs = toDurationMs(base.ttft_ms);
      let finished = false;

      return {
        request_id: requestId,
        markConnect(ms) {
          if (connectMs === null) {
            connectMs = ms !== undefined ? toDurationMs(ms) : toDurationMs(now() - startedAt);
          }
          return connectMs;
        },
        markTtft(ms) {
          if (ttftMs === null) {
            ttftMs = ms !== undefined ? toDurationMs(ms) : toDurationMs(now() - startedAt);
          }
          return ttftMs;
        },
        finish(overrides = {}) {
          if (finished) return null;
          finished = true;
          const extra = overrides && typeof overrides === "object" ? overrides : {};
          const durationMs = extra.duration_ms !== undefined
            ? toDurationMs(extra.duration_ms)
            : toDurationMs(now() - startedAt);
          return record({
            ...base,
            ...extra,
            request_id: requestId,
            connect_ms: extra.connect_ms !== undefined ? extra.connect_ms : connectMs,
            ttft_ms: extra.ttft_ms !== undefined ? extra.ttft_ms : ttftMs,
            duration_ms: durationMs,
          });
        },
      };
    },

    flush() {
      return writeQueue;
    },

    get dropped() {
      return droppedCount;
    },
  };
}

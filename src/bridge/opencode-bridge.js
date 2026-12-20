import fs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { OPENCODE_BASELINE_SYSTEM_PROMPT, DEFAULT_TOOLS, DEFAULT_TOOL_READ } from "./prompt.js";
import { proxyFetch } from "../executors/proxy.js";

export const DEFAULT_BRIDGE_PORT = 20129;
export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_URL = `http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;
export const OPENCODE_UPSTREAM_URL = "https://opencode.ai/inference/openai/v1/chat/completions";
export const OPENCODE_USER_AGENT = "opencode/latest/2.2.5/cli";

/**
 * Fingerprint of the prompt template this worker serves.
 *
 * A bridge left running from an older checkout keeps rendering the template it
 * was started with — that is how a session ends up with a "# Your Model"
 * header for a model it no longer uses. `/health` publishes this fingerprint so
 * the supervisor can tell a current worker from a stale one.
 */
export const BRIDGE_PROMPT_BUILD = (() => {
  try {
    const promptPath = fileURLToPath(new URL("./prompt.js", import.meta.url));
    return createHash("sha256").update(fs.readFileSync(promptPath)).digest("hex").slice(0, 12);
  } catch {
    return "unknown";
  }
})();

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Official OpenCode Session ID generator:
 * "ses_" + 12 hex chars of bitwise NOT timestamp (~(Date.now() * 4096 + 1)) + 14 random base62 chars.
 */
export function generateOpencodeSessionId(now = Date.now()) {
  const r = BigInt(now) * 0x1000n + 1n;
  const a = ~r;
  const hex = Array.from({ length: 6 }, (_, i) =>
    Number((a >> BigInt(40 - 8 * i)) & 0xffn).toString(16).padStart(2, "0")
  ).join("");
  const randBytes = crypto.getRandomValues(new Uint8Array(14));
  let rand = "";
  for (let i = 0; i < 14; i++) {
    rand += BASE62[randBytes[i] % 62];
  }
  return "ses_" + hex + rand;
}

/**
 * Prepares the OpenAI-compatible chat payload:
 * 1. Combines client system prompt with baseline OpenCode CLI template.
 * 2. Ensures at least 1 tool definition is present.
 */
export function prepareOpenCodePayload(body = {}) {
  const model = body.model || "glm-5.3-flash-free";
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
  const cwd = body.cwd || body.workspace || process.env.ZENITH_WORKSPACE_DIR || process.cwd();
  const platform = process.platform || "linux";

  const baseline = OPENCODE_BASELINE_SYSTEM_PROMPT
    .replaceAll("{{MODEL_NAME}}", model)
    .replaceAll("{{MODEL_ID}}", model)
    .replaceAll("{{TODAY_DATE}}", today)
    .replaceAll("{{WORKING_DIR}}", cwd)
    .replaceAll("{{WORKSPACE_DIR}}", cwd)
    .replaceAll("{{PLATFORM}}", platform);

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const systemMessages = rawMessages.filter((m) => m && m.role === "system");
  const otherMessages = rawMessages.filter((m) => m && m.role !== "system");

  let mergedSystemContent = baseline;
  if (systemMessages.length > 0) {
    const clientInstructions = systemMessages
      .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
      .filter(Boolean)
      .join("\n\n");

    if (clientInstructions && !clientInstructions.includes("You are an AI agent running in OpenCode")) {
      mergedSystemContent = `${baseline}\n\n# User Instructions & Guidelines\n${clientInstructions}`;
    } else if (clientInstructions) {
      mergedSystemContent = clientInstructions;
    }
  }

  const messages = [
    { role: "system", content: mergedSystemContent },
    ...otherMessages,
  ];

  let tools = Array.isArray(body.tools) && body.tools.length > 0 ? [...body.tools] : [...DEFAULT_TOOLS];
  const hasReadTool = tools.some((t) => (t?.function?.name || t?.name) === "read");
  if (!hasReadTool) {
    tools.unshift(DEFAULT_TOOL_READ);
  }

  const payload = {
    ...body,
    model,
    messages,
    tools,
    stream: true, // Upstream OpenCode returns 429 if stream is false; always force stream: true to upstream
  };

  // Remove trace/unneeded fields that could interfere
  delete payload.b3;
  delete payload.traceparent;

  return payload;
}

/**
 * Aggregates upstream SSE chunks into a single OpenAI-compatible chat.completion object.
 * Used when the client requested `stream: false`.
 */
export async function parseSseStreamToChatCompletion(streamOrResponse, fallbackModel = "glm-5.3-flash-free") {
  const stream = streamOrResponse?.body || streamOrResponse;
  let text = "";
  if (typeof stream === "string") {
    text = stream;
  } else if (stream && typeof stream.getReader === "function") {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += typeof value === "string" ? value : decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } else if (stream && typeof stream[Symbol.asyncIterator] === "function") {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
  }

  let id = null;
  let model = fallbackModel;
  let created = Math.floor(Date.now() / 1000);
  let content = "";
  let reasoningContent = "";
  let finishReason = "stop";
  let usage = null;
  const toolCallsMap = new Map();

  const lines = text.split("\n");
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") continue;

    let chunk;
    try {
      chunk = JSON.parse(dataStr);
    } catch {
      continue;
    }

    if (chunk.id) id = chunk.id;
    if (chunk.model) model = chunk.model;
    if (chunk.created) created = chunk.created;
    if (chunk.usage && typeof chunk.usage === "object") usage = chunk.usage;

    const choice = chunk.choices?.[0];
    if (choice) {
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (delta) {
        if (typeof delta.content === "string") {
          content += delta.content;
        }
        if (typeof delta.reasoning_content === "string") {
          reasoningContent += delta.reasoning_content;
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index !== undefined ? tc.index : toolCallsMap.size;
            let current = toolCallsMap.get(idx);
            if (!current) {
              current = {
                id: tc.id || "",
                type: tc.type || "function",
                function: {
                  name: tc.function?.name || "",
                  arguments: tc.function?.arguments || "",
                },
              };
              toolCallsMap.set(idx, current);
            } else {
              if (tc.id) current.id = tc.id;
              if (tc.type) current.type = tc.type;
              if (tc.function?.name) current.function.name += tc.function.name;
              if (tc.function?.arguments) current.function.arguments += tc.function.arguments;
            }
          }
        }
      }
    }
  }

  const message = {
    role: "assistant",
    content: content || null,
  };

  if (reasoningContent) {
    message.reasoning_content = reasoningContent;
  }

  if (toolCallsMap.size > 0) {
    const sortedIndices = Array.from(toolCallsMap.keys()).sort((a, b) => Number(a) - Number(b));
    message.tool_calls = sortedIndices.map((idx) => toolCallsMap.get(idx));
  }

  const completion = {
    id: id || `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created,
    model,
    choices: [
      {
        index: 0,
        message,
        finish_reason: finishReason,
      },
    ],
  };

  if (usage) {
    completion.usage = usage;
  }

  return completion;
}

const INCOMING_SESSION_HEADERS = [
  "x-session-id",
  "x-session-affinity",
  "x-opencode-session-id",
  "x-opencode-session",
  "x-conversation-id",
];

function readHeader(headers, name) {
  if (!headers) return null;
  const value = typeof headers.get === "function" ? headers.get(name) : headers[name];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Returns the first session ID sent by the client, so the same conversation keeps
 * one upstream session instead of a fresh random ID per request.
 */
export function extractIncomingSessionId(incomingHeaders = {}) {
  for (const name of INCOMING_SESSION_HEADERS) {
    const value = readHeader(incomingHeaders, name);
    if (value) return value;
  }
  return null;
}

/**
 * Builds standard upstream headers required by OpenCode Cloudflare / JA4 gates.
 */
export function buildOpenCodeHeaders(incomingHeaders = {}, sessionId = null) {
  const sid = sessionId || extractIncomingSessionId(incomingHeaders) || generateOpencodeSessionId();
  const auth =
    (typeof incomingHeaders.get === "function" ? incomingHeaders.get("authorization") : incomingHeaders.authorization) ||
    "Bearer public";

  return {
    "Content-Type": "application/json",
    "User-Agent": OPENCODE_USER_AGENT,
    "Authorization": auth,
    "x-opencode-client": "cli",
    "x-opencode-session-id": sid,
    "x-opencode-session": sid,
    "x-session-affinity": sid,
    "x-session-id": sid,
  };
}

/**
 * Request handler for the bridge server.
 */
/**
 * Bun's fetch skips its explicit `proxy` option when NO_PROXY matches the target,
 * which would send a require-proxy request out directly. Report that match so the
 * bridge can refuse instead.
 */
export function noProxyBypassesHost(hostname, env = process.env) {
  const raw = String(env.NO_PROXY ?? env.no_proxy ?? "").trim();
  if (!raw) return false;
  const host = String(hostname || "").toLowerCase();
  return raw.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean).some((entry) => {
    if (entry === "*") return true;
    const bare = entry.replace(/^\*?\./, "").replace(/:\d+$/, "");
    return host === bare || host.endsWith(`.${bare}`);
  });
}

export async function handleBridgeRequest(
  req,
  {
    fetchImpl = globalThis.fetch,
    proxyFetchImpl = proxyFetch,
    // Gunakan proxyFetchImpl (node:tls dengan ecdhCurve X25519:P-256) alih-alih
    // Bun.fetch({ proxy }) agar tidak terkena PMTU blackhole PQ TLS 1.3 di atas WARP.
    useBunProxy = false,
  } = {},
) {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;

  if (req.method === "GET" && (path === "/health" || path === "/")) {
    return new Response(JSON.stringify({ status: "ok", bridge: "opencode-bun", version: "2.2.5", build: BRIDGE_PROMPT_BUILD }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const isChatCompletions =
    path === "/inference/openai/v1/chat/completions" ||
    path === "/v1/chat/completions" ||
    path === "/chat/completions";

  if (req.method === "POST" && isChatCompletions) {
    let rawBody;
    try {
      rawBody = await req.json();
    } catch (e) {
      return new Response(JSON.stringify({ error: { message: "Invalid JSON body", type: "invalid_request_error" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const clientWantsStream = rawBody.stream !== false;
    const payload = prepareOpenCodePayload(rawBody);
    const incomingSessionId = extractIncomingSessionId(req.headers);
    const headers = buildOpenCodeHeaders(req.headers, incomingSessionId);
    const upstreamUrl = process.env.OPENCODE_UPSTREAM_URL || OPENCODE_UPSTREAM_URL;

    // Optional proxy forwarded from internal caller (e.g. Zenith Node gateway)
    const bridgeProxy = readHeader(req.headers, "x-zenith-proxy");
    if (readHeader(req.headers, "x-zenith-require-proxy") === "1") {
      let valid = false;
      try { const parsed = new URL(bridgeProxy); valid = parsed.protocol === "http:" && Boolean(parsed.hostname) && !/\s/.test(bridgeProxy); } catch {}
      if (!valid) return new Response(JSON.stringify({ error: { code: "proxy_required", message: "A valid proxy is required." } }), { status: 503, headers: { "content-type": "application/json" } });
      if (valid && useBunProxy) {
        let upstreamHost = "";
        try { upstreamHost = new URL(upstreamUrl).hostname; } catch {}
        if (noProxyBypassesHost(upstreamHost)) return new Response(JSON.stringify({ error: { code: "proxy_required", message: "NO_PROXY would bypass the required proxy." } }), { status: 503, headers: { "content-type": "application/json" } });
      }
    }
    const fetchOptions = {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    };
    const timeoutMs = Number(process.env.ZENITH_UPSTREAM_HEADERS_TIMEOUT_MS) || 300000;
    const timeoutController = new AbortController();
    const timeout = setTimeout(
      () => timeoutController.abort(new DOMException(`Upstream headers timed out after ${timeoutMs}ms`, "TimeoutError")),
      timeoutMs,
    );
    fetchOptions.signal = req.signal
      ? AbortSignal.any([req.signal, timeoutController.signal])
      : timeoutController.signal;

    if (bridgeProxy && useBunProxy) {
      // Bun's own `proxy` option performs the tunnel. Node's fetch ignores it,
      // so the Node server uses the router's explicit proxy transport below.
      fetchOptions.proxy = bridgeProxy;
    }

    try {
      // Never fall back to direct fetch when the caller explicitly selected a proxy.
      const upstreamRes = bridgeProxy && !useBunProxy
        ? await proxyFetchImpl(upstreamUrl, fetchOptions, bridgeProxy)
        : await fetchImpl(upstreamUrl, fetchOptions);
      clearTimeout(timeout);

      // Pass error status from upstream (e.g. 429, 401, 500) as-is;
      // router handles failover and triggers fire-and-forget 429 signal to warp-pool agent
      if (!upstreamRes.ok) {
        const errorHeaders = new Headers();
        const passHeaders = ["content-type", "retry-after", "x-opencode-log-id", "cache-control"];
        for (const h of passHeaders) {
          const val = upstreamRes.headers.get(h);
          if (val) errorHeaders.set(h, val);
        }
        return new Response(upstreamRes.body, {
          status: upstreamRes.status,
          statusText: upstreamRes.statusText,
          headers: errorHeaders,
        });
      }

      // If client requested non-stream, aggregate SSE chunks into a single chat.completion JSON
      if (!clientWantsStream) {
        const completion = await parseSseStreamToChatCompletion(upstreamRes, payload.model);
        return new Response(JSON.stringify(completion), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-cache",
          },
        });
      }

      const responseHeaders = new Headers();
      const passHeaders = ["content-type", "retry-after", "x-opencode-log-id", "cache-control"];
      for (const h of passHeaders) {
        const val = upstreamRes.headers.get(h);
        if (val) responseHeaders.set(h, val);
      }
      if (!responseHeaders.has("content-type")) {
        responseHeaders.set("content-type", "text/event-stream; charset=utf-8");
      }

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: responseHeaders,
      });
    } catch (err) {
      clearTimeout(timeout);
      return new Response(JSON.stringify({ error: { message: `Upstream fetch failed: ${err.message}`, type: "upstream_error" } }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  return new Response(JSON.stringify({ error: { message: `Path ${path} not found`, type: "not_found" } }), {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });
}

// Start standalone server when executed directly
const isDirectEntry =
  (typeof process !== "undefined" && process.argv && process.argv[1] && process.argv[1].endsWith("opencode-bridge.js")) ||
  (typeof import.meta !== "undefined" && import.meta.main);

if (isDirectEntry) {
  const port = Number(process.env.ZENITH_OPENCODE_BRIDGE_PORT || process.env.PORT || DEFAULT_BRIDGE_PORT);
  const host = process.env.ZENITH_OPENCODE_BRIDGE_HOST || process.env.HOST || DEFAULT_BRIDGE_HOST;

  if (typeof Bun !== "undefined") {
    Bun.serve({
      port,
      hostname: host,
      fetch: handleBridgeRequest,
    });
    console.log(`[opencode-bridge] Bun bridge running on http://${host}:${port}`);
  } else {
    // Node.js fallback server
    import("node:http").then(({ createServer }) => {
      const server = createServer(async (nodeReq, nodeRes) => {
        const url = `http://${nodeReq.headers.host || `${host}:${port}`}${nodeReq.url}`;
        const headers = new Headers();
        for (const [k, v] of Object.entries(nodeReq.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) headers.append(k, item);
          } else if (v !== undefined) {
            headers.set(k, v);
          }
        }

        const bodyChunks = [];
        const requestController = new AbortController();
        nodeReq.on("aborted", () => requestController.abort());
        nodeRes.on("close", () => {
          if (!nodeRes.writableEnded) requestController.abort();
        });
        nodeReq.on("data", (chunk) => bodyChunks.push(chunk));
        nodeReq.on("end", async () => {
          const body = ["GET", "HEAD"].includes(nodeReq.method) ? undefined : Buffer.concat(bodyChunks);
          const req = new Request(url, {
            method: nodeReq.method,
            headers,
            body,
            signal: requestController.signal,
          });

          const res = await handleBridgeRequest(req);
          nodeRes.writeHead(res.status, Object.fromEntries(res.headers.entries()));
          if (res.body) {
            const reader = res.body.getReader();
            const pump = async () => {
              const { done, value } = await reader.read();
              if (done) {
                nodeRes.end();
                return;
              }
              nodeRes.write(value);
              await pump();
            };
            pump().catch(() => nodeRes.end());
          } else {
            nodeRes.end();
          }
        });
      });

      server.listen(port, host, () => {
        console.log(`[opencode-bridge] Node bridge running on http://${host}:${port}`);
      });
    });
  }
}

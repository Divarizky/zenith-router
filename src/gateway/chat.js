import { openAIEnvelope, relayClientRequest } from "./relay.js";
import { FORMATS } from "../translator/index.js";
import { estimateTokens, normalizeUsage } from "../services/usage.js";
import { upstreamResponseToOpenAI } from "../services/upstreamResponse.js";
import { executeAntigravityAcp } from "../executors/antigravityAcp.js";
import { clientSession } from "./session.js";
import { getSetting } from "../services/settings.js";
import { isLoopbackAddress } from "../security.js";

const upstreamBaseUrl = (provider) =>
  provider.transport?.baseUrl || "https://api.openai.com/v1/chat/completions";

export async function handleChat(c) {
  return relayClientRequest(c, {
    sourceFormat: FORMATS.OPENAI,
    defaultFormat: FORMATS.OPENAI,
    baseUrlFor: upstreamBaseUrl,
    withUsageChunk: true,
    validate: (body) => Boolean(body && body.model && Array.isArray(body.messages)),
    missingFieldMessage: "Missing or invalid 'model' or 'messages' parameter",
    beforeRoute: (body, c) => {
      const model = String(body.model || "");
      if (!/^(?:antigravity|agy|antigravity-acp|agy-acp)\//i.test(model)) return null;
      const remote = c.env?.incoming?.socket?.remoteAddress;
      if (getSetting("antigravity.allow_remote", "0") !== "1" && remote && !isLoopbackAddress(remote)) {
        return c.json({ error: { message: "Antigravity ACP is restricted to localhost by the single-user policy", type: "permission_error", code: "antigravity_local_only" } }, 403);
      }
      const session = clientSession({ header: (n) => c.req.header(n), body, apiKeyId: c.get("apiKeyId") });
      return executeAntigravityAcp({ body, signal: c.req.raw.signal, clientSession: session });
    },
    envelope: openAIEnvelope,
    streamFormat: "openai",
    // Chat clients cannot declare Responses custom tools, so their set is
    // empty: upstream function_call items must never reach them as
    // custom_tool_call even when another client registered the same name.
    transformOptions: (body) => ({
      customToolNames: new Set(),
      // OpenAI spec: the final usage chunk is sent only when requested.
      includeUsage: Boolean(body.stream_options?.include_usage),
    }),
    estimateInputTokens: (body) => estimateTokens(body.messages),
    finalize: async ({ upstreamRes, targetFormat, targetModel, toolNames }) => {
      const data = await upstreamResponseToOpenAI(upstreamRes, targetFormat, targetModel, { toolNames });
      return { data, usage: normalizeUsage(data.usage) };
    },
  });
}

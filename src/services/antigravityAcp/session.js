import pkg from "../../../package.json" with { type: "json" };
import { flattenSelectOptions } from "./catalog.js";

/** Initialize one ACP client and create its session with consistent cancellation/binding guards. */
export async function openAcpSession(
  client,
  {
    signal,
    binding,
    isBindingCurrent = () => true,
    initialized = false,
    supportsSystemPromptAppend = false,
    systemPromptAppend = "",
    promptCapabilities = undefined,
    onSystemPromptApplied = null,
  } = {},
) {
  const check = () => {
    if (signal?.aborted) throw Object.assign(new Error("ACP operation aborted"), { code: "ABORT_ERR" });
    if (!isBindingCurrent(binding)) throw Object.assign(new Error("ACP binding changed"), { code: "ACP_BINDING_CHANGED" });
  };
  check();
  let canAppendSystemPrompt = Boolean(supportsSystemPromptAppend);
  let negotiatedPromptCapabilities = promptCapabilities;
  if (!initialized) {
    const result = await client.initialize({ protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "zenith-router", version: pkg.version } });
    check();
    if (result?.protocolVersion !== 1) throw Object.assign(new Error("ACP protocol version mismatch"), { code: "ACP_PROTOCOL_VERSION" });
    canAppendSystemPrompt = result?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append === true;
    negotiatedPromptCapabilities = result?.agentCapabilities?.promptCapabilities;
  }
  const appendText = typeof systemPromptAppend === "string" ? systemPromptAppend.trim() : "";
  const newSessionParams = { cwd: client.cwd, mcpServers: [] };
  const appliedViaMeta = Boolean(appendText && canAppendSystemPrompt);
  if (appliedViaMeta) {
    newSessionParams._meta = { antigravity: { systemPrompt: { append: appendText } } };
  }
  const session = await client.newSession(newSessionParams);
  onSystemPromptApplied?.(appliedViaMeta);
  check();
  if (!session || typeof session.sessionId !== "string" || !session.sessionId) throw Object.assign(new Error("Invalid ACP session"), { code: "ACP_PROTOCOL_ERROR" });
  return { ...session, promptCapabilities: negotiatedPromptCapabilities };
}

/** Select the requested model and, when dynamically exposed, its thinking level. */
export async function selectModel(client, session, catalog, resolved) {
  const { entry, level } = resolved;
  const variantId = level && entry.variants?.[level];
  const modelOptions = flattenSelectOptions(session.configOptions?.find((o) => o?.id === catalog.configId)?.options);
  const value = catalog.method === "config_option"
    ? (variantId && modelOptions.some((o) => (o?.value ?? o?.id ?? o?.modelId) === variantId) ? variantId : (entry.selectValue || entry.id))
    : (variantId || entry.id);
  if (catalog.method === "legacy" && typeof client.setModel === "function") {
    return client.setModel({ sessionId: session.sessionId, modelId: value });
  }
  if (catalog.method === "config_option" && typeof client.setConfigOption === "function") {
    const result = await client.setConfigOption({ sessionId: session.sessionId, configId: catalog.configId, value });
    const options = result?.configOptions || session.configOptions || [];
    const thought = options.find((o) => o && (o.category === "thought_level" || o.category === "thinking_level" || o.id === "thought_level" || o.id === "thinking_level"));
    const values = (thought?.options || []).flatMap((o) => Array.isArray(o.options) ? o.options : [o]).map((o) => String(o?.value ?? o?.id ?? "").toLowerCase());
    if (level && thought && values.includes(level.toLowerCase())) {
      const thinkingResult = await client.setConfigOption({ sessionId: session.sessionId, configId: thought.id || catalog.thinkingConfigId || "thinking_level", value: level });
      return { ...thinkingResult, selectedModelValue: value };
    }
    return { ...result, selectedModelValue: value };
  }
  if (typeof client.setModel === "function") return client.setModel({ sessionId: session.sessionId, modelId: value });
  throw Object.assign(new Error("model selection unsupported"), { code: "ACP_MODEL_SELECT_UNSUPPORTED" });
}

// Whether a tool call is a Responses custom tool is decided per request from
// the client's own `tools` declarations (customToolNamesFromBody), threaded
// through the gateways into the response transforms. There is deliberately no
// global registry: a chat client whose function tool happens to share a name
// with another client's custom tool must never receive custom_tool_call items.

/** Collect the custom tool names a Responses client declared itself. */
export function customToolNamesFromBody(body) {
  const names = new Set();
  if (Array.isArray(body?.tools)) {
    for (const t of body.tools) {
      if (t?.type === "custom" && typeof t.name === "string" && t.name) names.add(t.name);
    }
  }
  return names;
}

// Chat arguments of a custom tool carry the raw input under `input`; unwrap
// it when rebuilding a custom_tool_call item. Broken JSON keeps the raw
// string so nothing is silently dropped.
export function customToolInputFromArguments(args) {
  if (typeof args !== "string") return JSON.stringify(args ?? "");
  try {
    const parsed = JSON.parse(args);
    if (parsed && typeof parsed.input === "string") return parsed.input;
  } catch {}
  return args;
}

// Strict decision: only names the client itself declared as Responses custom
// tools (threaded by the gateway) are emitted as custom_tool_call. Without a
// set — a chat or Claude client — the answer is always no.
export function shouldEmitCustom(name, explicitSet) {
  return explicitSet instanceof Set && explicitSet.has(name);
}

// Text of a Responses content value (string or part array), for roles and
// outputs that Chat Completions only accepts as plain text.
export function responsesText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}
